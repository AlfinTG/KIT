import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export const API_URL =
  process.env.EXPO_PUBLIC_API_URL ??
  ((Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? 'http://localhost:4000');

const ACCESS_KEY = 'kit.accessToken';
const REFRESH_KEY = 'kit.refreshToken';

/** SecureStore has no web implementation; localStorage is the web equivalent. */
const store = {
  async get(key: string): Promise<string | null> {
    if (Platform.OS === 'web') {
      try {
        return globalThis.localStorage?.getItem(key) ?? null;
      } catch {
        return null;
      }
    }
    return SecureStore.getItemAsync(key);
  },
  async set(key: string, value: string): Promise<void> {
    if (Platform.OS === 'web') {
      try {
        globalThis.localStorage?.setItem(key, value);
      } catch {
        /* private mode */
      }
      return;
    }
    await SecureStore.setItemAsync(key, value);
  },
  async del(key: string): Promise<void> {
    if (Platform.OS === 'web') {
      try {
        globalThis.localStorage?.removeItem(key);
      } catch {
        /* ignore */
      }
      return;
    }
    await SecureStore.deleteItemAsync(key);
  },
};

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

export async function loadTokens(): Promise<Tokens | null> {
  const [accessToken, refreshToken] = await Promise.all([store.get(ACCESS_KEY), store.get(REFRESH_KEY)]);
  return accessToken && refreshToken ? { accessToken, refreshToken } : null;
}

export async function saveTokens(tokens: Tokens): Promise<void> {
  await Promise.all([store.set(ACCESS_KEY, tokens.accessToken), store.set(REFRESH_KEY, tokens.refreshToken)]);
}

export async function clearTokens(): Promise<void> {
  await Promise.all([store.del(ACCESS_KEY), store.del(REFRESH_KEY)]);
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let current: Tokens | null = null;
let refreshing: Promise<Tokens | null> | null = null;

export function setCurrentTokens(tokens: Tokens | null): void {
  current = tokens;
}

/** For endpoints fetched outside `api()` (file downloads, share sheets). */
export function authHeader(): Record<string, string> {
  return current ? { authorization: `Bearer ${current.accessToken}` } : {};
}

async function refreshTokens(): Promise<Tokens | null> {
  if (!current) return null;
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const res = await fetch(`${API_URL}/auth/refresh`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ refreshToken: current?.refreshToken }),
        });
        if (!res.ok) return null;
        const json = (await res.json()) as { accessToken: string; refreshToken: string };
        const next = { accessToken: json.accessToken, refreshToken: json.refreshToken };
        current = next;
        await saveTokens(next);
        return next;
      } catch {
        return null;
      } finally {
        refreshing = null;
      }
    })();
  }
  return refreshing;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  auth?: boolean;
  /** Skip the refresh-and-retry cycle (used by auth calls themselves) */
  noRetry?: boolean;
  signal?: AbortSignal;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = true } = options;

  const send = async (token: string | null): Promise<Response> =>
    fetch(`${API_URL}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: options.signal,
    });

  let res = await send(auth ? (current?.accessToken ?? null) : null);

  if (res.status === 401 && auth && !options.noRetry) {
    const next = await refreshTokens();
    if (next) res = await send(next.accessToken);
  }

  const text = await res.text();
  const json: unknown = text ? safeJson(text) : null;

  if (!res.ok) {
    const err = (json as { error?: { message?: string; code?: string } } | null)?.error;
    throw new ApiError(err?.message ?? `Request failed (${res.status})`, res.status, err?.code ?? 'HTTP_ERROR');
  }
  return json as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Network failures are distinguishable so the UI can say "offline, queued". */
export function isOffline(err: unknown): boolean {
  return err instanceof TypeError || (err instanceof Error && /network|failed to fetch/i.test(err.message));
}
