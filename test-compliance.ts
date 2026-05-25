import { isDncBlocked, checkEscalation } from "./src/compliance/checker";

let passed = 0;
let failed = 0;

function check(label: string, condition: boolean) {
  if (condition) {
    console.log(`  ✅  ${label}`);
    passed++;
  } else {
    console.error(`  ❌  ${label}`);
    failed++;
  }
}

// ── DNC / DND checks ──────────────────────────────────────────────────────────
console.log("\n── DNC / DND ──");

check(
  "Blocked: contact has 'dnc' tag",
  isDncBlocked({ id: "1", firstName: "A", phone: "+1", tags: ["dnc"] })
);
check(
  "Blocked: contact has 'do-not-call' tag",
  isDncBlocked({ id: "2", firstName: "B", phone: "+1", tags: ["do-not-call"] })
);
check(
  "Blocked: GHL DND flag is active",
  isDncBlocked({ id: "3", firstName: "C", phone: "+1", dndSettings: { Call: { status: "active" } } })
);
check(
  "Allowed: clean contact with no tags or flags",
  !isDncBlocked({ id: "4", firstName: "D", phone: "+1" })
);
check(
  "Allowed: GHL DND flag is inactive",
  !isDncBlocked({ id: "5", firstName: "E", phone: "+1", dndSettings: { Call: { status: "inactive" } } })
);

// ── Escalation checks ─────────────────────────────────────────────────────────
console.log("\n── Escalation ──");

check(
  "Escalate: pain level 8",
  checkEscalation(8, "").shouldEscalate
);
check(
  "Escalate: pain level 10",
  checkEscalation(10, "").shouldEscalate
);
check(
  "Escalate: swelling + fever in transcript",
  checkEscalation(3, "I have swelling and fever").shouldEscalate
);
check(
  "Escalate: trauma keyword 'knocked out'",
  checkEscalation(4, "my tooth got knocked out").shouldEscalate
);
check(
  "Escalate: patient requests human",
  checkEscalation(2, "can I talk to a real person please").shouldEscalate
);
check(
  "No escalation: mild pain, no red flags",
  !checkEscalation(4, "my tooth aches a bit").shouldEscalate
);
check(
  "No escalation: pain level 7",
  !checkEscalation(7, "it hurts quite a bit").shouldEscalate
);

// ── Summary ───────────────────────────────────────────────────────────────────
console.log(`\n${passed + failed} checks — ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
