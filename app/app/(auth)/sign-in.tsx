import { Link, router } from 'expo-router';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { Body, Button, Card, Field, H1, Row, Screen } from '../../src/components/ui';
import { useAuth } from '../../src/store/auth';
import { spacing, type as typography, useTheme } from '../../src/theme';

export default function SignIn(): React.ReactElement {
  const theme = useTheme();
  const signIn = useAuth((s) => s.signIn);
  const busy = useAuth((s) => s.busy);
  const error = useAuth((s) => s.error);

  const [email, setEmail] = useState('demo@kit.app');
  const [password, setPassword] = useState('password123');

  const submit = async (): Promise<void> => {
    try {
      await signIn(email, password);
      router.replace('/today');
    } catch {
      /* error is surfaced from the store */
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen>
        <View style={{ paddingTop: spacing.xl, gap: spacing.xs }}>
          <H1>Kit</H1>
          <Body muted>Your schedule, spoken.</Body>
        </View>

        <Card style={{ gap: spacing.md }}>
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
          />
          <Field
            label="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            onSubmitEditing={() => void submit()}
          />
          {error ? <Text style={[typography.small, { color: theme.danger }]}>{error}</Text> : null}
          <Button label="Sign in" onPress={() => void submit()} loading={busy} />
        </Card>

        <Row style={{ justifyContent: 'center' }}>
          <Body muted small>New here?</Body>
          <Link href="/sign-up" style={{ color: theme.accent, fontWeight: '600' }}>
            Create an account
          </Link>
        </Row>

        <Body muted small>
          Demo account: demo@kit.app / password123 — seeded with a week of sample events, tasks and reminders.
        </Body>
      </Screen>
    </KeyboardAvoidingView>
  );
}
