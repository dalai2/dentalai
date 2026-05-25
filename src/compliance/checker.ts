import { GHLContact } from "../types";

// ─── DNC / DND ────────────────────────────────────────────────────────────────

/**
 * Returns true when we are BLOCKED from calling this contact.
 * Sources checked (in priority order):
 *   1. GHL contact-level DND flag
 *   2. Contact tags (dnc, do-not-call, opted-out)
 *   3. In-memory DNC set (can be seeded from a national registry export)
 */
export function isDncBlocked(contact: GHLContact): boolean {
  // 1. GHL built-in DND flag for voice channel
  if (contact.dndSettings?.Call?.status === "active") return true;

  // 2. Tag-based opt-out
  const dncTags = new Set(["dnc", "do-not-call", "opted-out", "dnd"]);
  if (contact.tags?.some((t) => dncTags.has(t.toLowerCase()))) return true;

  // 3. Internal DNC registry (replace with real lookup against your DB/list)
  if (internalDncSet.has(normalizePhone(contact.phone))) return true;

  return false;
}

// Stub – seed this from a national DNC list or your own opt-out DB
const internalDncSet = new Set<string>();

export function addToDncList(phone: string): void {
  internalDncSet.add(normalizePhone(phone));
}

function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, "");
}

// ─── Escalation / Red-flag Detection ─────────────────────────────────────────

export interface EscalationResult {
  shouldEscalate: boolean;
  reason?: string;
}

/**
 * Determines whether the AI must immediately hand off to a human.
 * Rules are conservative: when in doubt, escalate.
 */
export function checkEscalation(
  painLevel: number | undefined,
  transcript: string
): EscalationResult {
  // High pain (8–10/10)
  if (painLevel !== undefined && painLevel >= 8) {
    return {
      shouldEscalate: true,
      reason: `High pain level reported: ${painLevel}/10`,
    };
  }

  const lower = transcript.toLowerCase();

  // Swelling + fever combo
  if (lower.includes("swelling") && lower.includes("fever")) {
    return { shouldEscalate: true, reason: "Swelling combined with fever reported" };
  }

  // Trauma / dental injury
  const traumaKeywords = ["knocked out", "knocked-out", "fell", "hit my", "accident", "broke my tooth", "cracked tooth", "bleeding"];
  if (traumaKeywords.some((k) => lower.includes(k))) {
    return { shouldEscalate: true, reason: "Possible dental trauma or injury" };
  }

  // Allergy / anaphylaxis
  const allergyKeywords = ["allergic reaction", "anaphylaxis", "throat closing", "can't breathe"];
  if (allergyKeywords.some((k) => lower.includes(k))) {
    return { shouldEscalate: true, reason: "Possible allergic reaction" };
  }

  // Patient explicitly requests human
  const humanKeywords = ["talk to someone", "speak to a person", "real person", "human", "receptionist"];
  if (humanKeywords.some((k) => lower.includes(k))) {
    return { shouldEscalate: true, reason: "Patient requested human agent" };
  }

  return { shouldEscalate: false };
}

// ─── PHI Minimisation ─────────────────────────────────────────────────────────

/** Fields we are allowed to persist – keep this list deliberately narrow. */
export const ALLOWED_PHI_FIELDS = [
  "chiefComplaint",
  "painLevel",
  "insurance",
  "preferredSlot",
  "urgency",
] as const;

/**
 * Strip any fields from a qualification object that are not in the allow-list.
 * Call this before writing to any external system.
 */
export function sanitizeQualification<T extends Record<string, unknown>>(
  data: T
): Partial<T> {
  const allowed = new Set<string>(ALLOWED_PHI_FIELDS);
  return Object.fromEntries(
    Object.entries(data).filter(([k]) => allowed.has(k))
  ) as Partial<T>;
}
