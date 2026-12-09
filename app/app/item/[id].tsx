import { router, useLocalSearchParams } from 'expo-router';
import { DateTime } from 'luxon';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import type { ChangeLogDTO, ItemDTO, Priority } from '@kit/shared';
import { api } from '../../src/api/client';
import { Body, Button, Card, Divider, Empty, Field, H1, H2, Row, Screen } from '../../src/components/ui';
import { fmtRange } from '../../src/format';
import { useAuth } from '../../src/store/auth';
import { useSchedule } from '../../src/store/schedule';
import { radius, spacing, type as typography, useTheme } from '../../src/theme';

const PRIORITIES: Priority[] = ['low', 'medium', 'high', 'urgent'];

export default function ItemDetail(): React.ReactElement {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useAuth((s) => s.user);
  const items = useSchedule((s) => s.items);
  const saveItem = useSchedule((s) => s.saveItem);
  const deleteItem = useSchedule((s) => s.deleteItem);
  const completeItem = useSchedule((s) => s.completeItem);

  const zone = user?.timezone ?? 'UTC';
  const item = useMemo(() => items.find((i) => i.id === id), [items, id]);

  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [priority, setPriority] = useState<Priority>('medium');
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<ChangeLogDTO[]>([]);

  useEffect(() => {
    if (!item) return;
    setTitle(item.title);
    setNotes(item.notes ?? '');
    setStart(item.startUtc ? DateTime.fromISO(item.startUtc, { zone }).toFormat("yyyy-LL-dd'T'HH:mm") : '');
    setEnd(item.endUtc ? DateTime.fromISO(item.endUtc, { zone }).toFormat("yyyy-LL-dd'T'HH:mm") : '');
    setPriority(item.priority);
  }, [item, zone]);

  useEffect(() => {
    if (!id) return;
    void api<{ changes: ChangeLogDTO[] }>(`/changes?itemId=${encodeURIComponent(id)}`)
      .then((res) => setHistory(res.changes))
      .catch(() => undefined);
  }, [id]);

  if (!item) {
    return (
      <Screen>
        <Empty title="Item not found" hint="It may have been deleted." />
        <Button label="Close" tone="ghost" onPress={() => router.back()} />
      </Screen>
    );
  }

  const save = async (): Promise<void> => {
    setSaving(true);
    try {
      const next: ItemDTO = {
        ...item,
        title: title.trim() || item.title,
        notes: notes.trim() || null,
        priority,
        startUtc: parseLocal(start, zone) ?? null,
        endUtc: parseLocal(end, zone) ?? null,
        updatedAt: new Date().toISOString(),
      };
      await saveItem(next);
      router.back();
    } catch (err) {
      Alert.alert('Could not save', err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setSaving(false);
    }
  };

  const remove = (): void => {
    Alert.alert('Delete this?', `"${item.title}" will be removed.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void deleteItem(item.id).then(() => router.back());
        },
      },
    ]);
  };

  return (
    <Screen>
      <H1>{item.title}</H1>
      <Body muted>{fmtRange(item, zone)}</Body>

      <Card style={{ gap: spacing.md }}>
        <Field label="Title" value={title} onChangeText={setTitle} />
        <Field label="Notes" value={notes} onChangeText={setNotes} multiline />
        <Field
          label="Starts (YYYY-MM-DDTHH:mm)"
          value={start}
          onChangeText={setStart}
          autoCapitalize="none"
          placeholder="2026-12-10T15:00"
        />
        <Field
          label="Ends"
          value={end}
          onChangeText={setEnd}
          autoCapitalize="none"
          placeholder="2026-12-10T16:00"
        />
        <View style={{ gap: spacing.xs }}>
          <Text style={[typography.small, { color: theme.textMuted }]}>Priority</Text>
          <Row style={{ gap: spacing.xs, flexWrap: 'wrap' }}>
            {PRIORITIES.map((p) => (
              <Pressable
                key={p}
                accessibilityRole="radio"
                accessibilityState={{ checked: priority === p }}
                onPress={() => setPriority(p)}
                style={{
                  paddingVertical: 6,
                  paddingHorizontal: spacing.md,
                  borderRadius: radius.pill,
                  backgroundColor: priority === p ? theme.accent : theme.surfaceAlt,
                }}
              >
                <Text style={{ color: priority === p ? theme.accentText : theme.text, textTransform: 'capitalize' }}>
                  {p}
                </Text>
              </Pressable>
            ))}
          </Row>
        </View>
      </Card>

      <Row style={{ gap: spacing.sm }}>
        <Button label="Save" onPress={() => void save()} loading={saving} />
        {item.status === 'pending' ? (
          <Button
            label="Mark done"
            tone="secondary"
            onPress={() => {
              void completeItem(item.id).then(() => router.back());
            }}
          />
        ) : null}
      </Row>
      <Button label="Delete" tone="danger" onPress={remove} />

      <Card style={{ gap: spacing.sm }}>
        <H2>Reminders</H2>
        {(item.reminders ?? []).length === 0 ? (
          <Body muted small>No reminders. Ask Kit to remind you before this.</Body>
        ) : (
          (item.reminders ?? []).map((r) => (
            <Body key={r.id} small>
              {DateTime.fromISO(r.fireAtUtc, { zone }).toLocaleString(DateTime.DATETIME_MED)} · {r.delivered ? 'sent' : 'scheduled'}
            </Body>
          ))
        )}
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <H2>History</H2>
        {history.length === 0 ? (
          <Body muted small>No changes recorded yet.</Body>
        ) : (
          history.map((c) => (
            <View key={c.id} style={{ gap: 2 }}>
              <Text style={[typography.small, { color: theme.text }]}>
                {c.action} · {c.source}
                {c.undone ? ' (undone)' : ''}
              </Text>
              <Text style={[typography.small, { color: theme.textMuted }]}>
                {DateTime.fromISO(c.createdAt, { zone }).toLocaleString(DateTime.DATETIME_SHORT)}
              </Text>
              <Divider />
            </View>
          ))
        )}
      </Card>
    </Screen>
  );
}

/** Interprets a wall-clock string in the user's zone, returning UTC ISO. */
function parseLocal(value: string, zone: string): string | null {
  if (!value.trim()) return null;
  const dt = DateTime.fromFormat(value.trim(), "yyyy-LL-dd'T'HH:mm", { zone });
  if (dt.isValid) return dt.toUTC().toISO({ suppressMilliseconds: true });
  const iso = DateTime.fromISO(value.trim(), { zone });
  return iso.isValid ? iso.toUTC().toISO({ suppressMilliseconds: true }) : null;
}
