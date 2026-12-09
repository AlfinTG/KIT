import { Redirect } from 'expo-router';
import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useAuth } from '../src/store/auth';
import { useTheme } from '../src/theme';

/**
 * Single decision point for where the app opens: sign in, onboard, or work.
 * Keeping it here means no screen has to guess about auth state.
 */
export default function Index(): React.ReactElement {
  const theme = useTheme();
  const status = useAuth((s) => s.status);
  const user = useAuth((s) => s.user);

  if (status === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.bg }}>
        <ActivityIndicator color={theme.accent} />
      </View>
    );
  }

  if (status === 'signedOut' || !user) return <Redirect href="/sign-in" />;
  if (!user.onboardingCompleted) return <Redirect href="/onboarding" />;
  return <Redirect href="/today" />;
}
