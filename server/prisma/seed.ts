// The Prisma CLI loads .env for us, but a plain tsx run does not.
import 'dotenv/config';
import argon2 from 'argon2';
import { DateTime } from 'luxon';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const TZ = 'Europe/London';

/** Builds a UTC Date from a wall-clock time in the seed user's zone. */
function at(isoDate: string, hhmm: string): Date {
  return DateTime.fromISO(`${isoDate}T${hhmm}`, { zone: TZ }).toUTC().toJSDate();
}

async function main(): Promise<void> {
  const email = 'demo@kit.app';
  await prisma.user.deleteMany({ where: { email } });

  const user = await prisma.user.create({
    data: {
      email,
      name: 'Demo User',
      passwordHash: await argon2.hash('password123', { type: argon2.argon2id }),
      timezone: TZ,
      locale: 'en-GB',
      onboardingCompleted: true,
      preferences: {
        create: {
          wakeTime: '07:00',
          sleepTime: '23:00',
          workHoursStart: '09:00',
          workHoursEnd: '17:30',
          focusHoursStart: '09:00',
          focusHoursEnd: '12:00',
          defaultBufferMin: 10,
          defaultReminderEventMin: 15,
          dndStart: '22:30',
          dndEnd: '07:00',
        },
      },
    },
  });

  await prisma.memoryFact.createMany({
    data: [
      { userId: user.id, key: 'no_meetings_before', value: '11:00', source: 'onboarding' },
      { userId: user.id, key: 'workout_time', value: 'evenings', source: 'conversation' },
      { userId: user.id, key: 'prefers_short_meetings', value: '25 minutes', source: 'conversation' },
    ],
  });

  const today = DateTime.now().setZone(TZ);
  const d = (offset: number): string => today.plus({ days: offset }).toISODate() ?? '';

  const events = [
    { title: 'Client call', day: 0, from: '15:00', to: '16:00', category: 'work', location: 'Zoom' },
    { title: 'Team standup', day: 0, from: '10:00', to: '10:15', category: 'work', recurrenceRule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' },
    { title: 'Dentist', day: 1, from: '15:00', to: '16:00', category: 'health' },
    { title: 'Gym', day: 1, from: '18:30', to: '19:30', category: 'fitness', recurrenceRule: 'FREQ=WEEKLY;BYDAY=MO,WE,FR' },
    { title: 'Dinner with Sam', day: 2, from: '19:30', to: '21:30', category: 'personal' },
  ];

  for (const e of events) {
    const start = at(d(e.day), e.from);
    const end = at(d(e.day), e.to);
    await prisma.item.create({
      data: {
        userId: user.id,
        type: 'event',
        title: e.title,
        category: e.category,
        location: e.location ?? null,
        startUtc: start,
        endUtc: end,
        recurrenceRule: e.recurrenceRule ?? null,
        createdBy: 'user',
        reminders: {
          create: [{ fireAtUtc: new Date(start.getTime() - 15 * 60_000), channel: 'both' }],
        },
      },
    });
  }

  const tasks = [
    { title: 'Finish quarterly report', deadlineDay: 1, estimate: 120, priority: 'high' },
    { title: 'Book flights to Lisbon', deadlineDay: 5, estimate: 30, priority: 'medium' },
    { title: 'Review pull requests', deadlineDay: 0, estimate: 45, priority: 'medium' },
    { title: 'Pay rent', deadlineDay: 8, estimate: 10, priority: 'urgent' },
  ];
  for (const t of tasks) {
    await prisma.item.create({
      data: {
        userId: user.id,
        type: 'task',
        title: t.title,
        deadlineUtc: at(d(t.deadlineDay), '18:00'),
        estimatedMinutes: t.estimate,
        priority: t.priority,
        status: 'pending',
      },
    });
  }

  await prisma.item.create({
    data: {
      userId: user.id,
      type: 'reminder',
      title: "Mom's birthday — buy cake",
      startUtc: at(d(3), '09:00'),
      reminders: { create: [{ fireAtUtc: at(d(3), '09:00'), channel: 'both' }] },
    },
  });

  await prisma.item.create({
    data: { userId: user.id, type: 'note', title: 'Idea: weekly plan review on Sunday evening', notes: 'Keep it to 15 minutes.' },
  });

  // Opening balance equals the stored balance because there are no transactions
  // yet, which is exactly the invariant reconcileBalances checks.
  await prisma.account.create({
    data: { userId: user.id, name: 'Cash', type: 'cash', balanceMinor: 2500000, openingBalanceMinor: 2500000 },
  });

  console.log(`Seeded ${email} / password123 (${TZ})`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
