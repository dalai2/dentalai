# Dental AI Voice Assistant

An outbound AI voice qualification system for dental practices built on
**GoHighLevel → Twilio → Gemini → GHL** pipeline.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                        GoHighLevel (CRM)                            │
│  contact.created webhook ──────────────────────────────────────────►│
└──────────────────────────┬──────────────────────────────────────────┘
                           │ POST /webhooks/ghl
                           ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     Backend (Node.js / Express)                      │
│                                                                      │
│  1. Verify GHL HMAC signature                                        │
│  2. DNC / DND check  ──── blocked? ──► log & drop                   │
│  3. initiateOutboundCall()  ──────────────────────────────────────► │
└──────────────────────────┬──────────────────────────────────────────┘
                           │ Twilio REST API
                           ▼
┌─────────────────────────────────────────────────────────────────────┐
│                       Twilio Voice                                   │
│                                                                      │
│  Calls patient  ──►  <Connect><Stream url="wss://…/calls/stream">   │
└──────────────────────────┬──────────────────────────────────────────┘
                           │ WebSocket (µ-law 8 kHz, bidirectional)
                           ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    AI Pipeline (real-time)                           │
│                                                                      │
│  Audio in  ──►  Whisper STT  ──►  GPT-4o (tool calling)            │
│                                        │                             │
│                               ┌────────┴──────────┐                 │
│                         update_lead_info   escalate_to_human        │
│                               │                   │                 │
│                    ElevenLabs TTS            Twilio Queue           │
│                         │                                            │
│                  Audio out ──► WebSocket ──► patient                 │
└──────────────────────────┬──────────────────────────────────────────┘
                           │ on call end
                           ▼
┌─────────────────────────────────────────────────────────────────────┐
│                    GHL Post-Call Update                              │
│                                                                      │
│  • POST /contacts/{id}/notes  (structured qualification note)        │
│  • PUT  /contacts/{id}        (pipeline stage: qualified/escalated)  │
│  • POST /appointments         (if preferred slot was collected)      │
└─────────────────────────────────────────────────────────────────────┘
```

### Tech Stack

| Layer | Choice | Reason |
|---|---|---|
| Voice | Twilio Programmable Voice + Media Streams | Bidirectional real-time audio over WebSocket |
| STT | Google Cloud Speech-to-Text v2 (`phone_call` model) | Native MULAW support, telephony-optimised, no WAV conversion |
| LLM | Google Gemini 2.0 Flash | Function calling, low latency, cost-effective (~$0.30/M tokens) |
| TTS | Google Cloud Text-to-Speech (`en-US-Journey-F`) | Native MULAW 8 kHz output, natural conversational voice |
| Backend | Node.js + TypeScript + Express | Strong Twilio SDK; single Google Cloud account for all AI |
| CRM | GoHighLevel REST API v2 | Client's existing stack |

---

## Data Flow Detail

1. **GHL webhook** — `contact.created` fires for every new lead.
2. **Signature verification** — HMAC-SHA256 checked before any processing.
3. **DNC check** — GHL DND flag, opt-out tags, and internal DNC set consulted.
4. **Outbound call** — TwiML opens a WebSocket Media Stream back to our server.
5. **Greeting** — Gemini generates a warm, personalised opener from the contact name.
6. **Turn loop** — for each patient utterance:
   - Audio is buffered until 800 ms of silence.
   - Buffer is sent to Google Cloud STT (MULAW natively — no re-encoding needed).
   - Transcript is appended to the Gemini conversation history.
   - Gemini decides: speak, call `update_lead_info`, `escalate_to_human`, or `end_call`.
   - Google Cloud TTS synthesises the reply as µ-law 8 kHz and writes it back to Twilio.
7. **Post-call** — structured data written to GHL (note + pipeline stage + appointment).

---

## Structured Data Captured

```json
{
  "chief_complaint": "aching molar for several days",
  "pain_level": "5",
  "insurance": "Sun Life",
  "preferred_slot": "2025-09-08T15:30:00",
  "urgency": "soon"
}
```

---

## Compliance

### Do Not Call (DNC) / Do Not Disturb (DND)

| Check | Implementation |
|---|---|
| GHL contact-level DND | `contact.dndSettings.Call.status === "active"` checked in `compliance/checker.ts` before any call |
| Opt-out tags | Tags `dnc`, `do-not-call`, `opted-out`, `dnd` block the call |
| Runtime opt-out | If patient says "remove me from your list" mid-call, AI ends the call and tags the contact `dnc` in GHL immediately |
| National DNC | `internalDncSet` in `checker.ts` can be seeded from a national registry export on a nightly cron |

### Protected Health Information (PHI)

| Principle | Implementation |
|---|---|
| **Minimal collection** | Only 4 fields are ever persisted: `chief_complaint`, `pain_level`, `insurance`, `preferred_slot`. `sanitizeQualification()` strips anything else before writing to GHL. |
| **No raw audio storage** | Twilio audio is streamed in memory only; never written to disk or object storage. |
| **Transcript minimisation** | Transcript is used only to write the structured note to GHL, then discarded from memory. |
| **Encryption in transit** | All endpoints are HTTPS/WSS. Twilio enforces TLS on its side. |
| **Encryption at rest** | GHL encrypts stored contact data. If you add a Postgres call-log table, use column-level encryption (pgcrypto) for any PHI columns. |
| **No clinical data** | The AI is explicitly prompted: *"You cannot provide clinical advice."* It collects chief complaint and pain scale only — not diagnoses, prescriptions, or treatment history. |
| **HIPAA note** | If the practice is a covered entity, a BAA must be in place with Twilio, OpenAI, ElevenLabs, and GHL before this system handles any PHI. |

### Escalation & Safety

Red-flag conditions trigger immediate transfer to a human (via Twilio Queue):

| Condition | Signal |
|---|---|
| Severe pain | Pain level ≥ 8/10 |
| Infection signs | "swelling" **and** "fever" in the same transcript window |
| Trauma / injury | Keywords: knocked out, fell, hit, accident, bleeding, broken tooth |
| Allergic reaction | Keywords: allergic reaction, anaphylaxis, throat closing, can't breathe |
| Patient preference | "talk to a person", "real person", "receptionist", "human" |

The escalation check runs **twice** — proactively before the LLM turn in `stream.ts`, and again as a GPT-4o tool call — so no single point of failure can miss an emergency.

---

## Prerequisites

| Requirement | Version | Notes |
|---|---|---|
| Node.js | 18 + | `node -v` to check |
| npm | 9 + | bundled with Node |
| ngrok | any | only needed for end-to-end call testing |

Accounts needed for end-to-end testing:
- [Twilio trial](https://www.twilio.com/try-twilio) — free number + ~$15 credit
- [Google AI Studio](https://ai.google.dev) — free Gemini API key (for LLM)
- [Google Cloud](https://console.cloud.google.com) — free tier covers Speech-to-Text + TTS at low volume

---

## Setup

### 1 — Install dependencies
```bash
cd dental-ai-voice
npm install
npm run typecheck     # should print nothing (zero errors)
```

### 2 — Configure environment variables
```bash
cp .env.example .env
```

Open `.env` and fill in **only these fields** to get started locally.
Leave everything else blank — the server will start without them:

```env
PORT=3000
BASE_URL=http://localhost:3000
NODE_ENV=development         # must be "development" — skips signature check

# Needed only for the AI conversation test (Step 4 below)
GOOGLE_API_KEY=AIza...       # from https://ai.google.dev

# Needed only for full end-to-end call testing (Step 5 below)
GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_NUMBER=+1xxxxxxxxxx
GHL_API_KEY=...
GHL_LOCATION_ID=...
```

> ⚠️ **Do not** copy placeholder `...` values from `.env.example` into `.env`.
> A non-empty `GHL_WEBHOOK_SECRET` will cause all local webhook requests to be
> rejected with `401 Invalid signature`. Leave it blank or commented out in dev.

### 3 — Start the dev server
```bash
npm run dev
```

You should see:
```
[server] Listening on port 3000
[server] Webhook endpoint: http://localhost:3000/webhooks/ghl
[server] Stream endpoint : wss://localhost:3000/calls/stream
```

---

## Testing

The tests are ordered from cheapest (no credentials) to most involved (real call).
Work through them in order.

### Test 1 — TypeScript compilation (no credentials)
```bash
npm run typecheck
```
Expected: no output, exit code 0.

---

### Test 2 — Compliance logic (no credentials)

Create `test-compliance.ts` in the project root:
```typescript
import { isDncBlocked, checkEscalation } from "./src/compliance/checker";

// Should be true (DNC tag)
console.assert(isDncBlocked({ id:"1", firstName:"A", phone:"+1", tags:["dnc"] }), "dnc tag");
// Should be true (GHL DND flag)
console.assert(isDncBlocked({ id:"2", firstName:"B", phone:"+1", dndSettings:{ Call:{ status:"active" } } }), "dnd flag");
// Should be false (clean contact)
console.assert(!isDncBlocked({ id:"3", firstName:"C", phone:"+1" }), "clean contact");

// Should escalate — pain 9/10
console.assert(checkEscalation(9, "").shouldEscalate, "pain 9");
// Should escalate — swelling + fever keywords
console.assert(checkEscalation(3, "I have swelling and fever").shouldEscalate, "swelling+fever");
// Should NOT escalate — mild pain
console.assert(!checkEscalation(4, "my tooth aches").shouldEscalate, "mild pain");

console.log("All compliance checks passed ✓");
```
```bash
npx ts-node test-compliance.ts
# Expected: All compliance checks passed ✓
```

---

### Test 3 — Webhook endpoint (no credentials)

With `npm run dev` running in another terminal:

**DNC suppression** — should be blocked silently:
```bash
curl -X POST http://localhost:3000/webhooks/ghl \
  -H "Content-Type: application/json" \
  -d '{"event":"contact.created","contact":{"id":"CNT_002","firstName":"Mike","phone":"+14165550002","tags":["dnc"]}}'
# Expected response: {"skipped":"dnc"}
# Expected server log: [webhook] Contact CNT_002 is DNC — call suppressed
```

**Normal lead** — accepted (Twilio will error with fake creds, that's fine):
```bash
curl -X POST http://localhost:3000/webhooks/ghl \
  -H "Content-Type: application/json" \
  -d '{"event":"contact.created","contact":{"id":"CNT_001","firstName":"Sarah","phone":"+14165550001"}}'
# Expected response: {"accepted":true,"contactId":"CNT_001"}
```

**Ignored event** — non-lead events should be dropped:
```bash
curl -X POST http://localhost:3000/webhooks/ghl \
  -H "Content-Type: application/json" \
  -d '{"event":"contact.updated","contact":{"id":"CNT_003","firstName":"Jane","phone":"+14165550003"}}'
# Expected response: {"ignored":true}
```

---

### Test 4 — AI conversation (needs `OPENAI_API_KEY`)

Create `test-conversation.ts` in the project root:
```typescript
import dotenv from "dotenv";
dotenv.config();
import { processTurn, buildGreeting } from "./src/ai/conversation";
import { CallState, LeadQualification } from "./src/types";

async function run() {
  const qualification: LeadQualification = {
    contactId: "CNT_001", callSid: "CA_test",
    urgency: "routine", escalated: false,
    transcript: [], startedAt: new Date(),
  };
  const state: CallState = {
    contactId: "CNT_001",
    contact: { id: "CNT_001", firstName: "Sarah", phone: "+14165550001" },
    qualification, audioBuffer: [], messages: [],
  };

  console.log("\nNOVA:", await buildGreeting("Sarah", state.messages));

  const script = [
    "Yeah sure, go ahead.",
    "My back molar has been aching for a few days.",
    "I'd say a 6 out of 10.",
    "I have Sun Life dental.",
    "Next Monday at 3:30 PM.",
    "Yes that all sounds right.",
  ];

  for (const line of script) {
    console.log("\nSARAH:", line);
    const result = await processTurn(state, line);
    if (result.type === "speak")    console.log("NOVA:", result.text);
    if (result.type === "escalate") { console.log("⚠️  ESCALATED:", result.reason); break; }
    if (result.type === "end")      { console.log("✅  CALL ENDED:", result.summary); break; }
  }

  console.log("\n── Structured data captured ──");
  const { chiefComplaint, painLevel, insurance, preferredSlot, urgency } = state.qualification;
  console.log(JSON.stringify({ chiefComplaint, painLevel, insurance, preferredSlot, urgency }, null, 2));
}

run().catch(console.error);
```
```bash
npx ts-node test-conversation.ts
```
Expected: a full back-and-forth dialogue ending with `✅ CALL ENDED` and a JSON
block containing all four collected fields.

---

### Test 5 — End-to-end real call (needs all credentials + ngrok)

1. Fill in all remaining `.env` fields (Twilio, ElevenLabs, GHL).
2. Expose your local port:
   ```bash
   npx ngrok http 3000
   ```
3. Copy the `https://xxxx.ngrok-free.app` URL and set it in `.env`:
   ```
   BASE_URL=https://xxxx.ngrok-free.app
   ```
4. Restart the server (`npm run dev`).
5. Trigger a call to your own mobile number:
   ```bash
   curl -X POST http://localhost:3000/webhooks/ghl \
     -H "Content-Type: application/json" \
     -d '{"event":"contact.created","contact":{"id":"CNT_E2E","firstName":"Sarah","phone":"+1YOUR_MOBILE"}}'
   ```
6. Answer your phone — Nova will greet you and walk through the qualification script.
7. After the call ends, check the server logs for the GHL post-call update.

---

## Project Structure

```
src/
├── index.ts                 # Express server + WebSocket bootstrap
├── config.ts                # Centralised env-var access
├── types.ts                 # Shared TypeScript interfaces
├── webhooks/
│   └── ghl.ts               # GHL webhook receiver + signature verification
├── calls/
│   ├── outbound.ts          # Twilio outbound call + transfer + hang-up
│   └── stream.ts            # WebSocket handler for Twilio Media Stream
├── ai/
│   ├── stt.ts               # Whisper transcription (µ-law → WAV → text)
│   ├── conversation.ts      # GPT-4o dialogue manager + tool definitions
│   └── tts.ts               # ElevenLabs synthesis → µ-law for Twilio
├── ghl/
│   └── client.ts            # GHL REST API (notes, stages, appointments)
└── compliance/
    └── checker.ts           # DNC/DND, escalation rules, PHI sanitisation
docs/
└── conversation-examples.md # Annotated sample transcripts
```

---

## Design Decisions

**Why Twilio Media Streams instead of `<Record>` + callback?**
Media Streams give us a bidirectional real-time WebSocket, enabling sub-second
turn latency. The `<Record>` approach would add a full round-trip per utterance
(record → transcribe → generate → play back), adding 3–5 s per turn.

**Why Google Cloud STT with silence detection rather than streaming STT?**
Google's `phone_call` model with `useEnhanced: true` is tuned for low-quality
telephony audio and accepts MULAW natively — no WAV re-encoding step needed.
The 800 ms silence threshold keeps latency acceptable while capturing full utterances.

**Why Gemini function calling instead of free-form JSON extraction?**
Function calling guarantees a typed, validated schema on every turn. Gemini can
call `update_lead_info` incrementally (field by field as information surfaces)
rather than waiting until the end, which reduces data loss if the call drops.

**Why a single Google Cloud account for all three AI layers?**
Speech-to-Text, Gemini, and TTS share one set of credentials and one billing account.
This simplifies operations and keeps costs visible in one place. It also means
the entire AI pipeline can be replaced with a different provider by swapping only
`stt.ts`, `conversation.ts`, and `tts.ts` — the rest of the codebase is unchanged.

**Why not Gemini Live (multimodal audio)?**
Gemini Live handles STT + LLM + TTS in a single WebSocket session and would further
reduce latency. It is the natural next step, but its function-calling support is
still maturing. The current three-layer design allows us to swap in Gemini Live as
a drop-in replacement for `stream.ts` when it reaches GA stability.
