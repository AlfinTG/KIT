import { Tabs } from 'expo-router';
import React from 'react';
import { useTheme } from '../../src/theme';

export default function MainTabs(): React.ReactElement {
  const theme = useTheme();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: theme.bg },
        tabBarActiveTintColor: theme.accent,
        tabBarInactiveTintColor: theme.textMuted,
        tabBarStyle: {
          backgroundColor: theme.surface,
          borderTopColor: theme.border,
          height: 62,
          paddingBottom: 8,
          paddingTop: 8,
        },
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
      }}
    >
      <Tabs.Screen name="today" options={{ title: 'Today' }} />
      <Tabs.Screen name="calendar" options={{ title: 'Calendar' }} />
      <Tabs.Screen name="tasks" options={{ title: 'Tasks' }} />
      <Tabs.Screen name="money" options={{ title: 'Money' }} />
      <Tabs.Screen name="activity" options={{ title: 'Kit Activity' }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings' }} />
      {/* Chat lives inside Kit (reachable from Today); keep it out of the tab bar. */}
      <Tabs.Screen name="assistant" options={{ href: null }} />
    </Tabs>
  );
}
