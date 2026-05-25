import WebSocket from "ws";
import { config } from "../config";
import { CallState, LeadQualification } from "../types";
import { transcribeAudio } from "../ai/stt";
import { processTurn, buildGreeting } from "../ai/conversation";
import { synthesizeSpeech, encodeForTwilio } from "../ai/tts";
import { transferToHuman, hangUp } from "./outbound";
import { ghlClient } from "../ghl/client";

// In-memory store of active call states (replace with Redis for multi-instance)
const activeCalls = new Map<string, CallState>();

/**
 * Factory returned to `wss.on('connection', ...)`.
 * One WebSocket per Twilio call.
 */
export function createCallStreamHandler(ws: WebSocket): void {
  let state: CallState | null = null;

  ws.on("message", async (raw: Buffer) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    switch (msg.event as string) {
      case "connected":
        // Twilio signals the WebSocket is open — nothing to do yet
        break;

      case "start":
        state = initCallState(msg);
        if (!state) { ws.close(); return; }
        activeCalls.set(state.qualification.callSid, state);
        await handleCallStart(ws, state);
        break;

      case "media":
        if (!state) return;
        handleMedia(ws, state, msg);
        break;

      case "stop":
        if (!state) return;
        await handleCallEnd(state);
        activeCalls.delete(state.qualification.callSid);
        break;
    }
  });

  ws.on("close", async () => {
    if (state) {
      await handleCallEnd(state);
      activeCalls.delete(state.qualification.callSid);
    }
  });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function initCallState(startMsg: Record<string, unknown>): CallState | null {
  const start = startMsg.start as Record<string, unknown>;
  const params = (start?.customParameters ?? {}) as Record<string, string>;
  const contactId = params.contactId;
  const firstName = params.firstName ?? "there";

  if (!contactId) {
    console.error("[stream] Missing contactId in start params");
    return null;
  }

  const callSid = (start?.callSid ?? "") as string;

  const qualification: LeadQualification = {
    contactId,
    callSid,
    urgency: "routine",
    escalated: false,
    transcript: [],
    startedAt: new Date(),
  };

  return {
    contactId,
    contact: { id: contactId, firstName, phone: "" },
    qualification,
    audioBuffer: [],
    messages: [],
    streamSid: (start?.streamSid ?? "") as string,
  };
}

async function handleCallStart(ws: WebSocket, state: CallState): Promise<void> {
  console.log(`[stream] Call started — contactId: ${state.contactId}`);

  const greeting = await buildGreeting(state.contact.firstName, state.messages);
  state.qualification.transcript.push({
    role: "assistant",
    text: greeting,
    timestamp: new Date(),
  });
  await sendSpeech(ws, state, greeting);
}

function handleMedia(
  ws: WebSocket,
  state: CallState,
  msg: Record<string, unknown>
): void {
  const media = msg.media as Record<string, string>;
  const chunk = Buffer.from(media.payload, "base64");
  state.audioBuffer.push(chunk);

  // Reset silence timer each time audio arrives
  if (state.silenceTimer) clearTimeout(state.silenceTimer);
  state.silenceTimer = setTimeout(
    () => flushAudioBuffer(ws, state),
    config.silenceThresholdMs
  );
}

async function flushAudioBuffer(ws: WebSocket, state: CallState): Promise<void> {
  if (state.audioBuffer.length === 0) return;

  const audio = Buffer.concat(state.audioBuffer);
  state.audioBuffer = [];

  const text = await transcribeAudio(audio);
  if (!text) return; // silence / noise

  console.log(`[stream] Patient said: "${text}"`);
  state.qualification.transcript.push({
    role: "patient",
    text,
    timestamp: new Date(),
  });

  const result = await processTurn(state, text);

  switch (result.type) {
    case "speak":
      state.qualification.transcript.push({
        role: "assistant",
        text: result.text,
        timestamp: new Date(),
      });
      await sendSpeech(ws, state, result.text);
      break;

    case "escalate":
      await sendSpeech(
        ws,
        state,
        "I'm going to connect you with one of our team members right away. Please hold."
      );
      await transferToHuman(state.qualification.callSid, result.reason);
      break;

    case "end":
      await sendSpeech(
        ws,
        state,
        "Thank you so much! We've got everything we need. You'll receive a confirmation shortly. Have a great day!"
      );
      await hangUp(state.qualification.callSid);
      break;
  }
}

async function sendSpeech(ws: WebSocket, state: CallState, text: string): Promise<void> {
  try {
    const audio = await synthesizeSpeech(text);
    const payload = encodeForTwilio(audio);

    if (ws.readyState !== WebSocket.OPEN) return;

    ws.send(
      JSON.stringify({
        event: "media",
        streamSid: state.streamSid,
        media: { payload },
      })
    );
  } catch (err) {
    console.error("[stream] TTS error:", err);
  }
}

async function handleCallEnd(state: CallState): Promise<void> {
  state.qualification.endedAt = new Date();
  console.log(`[stream] Call ended — contactId: ${state.contactId}`);

  try {
    await ghlClient.postCallUpdate(
      state.qualification,
      process.env.GHL_CALENDAR_ID
    );
  } catch (err) {
    console.error("[stream] Failed to update GHL after call:", err);
  }
}
