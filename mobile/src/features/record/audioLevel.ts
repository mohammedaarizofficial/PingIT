import {
  RecordingPresets,
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { useEffect, useRef, useState } from 'react';

/**
 * MICROPHONE LEVEL METERING ONLY.
 *
 * PRIVACY: the recorder is used solely to read the input level while the user holds the mic.
 * - No audio is played, uploaded, transcribed or analysed. The transcript elsewhere is SIMULATED
 *   (no speech recognition is installed).
 * - Nothing is logged: no levels, no audio data, no file paths. Do not add logging here.
 * - expo-audio has to write the recording to a file. It is a single fixed file in the app's
 *   private cache directory (`level-meter`), overwritten by the next metering session, never
 *   read, never shared and never uploaded. expo-audio has no delete call, and removing the file
 *   would need expo-file-system, which is not an approved dependency.
 * - Metering never starts without microphone permission, and stops when `active` turns false or
 *   the component unmounts.
 */

/**
 * Speech detection, in dB (iOS and Android metering: about -160 for digital silence, 0 for full scale).
 *
 * A fixed threshold fails in a normal room: background noise sits above it, so the bars never
 * rest. Instead the quiet background (the noise floor) is tracked while recording, and only
 * readings clearly above it count as speech:
 *
 *   threshold = max(SILENCE_THRESHOLD_DB, floorDb + FLOOR_MARGIN_DB)
 *   level     = sqrt(clamp((db - threshold) / SPEECH_RANGE_DB, 0, 1))   (exactly 0 at or below threshold)
 *
 * The square root lifts quiet and normal speech so it reaches most of the bar height.
 *
 * The floor follows the quietest recent readings down quickly. It adapts up quickly to readings
 * within the margin (the room got louder) and only creeps up slowly on speech-like readings, so
 * a few seconds of speaking do not raise it. Readings at or below NO_DATA_DB (the recorder has
 * not produced audio yet) are ignored by the floor.
 */
/** Absolute lower bound for the speech threshold (also the threshold in a very quiet room). */
export const SILENCE_THRESHOLD_DB = -50;
/** How far above the noise floor a reading must be to count as speech. */
export const FLOOR_MARGIN_DB = 10;
/** dB above the threshold that map to full level (normal speech reaches it). */
export const SPEECH_RANGE_DB = 20;
const NO_DATA_DB = -120;
const FLOOR_FALL = 0.3; // follow quieter readings down
const FLOOR_ADAPT = 0.1; // follow background-like readings up
const FLOOR_CREEP = 0.01; // speech-like readings raise it only slowly
export const POLL_MS = 80;

const ATTACK = 0.6; // fast rise
const RELEASE = 0.35; // quick fall, but not instant, so short pauses between words do not flicker
const REST_EPSILON = 0.1; // below this the released level snaps to exactly 0 (bars hidden)

/** Maps a metering value in dB to 0..1 given the current noise floor (default: none known). */
export function dbToLevel(db: number | null | undefined, floorDb: number = Number.NEGATIVE_INFINITY): number {
  if (typeof db !== 'number' || !Number.isFinite(db)) return 0;
  const threshold = Math.max(SILENCE_THRESHOLD_DB, floorDb + FLOOR_MARGIN_DB);
  if (db <= threshold) return 0;
  return Math.sqrt(Math.min(1, (db - threshold) / SPEECH_RANGE_DB));
}

/** Tracks the quiet background level. Feed it every reading; it returns the current floor in dB. */
export function createNoiseFloor(): (db: number | null | undefined) => number {
  let floor = Number.NEGATIVE_INFINITY;
  return (db) => {
    if (typeof db !== 'number' || !Number.isFinite(db) || db <= NO_DATA_DB) return floor;
    if (floor === Number.NEGATIVE_INFINITY) floor = db;
    else if (db < floor) floor += (db - floor) * FLOOR_FALL;
    else floor += (db - floor) * (db <= floor + FLOOR_MARGIN_DB ? FLOOR_ADAPT : FLOOR_CREEP);
    return floor;
  };
}

/** Attack/release smoothing. Settles exactly on 0 once the input is silent. */
export function createSmoother(): (target: number) => number {
  let current = 0;
  return (target) => {
    current += (target - current) * (target > current ? ATTACK : RELEASE);
    if (target === 0 && current < REST_EPSILON) current = 0;
    return current;
  };
}

/** dB reading in, smoothed 0..1 speech level out. One instance per recording session. */
export function createLevelMeter(): (db: number | null | undefined) => number {
  const floor = createNoiseFloor();
  const smooth = createSmoother();
  return (db) => smooth(dbToLevel(db, floor(db)));
}

/** Asks for microphone permission (the system prompt appears only the first time). */
export async function requestMicrophonePermission(): Promise<boolean> {
  try {
    const current = await getRecordingPermissionsAsync();
    if (current.granted) return true;
    const result = await requestRecordingPermissionsAsync();
    return result.granted;
  } catch {
    return false;
  }
}

export type AudioLevelError = 'denied' | 'unavailable';

/**
 * Measures the microphone level while `active`. Returns a smoothed 0..1 level (0 when inactive
 * or silent) and an error state. Call `requestMicrophonePermission()` first; without permission
 * this reports `denied` and records nothing.
 */
export function useAudioLevel(
  active: boolean,
  onError?: (error: AudioLevelError) => void,
): { level: number; error: AudioLevelError | null } {
  const recorder = useAudioRecorder({
    ...RecordingPresets.LOW_QUALITY,
    isMeteringEnabled: true,
    directory: 'cache',
    fileName: 'level-meter',
  });
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<AudioLevelError | null>(null);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  });

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let started = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    const meter = createLevelMeter();

    (async () => {
      try {
        const permission = await getRecordingPermissionsAsync();
        if (!permission.granted) {
          if (!cancelled) {
            setError('denied');
            onErrorRef.current?.('denied');
          }
          return;
        }
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await recorder.prepareToRecordAsync();
        if (cancelled) return;
        recorder.record();
        started = true;
        timer = setInterval(() => {
          setLevel(meter(recorder.getStatus().metering));
        }, POLL_MS);
      } catch {
        if (!cancelled) {
          setError('unavailable');
          onErrorRef.current?.('unavailable');
        }
      }
    })();

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      setLevel(0);
      setError(null);
      void (async () => {
        try {
          if (started || recorder.isRecording) await recorder.stop();
        } catch {
          // Nothing to release.
        }
        try {
          await setAudioModeAsync({ allowsRecording: false });
        } catch {
          // Best effort.
        }
      })();
    };
  }, [active, recorder]);

  return { level: active ? level : 0, error: active ? error : null };
}
