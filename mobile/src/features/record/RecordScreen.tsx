import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Card, Icon, Input, LoadingIndicator, Text } from '../../components/ui';
import { colors, motion, sizes, spacing } from '../../theme';
import { useReminders } from '../reminders/RemindersProvider';
import { defaultDueParts, resolveDueInput } from '../reminders/dueTime';
import { requestMicrophonePermission, useAudioLevel } from './audioLevel';
import { formatElapsed } from './formatElapsed';
import { REQUEST_TTL_MS, useRecording } from './RecordingProvider';

/**
 * SIMULATED: no speech recognition is installed. Replace with the real recogniser after approval.
 * There is no microphone access, no permission request, no audio library and no network call.
 * Recording, the live transcript and the interpretation are driven by fixed text and timers.
 */
const PROCESSING_MS = 1200;
const WORD_INTERVAL_MS = 350;
const MAX_TEXT_LENGTH = 200;
/** A press event within this window after a release belongs to that same gesture. */
const SAME_GESTURE_MS = 50;

type Phase = 'idle' | 'recording' | 'processing' | 'preview' | 'saved';
type Source = 'voice' | 'text';

export default function RecordScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { addReminder } = useReminders();
  const { setRecording, setLevel, request, clearRequest } = useRecording();
  const handledNonce = useRef(0);

  const [phase, setPhaseState] = useState<Phase>('idle');
  const phaseRef = useRef<Phase>('idle');
  const [source, setSource] = useState<Source>('voice');
  const [elapsed, setElapsed] = useState(0);
  const [revealed, setRevealed] = useState(0);
  const [text, setText] = useState('');
  const [typedTitle, setTypedTitle] = useState('');
  const [error, setError] = useState<string | undefined>();
  const lastReleaseAt = useRef(Number.NEGATIVE_INFINITY);
  const [focusKey, setFocusKey] = useState(0); // bumping it remounts the typed field with autofocus
  const [micError, setMicError] = useState<'denied' | 'unavailable' | null>(null);
  const micGranted = useRef(false);
  // Optional due time for the reminder. Tomorrow at 09:00 by default; clearing both fields means none.
  const [dueDate, setDueDate] = useState(() => defaultDueParts(new Date()).date);
  const [dueTime, setDueTime] = useState(() => defaultDueParts(new Date()).time);
  const [dueError, setDueError] = useState<string | undefined>();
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

  const transcript = t('record.voice.transcript');
  const words = transcript.split(' ');

  // Tell the tab layout whether to show the sound-wave strip.
  useEffect(() => {
    setRecording(phase === 'recording');
  }, [phase, setRecording]);
  useEffect(() => () => setRecording(false), [setRecording]);

  // Microphone level (metering only). Never runs without permission or outside recording.
  const { level } = useAudioLevel(phase === 'recording', (error) => {
    // The meter could not start: do not pretend to record.
    setMicError(error);
    go('idle');
  });
  useEffect(() => {
    setLevel(level);
  }, [level, setLevel]);
  useEffect(() => () => setLevel(0), [setLevel]);

  // Timers live only while their phase is active, so unmounting or stopping clears them all.
  useEffect(() => {
    if (phase !== 'recording') return;
    const id = setInterval(() => setElapsed((seconds) => seconds + 1), 1000);
    return () => clearInterval(id);
  }, [phase]);

  // SIMULATED live transcript: reveals the fixed sample one word at a time.
  useEffect(() => {
    if (phase !== 'recording') return;
    const id = setInterval(() => {
      setRevealed((count) => Math.min(count + 1, words.length));
    }, WORD_INTERVAL_MS);
    return () => clearInterval(id);
  }, [phase, words.length]);

  useEffect(() => {
    if (phase !== 'processing') return;
    const id = setTimeout(() => go('preview'), PROCESSING_MS);
    return () => clearTimeout(id);
  }, [phase]);

  const reset = () => {
    go('idle');
    setSource('voice');
    setElapsed(0);
    setRevealed(0);
    setText('');
    setTypedTitle('');
    setError(undefined);
  };

  const beginRecording = () => {
    setMicError(null);
    setSource('voice');
    setElapsed(0);
    setRevealed(0);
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
    void requestMicrophonePermission().then((granted) => {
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
    setRevealed(words.length); // the finished text
    go('processing');
  };

  // "Type instead": drop the recording without interpreting it (no processing) and focus the field.
  const typeInstead = () => {
    startWanted.current = false;
    if (phaseRef.current === 'recording') {
      setElapsed(0);
      setRevealed(0);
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

  const previewText = () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setError(t('record.text.errorEmpty'));
      return;
    }
    setError(undefined);
    setTypedTitle(trimmed);
    setSource('text');
    go('preview');
  };

  const draft =
    source === 'voice'
      ? { title: t('record.preview.voiceTitle'), description: t('record.preview.voiceTrigger') }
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
    setDueError(undefined);
    addReminder({ title: draft.title, description: draft.description, dueAt: due.dueAt });
    go('saved');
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
  const liveText = revealed > 0 ? words.slice(0, revealed).join(' ') : t('record.voice.listening');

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
              <Text accessibilityLiveRegion="polite" tone={revealed > 0 ? 'primary' : 'secondary'} style={styles.liveText}>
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
            // The mic is replaced (not pressable) while the simulated interpretation runs.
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
              {micError === 'denied' ? t('record.voice.micDenied') : t('record.voice.micUnavailable')}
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
              <Text style={styles.quote}>{`“${transcript}”`}</Text>
            </Card>
          )}
        </View>
      )}

      {phase === 'idle' && (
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
          <View style={styles.action}>
            <Button label={t('record.text.preview')} variant="secondary" onPress={previewText} />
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
          <Text>{draft.description}</Text>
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
  action: { marginTop: spacing.md },
  preview: { gap: spacing.xs },
  previewLabel: { marginTop: spacing.md },
  previewActions: { marginTop: spacing.xl },
  gap: { height: spacing.md },
});
