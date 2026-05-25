import express from "express";
import { createServer } from "http";
import { WebSocketServer } from "ws";
import { config } from "./config";
import { ghlWebhookRouter } from "./webhooks/ghl";
import { createCallStreamHandler } from "./calls/stream";

const app = express();

// Raw body needed for signature verification before JSON parsing
app.use(
  express.json({
    verify: (req: express.Request & { rawBody?: Buffer }, _res, buf) => {
      req.rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: false }));

// ─── Routes ───────────────────────────────────────────────────────────────────

app.use("/webhooks/ghl", ghlWebhookRouter);

// Twilio call status callbacks (no-op logging for now)
app.post("/calls/status", (req, res) => {
  console.log("[status]", req.body?.CallStatus, req.body?.CallSid);
  res.sendStatus(204);
});

// Answering machine detection callback
app.post("/calls/amd", (req, res) => {
  const { AnsweredBy, CallSid } = req.body ?? {};
  console.log(`[amd] Call ${CallSid} answered by: ${AnsweredBy}`);
  // If voicemail detected, hang up rather than leaving a message
  if (AnsweredBy === "machine_end_beep" || AnsweredBy === "machine_start") {
    // TODO: client.calls(CallSid).update({ status: "completed" })
    console.log(`[amd] Voicemail detected for ${CallSid} — hanging up`);
  }
  res.sendStatus(204);
});

app.get("/health", (_req, res) => res.json({ ok: true }));

// ─── WebSocket (Twilio Media Stream) ─────────────────────────────────────────

const server = createServer(app);
const wss = new WebSocketServer({ server, path: "/calls/stream" });
wss.on("connection", createCallStreamHandler);

// ─── Start ────────────────────────────────────────────────────────────────────

server.listen(config.port, () => {
  console.log(`[server] Listening on port ${config.port}`);
  console.log(`[server] Webhook endpoint: ${config.baseUrl}/webhooks/ghl`);
  console.log(`[server] Stream endpoint : wss://${new URL(config.baseUrl).host}/calls/stream`);
});
