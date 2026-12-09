import type { ItemDTO } from '@kit/shared';
import { Link } from 'expo-router';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { fmtRange } from '../format';
import { radius, spacing, type as typography, useTheme } from '../theme';
import { Badge } from './ui';

const TYPE_LABEL: Record<string, string> = {
  event: 'Event',
  task: 'Task',
  reminder: 'Reminder',
  note: 'Note',
};

export function ItemRow({ item, zone }: { item: ItemDTO; zone: string }): React.ReactElement {
  const theme = useTheme();
  const categoryColor = theme.categories[item.category ?? 'other'] ?? theme.textMuted;
  const done = item.status === 'done';
  const cancelled = item.status === 'cancelled';

  return (
    <Link href={{ pathname: '/item/[id]', params: { id: item.id } }} asChild>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${item.title}, ${TYPE_LABEL[item.type] ?? item.type}, ${fmtRange(item, zone)}, ${item.status}`}
        style={({ pressed }) => [
          styles.row,
          {
            backgroundColor: pressed ? theme.surfaceAlt : theme.surface,
            borderColor: theme.border,
            opacity: cancelled ? 0.5 : 1,
          },
        ]}
      >
        <View style={[styles.stripe, { backgroundColor: categoryColor }]} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            numberOfLines={2}
            style={[
              typography.subtitle,
              { color: theme.text, textDecorationLine: done ? 'line-through' : 'none' },
            ]}
          >
            {item.title}
          </Text>
          <Text style={[typography.small, { color: theme.textMuted }]}>{fmtRange(item, zone)}</Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: spacing.xs }}>
          {item.priority === 'high' || item.priority === 'urgent' ? (
            <Badge label={item.priority === 'urgent' ? 'Urgent' : 'High'} color={item.priority === 'urgent' ? theme.danger : theme.warning} />
          ) : null}
          {item.recurrenceRule ? <Badge label="Repeats" color={theme.accent} /> : null}
          {done ? <Badge label="Done" color={theme.success} /> : null}
        </View>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  stripe: { width: 4, alignSelf: 'stretch', borderRadius: 2 },
});
