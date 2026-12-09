import { router } from 'expo-router';
import React, { useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { api } from '../src/api/client';
import { Body, Button, Card, Field, H1, H2, Row, Screen } from '../src/components/ui';
import { ensurePermissions } from '../src/notifications';
import { useAuth } from '../src/store/auth';
import { spacing, type as typography, useTheme } from '../src/theme';

type Step = 0 | 1 | 2;

export default function Onboarding(): React.ReactElement {
  const theme = useTheme();
  const user = useAuth((s) => s.user);
  const completeOnboarding = useAuth((s) => s.completeOnboarding);

  const [step, setStep] = useState<Step>(0);
  const [wakeTime, setWakeTime] = useState('07:00');
  const [sleepTime, setSleepTime] = useState('23:00');
  const [workHoursStart, setWorkStart] = useState('09:00');
  const [workHoursEnd, setWorkEnd] = useState('17:30');
  const [defaultBufferMin, setBuffer] = useState('10');
  const [dndStart, setDndStart] = useState('22:30');
  const [dndEnd, setDndEnd] = useState('07:00');
  const [briefingTime, setBriefing] = useState('07:30');
  const [reviewTime, setReview] = useState('20:00');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const finish = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      await api('/preferences', {
        method: 'PATCH',
        body: {
          wakeTime,
          sleepTime,
          workHoursStart,
          workHoursEnd,
          defaultBufferMin: Number(defaultBufferMin) || 10,
          dndStart,
          dndEnd,
          briefingTime,
          reviewTime,
        },
      });
      await completeOnboarding();
      router.replace('/today');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your preferences');
      setSaving(false);
    }
  };

  return (
    <Screen>
      <View style={{ paddingTop: spacing.xl, gap: spacing.xs }}>
        <H1>Hello{user?.name ? `, ${user.name.split(' ')[0]}` : ''}</H1>
        <Body muted>A few questions so Kit plans around your real day.</Body>
      </View>

      <Row style={{ gap: spacing.xs }}>
        {[0, 1, 2].map((i) => (
          <View
            key={i}
            style={{
              height: 3,
              flex: 1,
              borderRadius: 2,
              backgroundColor: i <= step ? theme.accent : theme.border,
            }}
          />
        ))}
      </Row>

      {step === 0 ? (
        <Card style={{ gap: spacing.md }}>
          <H2>Your rhythm</H2>
          <Field label="Wake up (HH:MM)" value={wakeTime} onChangeText={setWakeTime} keyboardType="numbers-and-punctuation" />
          <Field label="Sleep (HH:MM)" value={sleepTime} onChangeText={setSleepTime} keyboardType="numbers-and-punctuation" />
          <Field label="Work starts" value={workHoursStart} onChangeText={setWorkStart} keyboardType="numbers-and-punctuation" />
          <Field label="Work ends" value={workHoursEnd} onChangeText={setWorkEnd} keyboardType="numbers-and-punctuation" />
          <Body muted small>Timezone: {user?.timezone ?? 'UTC'} (from this device, changeable in Settings)</Body>
        </Card>
      ) : null}

      {step === 1 ? (
        <Card style={{ gap: spacing.md }}>
          <H2>How you like to work</H2>
          <Field
            label="Buffer between things (minutes)"
            value={defaultBufferMin}
            onChangeText={setBuffer}
            keyboardType="number-pad"
            hint="Kit leaves this much travel or breathing room between blocks."
          />
          <Field label="Quiet hours start" value={dndStart} onChangeText={setDndStart} keyboardType="numbers-and-punctuation" />
          <Field label="Quiet hours end" value={dndEnd} onChangeText={setDndEnd} keyboardType="numbers-and-punctuation" />
          <Field label="Morning briefing" value={briefingTime} onChangeText={setBriefing} keyboardType="numbers-and-punctuation" />
          <Field label="Evening review" value={reviewTime} onChangeText={setReview} keyboardType="numbers-and-punctuation" />
        </Card>
      ) : null}

      {step === 2 ? (
        <Card style={{ gap: spacing.md }}>
          <H2>Two permissions</H2>
          <Body>
            Kit needs the microphone to hear you, and notifications to remind you. Audio is transcribed on this
            device and never stored — Kit keeps only the words.
          </Body>
          <Body muted small>
            You can turn either off at any time. Nothing is recorded in the background; Kit only listens while you
            hold the button.
          </Body>
          <Button
            label={Platform.OS === 'web' ? 'Continue' : 'Allow microphone and notifications'}
            onPress={() => void ensurePermissions()}
            tone="secondary"
          />
          {error ? <Text style={[typography.small, { color: theme.danger }]}>{error}</Text> : null}
        </Card>
      ) : null}

      <Button
        label={step === 2 ? 'Start using Kit' : 'Continue'}
        loading={saving}
        onPress={() => {
          if (step === 2) void finish();
          else setStep((s) => (s + 1) as Step);
        }}
      />
      {step > 0 ? <Button label="Back" tone="ghost" onPress={() => setStep((s) => (s - 1) as Step)} /> : null}
    </Screen>
  );
}
