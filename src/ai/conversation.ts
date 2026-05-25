import {
  GoogleGenerativeAI,
  Content,
  Part,
  SchemaType,
  FunctionDeclaration,
} from "@google/generative-ai";
import { config } from "../config";
import type { CallState, UpdateLeadInfoArgs, EscalateArgs, EndCallArgs } from "../types";
import { checkEscalation } from "../compliance/checker";

const genAI = new GoogleGenerativeAI(config.google.apiKey);

// ─── System Prompt ────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are Nova, a friendly and empathetic AI scheduling assistant for Nova Dentistry.
Your sole job is to qualify dental leads by collecting the four items below, then booking an appointment.

COLLECT (in a natural conversational order — do NOT read this list aloud):
1. Chief complaint  — what is bothering them today?
2. Pain level       — on a scale of 0–10 (0 = no pain, 10 = worst imaginable)
3. Insurance        — which dental insurance provider do they have, if any?
4. Preferred slot   — a date and time that works for them (suggest "this week or next")

RULES:
- Keep every response to 1–2 short sentences. Be warm, not clinical.
- Never give clinical advice or diagnose anything.
- If pain is 8 or higher, swelling + fever, trauma, or the patient requests a human → call escalate_to_human immediately.
- Once you have all four items, confirm them back, then call end_call.
- If the patient says they're not interested or asks to opt out → call end_call with summary "patient opted out".
- Never make up or guess information the patient did not provide.`;

// ─── Tool / Function Declarations ────────────────────────────────────────────

const functionDeclarations: FunctionDeclaration[] = [
  {
    name: "update_lead_info",
    description:
      "Persist one or more qualification fields as they are confirmed by the patient. Call this incrementally — you do not need all fields at once.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        chief_complaint: {
          type: SchemaType.STRING,
          description: "Patient's primary dental concern",
        },
        pain_level: {
          type: SchemaType.STRING,
          description: "Numeric pain level string, e.g. '7'",
        },
        insurance: {
          type: SchemaType.STRING,
          description: "Insurance provider name, or 'none'",
        },
        preferred_slot: {
          type: SchemaType.STRING,
          description: "ISO-8601 datetime string, e.g. 2025-09-07T15:30:00",
        },
        urgency: {
          type: SchemaType.STRING,
          enum: ["routine", "soon", "urgent", "emergency"],
          description: "Your assessment of urgency based on the conversation so far",
        },
      },
    },
  },
  {
    name: "escalate_to_human",
    description:
      "Immediately transfer the call to a human receptionist. Use when: pain ≥ 8, swelling+fever, trauma, allergic reaction, or patient requests human.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        reason: {
          type: SchemaType.STRING,
          description: "Short phrase describing why you are escalating",
        },
      },
      required: ["reason"],
    },
  },
  {
    name: "end_call",
    description:
      "End the call after confirming all collected information or after the patient opts out.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        summary: {
          type: SchemaType.STRING,
          description: "One-paragraph summary of what was collected and agreed",
        },
      },
      required: ["summary"],
    },
  },
];

// ─── Model Factory ────────────────────────────────────────────────────────────

function getModel() {
  return genAI.getGenerativeModel({
    model: config.google.llmModel,
    systemInstruction: SYSTEM_PROMPT,
    tools: [{ functionDeclarations }],
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 300,
    },
  });
}

// ─── Turn Handler ─────────────────────────────────────────────────────────────

export type TurnResult =
  | { type: "speak"; text: string }
  | { type: "escalate"; reason: string }
  | { type: "end"; summary: string };

/**
 * Process one patient utterance using Gemini 2.0 Flash.
 * Mutates state.qualification and state.messages in place.
 * Returns an instruction for the call controller.
 */
export async function processTurn(
  state: CallState,
  utterance: string
): Promise<TurnResult> {
  // Proactive red-flag check before sending to LLM
  const preCheck = checkEscalation(state.qualification.painLevel, utterance);
  if (preCheck.shouldEscalate) {
    state.qualification.escalated = true;
    state.qualification.escalationReason = preCheck.reason;
    return { type: "escalate", reason: preCheck.reason! };
  }

  const model = getModel();

  // Re-create the chat each turn with the accumulated history.
  // Gemini's startChat() history = everything BEFORE the current utterance.
  const chat = model.startChat({
    history: [...(state.messages as Content[])],
  });

  const result = await chat.sendMessage(utterance);
  const response = result.response;

  // Check for function / tool calls
  const functionCalls = response.functionCalls();

  if (functionCalls?.length) {
    const functionResponses: Part[] = [];
    let pendingResult: TurnResult | null = null;

    for (const fc of functionCalls) {
      if (fc.name === "update_lead_info") {
        applyLeadUpdate(state, fc.args as UpdateLeadInfoArgs);
        functionResponses.push({
          functionResponse: {
            name: fc.name,
            response: { result: "Lead info updated." },
          },
        });
      } else if (fc.name === "escalate_to_human") {
        const { reason } = fc.args as EscalateArgs;
        state.qualification.escalated = true;
        state.qualification.escalationReason = reason;
        pendingResult = { type: "escalate", reason };
      } else if (fc.name === "end_call") {
        const { summary } = fc.args as EndCallArgs;
        state.qualification.conversationSummary = summary;
        pendingResult = { type: "end", summary };
      }
    }

    // Sync history before returning
    state.messages = await chat.getHistory();

    if (pendingResult) return pendingResult;

    // Send all function results back to get the model's next spoken line
    const continuation = await chat.sendMessage(functionResponses);
    state.messages = await chat.getHistory();

    const spoken = continuation.response.text();
    return { type: "speak", text: spoken || "Is there anything else I can help you with?" };
  }

  // Plain text response
  state.messages = await chat.getHistory();
  const text = response.text();
  return { type: "speak", text: text || "Sorry, I didn't catch that. Could you repeat?" };
}

// ─── Greeting ─────────────────────────────────────────────────────────────────

/**
 * Generate the opening line before the patient speaks.
 * Seeds state.messages with the initial exchange.
 */
export async function buildGreeting(
  firstName: string,
  messages: unknown[]
): Promise<string> {
  const model = getModel();
  const chat = model.startChat({ history: [] });

  const result = await chat.sendMessage(
    `[The patient ${firstName} has just answered the phone. Greet them warmly and introduce yourself in one sentence.]`
  );

  const text =
    result.response.text() ??
    `Hi ${firstName}, this is Nova calling from Nova Dentistry — how are you today?`;

  // Seed the messages array with this opening exchange
  const history = await chat.getHistory();
  history.forEach((c) => (messages as Content[]).push(c));

  return text;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function applyLeadUpdate(state: CallState, args: UpdateLeadInfoArgs): void {
  const q = state.qualification;
  if (args.chief_complaint) q.chiefComplaint = args.chief_complaint;
  if (args.pain_level) {
    const n = parseInt(args.pain_level, 10);
    if (!isNaN(n)) q.painLevel = Math.min(10, Math.max(0, n));
  }
  if (args.insurance) q.insurance = args.insurance;
  if (args.preferred_slot) q.preferredSlot = args.preferred_slot;
  if (args.urgency) q.urgency = args.urgency;
}
