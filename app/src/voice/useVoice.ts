import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import * as Speech from 'expo-speech';

export interface VoiceController {
  listening: boolean;
  /** Live text while the user speaks */
  transcript: string;
  error: string | null;
  supported: boolean;
  start: (opts?: { lang?: string }) => Promise<void>;
  stop: () => void;
  reset: () => void;
}

const SILENCE_MS = 2000;

/**
 * Wraps on-device speech recognition.
 *
 * The device is preferred over uploading audio: it is free, instant, and keeps
 * the microphone stream local. The 2-second silence rule is what makes "tap to
 * talk" feel natural without a second tap.
 */
export function useVoice(): VoiceController {
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const supported = Platform.OS !== 'web';

  const silenceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finalText = useRef('');

  const clearSilence = useCallback(() => {
    if (silenceTimer.current) {
      clearTimeout(silenceTimer.current);
      silenceTimer.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    clearSilence();
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      /* already stopped */
    }
    setListening(false);
  }, [clearSilence]);

  const start = useCallback(
    async (opts?: { lang?: string }) => {
      setError(null);
      setTranscript('');
      finalText.current = '';

      if (!supported) {
        setError('Voice needs the mobile app — type instead on web.');
        return;
      }

      try {
        const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
        if (!perm.granted) {
          setError('Microphone access is off. Enable it in Settings, or type instead.');
          return;
        }
        ExpoSpeechRecognitionModule.start({
          lang: opts?.lang ?? 'en-US',
          interimResults: true,
          continuous: true,
          requiresOnDeviceRecognition: false,
          addsPunctuation: true,
        });
        setListening(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not start listening');
        setListening(false);
      }
    },
    [supported],
  );

  useEffect(() => {
    if (!supported) return;

    const subs = [
      ExpoSpeechRecognitionModule.addListener('result', (event) => {
        const text = event.results?.[0]?.transcript ?? '';
        if (event.isFinal) {
          finalText.current = `${finalText.current} ${text}`.trim();
          setTranscript(finalText.current);
        } else {
          setTranscript(`${finalText.current} ${text}`.trim());
        }
        // Every chunk of speech restarts the silence window.
        clearSilence();
        silenceTimer.current = setTimeout(() => {
          try {
            ExpoSpeechRecognitionModule.stop();
          } catch {
            /* noop */
          }
          setListening(false);
        }, SILENCE_MS);
      }),
      ExpoSpeechRecognitionModule.addListener('end', () => {
        clearSilence();
        setListening(false);
      }),
      ExpoSpeechRecognitionModule.addListener('error', (event) => {
        clearSilence();
        setListening(false);
        const code = (event as { error?: string }).error;
        setError(code === 'no-speech' ? 'I did not catch that — try again.' : (code ?? 'Speech recognition failed'));
      }),
    ];

    return () => {
      for (const sub of subs) sub.remove();
      clearSilence();
    };
  }, [clearSilence, supported]);

  const reset = useCallback(() => {
    setTranscript('');
    setError(null);
    finalText.current = '';
  }, []);

  return { listening, transcript, error, supported, start, stop, reset };
}

let speechEnabled = true;

export function setSpeechEnabled(enabled: boolean): void {
  speechEnabled = enabled;
}

/** Kit speaking back. Fails silently on a device with no TTS voice installed. */
export function speak(text: string): void {
  if (!speechEnabled || !text) return;
  try {
    Speech.stop();
    Speech.speak(text, { rate: 1.0, pitch: 1.0 });
  } catch {
    /* TTS is a nicety, never a failure path */
  }
}

export function stopSpeaking(): void {
  Speech.stop().catch(() => undefined);
}
