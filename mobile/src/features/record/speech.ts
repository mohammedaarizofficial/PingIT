import { ExpoSpeechRecognitionModule, type ExpoSpeechRecognitionErrorCode, type ExpoSpeechRecognitionOptions } from 'expo-speech-recognition';

/**
 * On-device speech recognition for the Record screen (expo-speech-recognition, installed API).
 *
 * - Recognition is on-device only: `requiresOnDeviceRecognition` is true, so the recognizer never falls back to
 *   the network. If on-device recognition is unavailable, the start fails with `not-allowed` and the user is told.
 * - Only the microphone permission is requested. On-device recognition does not need speech-recognition
 *   authorization (the package's README and permission types agree).
 * - Nothing here logs transcripts, event payloads or errors.
 */

export const SPEECH_LOCALE = 'en-US';

/** How long to wait for the recognizer's `end` event after `stop()` or `abort()` before settling by ourselves. */
export const SPEECH_END_TIMEOUT_MS = 8000;

/** One utterance per hold: interim results for display, a single final result when recognition ends. */
export const SPEECH_OPTIONS: ExpoSpeechRecognitionOptions = {
  lang: SPEECH_LOCALE,
  interimResults: true,
  continuous: false,
  maxAlternatives: 1,
  requiresOnDeviceRecognition: true,
  volumeChangeEventOptions: { enabled: true, intervalMillis: 100 },
};

/** Why a recording attempt did not produce a transcript. Each maps to a fixed message; none carries user content. */
export type MicError =
  | 'denied'
  | 'unavailable'
  | 'speechUnavailable'
  | 'busy'
  | 'interrupted'
  | 'noSpeech'
  | 'failed';

/** Maps a recognizer error code to a failure. `aborted` is our own cancellation, so it is not a failure. */
export function failureFor(code: ExpoSpeechRecognitionErrorCode): MicError | null {
  switch (code) {
    case 'aborted':
      return null;
    case 'not-allowed':
    case 'network':
    case 'service-not-allowed':
    case 'language-not-supported':
      return 'speechUnavailable';
    case 'busy':
    case 'too-many-requests':
      return 'busy';
    case 'interrupted':
      return 'interrupted';
    case 'no-speech':
    case 'speech-timeout':
      return 'noSpeech';
    default:
      return 'failed';
  }
}

const MIC_ERROR_KEYS = {
  denied: 'record.voice.micDenied',
  unavailable: 'record.voice.micUnavailable',
  speechUnavailable: 'record.voice.speech.unavailable',
  busy: 'record.voice.speech.busy',
  interrupted: 'record.voice.speech.interrupted',
  noSpeech: 'record.voice.speech.noSpeech',
  failed: 'record.voice.speech.failed',
} as const;

/** The message key for a failure. */
export function micErrorKey(error: MicError) {
  return MIC_ERROR_KEYS[error];
}

/**
 * Converts the recognizer's volume reading to a 0..1 level for the wave. The package documents the range as
 * -2 to 10 and calls anything below 0 inaudible.
 */
export function normalizeVolume(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(1, value / 10);
}

/**
 * Asks for the microphone only (on-device recognition needs nothing else). Resolves false on denial or on any
 * error, so the caller shows the denied message and records nothing.
 */
export async function requestMicrophoneForSpeech(): Promise<boolean> {
  try {
    const result = await ExpoSpeechRecognitionModule.requestMicrophonePermissionsAsync();
    return result.granted === true;
  } catch {
    return false;
  }
}
