// Initialise i18n once for every test file.
import './src/i18n';

import { resetAudioMock } from './__tests__/helpers/audioMock';
import { resetBuild } from './__tests__/helpers/buildConfig';
import { resetSpeechMock } from './__tests__/helpers/speechMock';

// expo-audio is a native module. Tests use a controllable fake (granted, silent by default).
jest.mock('expo-audio', () => require('./__tests__/helpers/audioMock').audioMock);

// expo-speech-recognition is a native module too. Tests emit its events through speechMock.
jest.mock('expo-speech-recognition', () => require('./__tests__/helpers/speechMock'));

beforeEach(() => {
  resetAudioMock();
  resetSpeechMock();
  // Every test starts as a development bundle with the demo flag off.
  resetBuild();
});
