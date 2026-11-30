// Controllable stand-in for expo-audio, registered for every test in jest.setup.ts.
export const control = {
  granted: true,
  /** Metering value the fake recorder reports, in dB. -160 is silence. */
  metering: -160,
  failPrepare: false,
};

type Recorder = {
  isRecording: boolean;
  uri: string | null;
  prepareToRecordAsync: jest.Mock;
  record: jest.Mock;
  stop: jest.Mock;
  getStatus: jest.Mock;
};

export const recorder: Recorder = {
  isRecording: false,
  uri: null as string | null,
  prepareToRecordAsync: jest.fn(async () => {
    if (control.failPrepare) throw new Error('prepare failed');
  }),
  record: jest.fn(() => {
    recorder.isRecording = true;
  }),
  stop: jest.fn(async () => {
    recorder.isRecording = false;
  }),
  getStatus: jest.fn(() => ({ metering: control.metering, isRecording: recorder.isRecording })),
};

export const audioMock = {
  RecordingPresets: { LOW_QUALITY: { extension: '.m4a', sampleRate: 16000 } },
  useAudioRecorder: jest.fn((_options: unknown) => recorder),
  getRecordingPermissionsAsync: jest.fn(async () => ({ granted: control.granted })),
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: control.granted })),
  setAudioModeAsync: jest.fn(async (_mode: unknown) => {}),
};

export function resetAudioMock() {
  control.granted = true;
  control.metering = -160;
  control.failPrepare = false;
  recorder.isRecording = false;
  for (const fn of [
    recorder.prepareToRecordAsync,
    recorder.record,
    recorder.stop,
    recorder.getStatus,
    audioMock.useAudioRecorder,
    audioMock.getRecordingPermissionsAsync,
    audioMock.requestRecordingPermissionsAsync,
    audioMock.setAudioModeAsync,
  ]) {
    fn.mockClear();
  }
}
