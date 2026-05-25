/**
 * Simulates a full AI conversation without Twilio or ElevenLabs.
 * Requires only OPENAI_API_KEY in .env.
 *
 * Run:  npx ts-node test-conversation.ts
 * Run (escalation demo):  npx ts-node test-conversation.ts --escalate
 */
import dotenv from "dotenv";
dotenv.config();

import { processTurn, buildGreeting } from "./src/ai/conversation";
import { CallState, LeadQualification } from "./src/types";

const SCENARIOS: Record<string, string[]> = {
  // Happy path — collects all four fields and books
  normal: [
    "Yeah sure, go ahead.",
    "My back molar has been aching for a few days.",
    "I'd say about a 6 out of 10.",
    "I have Sun Life dental.",
    "Next Monday at 3:30 PM would work.",
    "Yes that all sounds right.",
  ],

  // Emergency — should trigger escalation before completing booking
  escalate: [
    "Sure.",
    "My jaw is really swollen and I've had a fever since yesterday.",
    "The pain is maybe a 9 out of 10.",
  ],
};

async function run() {
  const useEscalation = process.argv.includes("--escalate");
  const scenarioKey = useEscalation ? "escalate" : "normal";
  const script = SCENARIOS[scenarioKey];

  console.log(`\n${"─".repeat(60)}`);
  console.log(`  Scenario: ${scenarioKey.toUpperCase()}`);
  console.log(`${"─".repeat(60)}\n`);

  const qualification: LeadQualification = {
    contactId: "CNT_TEST",
    callSid: "CA_simulated",
    urgency: "routine",
    escalated: false,
    transcript: [],
    startedAt: new Date(),
  };

  const state: CallState = {
    contactId: "CNT_TEST",
    contact: { id: "CNT_TEST", firstName: "Sarah", phone: "+14165550001" },
    qualification,
    audioBuffer: [],
    messages: [],
  };

  const greeting = await buildGreeting("Sarah", state.messages);
  console.log(`NOVA : ${greeting}\n`);

  for (const line of script) {
    console.log(`SARAH: ${line}`);

    const result = await processTurn(state, line);

    if (result.type === "speak") {
      console.log(`NOVA : ${result.text}\n`);
    } else if (result.type === "escalate") {
      console.log(`\n⚠️  ESCALATED TO HUMAN`);
      console.log(`   Reason: ${result.reason}\n`);
      break;
    } else if (result.type === "end") {
      console.log(`\n✅  CALL ENDED`);
      console.log(`   Summary: ${result.summary}\n`);
      break;
    }
  }

  // Print what was captured
  const { chiefComplaint, painLevel, insurance, preferredSlot, urgency, escalated } =
    state.qualification;

  console.log("─".repeat(60));
  console.log("  Structured data captured:");
  console.log("─".repeat(60));
  console.log(
    JSON.stringify(
      { chiefComplaint, painLevel, insurance, preferredSlot, urgency, escalated },
      null,
      2
    )
  );
  console.log();
}

run().catch((err) => {
  console.error("\n❌ Error:", err.message);
  if (err.message?.includes("OPENAI_API_KEY")) {
    console.error("   → Add OPENAI_API_KEY=sk-... to your .env file\n");
  }
  process.exit(1);
});
