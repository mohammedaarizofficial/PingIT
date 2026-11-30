import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

/** `stop` finishes (to processing and preview). `keyboard` discards the recording and switches to typing. */
export type RecordingAction = 'start' | 'stop' | 'keyboard';

/** What the current hold-drag on the bar mic would do on release. */
export type DragAction = 'finish' | 'keyboard' | null;

/** A hand-off from the tab bar button to the Record screen. */
export type RecordingRequest = { action: RecordingAction; nonce: number; at: number };

/** A request older than this is stale (for example navigation never completed) and is ignored. */
export const REQUEST_TTL_MS = 2000;

type RecordingContextValue = {
  isRecording: boolean;
  setRecording: (value: boolean) => void;
  /** Smoothed microphone level (0..1) measured while recording. */
  level: number;
  setLevel: (value: number) => void;
  /** True only while the bar mic is held (long press). The tab bar swaps its icons meanwhile. */
  holding: boolean;
  setHolding: (value: boolean) => void;
  dragAction: DragAction;
  setDragAction: (value: DragAction) => void;
  /** Latest unconsumed request from the tab bar, or null. */
  request: RecordingRequest | null;
  /** Ask the Record screen to start or stop its own recording (it may not be mounted yet). */
  requestRecording: (action: RecordingAction) => void;
  /** Called by the Record screen once it has handled a request. */
  clearRequest: (nonce: number) => void;
};

const RecordingContext = createContext<RecordingContextValue | null>(null);

/**
 * Shared recording state:
 * - `isRecording`: set by the Record screen, read by the tab layout to show the wave strip.
 * - `request`: a start/stop signal set by the tab bar's Record button (long press) and consumed
 *   by the Record screen, which owns the single recording state machine.
 */
export function RecordingProvider({ children }: { children: ReactNode }) {
  const [isRecording, setRecording] = useState(false);
  const [level, setLevel] = useState(0);
  const [holding, setHolding] = useState(false);
  const [dragAction, setDragAction] = useState<DragAction>(null);
  const [request, setRequest] = useState<RecordingRequest | null>(null);
  const nonce = useRef(0);

  const requestRecording = useCallback((action: RecordingAction) => {
    nonce.current += 1;
    setRequest({ action, nonce: nonce.current, at: Date.now() });
  }, []);

  const clearRequest = useCallback((handled: number) => {
    setRequest((current) => (current && current.nonce === handled ? null : current));
  }, []);

  const value = useMemo(
    () => ({
      isRecording,
      setRecording,
      level,
      setLevel,
      holding,
      setHolding,
      dragAction,
      setDragAction,
      request,
      requestRecording,
      clearRequest,
    }),
    [isRecording, level, holding, dragAction, request, requestRecording, clearRequest],
  );
  return <RecordingContext.Provider value={value}>{children}</RecordingContext.Provider>;
}

export function useRecording(): RecordingContextValue {
  const context = useContext(RecordingContext);
  if (!context) throw new Error('useRecording must be used inside RecordingProvider.');
  return context;
}
