import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { api } from '../../src/api/client';
import { useTheme } from '../../src/theme';

interface AccountsResponse {
  accounts: { id: string; name: string; type: string; balanceMinor: number }[];
  totalMinor: number;
}

interface SafeToSpendResponse {
  safeToSpendMinor: number;
  reason?: string;
}

const money = (minor: number): string => (minor / 100).toFixed(2);

export default function MoneyScreen(): React.ReactElement {
  const theme = useTheme();
  const [accounts, setAccounts] = useState<AccountsResponse | null>(null);
  const [safe, setSafe] = useState<SafeToSpendResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [acc, safeRes] = await Promise.all([
          api<AccountsResponse>('/finance/accounts'),
          api<SafeToSpendResponse>('/finance/safe-to-spend?period=week'),
        ]);
        if (cancelled) return;
        setAccounts(acc);
        setSafe(safeRes);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load your money');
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
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 20, gap: 12 }}>
      <Text style={{ color: theme.text, fontSize: 26, fontWeight: '700' }}>Money</Text>

      {error ? (
        <Text style={{ color: theme.textMuted }} accessibilityRole="text">
          {error}
        </Text>
      ) : null}

      <View style={{ backgroundColor: theme.surface, borderRadius: 16, padding: 20, gap: 6 }}>
        <Text style={{ color: theme.textMuted, fontSize: 13 }}>Total balance</Text>
        <Text style={{ color: theme.text, fontSize: 32, fontWeight: '700' }} testID="total-balance">
          {accounts ? money(accounts.totalMinor) : '0.00'}
        </Text>
        <Text style={{ color: theme.textMuted, fontSize: 13 }}>
          Safe to spend today: {safe ? money(safe.safeToSpendMinor) : '0.00'}
        </Text>
      </View>

      {accounts?.accounts.map((a) => (
        <View
          key={a.id}
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            backgroundColor: theme.surface,
            borderRadius: 12,
            padding: 16,
          }}
        >
          <Text style={{ color: theme.text, fontSize: 15 }}>{a.name}</Text>
          <Text style={{ color: theme.text, fontSize: 15, fontWeight: '600' }}>{money(a.balanceMinor)}</Text>
        </View>
      ))}
    </ScrollView>
  );
}
