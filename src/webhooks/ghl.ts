import { Router, Request, Response } from "express";
import crypto from "crypto";
import { GHLWebhookPayload } from "../types";
import { isDncBlocked } from "../compliance/checker";
import { initiateOutboundCall } from "../calls/outbound";

export const ghlWebhookRouter = Router();

/**
 * POST /webhooks/ghl
 *
 * GoHighLevel sends a signed webhook on contact.created (and other events).
 * We validate the signature, check DNC, then fire the outbound call.
 */
ghlWebhookRouter.post("/", async (req: Request, res: Response) => {
  // 1. Verify webhook authenticity
  if (!verifyGhlSignature(req)) {
    console.warn("[webhook] Invalid GHL signature — request rejected");
    res.status(401).json({ error: "Invalid signature" });
    return;
  }

  const payload = req.body as GHLWebhookPayload;

  // 2. Only handle new lead events
  if (payload.event !== "contact.created") {
    res.status(200).json({ ignored: true });
    return;
  }

  const { contact } = payload;

  // 3. Validate we have a phone number
  if (!contact?.phone) {
    console.warn("[webhook] Contact has no phone — skipping", contact?.id);
    res.status(200).json({ skipped: "no phone" });
    return;
  }

  // 4. Compliance: DNC / DND check
  if (isDncBlocked(contact)) {
    console.log(`[webhook] Contact ${contact.id} is DNC — call suppressed`);
    res.status(200).json({ skipped: "dnc" });
    return;
  }

  // 5. Respond to GHL immediately (webhooks expect a fast <5s response)
  res.status(202).json({ accepted: true, contactId: contact.id });

  // 6. Initiate the outbound call asynchronously
  try {
    const callSid = await initiateOutboundCall(contact);
    console.log(`[webhook] Call placed — contactId: ${contact.id}, SID: ${callSid}`);
  } catch (err) {
    console.error(`[webhook] Failed to place call for contact ${contact.id}:`, err);
  }
});

// ─── GHL Signature Verification ───────────────────────────────────────────────

function verifyGhlSignature(req: Request): boolean {
  const isDev = process.env.NODE_ENV !== "production";

  // Always bypass signature check in development
  if (isDev) {
    console.debug("[webhook] Dev mode — skipping signature check");
    return true;
  }

  const secret = process.env.GHL_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[webhook] GHL_WEBHOOK_SECRET not set in production!");
    return false;
  }

  const signature = req.headers["x-ghl-signature"] as string;
  if (!signature) return false;

  const body = JSON.stringify(req.body);
  const expected = crypto
    .createHmac("sha256", secret)
    .update(body)
    .digest("hex");

  // Constant-time comparison to prevent timing attacks
  return crypto.timingSafeEqual(
    Buffer.from(signature, "hex"),
    Buffer.from(expected, "hex")
  );
}
