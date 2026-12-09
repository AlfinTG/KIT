import type { ItemDTO } from '@kit/shared';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api } from './api/client';

/** Action ids registered on the notification category. */
export const ACTIONS = {
  done: 'DONE',
  snooze: 'SNOOZE_10',
  reschedule: 'RESCHEDULE',
} as const;

export function configureNotifications(): void {
  if (Platform.OS === 'web') return;

  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

export async function ensurePermissions(): Promise<boolean> {
  if (Platform.OS === 'web') return false;

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('reminders', {
      name: 'Reminders',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#2F6F5E',
    });
  }

  const current = await Notifications.getPermissionsAsync();
  if (current.granted) {
    await registerCategories();
    return true;
  }
  const asked = await Notifications.requestPermissionsAsync();
  if (asked.granted) await registerCategories();
  return asked.granted;
}

async function registerCategories(): Promise<void> {
  await Notifications.setNotificationCategoryAsync('item-actions', [
    { identifier: ACTIONS.done, buttonTitle: 'Done' },
    { identifier: ACTIONS.snooze, buttonTitle: 'Snooze 10 min' },
    { identifier: ACTIONS.reschedule, buttonTitle: 'Reschedule', options: { opensAppToForeground: true } },
  ]);
}

/**
 * Local notifications are the offline-safe delivery path: they are scheduled on
 * the device, so a reminder still fires with no connection. The backend push is a
 * backup for the same instant, and both carry the same reminder id so a duplicate
 * can be recognised.
 */
export async function rescheduleLocalNotifications(items: ItemDTO[]): Promise<void> {
  if (Platform.OS === 'web') return;

  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {
    return;
  }

  const now = Date.now();
  for (const item of items) {
    if (item.status !== 'pending') continue;
    for (const reminder of item.reminders ?? []) {
      const fireAt = Date.parse(reminder.fireAtUtc);
      if (Number.isNaN(fireAt) || fireAt <= now) continue;

      await Notifications.scheduleNotificationAsync({
        content: {
          title: item.title,
          body: item.type === 'task' ? 'Time for this now.' : (item.location ?? 'Up next'),
          data: { itemId: item.id, reminderId: reminder.id, type: item.type },
          categoryIdentifier: 'item-actions',
          sound: 'default',
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(fireAt),
          channelId: Platform.OS === 'android' ? 'reminders' : undefined,
        },
      });
    }
  }
}

/** Registers this device for server-triggered pushes (briefings, cross-device backup). */
export async function registerPushToken(): Promise<void> {
  if (Platform.OS === 'web' || !Device.isDevice) return;

  try {
    const existing = await Notifications.getPermissionsAsync();
    if (!existing.granted) return;

    const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
    const token = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    await api('/push/register', {
      method: 'POST',
      body: { token: token.data, platform: Platform.OS === 'ios' ? 'ios' : 'android' },
    });
  } catch {
    // Push is additive: a simulator or missing EAS project must not block the app.
  }
}
