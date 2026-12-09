import { create } from 'zustand';
import type { UserDTO } from '@kit/shared';
import { api, clearTokens, loadTokens, saveTokens, setCurrentTokens } from '../api/client';
import { wipeLocalData } from '../db/database';

export interface SessionUser extends UserDTO {
  onboardingCompleted: boolean;
}

interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
}

interface AuthState {
  status: 'loading' | 'signedOut' | 'signedIn';
  user: SessionUser | null;
  error: string | null;
  busy: boolean;
  bootstrap: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (input: { email: string; password: string; name: string; timezone: string; locale: string }) => Promise<void>;
  signInWithGoogle: (idToken: string) => Promise<void>;
  completeOnboarding: () => Promise<void>;
  signOut: () => Promise<void>;
  setUser: (user: SessionUser) => void;
}

export const useAuth = create<AuthState>((set, get) => ({
  status: 'loading',
  user: null,
  error: null,
  busy: false,

  async bootstrap() {
    try {
      const tokens = await loadTokens();
      if (!tokens) {
        set({ status: 'signedOut' });
        return;
      }
      setCurrentTokens(tokens);
      const user = await api<SessionUser>('/auth/me');
      set({ status: 'signedIn', user });
    } catch {
      setCurrentTokens(null);
      await clearTokens();
      set({ status: 'signedOut', user: null });
    }
  },

  async signIn(email, password) {
    set({ busy: true, error: null });
    try {
      const res = await api<AuthResponse>('/auth/login', {
        method: 'POST',
        body: { email: email.trim().toLowerCase(), password },
        auth: false,
      });
      await saveTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
      setCurrentTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
      set({ status: 'signedIn', user: res.user, busy: false });
    } catch (err) {
      set({ busy: false, error: err instanceof Error ? err.message : 'Could not sign in' });
      throw err;
    }
  },

  async signUp(input) {
    set({ busy: true, error: null });
    try {
      const res = await api<AuthResponse>('/auth/signup', { method: 'POST', body: input, auth: false });
      await saveTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
      setCurrentTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
      set({ status: 'signedIn', user: res.user, busy: false });
    } catch (err) {
      set({ busy: false, error: err instanceof Error ? err.message : 'Could not create account' });
      throw err;
    }
  },

  async signInWithGoogle(idToken) {
    set({ busy: true, error: null });
    try {
      const res = await api<AuthResponse>('/auth/google', { method: 'POST', body: { idToken }, auth: false });
      await saveTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
      setCurrentTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
      set({ status: 'signedIn', user: res.user, busy: false });
    } catch (err) {
      set({ busy: false, error: err instanceof Error ? err.message : 'Google sign-in failed' });
      throw err;
    }
  },

  async completeOnboarding() {
    await api('/me', { method: 'PATCH', body: { onboardingCompleted: true } });
    const user = get().user;
    if (user) set({ user: { ...user, onboardingCompleted: true } });
  },

  async signOut() {
    const tokens = await loadTokens();
    if (tokens) {
      // Best effort: revoke server-side, then clear locally regardless.
      await api('/auth/logout', { method: 'POST', body: { refreshToken: tokens.refreshToken }, auth: false }).catch(() => undefined);
    }
    await clearTokens();
    setCurrentTokens(null);
    await wipeLocalData();
    set({ status: 'signedOut', user: null });
  },

  setUser(user) {
    set({ user });
  },
}));
