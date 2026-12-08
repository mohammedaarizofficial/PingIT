import { act } from '@testing-library/react-native';

import { emitSpeech } from './speechMock';

/** What the recognizer hears in tests that need a finished utterance. */
export const SPOKEN = 'Remind me to get milk when I visit the grocery store.';

function result(transcript: string, isFinal: boolean) {
  return { isFinal, results: [{ transcript, confidence: 0.9, segments: [] }] };
}

/** An interim result, as the recognizer reports while the user is still speaking. */
export async function heard(transcript: string): Promise<void> {
  await act(async () => {
    emitSpeech('result', result(transcript, false));
  });
}

/** The recognizer finishes: its final result, then `end`. */
export async function finish(transcript: string = SPOKEN): Promise<void> {
  await act(async () => {
    emitSpeech('result', result(transcript, true));
    emitSpeech('end');
  });
}
