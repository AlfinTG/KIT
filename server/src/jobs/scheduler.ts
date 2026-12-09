import cron, { type ScheduledTask } from 'node-cron';
import { DateTime } from 'luxon';
import { prisma } from '../db.js';
import { dueReminders } from '../modules/notifications/reminder-service.js';
import { pushToUser } from '../modules/push/service.js';

/**
 * Every job claims a JobRun row before doing work. A crash mid-job therefore
 * re-runs once, but a completed job never runs twice for the same key — that is
 * what keeps briefings and reminder pushes from duplicating.
 */
async function claim(jobKey: string): Promise<boolean> {
  try {
    await prisma.jobRun.create({ data: { jobKey } });
    return true;
  } catch {
    return false;
  }
}

export async function deliverDueReminders(now = new Date()): Promise<number> {
  const due = await dueReminders(now);
  let delivered = 0;

  for (const { reminder, item } of due) {
    // Atomic claim: only one worker flips delivered.
    const claimed = await prisma.reminder.updateMany({
      where: { id: reminder.id, delivered: false },
      data: { delivered: true },
    });
    if (claimed.count === 0) continue;

    const at = DateTime.fromJSDate(reminder.fireAtUtc, { zone: 'utc' }).toISO();
    await pushToUser(item.userId, item.title, reminderBody(item.type, item.location), {
      type: 'reminder',
      itemId: item.id,
      reminderId: reminder.id,
      fireAtUtc: at,
    });
    delivered++;
  }
  return delivered;
}

function reminderBody(type: string, location: string | null): string {
  if (type === 'task') return 'Time for this now.';
  if (type === 'reminder') return 'Reminder';
  return location ? `Up next · ${location}` : 'Up next';
}

/** Morning briefing: what is fixed today, and the single most important task. */
export async function runBriefing(userId: string, zone: string): Promise<string> {
  const now = DateTime.now().setZone(zone);
  const start = now.startOf('day').toUTC().toJSDate();
  const end = now.endOf('day').toUTC().toJSDate();

  const [events, tasks] = await Promise.all([
    prisma.item.findMany({
      where: { userId, status: 'pending', type: 'event', startUtc: { gte: start, lte: end } },
      orderBy: { startUtc: 'asc' },
    }),
    prisma.item.findMany({
      where: { userId, status: 'pending', type: 'task' },
      orderBy: [{ priority: 'asc' }, { deadlineUtc: 'asc' }],
      take: 1,
    }),
  ]);

  if (events.length === 0 && tasks.length === 0) {
    return 'Good morning. Nothing fixed on the calendar today — a good day for deep work.';
  }

  const parts: string[] = ['Good morning.'];
  if (events.length > 0) {
    const first = DateTime.fromJSDate(events[0]!.startUtc!, { zone });
    parts.push(
      `You have ${events.length} meeting${events.length === 1 ? '' : 's'}, the first at ${first.toLocaleString(DateTime.TIME_SIMPLE)}.`,
    );
  } else {
    parts.push('No meetings today.');
  }
  const top = tasks[0];
  if (top) {
    const due = top.deadlineUtc
      ? `, due ${DateTime.fromJSDate(top.deadlineUtc, { zone }).toFormat('cccc')}`
      : '';
    parts.push(`Your top task is ${top.title.toLowerCase()}${due}.`);
  }
  return parts.join(' ');
}

/** Evening review: what got done, and what rolls over. */
export async function runEveningReview(userId: string, zone: string): Promise<{ summary: string; missed: string[] }> {
  const now = DateTime.now().setZone(zone);
  const start = now.startOf('day').toUTC().toJSDate();
  const end = now.endOf('day').toUTC().toJSDate();

  const [done, missed] = await Promise.all([
    prisma.item.count({ where: { userId, status: 'done', updatedAt: { gte: start, lte: end } } }),
    prisma.item.findMany({
      where: {
        userId,
        status: 'pending',
        OR: [{ deadlineUtc: { lte: end } }, { startUtc: { gte: start, lte: end } }],
      },
      orderBy: [{ priority: 'asc' }],
      take: 10,
    }),
  ]);

  const summary =
    done === 0 && missed.length === 0
      ? 'That is the day. Nothing outstanding.'
      : `You finished ${done} ${done === 1 ? 'item' : 'items'} today.`;
  const rollover = missed.map((m) => m.title);
  return { summary: rollover.length > 0 ? `${summary} ${rollover.length} thing${rollover.length === 1 ? ' is' : 's are'} moving to tomorrow.` : summary, missed: rollover };
}

async function runPerUser(prefix: string, field: 'briefingTime' | 'reviewTime', action: (userId: string, zone: string) => Promise<void>): Promise<void> {
  const prefs = await prisma.preferences.findMany({ include: { user: true } });
  for (const p of prefs) {
    const zone = p.user.timezone;
    const local = DateTime.now().setZone(zone);
    const target = p[field];
    if (local.toFormat('HH:mm') !== target) continue;

    const key = `${prefix}:${p.userId}:${local.toISODate()}`;
    if (!(await claim(key))) continue;

    try {
      await action(p.userId, zone);
    } catch (err) {
      // Release the claim so the next tick can retry a transient failure.
      await prisma.jobRun.deleteMany({ where: { jobKey: key } });
      console.error(JSON.stringify({ evt: 'job.failed', job: prefix, message: err instanceof Error ? err.message : 'unknown' }));
    }
  }
}

let tasks: ScheduledTask[] = [];

export function startJobs(): void {
  if (tasks.length > 0) return;

  // Reminders: every 30 seconds so "10 minutes before" stays accurate.
  tasks.push(
    cron.schedule('*/30 * * * * *', () => {
      void deliverDueReminders().catch((err) =>
        console.error(JSON.stringify({ evt: 'job.failed', job: 'reminders', message: String(err) })),
      );
    }),
  );

  tasks.push(
    cron.schedule('* * * * *', () => {
      void runPerUser('briefing', 'briefingTime', async (userId, zone) => {
        const text = await runBriefing(userId, zone);
        await pushToUser(userId, 'Your day ahead', text, { type: 'briefing' });
      });
    }),
  );

  tasks.push(
    cron.schedule('* * * * *', () => {
      void runPerUser('review', 'reviewTime', async (userId, zone) => {
        const { summary, missed } = await runEveningReview(userId, zone);
        await pushToUser(userId, 'Evening review', summary, { type: 'review', missed });
      });
    }),
  );

  console.info(JSON.stringify({ evt: 'jobs.started', count: tasks.length }));
}

export function stopJobs(): void {
  for (const t of tasks) t.stop();
  tasks = [];
}
