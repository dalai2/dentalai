import textToSpeech from "@google-cloud/text-to-speech";
import { config } from "../config";

const client = new textToSpeech.TextToSpeechClient();
// Credentials come from GOOGLE_APPLICATION_CREDENTIALS env var (service account JSON)

/**
 * Convert text to speech via Google Cloud TTS.
 * Returns raw µ-law 8 kHz audio — the exact format Twilio Media Streams expect.
 * No re-encoding step needed.
 *
 * Recommended voices:
 *   en-US-Journey-F  — warm, conversational female (default)
 *   en-US-Journey-D  — warm, conversational male
 *   en-US-Neural2-C  — natural female (lower cost)
 */
export async function synthesizeSpeech(text: string): Promise<Buffer> {
  const [response] = await client.synthesizeSpeech({
    input: { text },
    voice: {
      languageCode: "en-US",
      name: config.google.ttsVoice,
    },
    audioConfig: {
      // MULAW at 8000 Hz matches Twilio's stream format exactly
      audioEncoding: "MULAW",
      sampleRateHertz: 8000,
      // Slightly slower speaking rate helps on phone calls
      speakingRate: 0.95,
    },
  });

  return Buffer.from(response.audioContent as Uint8Array);
}

/**
 * Encode a µ-law audio buffer as base64 for injection into a Twilio
 * Media Stream WebSocket frame.
 */
export function encodeForTwilio(mulawBuffer: Buffer): string {
  return mulawBuffer.toString("base64");
}
