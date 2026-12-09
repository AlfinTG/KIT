import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import type { MemoryFactDTO } from '@kit/shared';
import { api } from '../src/api/client';
import { Body, Button, Card, Field, H1, Row, Screen } from '../src/components/ui';
import { useSchedule } from '../src/store/schedule';
import { spacing, type as typography, useTheme } from '../src/theme';

/**
 * "What Kit knows about me" — the personalisation surface. Every fact is editable
 * and deletable, because a PA that cannot forget is not trustworthy.
 */
export default function Memory(): React.ReactElement {
  const theme = useTheme();
  const memory = useSchedule((s) => s.memory);
  const setMemory = useSchedule((s) => s.setMemory);

  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api<{ facts: MemoryFactDTO[] }>('/memory')
      .then((res) => setMemory(res.facts))
      .catch(() => undefined);
  }, [setMemory]);

  const add = async (): Promise<void> => {
    if (!key.trim() || !value.trim()) return;
    setBusy(true);
    try {
      const fact = await api<MemoryFactDTO>('/memory', {
        method: 'POST',
        body: { key: key.trim().toLowerCase().replace(/\s+/g, '_'), value: value.trim(), source: 'manual' },
      });
      setMemory([...memory.filter((m) => m.key !== fact.key), fact]);
      setKey('');
      setValue('');
    } catch (err) {
      Alert.alert('Could not save', err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (fact: MemoryFactDTO): Promise<void> => {
    try {
      await api(`/memory/${fact.id}`, { method: 'DELETE' });
      setMemory(memory.filter((m) => m.id !== fact.id));
    } catch (err) {
      Alert.alert('Could not delete', err instanceof Error ? err.message : 'Unknown error');
    }
  };

  return (
    <Screen>
      <H1>What Kit knows</H1>
      <Body muted>
        Stable preferences Kit has learned or you have told it. Planning decisions respect every one of these.
      </Body>

      {memory.length === 0 ? (
        <Body muted small>Nothing yet. Say “I don’t take meetings before 11” and it will appear here.</Body>
      ) : (
        <View style={{ gap: spacing.sm }}>
          {memory.map((fact) => (
            <Card key={fact.id} style={{ gap: spacing.xs }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={[typography.subtitle, { color: theme.text, flex: 1 }]}>
                  {fact.key.replace(/_/g, ' ')}
                </Text>
                <Text
                  accessibilityRole="button"
                  accessibilityLabel={`Delete ${fact.key}`}
                  onPress={() => void remove(fact)}
                  style={{ color: theme.danger, fontWeight: '600' }}
                >
                  Delete
                </Text>
              </Row>
              <Body>{fact.value}</Body>
              <Text style={[typography.small, { color: theme.textMuted }]}>learned from {fact.source}</Text>
            </Card>
          ))}
        </View>
      )}

      <Card style={{ gap: spacing.md }}>
        <Field label="New fact" value={key} onChangeText={setKey} placeholder="no_meetings_before" autoCapitalize="none" />
        <Field label="Value" value={value} onChangeText={setValue} placeholder="11:00" />
        <Button label="Add" onPress={() => void add()} disabled={!key.trim() || !value.trim()} loading={busy} />
      </Card>

      <Button label="Back" tone="ghost" onPress={() => router.back()} />
    </Screen>
  );
}
