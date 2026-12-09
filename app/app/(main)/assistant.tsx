import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import { MicButton } from '../../src/components/MicButton';
import { Body, Button, Card, H1, Row, Screen } from '../../src/components/ui';
import { useAssistantStore } from '../../src/store/assistant';
import { radius, spacing, type as typography, useTheme } from '../../src/theme';
import { useVoice } from '../../src/voice/useVoice';

export default function AssistantChat(): React.ReactElement {
  const theme = useTheme();
  const turns = useAssistantStore((s) => s.turns);
  const send = useAssistantStore((s) => s.send);
  const confirm = useAssistantStore((s) => s.confirm);
  const discard = useAssistantStore((s) => s.discard);
  const pending = useAssistantStore((s) => s.pending);
  const busy = useAssistantStore((s) => s.busy);
  const error = useAssistantStore((s) => s.error);
  const notice = useAssistantStore((s) => s.queuedNotice);
  const clearError = useAssistantStore((s) => s.dismissError);

  const voice = useVoice();
  const [typed, setTyped] = useState('');
  const [awaitingFinal, setAwaitingFinal] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  const submit = async (text: string): Promise<void> => {
    const value = text.trim();
    if (!value) return;
    setTyped('');
    voice.reset();
    await send(value);
  };

  useEffect(() => {
    if (!awaitingFinal || voice.listening) return;
    const text = voice.transcript.trim();
    setAwaitingFinal(false);
    if (text) void submit(text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awaitingFinal, voice.listening, voice.transcript]);

  useEffect(() => {
    scrollRef.current?.scrollToEnd({ animated: true });
  }, [turns.length, pending]);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={{ paddingHorizontal: spacing.md, paddingTop: spacing.xl, paddingBottom: spacing.sm }}>
        <H1>Ask Kit</H1>
      </View>

      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: spacing.md, gap: spacing.sm }}
        keyboardShouldPersistTaps="handled"
      >
        {turns.length === 0 ? (
          <Card style={{ gap: spacing.sm }}>
            <Body>Try saying:</Body>
            <Body muted small>“Tomorrow I have a client call at 3, gym in the evening, and remind me to pay rent on the 5th.”</Body>
            <Body muted small>“Move my client call to Friday.”</Body>
            <Body muted small>“What does my week look like?”</Body>
          </Card>
        ) : null}

        {turns.map((turn) => (
          <View
            key={turn.id}
            style={{
              alignSelf: turn.role === 'user' ? 'flex-end' : 'flex-start',
              maxWidth: '88%',
              backgroundColor: turn.role === 'user' ? theme.accent : theme.surface,
              borderColor: theme.border,
              borderWidth: turn.role === 'user' ? 0 : 1,
              borderRadius: radius.md,
              padding: spacing.md,
              gap: 4,
            }}
          >
            <Text style={{ color: turn.role === 'user' ? theme.accentText : theme.text, fontSize: 16, lineHeight: 22 }}>
              {turn.text}
            </Text>
            {turn.changes && turn.changes.length > 0 ? (
              <View style={{ gap: 2, marginTop: 4 }}>
                {turn.changes.map((c, i) => (
                  <Text
                    key={`${turn.id}-${i}`}
                    style={{ color: theme.textMuted, fontSize: 13 }}
                  >
                    · {c.summary}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
        ))}

        {pending ? (
          <Card style={{ gap: spacing.sm, borderColor: theme.accent }}>
            <Body small muted>
              Apply {pending.changes.length || 'this'} change{pending.changes.length === 1 ? '' : 's'}?
            </Body>
            <Row>
              <Button label="Confirm" onPress={() => void confirm()} loading={busy} />
              <Button label="Cancel" tone="ghost" onPress={() => void discard()} />
            </Row>
          </Card>
        ) : null}

        {notice ? <Body small muted>{notice}</Body> : null}
        {error ? (
          <PressableError message={error} onDismiss={clearError} color={theme.danger} />
        ) : null}
      </ScrollView>

      <View
        style={{
          padding: spacing.md,
          gap: spacing.sm,
          borderTopWidth: 1,
          borderTopColor: theme.border,
          backgroundColor: theme.surface,
        }}
      >
        {voice.listening ? (
          <Text style={[typography.small, { color: theme.text, textAlign: 'center' }]}>
            {voice.transcript || 'Listening…'}
          </Text>
        ) : null}
        {voice.error ? <Text style={[typography.small, { color: theme.danger }]}>{voice.error}</Text> : null}

        <Row style={{ justifyContent: 'center' }}>
          <MicButton
            listening={voice.listening}
            disabled={busy}
            onPress={() => {
              if (voice.listening) {
                voice.stop();
                setAwaitingFinal(true);
              } else {
                setAwaitingFinal(false);
                voice.reset();
                void voice.start();
              }
            }}
          />
        </Row>

        <Row>
          <TextInput
            accessibilityLabel="Type a message to Kit"
            placeholder="Ask or tell Kit anything"
            placeholderTextColor={theme.textMuted}
            value={typed}
            onChangeText={setTyped}
            onSubmitEditing={() => void submit(typed)}
            style={{
              flex: 1,
              minHeight: 44,
              borderRadius: radius.md,
              borderWidth: 1,
              borderColor: theme.border,
              backgroundColor: theme.bg,
              color: theme.text,
              paddingHorizontal: spacing.md,
              fontSize: 16,
            }}
          />
          <Button label="Send" onPress={() => void submit(typed)} disabled={!typed.trim()} loading={busy} />
        </Row>
      </View>
    </View>
  );
}

function PressableError({
  message,
  onDismiss,
  color,
}: {
  message: string;
  onDismiss: () => void;
  color: string;
}): React.ReactElement {
  return (
    <Text onPress={onDismiss} style={{ color, fontSize: 13 }}>
      {message} (tap to dismiss)
    </Text>
  );
}
