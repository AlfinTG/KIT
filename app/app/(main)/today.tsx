import { DateTime } from 'luxon';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { ItemRow } from '../../src/components/ItemRow';
import { MicButton } from '../../src/components/MicButton';
import { Body, Button, Card, Empty, H1, Row, Screen } from '../../src/components/ui';
import { fmtRange, greeting, humanUntil, itemsForDay, nextUp } from '../../src/format';
import { useAssistantStore } from '../../src/store/assistant';
import { useAuth } from '../../src/store/auth';
import { useSchedule } from '../../src/store/schedule';
import { radius, spacing, type as typography, useTheme } from '../../src/theme';
import { useVoice } from '../../src/voice/useVoice';

export default function Today(): React.ReactElement {
  const theme = useTheme();
  const user = useAuth((s) => s.user);
  const items = useSchedule((s) => s.items);
  const offline = useSchedule((s) => s.offline);

  const voice = useVoice();
  const send = useAssistantStore((s) => s.send);
  const confirm = useAssistantStore((s) => s.confirm);
  const discard = useAssistantStore((s) => s.discard);
  const pending = useAssistantStore((s) => s.pending);
  const busy = useAssistantStore((s) => s.busy);
  const notice = useAssistantStore((s) => s.queuedNotice);
  const error = useAssistantStore((s) => s.error);

  const [typed, setTyped] = useState('');
  const [awaitingFinal, setAwaitingFinal] = useState(false);
  const lastSent = useRef<string | null>(null);

  const zone = user?.timezone ?? 'UTC';
  const today = DateTime.now().setZone(zone);
  const todays = useMemo(() => itemsForDay(items, today, zone), [items, today, zone]);
  const upcoming = useMemo(() => nextUp(items.filter((i) => i.status === 'pending')), [items]);

  const submit = async (text: string): Promise<void> => {
    const value = text.trim();
    if (!value) return;
    lastSent.current = value;
    setTyped('');
    voice.reset();
    await send(value);
  };

  // Send automatically once silence has closed the recording.
  useEffect(() => {
    if (!awaitingFinal) return;
    if (voice.listening) return;
    const text = voice.transcript.trim();
    setAwaitingFinal(false);
    if (text) void submit(text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awaitingFinal, voice.listening, voice.transcript]);

  const onMic = (): void => {
    if (voice.listening) {
      voice.stop();
      setAwaitingFinal(true);
    } else {
      setAwaitingFinal(false);
      voice.reset();
      void voice.start();
    }
  };

  return (
    <Screen>
      <View style={{ paddingTop: spacing.md, gap: 2 }}>
        <H1>
          {greeting(zone)}
          {user?.name ? `, ${user.name.split(' ')[0]}` : ''}
        </H1>
        <Body muted>{today.toLocaleString({ weekday: 'long', day: 'numeric', month: 'long' })}</Body>
        {offline ? <Body small muted>Offline — showing your saved schedule.</Body> : null}
      </View>

      {upcoming ? (
        <Card style={{ gap: spacing.xs }}>
          <Text style={[typography.small, { color: theme.textMuted }]}>Next up</Text>
          <Text style={[typography.title, { color: theme.text }]}>{upcoming.title}</Text>
          <Body muted small>
            {fmtRange(upcoming, zone)} · {humanUntil(upcoming.startUtc ?? upcoming.deadlineUtc ?? '')}
          </Body>
        </Card>
      ) : null}

      <MicButton listening={voice.listening} disabled={busy} onPress={onMic} />

      <View style={{ minHeight: 46, justifyContent: 'center' }}>
        {voice.listening ? (
          <Text style={[typography.body, { color: theme.text, textAlign: 'center' }]}>
            {voice.transcript || 'Listening…'}
          </Text>
        ) : busy ? (
          <Text style={[typography.small, { color: theme.textMuted, textAlign: 'center' }]}>Kit is thinking…</Text>
        ) : voice.error ? (
          <Text style={[typography.small, { color: theme.danger, textAlign: 'center' }]}>{voice.error}</Text>
        ) : (
          <Text style={[typography.small, { color: theme.textMuted, textAlign: 'center' }]}>
            Tap to speak, or type below
          </Text>
        )}
      </View>

      {notice ? <Body small muted>{notice}</Body> : null}
      {error ? <Text style={[typography.small, { color: theme.danger }]}>{error}</Text> : null}

      {pending ? (
        <Card style={{ gap: spacing.sm, borderColor: theme.accent }}>
          <Text style={[typography.small, { color: theme.textMuted }]}>Ready when you are</Text>
          {pending.changes.length > 0 ? (
            pending.changes.map((c, i) => (
              <Text key={`${c.summary}-${i}`} style={[typography.body, { color: theme.text }]}>
                • {c.summary}
              </Text>
            ))
          ) : (
            <Body>Apply the change you asked for?</Body>
          )}
          <Row style={{ marginTop: spacing.xs }}>
            <Button label="Confirm" onPress={() => void confirm()} loading={busy} />
            <Button label="Cancel" tone="ghost" onPress={() => void discard()} />
          </Row>
        </Card>
      ) : null}

      <Row style={{ gap: spacing.sm }}>
        <TextInput
          accessibilityLabel="Type a message to Kit"
          placeholder="e.g. Move my client call to Friday"
          placeholderTextColor={theme.textMuted}
          value={typed}
          onChangeText={setTyped}
          onSubmitEditing={() => void submit(typed)}
          style={{
            flex: 1,
            minHeight: 46,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: theme.border,
            backgroundColor: theme.surface,
            color: theme.text,
            paddingHorizontal: spacing.md,
            fontSize: 16,
          }}
        />
        <Button label="Send" onPress={() => void submit(typed)} disabled={!typed.trim()} loading={busy} />
      </Row>

      <Button label="Plan my day" tone="secondary" onPress={() => void submit('Plan my day')} disabled={busy} />

      <View style={{ gap: spacing.sm }}>
        <Text style={[typography.subtitle, { color: theme.text }]}>Today</Text>
        {todays.length === 0 ? (
          <Empty title="Nothing scheduled" hint="Speak, or press Plan my day." />
        ) : (
          todays.map((item) => <ItemRow key={`${item.id}-${item.startUtc ?? item.deadlineUtc}`} item={item} zone={zone} />)
        )}
      </View>
    </Screen>
  );
}
