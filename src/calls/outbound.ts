import twilio from "twilio";
import { config } from "../config";
import { GHLContact } from "../types";

const client = twilio(config.twilio.accountSid, config.twilio.authToken);

/**
 * Initiates an outbound call to the lead.
 *
 * The TwiML response connects Twilio to our WebSocket Media Stream endpoint
 * so our AI pipeline can handle the full conversation in real time.
 *
 * Returns the Twilio Call SID for correlation.
 */
export async function initiateOutboundCall(contact: GHLContact): Promise<string> {
  const streamUrl = `wss://${new URL(config.baseUrl).host}/calls/stream`;

  // TwiML that opens a bidirectional media stream back to our server
  const twiml = `
<Response>
  <Connect>
    <Stream url="${streamUrl}">
      <Parameter name="contactId" value="${contact.id}" />
      <Parameter name="firstName" value="${contact.firstName}" />
    </Stream>
  </Connect>
</Response>`.trim();

  const call = await client.calls.create({
    to: contact.phone,
    from: config.twilio.number,
    twiml,
    // Twilio will POST to this URL when the call status changes
    statusCallback: `${config.baseUrl}/calls/status`,
    statusCallbackMethod: "POST",
    statusCallbackEvent: ["completed", "failed", "no-answer"],
    // Safety: cut the call if something hangs (10 min max)
    timeLimit: 600,
    machineDetection: "DetectMessageEnd", // skip voicemail greetings
    asyncAmd: "true",
    asyncAmdStatusCallback: `${config.baseUrl}/calls/amd`,
  });

  console.log(`[outbound] Call initiated — SID: ${call.sid} → ${contact.phone}`);
  return call.sid;
}

/**
 * Transfer an in-progress call to the human receptionist queue.
 * Uses Twilio's conference bridge so both the patient and agent are joined.
 */
export async function transferToHuman(callSid: string, reason: string): Promise<void> {
  const transferTwiml = `
<Response>
  <Say voice="alice">
    Please hold for a moment while I connect you with one of our team members.
  </Say>
  <Dial>
    <Queue>${process.env.TWILIO_RECEPTIONIST_QUEUE ?? "receptionist"}</Queue>
  </Dial>
</Response>`.trim();

  await client.calls(callSid).update({ twiml: transferTwiml });
  console.log(`[outbound] Call ${callSid} transferred to human — reason: ${reason}`);
}

/**
 * Gracefully hang up after the AI has finished the call.
 */
export async function hangUp(callSid: string): Promise<void> {
  await client.calls(callSid).update({ status: "completed" });
}
