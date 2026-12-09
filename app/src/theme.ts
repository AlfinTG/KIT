import { Platform, useColorScheme } from 'react-native';

export interface Theme {
  mode: 'light' | 'dark';
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  accentText: string;
  danger: string;
  success: string;
  warning: string;
  categories: Record<string, string>;
}

const light: Theme = {
  mode: 'light',
  bg: '#FBFAF8',
  surface: '#FFFFFF',
  surfaceAlt: '#F2F0EC',
  border: '#E4E0D9',
  text: '#1B1A18',
  textMuted: '#6E6A62',
  accent: '#2F6F5E',
  accentText: '#FFFFFF',
  danger: '#B4342B',
  success: '#2F6F5E',
  warning: '#9A6B16',
  categories: {
    work: '#2F6F5E',
    health: '#8C4A6E',
    fitness: '#B4712B',
    personal: '#3B5C8C',
    other: '#6E6A62',
  },
};

const dark: Theme = {
  mode: 'dark',
  bg: '#121311',
  surface: '#1B1D1A',
  surfaceAlt: '#232622',
  border: '#32362F',
  text: '#F3F1EC',
  textMuted: '#A29E94',
  accent: '#7FBFAA',
  accentText: '#0E1512',
  danger: '#E4807A',
  success: '#7FBFAA',
  warning: '#DDB069',
  categories: {
    work: '#7FBFAA',
    health: '#D79BC0',
    fitness: '#E0A463',
    personal: '#8FB0E0',
    other: '#A29E94',
  },
};

export function useTheme(): Theme {
  const scheme = useColorScheme();
  return scheme === 'dark' ? dark : light;
}

export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;
export const radius = { sm: 8, md: 14, lg: 22, pill: 999 } as const;

export const type = {
  display: { fontSize: 30, fontWeight: '700' as const, letterSpacing: -0.5 },
  title: { fontSize: 22, fontWeight: '700' as const },
  subtitle: { fontSize: 17, fontWeight: '600' as const },
  body: { fontSize: 16 },
  small: { fontSize: 13 },
  mono: { fontSize: 13, fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }) },
};
