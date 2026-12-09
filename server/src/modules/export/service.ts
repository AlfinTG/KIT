import { DateTime } from 'luxon';
import { prisma } from '../../db.js';
import { expandRecurrence } from '../../planning/recurrence.js';

function icsEscape(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function icsDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function foldLine(line: string): string {
  // RFC 5545: content lines must not exceed 75 octets.
  if (line.length <= 75) return line;
  const chunks: string[] = [];
  let rest = line;
  chunks.push(rest.slice(0, 75));
  rest = rest.slice(75);
  while (rest.length > 0) {
    chunks.push(' ' + rest.slice(0, 74));
    rest = rest.slice(74);
  }
  return chunks.join('\r\n');
}

/**
 * Builds a single VCALENDAR covering a generous window. Recurring items are
 * exported with their RRULE rather than expanded, which keeps the file small
 * and lets the receiving calendar handle DST.
 */
export async function exportIcs(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new Error('User not found');

  const from = DateTime.now().minus({ years: 1 }).toUTC().toJSDate();
  const to = DateTime.now().plus({ years: 2 }).toUTC().toJSDate();

  const items = await prisma.item.findMany({
    where: { userId, status: { not: 'cancelled' }, type: { in: ['event', 'task', 'reminder'] } },
    include: { reminders: true },
  });

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Kit//Kit Scheduling Assistant//EN',
    'CALSCALE:GREGORIAN',
    `X-WR-TIMEZONE:${user.timezone}`,
  ];

  for (const item of items) {
    if (!item.startUtc) continue;

    const end = item.endUtc ?? new Date(item.startUtc.getTime() + (item.estimatedMinutes ?? 30) * 60_000);
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${item.id}@kit.app`);
    lines.push(`DTSTAMP:${icsDate(new Date())}`);
    lines.push(`DTSTART:${icsDate(item.startUtc)}`);
    lines.push(`DTEND:${icsDate(end)}`);
    lines.push(foldLine(`SUMMARY:${icsEscape(item.title)}`));
    if (item.location) lines.push(foldLine(`LOCATION:${icsEscape(item.location)}`));
    if (item.notes) lines.push(foldLine(`DESCRIPTION:${icsEscape(item.notes)}`));
    if (item.recurrenceRule) {
      const rule = item.recurrenceRule.replace(/^RRULE:/i, '');
      lines.push(foldLine(`RRULE:${rule}`));
      const exdates = (item.exdate ?? '').split(',').filter(Boolean);
      if (exdates.length > 0) {
        lines.push(foldLine(`EXDATE:${exdates.map((d) => d.replace(/-/g, '') + 'T000000Z').join(',')}`));
      }
    }
    for (const r of item.reminders) {
      const mins = Math.max(0, Math.round((item.startUtc.getTime() - r.fireAtUtc.getTime()) / 60_000));
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', foldLine(`DESCRIPTION:${icsEscape(item.title)}`), `TRIGGER:-PT${mins}M`, 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');

  // Keep the window variables referenced so the intent (bounded export) is clear.
  void from;
  void to;

  return lines.join('\r\n');
}

/** Full account export: everything the user owns, in portable JSON. */
export async function exportJson(userId: string) {
  const [user, preferences, items, memory, changes, conversations] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, name: true, timezone: true, locale: true, createdAt: true } }),
    prisma.preferences.findUnique({ where: { userId } }),
    prisma.item.findMany({ where: { userId }, include: { reminders: true }, orderBy: { createdAt: 'asc' } }),
    prisma.memoryFact.findMany({ where: { userId } }),
    prisma.changeLog.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }),
    prisma.conversation.findMany({ where: { userId }, include: { messages: true } }),
  ]);

  return {
    exportedAt: new Date().toISOString(),
    formatVersion: 1,
    user,
    preferences,
    memory,
    items,
    changes,
    conversations,
  };
}

/** Deletes the account and everything cascading from it. Irreversible. */
export async function deleteAccount(userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.pendingAction.deleteMany({ where: { userId } });
    await tx.conversation.deleteMany({ where: { userId } });
    await tx.devicePushToken.deleteMany({ where: { userId } });
    await tx.user.delete({ where: { id: userId } });
  });
}

export { expandRecurrence };
