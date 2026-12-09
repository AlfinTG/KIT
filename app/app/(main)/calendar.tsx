import { DateTime } from 'luxon';
import React, { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ItemRow } from '../../src/components/ItemRow';
import { Body, Card, Empty, H1, Row, Screen } from '../../src/components/ui';
import { dayLabel, itemsForDay } from '../../src/format';
import { useAuth } from '../../src/store/auth';
import { useSchedule } from '../../src/store/schedule';
import { radius, spacing, type as typography, useTheme } from '../../src/theme';

type ViewMode = 'day' | 'week' | 'month';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function Calendar(): React.ReactElement {
  const theme = useTheme();
  const user = useAuth((s) => s.user);
  const items = useSchedule((s) => s.items);
  const zone = user?.timezone ?? 'UTC';

  const [mode, setMode] = useState<ViewMode>('day');
  const [anchor, setAnchor] = useState<DateTime>(() => DateTime.now().setZone(zone).startOf('day'));
  const [selected, setSelected] = useState<DateTime>(() => DateTime.now().setZone(zone).startOf('day'));

  const monthDays = useMemo(() => {
    const start = anchor.startOf('month');
    const leading = (start.weekday + 6) % 7; // Monday-first grid
    const days = anchor.daysInMonth ?? 30;
    const cells: (DateTime | null)[] = Array.from({ length: leading }, () => null);
    for (let d = 1; d <= days; d++) cells.push(start.set({ day: d }));
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [anchor]);

  const shift = (delta: number): void => {
    if (mode === 'day') setAnchor((a) => a.plus({ days: delta }));
    else if (mode === 'week') setAnchor((a) => a.plus({ weeks: delta }));
    else setAnchor((a) => a.plus({ months: delta }));
  };

  const header =
    mode === 'month'
      ? anchor.toFormat('LLLL yyyy')
      : mode === 'week'
        ? `${anchor.startOf('week').toFormat('d LLL')} – ${anchor.endOf('week').toFormat('d LLL')}`
        : anchor.toLocaleString({ weekday: 'long', day: 'numeric', month: 'long' });

  const hasItems = (d: DateTime): boolean => itemsForDay(items, d, zone).length > 0;

  return (
    <Screen>
      <H1>Calendar</H1>

      <Row style={{ gap: spacing.xs }}>
        {(['day', 'week', 'month'] as ViewMode[]).map((m) => (
          <Pressable
            key={m}
            accessibilityRole="tab"
            accessibilityState={{ selected: mode === m }}
            onPress={() => setMode(m)}
            style={{
              paddingVertical: 6,
              paddingHorizontal: spacing.md,
              borderRadius: radius.pill,
              backgroundColor: mode === m ? theme.accent : theme.surfaceAlt,
            }}
          >
            <Text style={{ color: mode === m ? theme.accentText : theme.text, fontWeight: '600', textTransform: 'capitalize' }}>
              {m}
            </Text>
          </Pressable>
        ))}
      </Row>

      <Card style={{ gap: spacing.md }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Pressable accessibilityLabel="Previous" onPress={() => shift(-1)} hitSlop={12}>
            <Text style={{ color: theme.accent, fontSize: 20 }}>‹</Text>
          </Pressable>
          <Text style={[typography.subtitle, { color: theme.text }]}>{header}</Text>
          <Pressable accessibilityLabel="Next" onPress={() => shift(1)} hitSlop={12}>
            <Text style={{ color: theme.accent, fontSize: 20 }}>›</Text>
          </Pressable>
        </Row>

        {mode === 'month' ? (
          <View style={{ gap: spacing.xs }}>
            <Row style={{ gap: 2 }}>
              {WEEKDAYS.map((d) => (
                <Text key={d} style={[typography.small, { flex: 1, textAlign: 'center', color: theme.textMuted }]}>
                  {d[0]}
                </Text>
              ))}
            </Row>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {monthDays.map((d, i) => (
                <View key={i} style={{ width: `${100 / 7}%`, aspectRatio: 1, padding: 2 }}>
                  {d ? (
                    <Pressable
                      accessibilityLabel={d.toFormat('d LLLL')}
                      onPress={() => {
                        setSelected(d);
                        setAnchor(d);
                        setMode('day');
                      }}
                      style={{
                        flex: 1,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: radius.sm,
                        backgroundColor: d.hasSame(selected, 'day') ? theme.accent : 'transparent',
                      }}
                    >
                      <Text style={{ color: d.hasSame(selected, 'day') ? theme.accentText : theme.text }}>{d.day}</Text>
                      {hasItems(d) ? (
                        <View
                          style={{
                            width: 4,
                            height: 4,
                            borderRadius: 2,
                            marginTop: 2,
                            backgroundColor: d.hasSame(selected, 'day') ? theme.accentText : theme.accent,
                          }}
                        />
                      ) : null}
                    </Pressable>
                  ) : null}
                </View>
              ))}
            </View>
          </View>
        ) : null}
      </Card>

      {mode === 'day' ? (
        <DayList date={anchor} />
      ) : mode === 'week' ? (
        <View style={{ gap: spacing.md }}>
          {Array.from({ length: 7 }, (_, i) => anchor.startOf('week').plus({ days: i })).map((d) => (
            <View key={d.toISODate()} style={{ gap: spacing.xs }}>
              <Text style={[typography.subtitle, { color: theme.text }]}>{dayLabel(d.toISO()!, zone)}</Text>
              {itemsForDay(items, d, zone).length === 0 ? (
                <Body muted small>Free</Body>
              ) : (
                itemsForDay(items, d, zone).map((item) => (
                  <ItemRow key={`${item.id}-${d.toISODate()}`} item={item} zone={zone} />
                ))
              )}
            </View>
          ))}
        </View>
      ) : (
        <Body muted small>Tap a day to see it.</Body>
      )}
    </Screen>
  );
}

function DayList({ date }: { date: DateTime }): React.ReactElement {
  const user = useAuth((s) => s.user);
  const items = useSchedule((s) => s.items);
  const zone = user?.timezone ?? 'UTC';
  const list = itemsForDay(items, date, zone);

  return (
    <View style={{ gap: spacing.sm }}>
      {list.length === 0 ? (
        <Empty title="Nothing on this day" hint="Speak to add something." />
      ) : (
        list.map((item) => <ItemRow key={`${item.id}-${item.startUtc ?? item.deadlineUtc}`} item={item} zone={zone} />)
      )}
    </View>
  );
}
