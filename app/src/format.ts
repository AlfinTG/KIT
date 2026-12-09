import type { ItemDTO } from '@kit/shared';
import { DateTime } from 'luxon';

export function zoneOf(userTimezone: string | null | undefined, fallback = 'UTC'): string {
  return userTimezone || fallback;
}

export function fmtTime(iso: string | null, zone: string): string {
  if (!iso) return '';
  return DateTime.fromISO(iso, { zone }).toLocaleString(DateTime.TIME_SIMPLE);
}

export function fmtDay(iso: string, zone: string): string {
  return DateTime.fromISO(iso, { zone }).toLocaleString({ weekday: 'long', day: 'numeric', month: 'long' });
}

export function fmtShort(iso: string, zone: string): string {
  return DateTime.fromISO(iso, { zone }).toLocaleString({ weekday: 'short', day: 'numeric', month: 'short' });
}

export function fmtRange(item: ItemDTO, zone: string): string {
  if (!item.startUtc) return item.deadlineUtc ? `Due ${fmtShort(item.deadlineUtc, zone)}` : 'No time set';
  const start = fmtTime(item.startUtc, zone);
  if (!item.endUtc) return start;
  return `${start} – ${fmtTime(item.endUtc, zone)}`;
}

export function dayLabel(iso: string, zone: string, now = DateTime.now()): string {
  const d = DateTime.fromISO(iso, { zone }).startOf('day');
  const today = now.setZone(zone).startOf('day');
  const diff = d.diff(today, 'days').days;
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff > 1 && diff < 7) return d.toFormat('cccc');
  return d.toLocaleString({ day: 'numeric', month: 'long' });
}

export function isSameDay(iso: string | null, date: DateTime, zone: string): boolean {
  if (!iso) return false;
  return DateTime.fromISO(iso, { zone }).hasSame(date, 'day');
}

export function itemsForDay(items: ItemDTO[], date: DateTime, zone: string): ItemDTO[] {
  return items
    .filter((i) => {
      const anchor = i.startUtc ?? i.deadlineUtc;
      return anchor ? isSameDay(anchor, date, zone) : false;
    })
    .sort((a, b) => Date.parse(a.startUtc ?? a.deadlineUtc ?? '') - Date.parse(b.startUtc ?? b.deadlineUtc ?? ''));
}

export function greeting(zone: string): string {
  const hour = DateTime.now().setZone(zone).hour;
  if (hour < 5) return 'Still up';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function nextUp(items: ItemDTO[], now = DateTime.now()): ItemDTO | null {
  const upcoming = items
    .filter((i) => i.status === 'pending' && i.startUtc && DateTime.fromISO(i.startUtc) > now)
    .sort((a, b) => Date.parse(a.startUtc!) - Date.parse(b.startUtc!));
  return upcoming[0] ?? null;
}

export function minutesUntil(iso: string, now = DateTime.now()): number {
  return Math.round(DateTime.fromISO(iso).diff(now, 'minutes').minutes);
}

export function humanUntil(iso: string, now = DateTime.now()): string {
  const mins = minutesUntil(iso, now);
  if (mins <= 0) return 'now';
  if (mins < 60) return `in ${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `in ${hours} h`;
  return `in ${Math.round(hours / 24)} d`;
}
