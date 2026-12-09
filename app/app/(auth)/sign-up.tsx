import { Link, router } from 'expo-router';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { Body, Button, Card, Field, H1, Row, Screen } from '../../src/components/ui';
import { useAuth } from '../../src/store/auth';
import { spacing, type as typography, useTheme } from '../../src/theme';

function detectTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export default function SignUp(): React.ReactElement {
  const theme = useTheme();
  const signUp = useAuth((s) => s.signUp);
  const busy = useAuth((s) => s.busy);
  const error = useAuth((s) => s.error);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const submit = async (): Promise<void> => {
    try {
      await signUp({ name, email: email.trim().toLowerCase(), password, timezone: detectTimezone(), locale: 'en-US' });
      router.replace('/onboarding');
    } catch {
      /* surfaced from the store */
    }
  };

  const valid = name.trim().length > 0 && email.includes('@') && password.length >= 8;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen>
        <View style={{ paddingTop: spacing.xl, gap: spacing.xs }}>
          <H1>Create your account</H1>
          <Body muted>Kit learns your rhythm and handles the calendar.</Body>
        </View>

        <Card style={{ gap: spacing.md }}>
          <Field label="Name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" />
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
            autoComplete="new-password"
            hint="At least 8 characters."
          />
          {error ? <Text style={[typography.small, { color: theme.danger }]}>{error}</Text> : null}
          <Button label="Continue" onPress={() => void submit()} disabled={!valid} loading={busy} />
        </Card>

        <Row style={{ justifyContent: 'center' }}>
          <Body muted small>Already have an account?</Body>
          <Link href="/sign-in" style={{ color: theme.accent, fontWeight: '600' }}>
            Sign in
          </Link>
        </Row>
      </Screen>
    </KeyboardAvoidingView>
  );
}
