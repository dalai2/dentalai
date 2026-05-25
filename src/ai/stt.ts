import speech from "@google-cloud/speech";
import { config } from "../config";

const client = new speech.SpeechClient();
// Credentials come from GOOGLE_APPLICATION_CREDENTIALS env var (service account JSON)

/**
 * Transcribe a buffer of raw µ-law 8 kHz audio (as received from Twilio).
 * Google Cloud Speech-to-Text accepts MULAW natively — no WAV conversion needed.
 */
export async function transcribeAudio(mulawBuffer: Buffer): Promise<string> {
  if (mulawBuffer.length < 320) return ""; // too short — likely silence

  const [response] = await client.recognize({
    config: {
      encoding: "MULAW",
      sampleRateHertz: 8000,
      languageCode: config.google.sttLanguage,
      // "phone_call" model is tuned for telephony audio — lower WER on noisy calls
      model: "phone_call",
      useEnhanced: true,
      // Hint common dental terms to improve recognition accuracy
      speechContexts: [
        {
          phrases: [
            "dentist", "dental", "tooth", "teeth", "molar", "crown", "cavity",
            "root canal", "extraction", "insurance", "Sun Life", "Manulife",
            "Great-West Life", "pain", "swelling", "appointment", "Monday",
            "Tuesday", "Wednesday", "Thursday", "Friday",
          ],
          boost: 20,
        },
      ],
    },
    audio: {
      content: mulawBuffer.toString("base64"),
    },
  });

  const transcript = response.results
    ?.map((r) => r.alternatives?.[0]?.transcript ?? "")
    .join(" ")
    .trim();

  return transcript ?? "";
}
