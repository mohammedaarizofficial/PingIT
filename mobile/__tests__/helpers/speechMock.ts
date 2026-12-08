import { useEffect } from 'react';

// Controllable stand-in for expo-speech-recognition, registered for every test in jest.setup.ts. Tests drive the
// recognizer by emitting the native events it would send, e.g. emitSpeech('result', {...}) and emitSpeech('end').
export const speech = {
  granted: true,
  /** When true, the next start() throws, as a recognizer that cannot start would. */
  failStart: false,
};

type Listener = (event: unknown) => void;
const listeners = new Map<string, Set<Listener>>();

export const ExpoSpeechRecognitionModule = {
  start: jest.fn(() => {
    if (speech.failStart) throw new Error('recognizer cannot start');
  }),
  stop: jest.fn(),
  abort: jest.fn(),
  requestMicrophonePermissionsAsync: jest.fn(async () => ({
    granted: speech.granted,
    canAskAgain: true,
    expires: 'never',
    status: speech.granted ? 'granted' : 'denied',
  })),
};

/** Subscribes like the package's hook: the listener is removed when the component unmounts. */
export function useSpeechRecognitionEvent(name: string, listener: Listener): void {
  useEffect(() => {
    let set = listeners.get(name);
    if (!set) {
      set = new Set();
      listeners.set(name, set);
    }
    set.add(listener);
    const subscribed = set;
    return () => {
      subscribed.delete(listener);
    };
  }, [name, listener]);
}

/** Delivers a native event to every subscribed listener, as the module does. */
export function emitSpeech(name: string, event: unknown = null): void {
  for (const listener of [...(listeners.get(name) ?? [])]) listener(event);
}

export function resetSpeechMock(): void {
  listeners.clear();
  speech.granted = true;
  speech.failStart = false;
  ExpoSpeechRecognitionModule.start.mockClear();
  ExpoSpeechRecognitionModule.stop.mockClear();
  ExpoSpeechRecognitionModule.abort.mockClear();
  ExpoSpeechRecognitionModule.requestMicrophonePermissionsAsync.mockClear();
}
