import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { type AuthContextValue, useAuth } from '../../auth/AuthProvider';
import { Button, Card, Icon, Input, LoadingIndicator, Text } from '../../components/ui';
import { colors, motion, sizes, spacing } from '../../theme';
import {
  clarificationRequestText,
  interpretReminderText,
  type Interpretation,
} from '../../services/interpretation';
import { toAccountWallClock } from '../../sync/mapping';
import { useReminders } from '../reminders/RemindersProvider';
import { defaultDueParts, resolveDueInput } from '../reminders/dueTime';
import { writeFailureMessageKey } from '../reminders/writeMessages';
import { micErrorKey, requestMicrophoneForSpeech, type MicError } from './speech';
import { useSpeechRecognition } from './useSpeechRecognition';
import { formatElapsed } from './formatElapsed';
import { interpretFailureMessageKey } from './interpretMessages';
import { REQUEST_TTL_MS, useRecording } from './RecordingProvider';

/**
 * Voice input is on-device speech recognition (expo-speech-recognition, en-US, no network fallback). The
 * final transcript enters the same flow as typed text: signed-in accounts go to AI interpretation and
 * clarification, guests keep the local preview. Nothing is saved without the user confirming.
 */
const MAX_TEXT_LENGTH = 200;
/** A press event within this window after a release belongs to that same gesture. */
const SAME_GESTURE_MS = 50;

type Phase = 'idle' | 'recording' | 'processing' | 'preview' | 'saved';
type Source = 'voice' | 'text';
/** The clarification conversation: the original typed request and the answers the server has accepted. */
type Conversation = { original: string; answers: string[] };

/**
 * The auth context when the screen sits inside `AuthProvider`, otherwise null (guest-only trees). `useAuth`
 * always calls `useContext`, so the hook order is the same either way.
 */
function useOptionalAuth(): AuthContextValue | null {
  try {
    return useAuth();
  } catch {
    return null;
  }
}

export default function RecordScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { addReminder, accountMode } = useReminders();
  const { setRecording, setLevel, request, clearRequest } = useRecording();
  const handledNonce = useRef(0);

  const [phase, setPhaseState] = useState<Phase>('idle');
  const phaseRef = useRef<Phase>('idle');
  const [source, setSource] = useState<Source>('voice');
  const [elapsed, setElapsed] = useState(0);
  const [text, setText] = useState('');
  const [typedTitle, setTypedTitle] = useState('');
  const [error, setError] = useState<string | undefined>();
  const lastReleaseAt = useRef(Number.NEGATIVE_INFINITY);
  const [focusKey, setFocusKey] = useState(0); // bumping it remounts the typed field with autofocus
  const [micError, setMicError] = useState<MicError | null>(null);
  const micGranted = useRef(false);
  // Optional due time for the reminder. Tomorrow at 09:00 by default; clearing both fields means none.
  const [dueDate, setDueDate] = useState(() => defaultDueParts(new Date()).date);
  const [dueTime, setDueTime] = useState(() => defaultDueParts(new Date()).time);
  const [dueError, setDueError] = useState<string | undefined>();
  // A failed account save: shown inline, and the user stays on the preview to try again.
  const [saveError, setSaveError] = useState<string | undefined>();
  const saving = useRef(false);
  // Typed AI interpretation (signed-in accounts only). `aiPreview` marks a preview built from a
  // ready interpretation; its title and time come from the server result and the user still confirms.
  const auth = useOptionalAuth();
  const [interpreting, setInterpreting] = useState(false);
  const interpretingRef = useRef(false);
  const interpretGeneration = useRef(0); // bumped on reset so a late reply is ignored
  const [aiPreview, setAiPreview] = useState(false);
  const [interpretError, setInterpretError] = useState<string | undefined>();
  const [clarification, setClarification] = useState<string | null>(null);
  const [clarificationAnswer, setClarificationAnswer] = useState('');
  // The clarification conversation (see `Conversation`). Null when no clarification is open.
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const askingPermission = useRef(false);
  const startWanted = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const go = (next: Phase) => {
    phaseRef.current = next;
    setPhaseState(next);
  };


  // Tell the tab layout whether to show the sound-wave strip.
  useEffect(() => {
    setRecording(phase === 'recording');
  }, [phase, setRecording]);
  useEffect(() => () => setRecording(false), [setRecording]);

  // On-device speech recognition. It owns the only microphone session; its volume events drive the wave.
  const speech = useSpeechRecognition({
    onFinal: (text) => handleRecognized(text),
    onFailure: (failure) => handleSpeechFailure(failure),
  });
  useEffect(() => {
    setLevel(speech.level);
  }, [speech.level, setLevel]);
  useEffect(() => () => setLevel(0), [setLevel]);

  // Timers live only while their phase is active, so unmounting or stopping clears them all.
  useEffect(() => {
    if (phase !== 'recording') return;
    const id = setInterval(() => setElapsed((seconds) => seconds + 1), 1000);
    return () => clearInterval(id);
  }, [phase]);



  const reset = () => {
    go('idle');
    setSource('voice');
    setElapsed(0);
    setText('');
    setTypedTitle('');
    setError(undefined);
    speech.abort(); // a recognition still running is cancelled and its transcript dropped
    interpretGeneration.current += 1; // a reply still in flight is ignored
    setInterpreting(false);
    interpretingRef.current = false;
    setAiPreview(false);
    setInterpretError(undefined);
    setClarification(null);
    setClarificationAnswer('');
    setConversation(null);
  };

  const beginRecording = () => {
    setMicError(null);
    setSource('voice');
    setElapsed(0);
    if (!speech.start()) {
      setMicError('unavailable');
      return;
    }
    go('recording');
  };

  // Asks for the microphone the first time only. Denied: nothing records and a message shows.
  // The permission prompt interrupts a hold, so after a first grant recording starts only if the
  // user is still holding (or asked to start without holding).
  const startRecording = () => {
    if (phaseRef.current !== 'idle') return; // no second start
    startWanted.current = true;
    if (micGranted.current) {
      beginRecording();
      return;
    }
    if (askingPermission.current) return;
    askingPermission.current = true;
    void requestMicrophoneForSpeech().then((granted) => {
      askingPermission.current = false;
      if (!mounted.current) return;
      if (!granted) {
        startWanted.current = false;
        setMicError('denied');
        return;
      }
      micGranted.current = true;
      if (startWanted.current && phaseRef.current === 'idle') beginRecording();
    });
  };

  const stopRecording = () => {
    startWanted.current = false;
    if (phaseRef.current !== 'recording') return; // no stop without a start
    go('processing'); // ends when the recognizer settles with a transcript or a failure
    speech.stop();
  };

  // "Type instead": drop the recording without interpreting it (no processing) and focus the field.
  const typeInstead = () => {
    startWanted.current = false;
    if (phaseRef.current === 'recording' || phaseRef.current === 'processing') {
      speech.abort(); // typing instead discards the recording: nothing is interpreted
      setElapsed(0);
      go('idle');
    }
    if (phaseRef.current === 'saved') reset();
    if (phaseRef.current === 'idle') setFocusKey((key) => key + 1);
  };

  // Hold to record: press-in starts immediately, press-out (or sliding off the button) stops.
  const onPressIn = () => startRecording();
  const onPressOut = () => {
    lastReleaseAt.current = Date.now();
    stopRecording();
  };
  // Accessibility alternative: a double-tap (an activation without a hold) toggles start/stop.
  const onPress = () => {
    if (Date.now() - lastReleaseAt.current < SAME_GESTURE_MS) return; // the end of a hold
    if (phaseRef.current === 'recording') stopRecording();
    else startRecording();
  };

  // Requests from the tab bar's Record button (long press). They drive the same start/stop
  // functions as the on-screen hold, so there is one state machine. A request that was set before
  // this screen mounted is consumed here on mount.
  useEffect(() => {
    if (!request || request.nonce === handledNonce.current) return;
    handledNonce.current = request.nonce;
    clearRequest(request.nonce);
    if (Date.now() - request.at > REQUEST_TTL_MS) return; // stale
    if (request.action === 'start') {
      if (phaseRef.current === 'saved') reset(); // nothing unsaved to lose
      startRecording(); // ignored unless idle: no second start
    } else if (request.action === 'keyboard') {
      typeInstead();
    } else {
      stopRecording(); // ignored unless recording: no stop without a start
    }
  });

  const showGuestPreview = (trimmed: string) => {
    setTypedTitle(trimmed);
    setSource('text');
    setAiPreview(false);
    go('preview');
  };

  // Applies a backend result. Nothing is saved here: a ready result opens the preview and the user confirms.
  // `committed` is the conversation this result belongs to. It is kept only when the server accepted the request.
  const applyInterpretation = (value: Interpretation, timeZone: string, committed: Conversation) => {
    if (value.status === 'needs_clarification') {
      setConversation(committed);
      setClarification(value.clarificationQuestion);
      setClarificationAnswer('');
      setInterpretError(undefined);
      return;
    }
    // Only time reminders can be saved (the account writer creates time reminders). Anything else is refused
    // with a message, and nothing is saved or altered. The conversation is not committed.
    if (value.triggerType !== 'time') {
      setInterpretError(t('record.ai.unsupportedTrigger'));
      return;
    }
    if (value.scheduledAt === null) {
      setInterpretError(t(interpretFailureMessageKey('invalid_response')));
      return;
    }
    const wall = toAccountWallClock(value.scheduledAt, timeZone);
    if (!wall.ok) {
      setInterpretError(t(interpretFailureMessageKey('invalid_response')));
      return;
    }
    const [date, time] = wall.value.split('T');
    // The clarification is finished: its conversation and answer are cleared before the preview opens.
    setConversation(null);
    setClarification(null);
    setClarificationAnswer('');
    setDueDate(date ?? '');
    setDueTime(time ?? '');
    setDueError(undefined);
    setSaveError(undefined);
    setInterpretError(undefined);
    setTypedTitle(value.task);
    setSource('text');
    setAiPreview(true);
    go('preview');
  };

  // Sends text for interpretation (signed-in accounts only). Duplicate sends are ignored while one is in flight.
  // `committed` is the conversation the request extends; it is kept only when the server accepts the request.
  const sendForInterpretation = (input: string, committed: Conversation) => {
    if (interpretingRef.current) return;
    const user = auth?.status === 'signed-in' ? auth.user : null;
    if (!auth || !user) {
      setInterpretError(t(interpretFailureMessageKey('unauthorized')));
      return;
    }
    const generation = interpretGeneration.current;
    interpretingRef.current = true;
    setInterpreting(true);
    setInterpretError(undefined);
    void interpretReminderText(auth.authRequest, { text: input, timezone: user.timezone }).then((result) => {
      // A reset, a cancel or an unmount since the send: the reply is ignored.
      if (!mounted.current || generation !== interpretGeneration.current) return;
      interpretingRef.current = false;
      setInterpreting(false);
      if (!result.ok) {
        // The conversation and the typed answer are kept, so the user can retry without retyping anything.
        setInterpretError(t(interpretFailureMessageKey(result.failure)));
        return;
      }
      applyInterpretation(result.value, user.timezone, committed);
    });
  };

  // A first request: the typed text is the original request.
  const interpretTyped = (input: string) => sendForInterpretation(input, { original: input, answers: [] });

  // Answers the open clarification. The request is the original text plus every accepted answer, in order, then
  // this answer. The original request is never re-typed by the user and no reminder is saved here.
  const submitAnswer = () => {
    if (conversation === null || interpretingRef.current) return;
    const answer = clarificationAnswer.trim();
    if (!answer) {
      setInterpretError(t('record.ai.answerRequired'));
      return;
    }
    const committed: Conversation = { original: conversation.original, answers: [...conversation.answers, answer] };
    sendForInterpretation(clarificationRequestText(committed.original, committed.answers), committed);
  };

  // Leaves the clarification and returns to the composer with the original text, ready to edit. An answer still
  // in flight is ignored when it arrives.
  const cancelClarification = () => {
    const original = conversation?.original ?? null;
    interpretGeneration.current += 1;
    interpretingRef.current = false;
    setInterpreting(false);
    setConversation(null);
    setClarification(null);
    setClarificationAnswer('');
    setInterpretError(undefined);
    if (original !== null) setText(original);
  };

  // The recognizer finished with a final transcript. It enters the same flow as typed text: signed-in accounts go
  // to AI interpretation (with clarification); guests keep the local preview. Nothing is saved here.
  const handleRecognized = (text: string) => {
    setSource('text');
    setText(text);
    setMicError(null);
    if (accountMode) {
      go('idle');
      interpretTyped(text);
    } else {
      showGuestPreview(text);
    }
  };

  // A recording attempt with no transcript. Typed entry stays available.
  const handleSpeechFailure = (failure: MicError) => {
    setElapsed(0);
    setMicError(failure);
    go('idle');
  };

  const previewText = () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setError(t('record.text.errorEmpty'));
      return;
    }
    setError(undefined);
    // Guest and demo text is unchanged and local. Only a signed-in account reaches the AI interpretation.
    if (accountMode) {
      interpretTyped(trimmed);
      return;
    }
    showGuestPreview(trimmed);
  };

  const draft = aiPreview
    ? { title: typedTitle, description: '' }
    : { title: typedTitle, description: t('record.preview.textDescription') };

  const save = () => {
    const due = resolveDueInput(dueDate, dueTime, new Date());
    if (!due.ok) {
      // Nothing is saved for an invalid or past time. The user corrects it and saves again.
      setDueError(
        due.error === 'incomplete'
          ? t('record.due.incomplete')
          : due.error === 'past'
            ? t('record.due.past')
            : t('record.due.invalid'),
      );
      return;
    }
    // An account reminder must have a time: the backend cannot store one without it.
    if (accountMode && due.dueAt === null) {
      setDueError(t('record.due.requiredAccount'));
      return;
    }
    setDueError(undefined);
    const reminder = { title: draft.title, description: draft.description, dueAt: due.dueAt };
    if (!accountMode) {
      // Guest and demo saves are unchanged: local, and shown at once.
      addReminder(reminder);
      go('saved');
      return;
    }
    // An account save waits for the server. Success shows "saved"; a failure stays on the preview.
    if (saving.current) return;
    saving.current = true;
    setSaveError(undefined);
    void addReminder(reminder).then((failure) => {
      saving.current = false;
      if (failure === null) go('saved');
      else setSaveError(t(writeFailureMessageKey(failure)));
    });
  };

  const recording = phase === 'recording';
  const showVoice = phase !== 'saved' && (source === 'voice' || phase === 'idle');
  const showTranscriptCard = source === 'voice' && (phase === 'processing' || phase === 'preview');
  const statusText =
    phase === 'idle'
      ? t('record.voice.idleHint')
      : recording
        ? t('record.voice.recording')
        : phase === 'processing'
          ? t('record.voice.processing')
          : null;
  const liveText = speech.partial !== '' ? speech.partial : t('record.voice.listening');

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingBottom: spacing.xl + insets.bottom }]}
      keyboardShouldPersistTaps="handled"
    >
      {showVoice && (
        <View style={styles.voice}>
          {recording && (
            <View style={styles.live} testID="live-transcript">
              <Text accessibilityLiveRegion="polite" tone={speech.partial !== '' ? 'primary' : 'secondary'} style={styles.liveText}>
                {liveText}
              </Text>
            </View>
          )}

          {(phase === 'idle' || recording) && (
            <View style={styles.micWrap}>
              {recording && <PulseRing />}
              <Pressable
                testID="mic-button"
                accessibilityRole="button"
                accessibilityLabel={recording ? t('record.voice.stopRecording') : t('record.voice.start')}
                accessibilityHint={t('record.voice.hint')}
                accessibilityState={{ busy: false, selected: recording }}
                onPressIn={onPressIn}
                onPressOut={onPressOut}
                onPress={onPress}
                // Sliding off the button counts as a release.
                pressRetentionOffset={0}
                style={({ pressed }) => [styles.micButton, pressed && styles.pressed]}
              >
                <Icon name="record" size={sizes.iconLarge} color={colors.onRecording} />
              </Pressable>
            </View>
          )}

          {phase === 'processing' && (
            // The mic is replaced (not pressable) while recognition finishes.
            <View
              style={styles.processing}
              accessible
              accessibilityLabel={t('record.voice.processing')}
              accessibilityState={{ busy: true }}
            >
              <LoadingIndicator size="large" />
            </View>
          )}

          {micError && phase === 'idle' && (
            <Text tone="danger" accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.micError}>
              {t(micErrorKey(micError))}
            </Text>
          )}

          {statusText && (
            <View style={styles.statusRow}>
              {recording && <View style={styles.dot} testID="recording-dot" />}
              <Text tone="secondary" accessibilityLiveRegion="polite">
                {statusText}
              </Text>
            </View>
          )}

          {recording && (
            <Text
              variant="heading"
              style={styles.elapsed}
              accessibilityLabel={t('record.voice.elapsedLabel', { time: formatElapsed(elapsed) })}
            >
              {formatElapsed(elapsed)}
            </Text>
          )}

          {showTranscriptCard && (
            <Card style={styles.transcript}>
              <Text variant="caption" tone="secondary">
                {t('record.voice.transcriptLabel')}
              </Text>
              <Text style={styles.quote}>{`“${speech.partial}”`}</Text>
            </Card>
          )}
        </View>
      )}

      {phase === 'idle' && clarification !== null && (
        <View style={styles.textSection}>
          <Card style={styles.clarification} testID="clarification-card">
            <Text variant="label" tone="secondary">
              {t('record.ai.clarificationHeading')}
            </Text>
            <Text variant="heading">{clarification}</Text>
            <Input
              label={t('record.ai.clarificationAnswerLabel')}
              value={clarificationAnswer}
              onChangeText={setClarificationAnswer}
              maxLength={MAX_TEXT_LENGTH}
              returnKeyType="done"
            />
            {interpreting && (
              <View style={styles.statusRow}>
                <LoadingIndicator size="small" />
                <Text tone="secondary" accessibilityLiveRegion="polite" style={styles.statusText}>
                  {t('record.ai.interpreting')}
                </Text>
              </View>
            )}
            {interpretError && (
              <Text tone="danger" accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.micError}>
                {interpretError}
              </Text>
            )}
            <View style={styles.action}>
              <Button
                label={t('record.ai.sendAnswer')}
                onPress={submitAnswer}
                disabled={interpreting}
                loading={interpreting}
              />
            </View>
            <View style={styles.action}>
              <Button label={t('record.ai.editRequest')} variant="secondary" onPress={cancelClarification} />
            </View>
          </Card>
        </View>
      )}

      {phase === 'idle' && clarification === null && (
        <View style={styles.textSection}>
          <Input
            key={focusKey}
            autoFocus={focusKey > 0}
            label={t('record.text.label')}
            placeholder={t('record.text.placeholder')}
            value={text}
            onChangeText={(value) => {
              setText(value);
              if (error) setError(undefined);
            }}
            maxLength={MAX_TEXT_LENGTH}
            error={error}
            returnKeyType="done"
          />
          {interpreting && (
            <View style={styles.statusRow}>
              <LoadingIndicator size="small" />
              <Text tone="secondary" accessibilityLiveRegion="polite" style={styles.statusText}>
                {t('record.ai.interpreting')}
              </Text>
            </View>
          )}
          {interpretError && (
            <Text tone="danger" accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.micError}>
              {interpretError}
            </Text>
          )}
          <View style={styles.action}>
            <Button
              label={t('record.text.preview')}
              variant="secondary"
              onPress={previewText}
              disabled={interpreting}
              loading={interpreting}
            />
          </View>
        </View>
      )}

      {phase === 'preview' && (
        <Card style={styles.preview} testID="preview-card">
          <Text variant="label" tone="secondary">
            {t('record.preview.heading')}
          </Text>
          <Text variant="caption" tone="secondary" style={styles.previewLabel}>
            {t('record.preview.titleLabel')}
          </Text>
          <Text variant="heading">{draft.title}</Text>
          <Text variant="caption" tone="secondary" style={styles.previewLabel}>
            {t('record.preview.triggerLabel')}
          </Text>
          <Text>{aiPreview ? t('record.ai.timeTrigger') : draft.description}</Text>
          {source === 'voice' && (
            <Text variant="caption" tone="secondary" style={styles.previewLabel}>
              {t('record.preview.locationNote')}
            </Text>
          )}
          <Text variant="caption" tone="secondary" style={styles.previewLabel}>
            {t('record.due.label')}
          </Text>
          <Input
            label={t('record.due.dateLabel')}
            value={dueDate}
            onChangeText={(value) => {
              setDueDate(value);
              setDueError(undefined);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="numbers-and-punctuation"
            accessibilityLabel={t('record.due.dateLabel')}
          />
          <Input
            label={t('record.due.timeLabel')}
            value={dueTime}
            onChangeText={(value) => {
              setDueTime(value);
              setDueError(undefined);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="numbers-and-punctuation"
            accessibilityLabel={t('record.due.timeLabel')}
          />
          {dueError && (
            <Text tone="danger" accessibilityRole="alert" accessibilityLiveRegion="polite">
              {dueError}
            </Text>
          )}
          {saveError && (
            <Text tone="danger" accessibilityRole="alert" accessibilityLiveRegion="polite">
              {saveError}
            </Text>
          )}
          <Text variant="caption" tone="secondary" style={styles.previewLabel}>
            {t('record.due.hint')}
          </Text>
          <View style={styles.previewActions}>
            <Button label={t('record.preview.save')} onPress={save} />
            <View style={styles.gap} />
            <Button label={t('record.preview.discard')} variant="secondary" onPress={reset} />
          </View>
        </Card>
      )}

      {phase === 'saved' && (
        <Card testID="saved-card">
          <Text variant="heading" accessibilityLiveRegion="polite">
            {t('record.saved.title')}
          </Text>
          <View style={styles.previewActions}>
            <Button label={t('record.saved.another')} variant="secondary" onPress={reset} />
            <View style={styles.gap} />
            <Button label={t('record.saved.viewHome')} onPress={() => router.navigate('/')} />
          </View>
        </Card>
      )}
    </ScrollView>
  );
}

/** Restrained pulsing ring while recording. Mounted only while recording; the loop stops on unmount. */
function PulseRing() {
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 1100,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [progress]);
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 1.4] });
  const opacity = progress.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] });
  return (
    <Animated.View
      testID="recording-ring"
      pointerEvents="none"
      style={[styles.pulse, { opacity, transform: [{ scale }] }]}
    />
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.xl, gap: spacing.xl },
  voice: { alignItems: 'center' },
  live: { alignSelf: 'stretch', minHeight: sizes.touchTarget * 2, justifyContent: 'center', marginBottom: spacing.xl },
  liveText: { textAlign: 'center' },
  micWrap: {
    width: sizes.micLarge,
    height: sizes.micLarge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micButton: {
    width: sizes.micLarge,
    height: sizes.micLarge,
    borderRadius: sizes.micLarge / 2,
    backgroundColor: colors.recording,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulse: {
    ...StyleSheet.absoluteFill,
    borderRadius: sizes.micLarge / 2,
    borderWidth: sizes.ring,
    borderColor: colors.recording,
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.lg },
  dot: {
    width: sizes.dot,
    height: sizes.dot,
    borderRadius: sizes.dot / 2,
    backgroundColor: colors.recording,
    marginEnd: spacing.sm,
  },
  pressed: { opacity: motion.pressedOpacity },
  processing: {
    width: sizes.micLarge,
    height: sizes.micLarge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  elapsed: { marginTop: spacing.md },
  micError: { marginTop: spacing.lg, textAlign: 'center' },
  transcript: { marginTop: spacing.lg, alignSelf: 'stretch' },
  quote: { marginTop: spacing.xs },
  textSection: { alignSelf: 'stretch' },
  statusText: { marginStart: spacing.sm },
  clarification: { marginTop: spacing.lg, gap: spacing.xs },
  action: { marginTop: spacing.md },
  preview: { gap: spacing.xs },
  previewLabel: { marginTop: spacing.md },
  previewActions: { marginTop: spacing.xl },
  gap: { height: spacing.md },
});
