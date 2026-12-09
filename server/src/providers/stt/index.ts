import { env } from '../../env.js';

export interface TranscriptionResult {
  text: string;
  language: string | null;
  durationSeconds: number | null;
}

/**
 * Speech-to-text is swappable for the same reason the LLM is: on-device
 * recognition needs no server, while Whisper handles noisy rooms better.
 * The app may skip this endpoint entirely and send text.
 */
export interface STTProvider {
  readonly id: string;
  transcribe(audio: Buffer, opts: { filename: string; language?: string }): Promise<TranscriptionResult>;
}

export class WhisperProvider implements STTProvider {
  readonly id = 'whisper';

  async transcribe(audio: Buffer, opts: { filename: string; language?: string }): Promise<TranscriptionResult> {
    if (!env.STT_API_KEY) throw new Error('STT_API_KEY is not configured');

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/m4a' }), opts.filename);
    form.append('model', env.STT_MODEL);
    if (opts.language) form.append('language', opts.language);

    const res = await fetch(`${env.STT_BASE_URL.replace(/\/$/, '')}/audio/transcriptions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.STT_API_KEY}` },
      body: form,
      signal: AbortSignal.timeout(60_000),
    });

    if (!res.ok) throw new Error(`Transcription failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    const json = (await res.json()) as { text?: string; language?: string; duration?: number };
    return { text: json.text ?? '', language: json.language ?? null, durationSeconds: json.duration ?? null };
  }
}

class NullSTT implements STTProvider {
  readonly id = 'none';
  async transcribe(): Promise<TranscriptionResult> {
    throw new Error('Server-side transcription is disabled; use on-device speech recognition');
  }
}

export function createSTTProvider(): STTProvider {
  return env.STT_PROVIDER === 'whisper' ? new WhisperProvider() : new NullSTT();
}

let active: STTProvider | null = null;
export function stt(): STTProvider {
  active ??= createSTTProvider();
  return active;
}
