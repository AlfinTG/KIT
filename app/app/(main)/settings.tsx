import { Link, router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Alert, Share, Switch, Text, View } from 'react-native';
import type { PreferencesDTO } from '@kit/shared';
import { api, API_URL, authHeader } from '../../src/api/client';
import { Body, Button, Card, Divider, Field, H1, H2, Row, Screen } from '../../src/components/ui';
import { outboxCount } from '../../src/db/database';
import { useAuth } from '../../src/store/auth';
import { useSchedule } from '../../src/store/schedule';
import { spacing, type as typography, useTheme } from '../../src/theme';
import { setSpeechEnabled } from '../../src/voice/useVoice';

export default function Settings(): React.ReactElement {
  const theme = useTheme();
  const user = useAuth((s) => s.user);
  const setUser = useAuth((s) => s.setUser);
  const signOut = useAuth((s) => s.signOut);
  const prefs = useSchedule((s) => s.preferences);
  const setPreferences = useSchedule((s) => s.setPreferences);
  const refresh = useSchedule((s) => s.refresh);

  const [name, setName] = useState(user?.name ?? '');
  const [timezone, setTimezone] = useState(user?.timezone ?? 'UTC');
  const [buffer, setBuffer] = useState(String(prefs?.defaultBufferMin ?? 10));
  const [briefing, setBriefing] = useState(prefs?.briefingTime ?? '07:30');
  const [review, setReview] = useState(prefs?.reviewTime ?? '20:00');
  const [dndStart, setDndStart] = useState(prefs?.dndStart ?? '22:30');
  const [dndEnd, setDndEnd] = useState(prefs?.dndEnd ?? '07:00');
  const [autoConfirm, setAutoConfirm] = useState(prefs?.autoConfirm ?? false);
  const [spokenReplies, setSpokenReplies] = useState(true);
  const [queued, setQueued] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void outboxCount().then(setQueued);
  }, []);

  useEffect(() => {
    if (prefs) {
      setBuffer(String(prefs.defaultBufferMin));
      setBriefing(prefs.briefingTime);
      setReview(prefs.reviewTime);
      setDndStart(prefs.dndStart ?? '');
      setDndEnd(prefs.dndEnd ?? '');
      setAutoConfirm(prefs.autoConfirm);
    }
  }, [prefs]);

  const save = async (): Promise<void> => {
    setSaving(true);
    setSaved(false);
    try {
      await api('/me', { method: 'PATCH', body: { name, timezone } });
      const next = await api<PreferencesDTO>('/preferences', {
        method: 'PATCH',
        body: {
          defaultBufferMin: Number(buffer) || 10,
          briefingTime: briefing,
          reviewTime: review,
          dndStart: dndStart || null,
          dndEnd: dndEnd || null,
          autoConfirm,
        },
      });
      setPreferences(next);
      if (user) setUser({ ...user, name, timezone });
      setSpeechEnabled(spokenReplies);
      setSaved(true);
      await refresh();
    } catch (err) {
      Alert.alert('Could not save', err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setSaving(false);
    }
  };

  const exportData = async (kind: 'json' | 'ics'): Promise<void> => {
    try {
      const res = await fetch(`${API_URL}/export/${kind}`, {
        headers: authHeader(),
      });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const text = await res.text();
      await Share.share({ message: text, title: `Kit export.${kind}` });
    } catch (err) {
      Alert.alert('Export failed', err instanceof Error ? err.message : 'Unknown error');
    }
  };

  const deleteAccount = (): void => {
    Alert.alert(
      'Delete your account?',
      'This removes your schedule, reminders, conversations and memory. It cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete everything',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                await api('/account', { method: 'DELETE', body: { confirm: 'DELETE' } });
                await signOut();
                router.replace('/sign-in');
              } catch (err) {
                Alert.alert('Could not delete', err instanceof Error ? err.message : 'Unknown error');
              }
            })();
          },
        },
      ],
    );
  };

  return (
    <Screen>
      <View style={{ paddingTop: spacing.md }}>
        <H1>Settings</H1>
      </View>

      <Card style={{ gap: spacing.md }}>
        <H2>You</H2>
        <Field label="Name" value={name} onChangeText={setName} />
        <Field label="Timezone (IANA)" value={timezone} onChangeText={setTimezone} autoCapitalize="none" hint="e.g. Europe/London" />
        <Row style={{ justifyContent: 'space-between' }}>
          <Body muted small>
            Signed in as {user?.email}
          </Body>
        </Row>
        <Divider />
        <Link href="/memory" style={{ color: theme.accent, fontWeight: '600' }}>
          What Kit knows about me
        </Link>
      </Card>

      <Card style={{ gap: spacing.md }}>
        <H2>Assistant</H2>
        <Row style={{ justifyContent: 'space-between', gap: spacing.md }}>
          <View style={{ flex: 1 }}>
            <Body>Auto-confirm simple changes</Body>
            <Body muted small>Skip the preview when one clear action is understood.</Body>
          </View>
          <Switch value={autoConfirm} onValueChange={setAutoConfirm} accessibilityLabel="Auto-confirm simple changes" />
        </Row>
        <Row style={{ justifyContent: 'space-between', gap: spacing.md }}>
          <View style={{ flex: 1 }}>
            <Body>Speak replies aloud</Body>
            <Body muted small>Kit reads its answer back to you.</Body>
          </View>
          <Switch
            value={spokenReplies}
            onValueChange={(v) => {
              setSpokenReplies(v);
              setSpeechEnabled(v);
            }}
            accessibilityLabel="Speak replies aloud"
          />
        </Row>
      </Card>

      <Card style={{ gap: spacing.md }}>
        <H2>Planning</H2>
        <Field label="Buffer between things (minutes)" value={buffer} onChangeText={setBuffer} keyboardType="number-pad" />
        <Field label="Morning briefing (HH:MM)" value={briefing} onChangeText={setBriefing} />
        <Field label="Evening review (HH:MM)" value={review} onChangeText={setReview} />
        <Field label="Quiet hours start" value={dndStart} onChangeText={setDndStart} placeholder="22:30" />
        <Field label="Quiet hours end" value={dndEnd} onChangeText={setDndEnd} placeholder="07:00" />
      </Card>

      <Button label={saving ? 'Saving…' : saved ? 'Saved' : 'Save changes'} onPress={() => void save()} loading={saving} />

      <Card style={{ gap: spacing.sm }}>
        <H2>Your data</H2>
        {queued > 0 ? <Body muted small>{queued} message(s) waiting to be sent when you reconnect.</Body> : null}
        <Row style={{ gap: spacing.sm }}>
          <Button label="Export JSON" tone="secondary" onPress={() => void exportData('json')} />
          <Button label="Export .ics" tone="secondary" onPress={() => void exportData('ics')} />
        </Row>
        <Body muted small>
          Exports contain everything you own: events, tasks, reminders, memory and the change history.
        </Body>
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <H2>Account</H2>
        <Button label="Sign out" tone="secondary" onPress={() => void signOut().then(() => router.replace('/sign-in'))} />
        <Button label="Delete account" tone="danger" onPress={deleteAccount} />
      </Card>

      <Text style={[typography.small, { color: theme.textMuted, textAlign: 'center' }]}>
        Kit 1.0 · {API_URL}
      </Text>
    </Screen>
  );
}

