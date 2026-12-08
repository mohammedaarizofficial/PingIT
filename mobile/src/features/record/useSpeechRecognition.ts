import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  failureFor,
  normalizeVolume,
  SPEECH_END_TIMEOUT_MS,
  SPEECH_OPTIONS,
  type MicError,
} from './speech';

/**
 * One on-device recognition session at a time. The recognizer reports `end` after every session, including
 * after errors, so the final decision is made there:
 * - a final transcript is delivered exactly once, and only when the session ended without an error;
 * - a cancelled session (abort, unmount) is delivered to nobody;
 * - an error, or an end with no final text, is reported as a failure.
 *
 * `stop()` asks the recognizer to finish and produce the final result. `abort()` discards the session.
 * If `end` never arrives, a timer settles the session so the screen cannot wait forever.
 */

export type SpeechHandlers = {
  onFinal: (text: string) => void;
  onFailure: (failure: MicError) => void;
};

type Session = {
  /** True from `start()` until the session is settled. A new session cannot start while this is true. */
  active: boolean;
  /** True when we cancelled it: its end is silent. */
  aborted: boolean;
  /** True once `stop()` has been requested. */
  stopping: boolean;
  /** The last final transcript the recognizer reported. */
  final: string | null;
  /** The first failure the recognizer reported. */
  failure: MicError | null;
};

const idle = (): Session => ({ active: false, aborted: false, stopping: false, final: null, failure: null });

export function useSpeechRecognition(handlers: SpeechHandlers) {
  const [partial, setPartial] = useState('');
  const [level, setLevel] = useState(0);
  const session = useRef<Session>(idle());
  const endTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The latest handlers, read by events that arrive after a render. Updated in an effect, not during render.
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });

  const clearTimer = useCallback(() => {
    if (endTimer.current !== null) {
      clearTimeout(endTimer.current);
      endTimer.current = null;
    }
  }, []);

  /** Settles a session that never reported `end`. Anything it already has is still handed on, once. */
  const settleWithoutEnd = useCallback(() => {
    endTimer.current = null;
    const s = session.current;
    if (!s.active) return;
    const wasAborted = s.aborted;
    const final = s.final?.trim() ?? '';
    session.current = idle();
    setPartial('');
    setLevel(0);
    if (wasAborted) return;
    if (s.failure !== null) latest.current.onFailure(s.failure);
    else if (final !== '') latest.current.onFinal(final);
    else latest.current.onFailure('failed');
  }, []);

  /** Starts a session. False when one is already running, or the recognizer could not be started. */
  const start = useCallback((): boolean => {
    if (session.current.active) return false;
    session.current = { ...idle(), active: true };
    setPartial('');
    setLevel(0);
    try {
      ExpoSpeechRecognitionModule.start(SPEECH_OPTIONS);
      return true;
    } catch {
      session.current = idle();
      return false;
    }
  }, []);

  /** Asks the recognizer to finish. Its final transcript is handed on when `end` arrives. */
  const stop = useCallback(() => {
    const s = session.current;
    if (!s.active || s.stopping || s.aborted) return;
    s.stopping = true;
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      // Settled by the timer below.
    }
    clearTimer();
    endTimer.current = setTimeout(settleWithoutEnd, SPEECH_END_TIMEOUT_MS);
  }, [clearTimer, settleWithoutEnd]);

  /** Cancels the session. Nothing is handed on from it. */
  const abort = useCallback(() => {
    const s = session.current;
    if (!s.active || s.aborted) return;
    s.aborted = true;
    try {
      ExpoSpeechRecognitionModule.abort();
    } catch {
      // The timer below closes the session.
    }
    clearTimer();
    endTimer.current = setTimeout(settleWithoutEnd, SPEECH_END_TIMEOUT_MS);
    setPartial('');
    setLevel(0);
  }, [clearTimer, settleWithoutEnd]);

  useSpeechRecognitionEvent(
    'result',
    useCallback((event) => {
      const s = session.current;
      if (!s.active || s.aborted) return;
      const text = event.results[0]?.transcript ?? '';
      setPartial(text);
      if (event.isFinal && text.trim() !== '') s.final = text;
    }, []),
  );

  useSpeechRecognitionEvent(
    'error',
    useCallback((event) => {
      const s = session.current;
      if (!s.active || s.aborted) return;
      const failure = failureFor(event.error);
      if (failure !== null && s.failure === null) s.failure = failure;
    }, []),
  );

  useSpeechRecognitionEvent(
    'volumechange',
    useCallback((event) => {
      if (!session.current.active || session.current.aborted) return;
      setLevel(normalizeVolume(event.value));
    }, []),
  );

  useSpeechRecognitionEvent(
    'end',
    useCallback(() => {
      const s = session.current;
      clearTimer();
      if (!s.active) return;
      const { aborted, failure, final } = s;
      const text = final?.trim() ?? '';
      session.current = idle();
      setPartial('');
      setLevel(0);
      if (aborted) return;
      if (failure !== null) {
        latest.current.onFailure(failure);
        return;
      }
      if (text !== '') {
        latest.current.onFinal(text);
        return;
      }
      latest.current.onFailure('noSpeech');
    }, [clearTimer]),
  );

  // Leaving the screen cancels a running session, and its end (and any transcript) is silent.
  useEffect(
    () => () => {
      const s = session.current;
      clearTimer();
      if (s.active && !s.aborted) {
        s.aborted = true;
        try {
          ExpoSpeechRecognitionModule.abort();
        } catch {
          // Nothing to release.
        }
      }
      session.current = idle();
    },
    [clearTimer],
  );

  return { start, stop, abort, partial, level };
}
