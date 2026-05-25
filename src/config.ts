import dotenv from "dotenv";
dotenv.config();

function required(key: string): string {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required env var: ${key}`);
  return val;
}

export const config = {
  port: parseInt(process.env.PORT ?? "3000", 10),
  baseUrl: process.env.BASE_URL ?? "http://localhost:3000",

  // Required only when placing real calls
  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID ?? "",
    authToken:  process.env.TWILIO_AUTH_TOKEN  ?? "",
    number:     process.env.TWILIO_NUMBER      ?? "",
  },

  google: {
    // Required for AI conversation test and live calls
    apiKey:      required("GOOGLE_API_KEY"),
    llmModel:    "gemini-2.0-flash",
    // Speech-to-Text + TTS use GOOGLE_APPLICATION_CREDENTIALS (service account JSON)
    sttLanguage: process.env.GOOGLE_STT_LANGUAGE ?? "en-US",
    ttsVoice:    process.env.GOOGLE_TTS_VOICE    ?? "en-US-Journey-F",
  },

  // Required only for post-call CRM write-back — not needed for local testing
  ghl: {
    apiKey:       process.env.GHL_API_KEY       ?? "",
    locationId:   process.env.GHL_LOCATION_ID   ?? "",
    apiBase:      "https://services.leadconnectorhq.com",
    stageQualified: process.env.GHL_STAGE_QUALIFIED ?? "",
    stageEscalated: process.env.GHL_STAGE_ESCALATED ?? "",
  },

  // Minimum silence (ms) before we flush the audio buffer to Google STT
  silenceThresholdMs: 800,
} as const;
