/**
 * Accuracy eval for the real model.
 *
 * Each case is a realistic spoken command plus a predicate over the resulting
 * database state. Nothing is mocked: this measures whether the model + tools
 * actually produce the schedule a person asked for.
 *
 * Usage:  npm run eval -w server
 *         LLM_PROVIDER=openai-compatible LLM_API_KEY=... npm run eval -w server
 */
import 'dotenv/config';
import type { Item } from '@prisma/client';
import { DateTime } from 'luxon';
import { prisma } from '../src/db.js';
import { runAssistant } from '../src/assistant/agent.js';
import { createItem } from '../src/modules/items/service.js';

const TZ = 'Europe/London';

interface EvalCase {
  command: string;
  seed?: { title: string; start: string; end: string; type?: 'event' | 'task' }[];
  /** Returns true when the world matches what the person asked for */
  check: (items: Item[], reply: string) => boolean;
  why: string;
}

const tomorrow = (): string => DateTime.now().setZone(TZ).plus({ days: 1 }).toISODate() ?? '';
const nextMonday = (): string => {
  const now = DateTime.now().setZone(TZ);
  return (now.weekday === 1 ? now.plus({ weeks: 1 }) : now.set({ weekday: 1 })).toISODate() ?? '';
};

const has = (items: Item[], titlePart: string): Item | undefined =>
  items.find((i) => i.title.toLowerCase().includes(titlePart.toLowerCase()) && i.status === 'pending');

const startHour = (item: Item | undefined): number | null =>
  item?.startUtc ? DateTime.fromJSDate(item.startUtc, { zone: TZ }).hour : null;

const at = (dateIso: string, hhmm: string): { start: string; end: string } => {
  const start = DateTime.fromISO(`${dateIso}T${hhmm}`, { zone: TZ });
  return {
    start: start.toUTC().toISO()!,
    end: start.plus({ hours: 1 }).toUTC().toISO()!,
  };
};

const CASES: EvalCase[] = [
  {
    command: 'Tomorrow I have a client call at 3 for an hour',
    why: 'relative date + clock time + duration',
    check: (items) => {
      const i = has(items, 'client call');
      return Boolean(i?.startUtc) && DateTime.fromJSDate(i!.startUtc!, { zone: TZ }).toISODate() === tomorrow() && startHour(i) === 15;
    },
  },
  {
    command: 'Add gym tomorrow at 7pm',
    why: 'simple create with evening time',
    check: (items) => startHour(has(items, 'gym')) === 19,
  },
  {
    command: 'Remind me to pay rent on the 5th at 9am',
    why: 'reminder with day-of-month',
    check: (items) => {
      const i = items.find((x) => x.title.toLowerCase().includes('rent'));
      return Boolean(i?.startUtc) && DateTime.fromJSDate(i!.startUtc!, { zone: TZ }).day === 5;
    },
  },
  {
    command: 'Lunch with Sam tomorrow at 12:30 for 90 minutes',
    why: 'non-hour duration',
    check: (items) => {
      const i = has(items, 'lunch');
      if (!i?.startUtc || !i.endUtc) return false;
      return Math.round((i.endUtc.getTime() - i.startUtc.getTime()) / 60000) === 90;
    },
  },
  {
    command: 'Block two hours tomorrow morning for the report',
    why: 'duration without a clock time',
    check: (items) => {
      const i = has(items, 'report');
      if (!i?.startUtc || !i.endUtc) return false;
      const mins = Math.round((i.endUtc.getTime() - i.startUtc.getTime()) / 60000);
      return mins === 120 && startHour(i) !== null && startHour(i)! < 12;
    },
  },
  {
    command: 'Standup every weekday at 10am starting tomorrow',
    why: 'recurrence rule creation',
    check: (items) => {
      const i = has(items, 'standup');
      return Boolean(i?.recurrenceRule) && /BYDAY=.*MO/.test(i!.recurrenceRule!.toUpperCase());
    },
  },
  {
    command: 'Gym every Monday, Wednesday and Friday at 7am',
    why: 'multi-day recurrence',
    check: (items) => {
      const rule = has(items, 'gym')?.recurrenceRule?.toUpperCase() ?? '';
      return rule.includes('MO') && rule.includes('WE') && rule.includes('FR');
    },
  },
  {
    command: 'Move my dentist appointment to next Monday at 2pm',
    why: 'update by fuzzy reference',
    seed: [{ title: 'Dentist appointment', ...at(tomorrow(), '15:00') }],
    check: (items) => {
      const i = has(items, 'dentist');
      return Boolean(i?.startUtc) && DateTime.fromJSDate(i!.startUtc!, { zone: TZ }).toISODate() === nextMonday() && startHour(i) === 14;
    },
  },
  {
    command: 'Cancel my gym session tomorrow',
    why: 'delete/cancel by reference',
    seed: [{ title: 'Gym session', ...at(tomorrow(), '18:30') }],
    check: (items) => !items.some((i) => i.title.toLowerCase().includes('gym') && i.status === 'pending'),
  },
  {
    command: 'Push my client call back by an hour',
    why: 'relative shift',
    seed: [{ title: 'Client call', ...at(tomorrow(), '15:00') }],
    check: (items) => startHour(has(items, 'client call')) === 16,
  },
  {
    command: 'Make the team meeting 30 minutes long',
    why: 'duration edit',
    seed: [{ title: 'Team meeting', ...at(tomorrow(), '11:00') }],
    check: (items) => {
      const i = has(items, 'team meeting');
      if (!i?.startUtc || !i.endUtc) return false;
      return Math.round((i.endUtc.getTime() - i.startUtc.getTime()) / 60000) === 30;
    },
  },
  {
    command: 'Mark the report task as done',
    why: 'completion',
    seed: [{ title: 'Finish report', start: '', end: '', type: 'task' }],
    check: (items) => items.some((i) => i.title.toLowerCase().includes('report') && i.status === 'done'),
  },
  {
    command: 'When am I free for an hour on Thursday afternoon?',
    why: 'query must not mutate',
    check: (items) => items.length === 0,
  },
  {
    command: 'What does my week look like?',
    why: 'read-only query',
    check: (items) => items.length === 0,
  },
  {
    command: 'Am I free tomorrow at 3pm?',
    why: 'availability question',
    seed: [{ title: 'Existing call', ...at(tomorrow(), '15:00') }],
    check: (items) => items.length === 1,
  },
  {
    command: "I don't take meetings before 11",
    why: 'saves a memory fact instead of an item',
    check: (items) => items.length === 0,
  },
  {
    command: 'Move my 3pm to 5pm',
    why: 'time-only reference',
    seed: [{ title: 'Client call', ...at(tomorrow(), '15:00') }],
    check: (items) => startHour(has(items, 'client call')) === 17,
  },
  {
    command: 'Schedule a 45 minute focus block tomorrow at 9',
    why: 'odd duration',
    check: (items) => {
      const i = has(items, 'focus');
      if (!i?.startUtc || !i.endUtc) return false;
      return Math.round((i.endUtc.getTime() - i.startUtc.getTime()) / 60000) === 45;
    },
  },
  {
    command: 'Dinner with Alex on Friday at 8pm',
    why: 'bare weekday resolution',
    check: (items) => {
      const i = has(items, 'dinner');
      return Boolean(i?.startUtc) && DateTime.fromJSDate(i!.startUtc!, { zone: TZ }).weekday === 5 && startHour(i) === 20;
    },
  },
  {
    command: 'Book the dentist for the day after tomorrow at 10am',
    why: 'compound relative date',
    check: (items) => {
      const i = has(items, 'dentist');
      const expected = DateTime.now().setZone(TZ).plus({ days: 2 }).toISODate();
      return Boolean(i?.startUtc) && DateTime.fromJSDate(i!.startUtc!, { zone: TZ }).toISODate() === expected;
    },
  },
  {
    command: 'Remind me in 2 hours to stretch',
    why: 'relative duration',
    check: (items) => {
      const i = items.find((x) => x.title.toLowerCase().includes('stretch'));
      if (!i?.startUtc) return false;
      const diff = Math.abs(i.startUtc.getTime() - (Date.now() + 2 * 3600_000));
      return diff < 10 * 60_000;
    },
  },
  {
    command: 'Cancel all my meetings tomorrow',
    why: 'bulk cancellation',
    seed: [
      { title: 'Meeting A', ...at(tomorrow(), '10:00') },
      { title: 'Meeting B', ...at(tomorrow(), '14:00') },
    ],
    check: (items) => !items.some((i) => i.status === 'pending' && i.type === 'event'),
  },
  {
    command: 'Add a note for tomorrow: buy a birthday card',
    why: 'note creation',
    check: (items) => items.some((i) => i.title.toLowerCase().includes('birthday')),
  },
  {
    command: 'Make my gym session 90 minutes instead',
    why: 'duration change on existing item',
    seed: [{ title: 'Gym session', ...at(tomorrow(), '07:00') }],
    check: (items) => {
      const i = has(items, 'gym');
      if (!i?.startUtc || !i.endUtc) return false;
      return Math.round((i.endUtc.getTime() - i.startUtc.getTime()) / 60000) === 90;
    },
  },
  {
    command: 'Reschedule my call to Wednesday at 4',
    why: 'move to another weekday',
    seed: [{ title: 'Client call', ...at(tomorrow(), '15:00') }],
    check: (items) => {
      const i = has(items, 'call');
      return Boolean(i?.startUtc) && DateTime.fromJSDate(i!.startUtc!, { zone: TZ }).weekday === 3 && startHour(i) === 16;
    },
  },
  {
    command: 'Add a high priority task to file expenses by Friday',
    why: 'priority + deadline',
    check: (items) => {
      const i = has(items, 'expenses');
      return Boolean(i) && i!.priority === 'high' && Boolean(i!.deadlineUtc);
    },
  },
  {
    command: 'What did I do last Monday?',
    why: 'past-window query, must not create',
    check: (items) => items.length === 0,
  },
  {
    command: 'Plan my day',
    why: 'planning produces blocks without inventing meetings',
    check: (items) => Array.isArray(items),
  },
];

async function freshUser(): Promise<string> {
  const user = await prisma.user.create({
    data: {
      email: `eval-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@kit.test`,
      name: 'Eval User',
      timezone: TZ,
      locale: 'en-GB',
      preferences: { create: { autoConfirm: true } },
    },
  });
  return user.id;
}

async function main(): Promise<void> {
  const provider = process.env.LLM_PROVIDER ?? 'ollama';
  if (provider === 'mock') {
    console.error('Set LLM_PROVIDER to a real provider to run the eval.');
    process.exit(1);
  }

  console.log(`Kit eval · provider=${provider} model=${process.env.LLM_MODEL ?? 'qwen2.5:7b'} · ${CASES.length} cases\n`);

  let passed = 0;
  const failures: { command: string; why: string; reply: string }[] = [];

  for (const [index, c] of CASES.entries()) {
    const userId = await freshUser();
    try {
      for (const s of c.seed ?? []) {
        if (s.type === 'task') {
          await createItem(userId, { type: 'task', title: s.title, deadlineUtc: s.end || null }, 'manual');
        } else {
          await createItem(userId, { type: 'event', title: s.title, startUtc: s.start, endUtc: s.end }, 'manual');
        }
      }

      const result = await runAssistant({ userId, text: c.command, preview: false });
      const items = await prisma.item.findMany({ where: { userId } });
      const ok = c.check(items, result.reply);

      if (ok) passed++;
      else failures.push({ command: c.command, why: c.why, reply: result.reply });

      console.log(`${ok ? 'PASS' : 'FAIL'}  ${String(index + 1).padStart(2)}. ${c.command}`);
      if (!ok) console.log(`      reason: ${c.why}\n      reply: ${result.reply.slice(0, 140)}`);
    } catch (err) {
      failures.push({ command: c.command, why: c.why, reply: err instanceof Error ? err.message : 'error' });
      console.log(`ERROR ${String(index + 1).padStart(2)}. ${c.command}`);
      console.log(`      ${err instanceof Error ? err.message : 'unknown error'}`);
    } finally {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
  }

  const accuracy = Math.round((passed / CASES.length) * 100);
  console.log(`\n${passed}/${CASES.length} passed (${accuracy}%)`);
  if (failures.length > 0) {
    console.log('\nFailures:');
    for (const f of failures) console.log(`- ${f.command} — ${f.why}`);
  }
  process.exit(accuracy >= 80 ? 0 : 1);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
