import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { configureNotifications, ensurePermissions, registerPushToken, rescheduleLocalNotifications } from '../src/notifications';
import { useAuth } from '../src/store/auth';
import { useSchedule } from '../src/store/schedule';
import { useTheme } from '../src/theme';

export default function RootLayout(): React.ReactElement {
  const theme = useTheme();
  const status = useAuth((s) => s.status);
  const bootstrap = useAuth((s) => s.bootstrap);
  const loadLocal = useSchedule((s) => s.loadLocal);
  const refresh = useSchedule((s) => s.refresh);
  const items = useSchedule((s) => s.items);

  useEffect(() => {
    configureNotifications();
    void bootstrap();
    void loadLocal();
  }, [bootstrap, loadLocal]);

  useEffect(() => {
    if (status !== 'signedIn') return;
    void refresh();
    if (Platform.OS !== 'web') {
      void ensurePermissions().then((granted) => {
        if (granted) void registerPushToken();
      });
    }
  }, [status, refresh]);

  // Mirror the server's reminder set into the device's local notification queue.
  useEffect(() => {
    if (status !== 'signedIn' || items.length === 0) return;
    void rescheduleLocalNotifications(items);
  }, [items, status]);

  return (
    <SafeAreaProvider>
      <StatusBar style={theme.mode === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.bg } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)/sign-in" />
        <Stack.Screen name="(auth)/sign-up" />
        <Stack.Screen name="onboarding" />
        <Stack.Screen name="(main)" />
        <Stack.Screen name="item/[id]" options={{ presentation: 'modal' }} />
        <Stack.Screen name="memory" />
      </Stack>
    </SafeAreaProvider>
  );
}
