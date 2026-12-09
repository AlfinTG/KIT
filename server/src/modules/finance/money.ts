export type Currency = string;

/**
 * Money is stored and computed exclusively as integer minor units (paise, cents).
 * Floats are never used for money: 0.1 + 0.2 is 0.30000000000000004 in binary
 * floating point, so a budget computed from floats drifts by a paisa per
 * operation and eventually displays numbers the user knows are wrong.
 */
const EXPONENT: Record<string, number> = {
  JPY: 0,
  KRW: 0,
  INR: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  AED: 2,
};

const CURRENCY_WORDS: Record<string, Currency> = {
  rupee: 'INR',
  rupees: 'INR',
  rs: 'INR',
  inr: 'INR',
  dollar: 'USD',
  dollars: 'USD',
  buck: 'USD',
  bucks: 'USD',
  usd: 'USD',
  euro: 'EUR',
  euros: 'EUR',
  eur: 'EUR',
  pound: 'GBP',
  pounds: 'GBP',
  gbp: 'GBP',
  dirham: 'AED',
  dirhams: 'AED',
  yen: 'JPY',
};

const SYMBOLS: Record<string, Currency> = {
  '\u20b9': 'INR',
  $: 'USD',
  '\u20ac': 'EUR',
  '\u00a3': 'GBP',
  '\u00a5': 'JPY',
};

export function currencyExponent(currency: Currency): number {
  return EXPONENT[currency.toUpperCase()] ?? 2;
}

export function detectCurrency(text: string): Currency | null {
  for (const [symbol, code] of Object.entries(SYMBOLS)) {
    if (text.includes(symbol)) return code;
  }
  for (const word of text.toLowerCase().split(/[^a-z]+/)) {
    const hit = CURRENCY_WORDS[word];
    if (hit) return hit;
  }
  return null;
}

/**
 * Converts a decimal amount to minor units by parsing its textual form, never
 * by multiplying a float. Extra fractional digits are rounded half-up.
 */
export function toMinor(value: string | number, currency: Currency = 'INR'): number {
  const exp = currencyExponent(currency);
  const raw = (typeof value === 'number' ? String(value) : value).trim().replace(/,/g, '');
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) throw new Error(`Not a monetary amount: ${value}`);

  const [, sign, whole, fraction = ''] = match;
  const padded = fraction.padEnd(exp, '0');
  let minor = Number(whole) * 10 ** exp + Number(padded.slice(0, exp) || '0');
  // Round half-up on the first digit beyond the currency's precision.
  if (fraction.length > exp && Number(fraction[exp]) >= 5) minor += 1;
  return sign === '-' ? -minor : minor;
}

export function fromMinor(minor: number, currency: Currency = 'INR'): number {
  return minor / 10 ** currencyExponent(currency);
}

export function formatMinor(minor: number, currency: Currency = 'INR', locale = 'en-IN'): string {
  const exp = currencyExponent(currency);
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(fromMinor(minor, currency));
  } catch {
    return `${(minor / 10 ** exp).toFixed(exp)} ${currency}`;
  }
}

const WORD_NUMBERS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};

const SCALES: Record<string, number> = {
  hundred: 100,
  thousand: 1_000,
  k: 1_000,
  lakh: 100_000,
  lakhs: 100_000,
  million: 1_000_000,
  crore: 10_000_000,
};

export interface SpokenAmount {
  minor: number;
  currency: Currency | null;
}

/**
 * Extracts the first monetary amount from messy speech: "1,200", "1.5k",
 * "two and a half thousand", "450 bucks", "\u20b92k". Returns null when no number
 * is present, so the agent asks instead of silently recording a wrong amount.
 */
export function parseSpokenAmount(text: string): SpokenAmount | null {
  const lower = text.toLowerCase();
  const currency = detectCurrency(text);

  // "two and a half thousand" / "two and a half k"
  const halves = /([a-z]+)\s+and\s+a\s+half\s+(thousand|k|lakh|lakhs|million|crore|hundred)/.exec(lower);
  if (halves) {
    const base = WORD_NUMBERS[halves[1] ?? ''];
    const scale = SCALES[halves[2] ?? ''];
    if (base !== undefined && scale) return { minor: Math.round(base * scale * 100 + (scale * 100) / 2), currency };
  }

  // Digits, optionally scaled: "1.5k", "2 thousand", "45,000"
  const digits = /(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|lakh|lakhs|million|crore)?\b/.exec(lower);
  if (digits) {
    const base = Number((digits[1] ?? '').replace(/,/g, ''));
    if (Number.isFinite(base)) {
      const scale = digits[2] ? (SCALES[digits[2]] ?? 1) : 1;
      return { minor: Math.round(base * scale * 100), currency };
    }
  }

  // Word numbers: "four hundred fifty"
  const words = lower.split(/[^a-z]+/).filter(Boolean);
  let total = 0;
  let current = 0;
  let seen = false;
  for (const word of words) {
    const n = WORD_NUMBERS[word];
    if (n !== undefined) {
      current += n;
      seen = true;
      continue;
    }
    const scale = SCALES[word];
    if (scale && seen) {
      current = (current || 1) * scale;
      if (scale >= 1000) {
        total += current;
        current = 0;
      }
      continue;
    }
  }
  if (!seen) return null;
  return { minor: Math.round((total + current) * 100), currency };
}
