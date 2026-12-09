import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { api } from '../../src/api/client';
import { useTheme } from '../../src/theme';

interface ChangeRow {
  id: string;
  action: string;
  source: string;
  createdAt: string;
  itemId: string | null;
}

const describe = (row: ChangeRow): string => {
  const when = new Date(row.createdAt).toLocaleString();
  return `${row.action} — ${when}`;
};

export default function ActivityScreen(): React.ReactElement {
  const theme = useTheme();
  const [rows, setRows] = useState<ChangeRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // The endpoint returns either a bare array or { changes: [...] }.
        const raw = await api<ChangeRow[] | { changes?: ChangeRow[] }>('/changes');
        if (cancelled) return;
        setRows(Array.isArray(raw) ? raw : (raw.changes ?? []));
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load activity');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.bg }}>
        <ActivityIndicator color={theme.accent} />
      </View>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 20, gap: 10 }}>
      <Text style={{ color: theme.text, fontSize: 26, fontWeight: '700' }}>Kit Activity</Text>

      {error ? <Text style={{ color: theme.textMuted }}>{error}</Text> : null}

      {rows && rows.length === 0 ? (
        <Text style={{ color: theme.textMuted }}>Nothing yet. Ask Kit to change something.</Text>
      ) : null}

      {rows?.map((row) => (
        <View key={row.id} style={{ backgroundColor: theme.surface, borderRadius: 12, padding: 14, gap: 4 }}>
          <Text style={{ color: theme.text, fontSize: 15 }}>{describe(row)}</Text>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>source: {row.source}</Text>
        </View>
      ))}
    </ScrollView>
  );
}
