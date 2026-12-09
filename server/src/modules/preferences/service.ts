import type { PreferencesDTO, PreferencesUpdateInput } from '@kit/shared';
import type { Preferences } from '@prisma/client';
import { DateTime } from 'luxon';
import { prisma } from '../../db.js';
import { badRequest } from '../../lib/errors.js';

function toPreferencesDTO(p: Preferences): PreferencesDTO {
  return {
    userId: p.userId,
    wakeTime: p.wakeTime,
    sleepTime: p.sleepTime,
    workHoursStart: p.workHoursStart,
    workHoursEnd: p.workHoursEnd,
    focusHoursStart: p.focusHoursStart,
    focusHoursEnd: p.focusHoursEnd,
    defaultBufferMin: p.defaultBufferMin,
    defaultReminderEventMin: p.defaultReminderEventMin,
    defaultReminderTaskMin: p.defaultReminderTaskMin,
    dndStart: p.dndStart,
    dndEnd: p.dndEnd,
    briefingTime: p.briefingTime,
    reviewTime: p.reviewTime,
    voiceEnabled: p.voiceEnabled,
    autoConfirm: p.autoConfirm,
  };
}

/** Upsert-on-read so an account created before the row existed still works. */
export async function getPreferences(userId: string): Promise<PreferencesDTO> {
  const prefs = await prisma.preferences.upsert({
    where: { userId },
    update: {},
    create: { userId },
  });
  return toPreferencesDTO(prefs);
}

export async function updatePreferences(
  userId: string,
  input: PreferencesUpdateInput,
): Promise<PreferencesDTO> {
  // timezone/locale live on User, not Preferences, but the settings screen edits them together.
  const { timezone, locale, ...prefsInput } = input;

  if (prefsInput.focusHoursStart && prefsInput.focusHoursEnd && prefsInput.focusHoursStart >= prefsInput.focusHoursEnd) {
    throw badRequest('Focus hours must end after they start');
  }

  await prisma.$transaction(async (tx) => {
    await tx.preferences.upsert({
      where: { userId },
      update: prefsInput,
      create: { userId, ...prefsInput },
    });
    if (timezone !== undefined || locale !== undefined) {
      if (timezone !== undefined && !DateTime.now().setZone(timezone).isValid) {
        throw badRequest(`Unknown timezone: ${timezone}`);
      }
      await tx.user.update({ where: { id: userId }, data: { ...(timezone ? { timezone } : {}), ...(locale ? { locale } : {}) } });
    }
  });

  return getPreferences(userId);
}
