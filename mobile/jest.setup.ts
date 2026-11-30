// Initialise i18n once for every test file.
import './src/i18n';

import { resetAudioMock } from './__tests__/helpers/audioMock';

// expo-audio is a native module. Tests use a controllable fake (granted, silent by default).
jest.mock('expo-audio', () => require('./__tests__/helpers/audioMock').audioMock);

beforeEach(() => {
  resetAudioMock();
});
