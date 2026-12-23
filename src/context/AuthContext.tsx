import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type {
  AchievementDatesMap,
  AchievementId,
  EquippedAchievementPref,
} from '../shared/achievements';
import type { PlayerBehaviorStats } from '../shared/playerInsights';
import type { LeaderboardEntry } from '../shared/types';

export interface AccountProfile {
  uid: string;
  displayName: string;
  email: string;
  username?: string;
  hasPassword?: boolean;
  avatar: string;
  points: number;
  netChips: number;
  handsPlayed: number;
  handsWon: number;
  bestHandName: string;
  bestHandScore: number;
  achievements: AchievementId[];
  achievementDates: AchievementDatesMap;
  equippedAchievement?: EquippedAchievementPref;
  currentWinStreak: number;
  maxWinStreak: number;
  bgmEnabled: boolean;
  behaviorStats?: PlayerBehaviorStats;
}

export interface SendOtpResponse {
  ok: boolean;
  error?: string;
  retryAfterSec?: number;
  expiresInSec?: number;
  deliveryMode?: 'email' | 'preview';
  previewCode?: string;
}

export interface AuthConfig {
  passwordEnabled: boolean;
  emailOtpEnabled: boolean;
  emailOtpMode: 'email' | 'preview' | 'disabled';
}

interface AuthContextValue {
  authReady: boolean;
  authConfig: AuthConfig;
  authToken: string | null;
  profile: AccountProfile | null;
  sendingCode: boolean;
  verifyingCode: boolean;
  submittingAuth: boolean;
  authError: string | null;
  registerWithPassword: (params: {
    identifier: string;
    password: string;
    displayName?: string;
    avatar?: string;
    localAchievements?: AchievementId[];
    localAchievementDates?: AchievementDatesMap;
  }) => Promise<AccountProfile | null>;
  loginWithPassword: (params: {
    identifier: string;
    password: string;
  }) => Promise<AccountProfile | null>;
  changePassword: (params: {
    currentPassword?: string;
    newPassword: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  sendEmailCode: (email: string) => Promise<SendOtpResponse>;
  verifyEmailCode: (params: {
    email: string;
    code: string;
    displayName?: string;
    avatar?: string;
    localAchievements?: AchievementId[];
    localAchievementDates?: AchievementDatesMap;
  }) => Promise<AccountProfile | null>;
  signOutUser: () => Promise<void>;
  updatePreferences: (patch: {
    displayName?: string;
    avatar?: string;
    bgmEnabled?: boolean;
    equippedAchievement?: EquippedAchievementPref;
  }) => Promise<void>;
  syncMatchOutcomeToCloud: (entry: LeaderboardEntry, avatar?: string) => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const TOKEN_STORAGE_KEY = 'velvet_holdem_auth_token';

const SERVER_BASE_URL = (
  (import.meta.env.VITE_SERVER_URL as string | undefined) ?? ''
)
  .trim()
  .replace(/\/+$/, '');

function getApiUrl(path: string): string {
  return SERVER_BASE_URL ? `${SERVER_BASE_URL}${path}` : path;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [authReady, setAuthReady] = useState(false);
  const [authConfig, setAuthConfig] = useState<AuthConfig>({
    passwordEnabled: true,
    emailOtpEnabled: false,
    emailOtpMode: 'disabled',
  });
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [sendingCode, setSendingCode] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [submittingAuth, setSubmittingAuth] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(getApiUrl('/api/auth/config'), { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as Partial<AuthConfig>;
      })
      .then((data) => {
        if (!cancelled && data) {
          setAuthConfig({
            passwordEnabled: data.passwordEnabled !== false,
            emailOtpEnabled: Boolean(data.emailOtpEnabled),
            emailOtpMode:
              data.emailOtpMode === 'email' ||
              data.emailOtpMode === 'preview' ||
              data.emailOtpMode === 'disabled'
                ? data.emailOtpMode
                : 'disabled',
          });
        }
      })
      .catch(() => {
        // Keep safe default (password-only) if config fetch fails
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!token) {
      setProfile(null);
      setAuthReady(true);
      return;
    }

    let cancelled = false;
    fetch(getApiUrl('/api/auth/session'), {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('session_invalid');
        return (await res.json()) as { profile?: AccountProfile };
      })
      .then((data) => {
        if (!cancelled) {
          setProfile(data.profile ?? null);
          setAuthReady(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          try {
            localStorage.removeItem(TOKEN_STORAGE_KEY);
          } catch {
            // Ignore storage issues
          }
          setToken(null);
          setProfile(null);
          setAuthReady(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const registerWithPassword = useCallback(
    async (params: {
      identifier: string;
      password: string;
      displayName?: string;
      avatar?: string;
      localAchievements?: AchievementId[];
      localAchievementDates?: AchievementDatesMap;
    }): Promise<AccountProfile | null> => {
      setSubmittingAuth(true);
      setAuthError(null);
      try {
        const res = await fetch(getApiUrl('/api/auth/register'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          token?: string;
          profile?: AccountProfile;
        };
        if (!res.ok || !data.ok || !data.token || !data.profile) {
          setAuthError(data.error ?? '注册失败，请稍后重试');
          return null;
        }
        try {
          localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
        } catch {
          // Ignore storage quota issues
        }
        setToken(data.token);
        setProfile(data.profile);
        return data.profile;
      } catch {
        setAuthError('无法连接服务器，请检查网络连接');
        return null;
      } finally {
        setSubmittingAuth(false);
      }
    },
    []
  );

  const loginWithPassword = useCallback(
    async (params: { identifier: string; password: string }): Promise<AccountProfile | null> => {
      setSubmittingAuth(true);
      setAuthError(null);
      try {
        const res = await fetch(getApiUrl('/api/auth/login'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          token?: string;
          profile?: AccountProfile;
        };
        if (!res.ok || !data.ok || !data.token || !data.profile) {
          setAuthError(data.error ?? '登录失败，请检查账号和密码');
          return null;
        }
        try {
          localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
        } catch {
          // Ignore storage quota issues
        }
        setToken(data.token);
        setProfile(data.profile);
        return data.profile;
      } catch {
        setAuthError('无法连接服务器，请检查网络连接');
        return null;
      } finally {
        setSubmittingAuth(false);
      }
    },
    []
  );

  const changePassword = useCallback(
    async (params: {
      currentPassword?: string;
      newPassword: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!token) return { ok: false, error: '请先登录账号' };
      try {
        const res = await fetch(getApiUrl('/api/auth/change-password'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(params),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          token?: string;
          profile?: AccountProfile;
        };
        if (!res.ok || !data.ok) {
          return { ok: false, error: data.error ?? '修改密码失败' };
        }
        if (data.token) {
          try {
            localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
          } catch {
            // Ignore storage quota issues
          }
          setToken(data.token);
        }
        if (data.profile) {
          setProfile(data.profile);
        }
        return { ok: true };
      } catch {
        return { ok: false, error: '无法连接服务器，请检查网络连接' };
      }
    },
    [token]
  );

  const sendEmailCode = useCallback(async (email: string): Promise<SendOtpResponse> => {
    setSendingCode(true);
    setAuthError(null);
    try {
      const res = await fetch(getApiUrl('/api/auth/send-code'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = (await res.json()) as SendOtpResponse;
      if (!res.ok || !data.ok) {
        const msg = data.error ?? '验证码发送失败，请稍后重试';
        setAuthError(msg);
        return { ok: false, error: msg, retryAfterSec: data.retryAfterSec };
      }
      return data;
    } catch {
      const msg = '无法连接服务器，请检查网络后再试';
      setAuthError(msg);
      return { ok: false, error: msg };
    } finally {
      setSendingCode(false);
    }
  }, []);

  const verifyEmailCode = useCallback(
    async (params: {
      email: string;
      code: string;
      displayName?: string;
      avatar?: string;
      localAchievements?: AchievementId[];
      localAchievementDates?: AchievementDatesMap;
    }): Promise<AccountProfile | null> => {
      setVerifyingCode(true);
      setAuthError(null);
      try {
        const res = await fetch(getApiUrl('/api/auth/verify-code'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          token?: string;
          profile?: AccountProfile;
        };
        if (!res.ok || !data.ok || !data.token || !data.profile) {
          setAuthError(data.error ?? '验证码校验失败');
          return null;
        }
        try {
          localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
        } catch {
          // Ignore storage quota issues
        }
        setToken(data.token);
        setProfile(data.profile);
        return data.profile;
      } catch {
        setAuthError('验证请求失败，请检查网络连接');
        return null;
      } finally {
        setVerifyingCode(false);
      }
    },
    []
  );

  const signOutUser = useCallback(async () => {
    try {
      await fetch(getApiUrl('/api/auth/logout'), {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
    } catch {
      // Ignore network errors during logout
    }
    try {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // Ignore storage issues
    }
    setToken(null);
    setProfile(null);
    setAuthError(null);
  }, [token]);

  const updatePreferences = useCallback(
    async (patch: {
      displayName?: string;
      avatar?: string;
      bgmEnabled?: boolean;
      equippedAchievement?: EquippedAchievementPref;
    }) => {
      if (!token) return;
      try {
        const res = await fetch(getApiUrl('/api/auth/profile'), {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(patch),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { profile?: AccountProfile };
        if (data.profile) setProfile(data.profile);
      } catch {
        // Ignore transient offline errors
      }
    },
    [token]
  );

  const syncMatchOutcomeToCloud = useCallback(
    async (entry: LeaderboardEntry, avatar?: string) => {
      if (!token) return;
      try {
        const res = await fetch(getApiUrl('/api/auth/sync-outcome'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ entry, avatar }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { profile?: AccountProfile };
        if (data.profile) setProfile(data.profile);
      } catch {
        // Ignore transient offline errors
      }
    },
    [token]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      authReady,
      authConfig,
      authToken: token,
      profile,
      sendingCode,
      verifyingCode,
      submittingAuth,
      authError,
      registerWithPassword,
      loginWithPassword,
      changePassword,
      sendEmailCode,
      verifyEmailCode,
      signOutUser,
      updatePreferences,
      syncMatchOutcomeToCloud,
      clearAuthError: () => setAuthError(null),
    }),
    [
      authReady,
      authConfig,
      token,
      profile,
      sendingCode,
      verifyingCode,
      submittingAuth,
      authError,
      registerWithPassword,
      loginWithPassword,
      changePassword,
      sendEmailCode,
      verifyEmailCode,
      signOutUser,
      updatePreferences,
      syncMatchOutcomeToCloud,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
