import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Card, Icon, Input, LoadingIndicator, Text } from '../../components/ui';
import { colors, motion, sizes, spacing } from '../../theme';
import { useReminders } from '../reminders/RemindersProvider';
import { formatElapsed } from './formatElapsed';

/**
 * DEMO. No microphone, no permissions, no audio library, no network. The recording, the
 * transcript and the interpretation are simulated with fixed text and timers.
 */
const PROCESSING_MS = 1200;
const MAX_TEXT_LENGTH = 200;

type Phase = 'idle' | 'recording' | 'processing' | 'preview' | 'saved';
type Source = 'voice' | 'text';

export default function RecordScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { addReminder } = useReminders();

  const [phase, setPhase] = useState<Phase>('idle');
  const [source, setSource] = useState<Source>('voice');
  const [elapsed, setElapsed] = useState(0);
  const [text, setText] = useState('');
  const [typedTitle, setTypedTitle] = useState('');
  const [error, setError] = useState<string | undefined>();

  // Timers live only while their phase is active, so unmounting stops them all.
  useEffect(() => {
    if (phase !== 'recording') return;
    const id = setInterval(() => setElapsed((seconds) => seconds + 1), 1000);
    return () => clearInterval(id);
  }, [phase]);

  useEffect(() => {
    if (phase !== 'processing') return;
    const id = setTimeout(() => setPhase('preview'), PROCESSING_MS);
    return () => clearTimeout(id);
  }, [phase]);

  const reset = () => {
    setPhase('idle');
    setSource('voice');
    setElapsed(0);
    setText('');
    setTypedTitle('');
    setError(undefined);
  };

  const startRecording = () => {
    setSource('voice');
    setElapsed(0);
    setPhase('recording');
  };

  const previewText = () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setError(t('record.text.errorEmpty'));
      return;
    }
    setError(undefined);
    setTypedTitle(trimmed);
    setSource('text');
    setPhase('preview');
  };

  const draft =
    source === 'voice'
      ? { title: t('record.preview.voiceTitle'), description: t('record.preview.voiceTrigger') }
      : { title: typedTitle, description: t('record.preview.textDescription') };

  const save = () => {
    addReminder({ title: draft.title, description: draft.description, dueAt: null });
    setPhase('saved');
  };

  const showVoice = phase !== 'saved' && (source === 'voice' || phase === 'idle');
  const showTranscript = source === 'voice' && (phase === 'processing' || phase === 'preview');
  const statusText =
    phase === 'idle'
      ? t('record.voice.idleHint')
      : phase === 'recording'
        ? t('record.voice.recording')
        : phase === 'processing'
          ? t('record.voice.processing')
          : null;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingBottom: spacing.xl + insets.bottom }]}
      keyboardShouldPersistTaps="handled"
    >
      <Card testID="demo-notice">
        <Text variant="label" tone="accent">
          {t('record.demo.title')}
        </Text>
        <Text tone="secondary" style={styles.noticeText}>
          {t('record.demo.message')}
        </Text>
      </Card>

      {showVoice && (
        <View style={styles.voice}>
          {phase === 'idle' && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('record.voice.start')}
              accessibilityState={{ busy: false, selected: false }}
              onPress={startRecording}
              style={({ pressed }) => [styles.micButton, pressed && styles.pressed]}
            >
              <Icon name="record" size={sizes.iconLarge} color={colors.onRecording} />
            </Pressable>
          )}

          {phase === 'recording' && (
            // Static ring: no animation loop.
            <View
              style={styles.ring}
              testID="recording-ring"
              accessible
              accessibilityLabel={t('record.voice.recording')}
              accessibilityState={{ selected: true }}
            >
              <Icon name="record" size={sizes.iconLarge} color={colors.recording} />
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

          {phase === 'idle' && (
            <Text variant="label" style={styles.micLabel}>
              {t('record.voice.start')}
            </Text>
          )}

          {statusText && (
            <View style={styles.statusRow}>
              {phase === 'recording' && <View style={styles.dot} testID="recording-dot" />}
              <Text tone="secondary" accessibilityLiveRegion="polite">
                {statusText}
              </Text>
            </View>
          )}

          {phase === 'recording' && (
            <>
              <Text
                variant="heading"
                style={styles.elapsed}
                accessibilityLabel={t('record.voice.elapsedLabel', { time: formatElapsed(elapsed) })}
              >
                {formatElapsed(elapsed)}
              </Text>
              <Button
                label={t('record.voice.stop')}
                icon="stop"
                variant="recording"
                onPress={() => setPhase('processing')}
              />
            </>
          )}

          {showTranscript && (
            <Card style={styles.transcript}>
              <Text variant="caption" tone="secondary">
                {t('record.voice.transcriptLabel')}
              </Text>
              <Text style={styles.quote}>{`“${t('record.voice.transcript')}”`}</Text>
            </Card>
          )}
        </View>
      )}

      {phase === 'idle' && (
        <View style={styles.textSection}>
          <Input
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

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.xl, gap: spacing.xl },
  noticeText: { marginTop: spacing.xs },
  voice: { alignItems: 'center' },
  micButton: {
    width: sizes.micLarge,
    height: sizes.micLarge,
    borderRadius: sizes.micLarge / 2,
    backgroundColor: colors.recording,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    width: sizes.micLarge,
    height: sizes.micLarge,
    borderRadius: sizes.micLarge / 2,
    borderWidth: sizes.ring,
    borderColor: colors.recording,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micLabel: { marginTop: spacing.md },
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
  elapsed: { marginVertical: spacing.lg },
  transcript: { marginTop: spacing.lg, alignSelf: 'stretch' },
  quote: { marginTop: spacing.xs },
  textSection: { alignSelf: 'stretch' },
  action: { marginTop: spacing.md },
  preview: { gap: spacing.xs },
  previewLabel: { marginTop: spacing.md },
  previewActions: { marginTop: spacing.xl },
  gap: { height: spacing.md },
});
