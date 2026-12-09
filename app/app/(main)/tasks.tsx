import type { ItemDTO } from '@kit/shared';
import { DateTime } from 'luxon';
import React, { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ItemRow } from '../../src/components/ItemRow';
import { Body, Empty, H1, Row, Screen } from '../../src/components/ui';
import { useAuth } from '../../src/store/auth';
import { useSchedule } from '../../src/store/schedule';
import { radius, spacing, type as typography, useTheme } from '../../src/theme';

type Filter = 'today' | 'upcoming' | 'overdue' | 'done';

const LABELS: Record<Filter, string> = {
  today: 'Today',
  upcoming: 'Upcoming',
  overdue: 'Overdue',
  done: 'Done',
};

export default function Tasks(): React.ReactElement {
  const theme = useTheme();
  const user = useAuth((s) => s.user);
  const items = useSchedule((s) => s.items);
  const completeItem = useSchedule((s) => s.completeItem);
  const [filter, setFilter] = useState<Filter>('today');

  const zone = user?.timezone ?? 'UTC';
  const now = DateTime.now().setZone(zone);

  const filtered = useMemo(() => {
    const tasks = items.filter((i) => i.type === 'task');
    const anchor = (i: ItemDTO): DateTime | null => {
      const iso = i.deadlineUtc ?? i.startUtc;
      return iso ? DateTime.fromISO(iso, { zone }) : null;
    };

    switch (filter) {
      case 'today':
        return tasks
          .filter((t) => t.status === 'pending')
          .filter((t) => {
            const a = anchor(t);
            return !a || a.hasSame(now, 'day');
          })
          .sort(byPriority);
      case 'upcoming':
        return tasks
          .filter((t) => t.status === 'pending')
          .filter((t) => {
            const a = anchor(t);
            return a && a > now.endOf('day');
          })
          .sort((a, b) => (anchor(a)?.toMillis() ?? 0) - (anchor(b)?.toMillis() ?? 0));
      case 'overdue':
        return tasks.filter((t) => {
          if (t.status !== 'pending') return false;
          const a = anchor(t);
          return a ? a < now.startOf('day') : false;
        }).sort(byPriority);
      case 'done':
        return tasks.filter((t) => t.status === 'done');
    }
  }, [items, filter, now, zone]);

  return (
    <Screen>
      <H1>Tasks</H1>

      <Row style={{ gap: spacing.xs, flexWrap: 'wrap' }}>
        {(Object.keys(LABELS) as Filter[]).map((f) => (
          <Pressable
            key={f}
            accessibilityRole="tab"
            accessibilityState={{ selected: filter === f }}
            onPress={() => setFilter(f)}
            style={{
              paddingVertical: 6,
              paddingHorizontal: spacing.md,
              borderRadius: radius.pill,
              backgroundColor: filter === f ? theme.accent : theme.surfaceAlt,
            }}
          >
            <Text style={{ color: filter === f ? theme.accentText : theme.text, fontWeight: '600' }}>{LABELS[f]}</Text>
          </Pressable>
        ))}
      </Row>

      {filtered.length === 0 ? (
        <Empty
          title={filter === 'overdue' ? 'Nothing overdue' : 'Nothing here'}
          hint={filter === 'today' ? 'Speak to add a task.' : undefined}
        />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {filtered.map((task) => (
            <View key={task.id} style={{ gap: 4 }}>
              <ItemRow item={task} zone={zone} />
              {task.status === 'pending' ? (
                <Row style={{ paddingLeft: spacing.md }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Mark ${task.title} done`}
                    onPress={() => void completeItem(task.id)}
                    style={{
                      paddingVertical: 4,
                      paddingHorizontal: spacing.sm,
                      borderRadius: radius.sm,
                      backgroundColor: theme.surfaceAlt,
                    }}
                  >
                    <Text style={{ color: theme.accent, fontWeight: '600', fontSize: 13 }}>Mark done</Text>
                  </Pressable>
                  {task.estimatedMinutes ? (
                    <Body muted small>
                      {task.estimatedMinutes} min
                    </Body>
                  ) : null}
                </Row>
              ) : null}
            </View>
          ))}
        </View>
      )}
    </Screen>
  );
}

function byPriority(a: ItemDTO, b: ItemDTO): number {
  const weight: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
  return (weight[a.priority] ?? 2) - (weight[b.priority] ?? 2);
}
