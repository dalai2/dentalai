// ─── Domain Types ─────────────────────────────────────────────────────────────

export interface GHLContact {
  id: string;
  firstName: string;
  lastName?: string;
  phone: string;
  email?: string;
  tags?: string[];
  customFields?: Record<string, unknown>;
  dndSettings?: { Call?: { status: "active" | "inactive" } };
}

export interface GHLWebhookPayload {
  event: string;
  contact: GHLContact;
}

// ─── Lead Qualification ────────────────────────────────────────────────────────

export type Urgency = "routine" | "soon" | "urgent" | "emergency";

export interface LeadQualification {
  contactId: string;
  callSid: string;
  chiefComplaint?: string;
  painLevel?: number;        // 0–10
  insurance?: string;
  preferredSlot?: string;    // ISO-8601 datetime
  urgency: Urgency;
  escalated: boolean;
  escalationReason?: string;
  conversationSummary?: string;
  transcript: TranscriptEntry[];
  startedAt: Date;
  endedAt?: Date;
}

export interface TranscriptEntry {
  role: "assistant" | "patient";
  text: string;
  timestamp: Date;
}

// ─── Live Call State ───────────────────────────────────────────────────────────

export interface CallState {
  contactId: string;
  contact: GHLContact;
  qualification: LeadQualification;
  /** Raw mulaw audio chunks awaiting STT */
  audioBuffer: Buffer[];
  silenceTimer?: ReturnType<typeof setTimeout>;
  /** Conversation history — stored as Gemini Content[] internally */
  messages: unknown[];
  streamSid?: string;
}

// ─── LLM Tool Calls ────────────────────────────────────────────────────────────

export interface UpdateLeadInfoArgs {
  chief_complaint?: string;
  pain_level?: string;
  insurance?: string;
  preferred_slot?: string;
  urgency?: Urgency;
}

export interface EscalateArgs {
  reason: string;
}

export interface EndCallArgs {
  summary: string;
}
