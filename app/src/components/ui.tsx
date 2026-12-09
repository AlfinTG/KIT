import React, { type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { radius, spacing, type as typography, useTheme } from '../theme';

export function Screen({
  children,
  scroll = true,
  padded = true,
  style,
}: {
  children: ReactNode;
  scroll?: boolean;
  padded?: boolean;
  style?: ViewStyle;
}): React.ReactElement {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const content = (
    <View style={[{ paddingHorizontal: padded ? spacing.md : 0, gap: spacing.md }, style]}>{children}</View>
  );

  if (!scroll) {
    return <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: insets.top }}>{content}</View>;
  }
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{
        paddingTop: insets.top + spacing.sm,
        paddingBottom: insets.bottom + spacing.xl,
      }}
      keyboardShouldPersistTaps="handled"
    >
      {content}
    </ScrollView>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }): React.ReactElement {
  const theme = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: theme.surface,
          borderRadius: radius.lg,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.border,
          padding: spacing.md,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function H1({ children }: { children: ReactNode }): React.ReactElement {
  const theme = useTheme();
  return <Text accessibilityRole="header" style={[typography.display, { color: theme.text }]}>{children}</Text>;
}

export function H2({ children }: { children: ReactNode }): React.ReactElement {
  const theme = useTheme();
  return <Text accessibilityRole="header" style={[typography.title, { color: theme.text }]}>{children}</Text>;
}

export function Body({ children, muted = false, small = false }: { children: ReactNode; muted?: boolean; small?: boolean }): React.ReactElement {
  const theme = useTheme();
  return (
    <Text style={[small ? typography.small : typography.body, { color: muted ? theme.textMuted : theme.text }]}>
      {children}
    </Text>
  );
}

type ButtonTone = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  label,
  onPress,
  tone = 'primary',
  disabled = false,
  loading = false,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  tone?: ButtonTone;
  disabled?: boolean;
  loading?: boolean;
  accessibilityHint?: string;
}): React.ReactElement {
  const theme = useTheme();
  const bg =
    tone === 'primary' ? theme.accent : tone === 'danger' ? theme.danger : tone === 'secondary' ? theme.surfaceAlt : 'transparent';
  const fg = tone === 'primary' ? theme.accentText : tone === 'danger' ? '#FFFFFF' : theme.text;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: disabled || loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => ({
        backgroundColor: bg,
        opacity: disabled ? 0.45 : pressed ? 0.85 : 1,
        paddingVertical: spacing.sm + 4,
        paddingHorizontal: spacing.md,
        borderRadius: radius.md,
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 46,
        borderWidth: tone === 'ghost' ? StyleSheet.hairlineWidth : 0,
        borderColor: theme.border,
      })}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontSize: 16, fontWeight: '600' }}>{label}</Text>}
    </Pressable>
  );
}

export function Field({
  label,
  hint,
  ...props
}: TextInputProps & { label: string; hint?: string }): React.ReactElement {
  const theme = useTheme();
  return (
    <View style={{ gap: spacing.xs }}>
      <Text style={[typography.small, { color: theme.textMuted }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.textMuted}
        {...props}
        style={{
          backgroundColor: theme.surface,
          borderColor: theme.border,
          borderWidth: StyleSheet.hairlineWidth,
          borderRadius: radius.md,
          padding: spacing.md,
          color: theme.text,
          fontSize: 16,
          minHeight: 48,
        }}
      />
      {hint ? <Text style={[typography.small, { color: theme.textMuted }]}>{hint}</Text> : null}
    </View>
  );
}

export function Badge({ label, color }: { label: string; color?: string }): React.ReactElement {
  const theme = useTheme();
  const c = color ?? theme.textMuted;
  return (
    <View style={{ backgroundColor: `${c}1F`, paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.pill }}>
      <Text style={{ color: c, fontSize: 12, fontWeight: '600' }}>{label}</Text>
    </View>
  );
}

export function Empty({ title, hint }: { title: string; hint?: string }): React.ReactElement {
  const theme = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingVertical: spacing.xl, gap: spacing.xs }}>
      <Text style={[typography.subtitle, { color: theme.text }]}>{title}</Text>
      {hint ? <Text style={[typography.small, { color: theme.textMuted, textAlign: 'center' }]}>{hint}</Text> : null}
    </View>
  );
}

export function Divider(): React.ReactElement {
  const theme = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.border }} />;
}

export function Row({ children, style }: { children: ReactNode; style?: ViewStyle }): React.ReactElement {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }, style]}>{children}</View>;
}
