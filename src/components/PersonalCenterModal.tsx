import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  RefreshCw,
  RotateCcw,
  Upload,
  X,
} from "lucide-react";
import {
  ACHIEVEMENT_CATEGORY_LABELS,
  ACHIEVEMENT_MAP,
  ACHIEVEMENT_TIER_LABELS,
  ACHIEVEMENTS,
  formatAchievementDateTime,
  resolveEquippedAchievement,
  type AchievementCategory,
  type AchievementDatesMap,
  type AchievementId,
  type AchievementTier,
  type EquippedAchievementPref,
  type PlayerAchievementStats,
} from "../shared/achievements";
import {
  AVATAR_PRESETS,
  MAX_CUSTOM_AVATAR_BYTES,
  sanitizeAvatar,
} from "../shared/avatarUtils";
import {
  buildPlayerPersonaReport,
  SESSION_PATTERN_META,
  type AiPersonaAnalysis,
  type PlayerBehaviorStats,
  type PokerRadarAxis,
} from "../shared/playerInsights";
import {
  resolvePlayerAvatarProfile,
  type RankTier,
} from "../shared/playerProfile";
import type { LeaderboardEntry } from "../shared/types";
import { useAuth } from "../context/AuthContext";
import { AchievementMedalIcon } from "./AchievementBadge";
import { PlayerAvatar } from "./PlayerAvatar";
import { PlayerRadarChart } from "./PlayerRadarChart";
import { PlaystyleShiftPanel } from "./PlaystyleShiftPanel";
import { WinCompositionRing } from "./WinCompositionRing";
import type { PlaystyleShiftAnalysis } from "../shared/playstyleShift";

interface AccountArchiveSummary {
  totalHands: number;
  roomCount: number;
  rooms: Array<{
    roomId: string;
    hands: number;
    netBB: number;
    lastPlayedAt: number;
  }>;
}

const SERVER_BASE_URL = (
  (import.meta.env.VITE_SERVER_URL as string | undefined) ?? ""
)
  .trim()
  .replace(/\/+$/, "");

function getPersonaApiUrl(path: string): string {
  return SERVER_BASE_URL ? `${SERVER_BASE_URL}${path}` : path;
}

export type PersonalCenterTab = "achievements" | "insights" | "profile";

interface PersonalCenterModalProps {
  open: boolean;
  initialTab?: PersonalCenterTab;
  playerName: string;
  playerAvatar: string;
  unlockedIds: AchievementId[];
  achievementDates?: AchievementDatesMap;
  equippedPref?: EquippedAchievementPref;
  winStreak: number;
  stats?: PlayerAchievementStats | null;
  behaviorStats?: PlayerBehaviorStats | null;
  leaderboard: LeaderboardEntry[];
  onUpdateName: (nextName: string) => void;
  onUpdateAvatar: (nextAvatar: string) => void;
  onEquipAchievement: (nextPref: EquippedAchievementPref) => void;
  onRequestEmailLogin?: () => void;
  onClose: () => void;
}

const TIER_TEXT_CLASS: Record<AchievementTier, string> = {
  bronze: "text-[#D09568]",
  silver: "text-[#B9C7D4]",
  gold: "text-[#E3C685]",
  obsidian: "text-[#F0D37A]",
};

const RANK_TIER_TEXT_CLASS: Record<RankTier, string> = {
  bronze: "text-[#C8946D]",
  silver: "text-[#BFCBD7]",
  gold: "text-[#E3C682]",
  platinum: "text-[#96C7C1]",
  diamond: "text-[#94CBE8]",
  master: "text-[#F0D994]",
};

async function resizeAvatarImage(file: File): Promise<string | null> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("load_failed"));
      el.src = objectUrl;
    });

    const size = 128;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const minSide = Math.min(img.width, img.height);
    const sx = (img.width - minSide) / 2;
    const sy = (img.height - minSide) / 2;
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

    for (const quality of [0.82, 0.64, 0.45]) {
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      if (dataUrl.length <= MAX_CUSTOM_AVATAR_BYTES) {
        const clean = sanitizeAvatar(dataUrl);
        if (clean !== "default") return clean;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function PersonalCenterModal({
  open,
  initialTab = "achievements",
  playerName,
  playerAvatar,
  unlockedIds,
  achievementDates = {},
  equippedPref,
  winStreak,
  stats,
  behaviorStats,
  leaderboard,
  onUpdateName,
  onUpdateAvatar,
  onEquipAchievement,
  onRequestEmailLogin,
  onClose,
}: PersonalCenterModalProps) {
  const { profile, authToken, signOutUser, changePassword } = useAuth();
  const [activeTab, setActiveTab] = useState<PersonalCenterTab>(initialTab);
  const [category, setCategory] = useState<"all" | AchievementCategory>("all");
  const [pwdOpen, setPwdOpen] = useState(false);
  const [currentPwd, setCurrentPwd] = useState("");
  const [nextPwd, setNextPwd] = useState("");
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdFeedback, setPwdFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [draftName, setDraftName] = useState(playerName);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [aiAnalysis, setAiAnalysis] = useState<AiPersonaAnalysis | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [accountInsights, setAccountInsights] = useState<{
    archive: AccountArchiveSummary;
    playstyleAnalysis: PlaystyleShiftAnalysis;
  } | null>(null);
  const [accountInsightsLoading, setAccountInsightsLoading] = useState(false);
  const [accountInsightsError, setAccountInsightsError] = useState<string | null>(null);
  const aiCacheKeyRef = useRef<string | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setDraftName(playerName);
      setUploadError(null);
    } else if (aiAbortRef.current) {
      aiAbortRef.current.abort();
      aiAbortRef.current = null;
      setAiLoading(false);
    }
  }, [open, initialTab, playerName]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const resolvedBehaviorStats = useMemo(() => {
    const cleanLookup = (draftName.trim() || playerName).trim();
    const lbMatch = cleanLookup
      ? (leaderboard.find((e) => e.playerName === cleanLookup)?.behaviorStats ??
        null)
      : null;
    const candidates = [
      behaviorStats ?? null,
      profile?.behaviorStats ?? null,
      lbMatch,
    ].filter((x): x is PlayerBehaviorStats => Boolean(x));
    return candidates.sort((a, b) => b.handsPlayed - a.handsPlayed)[0] ?? null;
  }, [
    behaviorStats,
    profile?.behaviorStats,
    leaderboard,
    draftName,
    playerName,
  ]);

  const personaReport = useMemo(
    () => buildPlayerPersonaReport(resolvedBehaviorStats),
    [resolvedBehaviorStats],
  );

  const personaCacheKey = useMemo(() => {
    const cleanLookup = (draftName.trim() || playerName || "牌手").trim();
    const m = personaReport.metrics;
    return `${cleanLookup}:${personaReport.handsPlayed}:${m.vpipPct}:${m.pfrPct}:${m.aggPct}`;
  }, [draftName, playerName, personaReport]);

  const requestAiPersonaAnalysis = useCallback(
    async (forceRefresh = false) => {
      if (personaReport.handsPlayed < 1) return;
      if (
        !forceRefresh &&
        aiCacheKeyRef.current === personaCacheKey &&
        aiAnalysis
      ) {
        return;
      }

      if (aiAbortRef.current) {
        aiAbortRef.current.abort();
      }
      const controller = new AbortController();
      aiAbortRef.current = controller;

      setAiLoading(true);
      setAiError(null);
      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (authToken) {
          headers.Authorization = `Bearer ${authToken}`;
        }
        const res = await fetch(getPersonaApiUrl("/api/persona/analyze"), {
          method: "POST",
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            playerName: (draftName.trim() || playerName || "牌手").trim(),
            behaviorStats: resolvedBehaviorStats,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          analysis?: AiPersonaAnalysis;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.analysis) {
          setAiError(data.error ?? "画像解读暂时不可用，请稍后重试。");
          return;
        }
        aiCacheKeyRef.current = personaCacheKey;
        setAiAnalysis(data.analysis);
        setAiError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setAiError("暂时无法获取牌风解读，请检查网络后重试。");
      } finally {
        if (aiAbortRef.current === controller) {
          aiAbortRef.current = null;
          setAiLoading(false);
        }
      }
    },
    [
      personaReport.handsPlayed,
      personaCacheKey,
      aiAnalysis,
      authToken,
      draftName,
      playerName,
      resolvedBehaviorStats,
    ],
  );

  const insightsSeqRef = useRef(0);
  const insightsLoadedTokenRef = useRef<string | null>(null);

  const fetchAccountInsights = useCallback(
    async (silent = false) => {
      if (!authToken) return;
      const seq = ++insightsSeqRef.current;
      if (!silent && insightsLoadedTokenRef.current !== authToken) {
        setAccountInsightsLoading(true);
      }
      setAccountInsightsError(null);
      try {
        const res = await fetch(getPersonaApiUrl("/api/auth/me/insights?limit=5000"), {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          archive?: AccountArchiveSummary;
          playstyleAnalysis?: PlaystyleShiftAnalysis;
        };
        if (insightsSeqRef.current !== seq) return;
        if (!res.ok || !data.ok || !data.archive || !data.playstyleAnalysis) {
          if (!silent) {
            setAccountInsightsError(data.error ?? "暂时无法加载账号长期存档");
          }
          return;
        }
        insightsLoadedTokenRef.current = authToken;
        setAccountInsights({
          archive: data.archive,
          playstyleAnalysis: data.playstyleAnalysis,
        });
      } catch {
        if (!silent && insightsSeqRef.current === seq) {
          setAccountInsightsError("网络异常，暂时无法加载账号长期存档");
        }
      } finally {
        if (insightsSeqRef.current === seq) {
          setAccountInsightsLoading(false);
        }
      }
    },
    [authToken],
  );

  // Fetch & auto-refresh cross-room account hand archive while insights tab is open
  useEffect(() => {
    if (!open || activeTab !== "insights" || !authToken) {
      if (!authToken) {
        insightsLoadedTokenRef.current = null;
        setAccountInsights(null);
        setAccountInsightsError(null);
      }
      return;
    }
    if (insightsLoadedTokenRef.current !== authToken) {
      setAccountInsights(null);
    }
    void fetchAccountInsights(false);
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void fetchAccountInsights(true);
    }, 12_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [open, activeTab, authToken, resolvedBehaviorStats?.handsPlayed, fetchAccountInsights]);

  // Auto-generate AI persona once per data snapshot when viewing the insights tab with recorded hands
  useEffect(() => {
    if (!open || activeTab !== "insights" || personaReport.handsPlayed < 1)
      return;
    if (aiCacheKeyRef.current === personaCacheKey && (aiAnalysis || aiError))
      return;
    if (aiLoading) return;
    aiCacheKeyRef.current = personaCacheKey;
    void requestAiPersonaAnalysis(true);
  }, [
    open,
    activeTab,
    personaReport.handsPlayed,
    personaCacheKey,
    aiAnalysis,
    aiError,
    aiLoading,
    requestAiPersonaAnalysis,
  ]);

  const activeAiAnalysis =
    aiAnalysis && aiAnalysis.analyzedHands === personaReport.handsPlayed
      ? aiAnalysis
      : null;

  const displayRadarAxes: PokerRadarAxis[] = useMemo(() => {
    if (!activeAiAnalysis?.radarScores) return personaReport.radarAxes;
    return personaReport.radarAxes.map((axis) => {
      const aiScore = activeAiAnalysis.radarScores?.[axis.key];
      return typeof aiScore === "number" && Number.isFinite(aiScore)
        ? { ...axis, score: Math.max(5, Math.min(100, Math.round(aiScore))) }
        : axis;
    });
  }, [personaReport.radarAxes, activeAiAnalysis]);

  if (!open) return null;

  const unlockedSet = new Set<AchievementId>(unlockedIds);
  const activeEquippedId = resolveEquippedAchievement(
    equippedPref,
    unlockedIds,
  );
  const activeEquippedDef = activeEquippedId
    ? ACHIEVEMENT_MAP.get(activeEquippedId)
    : null;

  const previewProfile = resolvePlayerAvatarProfile(
    {
      name: draftName.trim() || playerName || "牌手",
      avatar: playerAvatar,
      achievements: unlockedIds,
      achievementDates,
      equippedAchievement: equippedPref,
      winStreak,
      isBot: false,
    },
    leaderboard,
  );

  const filteredAchievements = ACHIEVEMENTS.filter(
    (item) => category === "all" || item.category === category,
  );
  const unlockedList = filteredAchievements
    .filter((item) => unlockedSet.has(item.id))
    .sort((a, b) => b.priority - a.priority);
  const lockedList = filteredAchievements
    .filter((item) => !unlockedSet.has(item.id))
    .sort((a, b) => b.priority - a.priority);

  const handsPlayed = Math.max(
    stats?.handsPlayed ?? 0,
    profile?.handsPlayed ?? 0,
    previewProfile.handsPlayed,
  );
  const handsWon = Math.max(
    stats?.handsWon ?? 0,
    profile?.handsWon ?? 0,
    previewProfile.handsWon,
  );
  const winRate =
    handsPlayed > 0 ? `${Math.round((handsWon / handsPlayed) * 100)}%` : "—";
  const maxWinStreak = Math.max(
    stats?.maxWinStreak ?? 0,
    profile?.maxWinStreak ?? 0,
    winStreak,
  );
  const maxPotWon = stats?.maxPotWon ?? 0;
  const foldWinsCount = stats?.foldWins ?? 0;
  const showdownWinsCount = Math.max(
    resolvedBehaviorStats?.wonAtShowdownHands ?? 0,
    Math.max(0, handsWon - foldWinsCount),
  );

  const showRealEmail = Boolean(
    profile?.email &&
      !profile.email.endsWith("@club.velvet") &&
      !profile.email.endsWith("@local.velvet"),
  );
  const accountLabel = showRealEmail
    ? profile?.email
    : profile?.username
      ? `@${profile.username}`
      : null;

  const commitName = () => {
    const clean = draftName.trim().slice(0, 18);
    if (clean && clean !== playerName) {
      onUpdateName(clean);
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setUploadError("仅支持 PNG、JPG 或 WebP 图片");
      return;
    }
    const processed = await resizeAvatarImage(file);
    if (!processed) {
      setUploadError("图片处理失败，请更换一张重试");
      return;
    }
    setUploadError(null);
    onUpdateAvatar(processed);
  };

  const handleEquipMedal = (id: AchievementId) => {
    if (!unlockedSet.has(id) || activeEquippedId === id) return;
    onEquipAchievement(id);
  };

  const handleSignOut = async () => {
    await signOutUser();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="个人中心"
      data-testid="personal-center-modal"
      className="personal-center-modal pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/76 backdrop-blur-sm p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[89dvh] w-full max-w-[944px] flex-col md:flex-row overflow-hidden rounded-lg border border-white/[0.1] bg-[#0B0D0F] text-[#F3F1EC] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Identity Spine */}
        <aside className="flex w-full md:w-[272px] shrink-0 flex-col justify-between md:overflow-y-auto chat-scroll border-b md:border-b-0 md:border-r border-white/[0.08] bg-[#090B0C] px-5 py-6">
          <div>
            {/* Mobile Close Row */}
            <div className="mb-4 flex items-center justify-between md:hidden">
              <span className="font-display text-sm font-bold tracking-tight text-[#F5F2EB]">
                牌手档案
              </span>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭个人中心"
                className="flex h-8 w-8 items-center justify-center rounded border border-white/[0.08] text-[#9AA5A0] hover:bg-white/[0.05] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Portrait Pedestal (clean portrait, zero overlapping corner clutter) */}
            <div className="flex flex-col items-center text-center">
              <PlayerAvatar
                avatar={previewProfile.avatar}
                name={draftName.trim() || playerName || "V"}
                size="xl"
                rankTier={previewProfile.rankTier}
                showRankAura
              />

              {/* Quiet Inline Editable Name */}
              <div className="mt-4 w-full">
                <input
                  id="pc-nickname-input"
                  data-testid="pc-name-input"
                  type="text"
                  maxLength={18}
                  aria-label="牌手昵称"
                  placeholder="未命名牌手"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  onBlur={commitName}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitName();
                      (e.currentTarget as HTMLInputElement).blur();
                    }
                  }}
                  className="w-full border-b border-transparent bg-transparent pb-0.5 text-center font-display text-xl font-bold tracking-tight text-[#F5F2EB] placeholder:text-[#606A65] hover:border-white/[0.14] focus:border-[#D4A853] focus:outline-none transition-colors"
                />
              </div>

              <div className="mt-1.5 flex items-center justify-center gap-2 text-xs">
                <span
                  data-testid="pc-rank-tier-label"
                  className={`font-semibold ${RANK_TIER_TEXT_CLASS[previewProfile.rankTier]}`}
                >
                  {previewProfile.rankTierLabel}段位
                </span>
                {activeEquippedId && activeEquippedDef && (
                  <>
                    <span aria-hidden="true" className="text-white/20">
                      ·
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab("achievements")}
                      title={`${activeEquippedDef.name}：${activeEquippedDef.description}`}
                      className="inline-flex items-center gap-1 text-[#C8D0CC] hover:text-[#E8CF96] transition-colors cursor-pointer"
                    >
                      <AchievementMedalIcon id={activeEquippedId} size="xs" />
                      <span className="truncate max-w-[104px]">
                        {activeEquippedDef.name}
                      </span>
                    </button>
                  </>
                )}
              </div>

              {accountLabel && (
                <p className="mt-1 max-w-full truncate text-[11px] text-[#7D8782]">
                  {accountLabel}
                </p>
              )}
            </div>

            {/* 2x2 Unboxed Hairline Stat Ledger */}
            <div className="mt-6 border-y border-white/[0.08] divide-y divide-white/[0.08]">
              <div className="grid grid-cols-2 divide-x divide-white/[0.08] py-2.5">
                <div className="pr-3">
                  <div className="text-[11px] text-[#7E8883]">积分</div>
                  <div className="mt-1 font-mono-num text-sm leading-none font-bold text-[#E8CF96]">
                    {previewProfile.points.toLocaleString()}
                  </div>
                </div>
                <div className="pl-3">
                  <div className="text-[11px] text-[#7E8883]">胜率</div>
                  <div className="mt-1 font-mono-num text-sm leading-none font-bold text-[#F3F1EC]">
                    {winRate}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 divide-x divide-white/[0.08] py-2.5">
                <div className="pr-3">
                  <div className="text-[11px] text-[#7E8883]">最高连胜</div>
                  <div className="mt-1 font-mono-num text-sm leading-none font-bold text-[#F3F1EC]">
                    {maxWinStreak}
                    <span className="ml-0.5 text-[11px] font-normal text-[#7E8883]">
                      局
                    </span>
                  </div>
                </div>
                <div className="pl-3">
                  <div className="text-[11px] text-[#7E8883]">最大底池</div>
                  <div className="mt-1 font-mono-num text-sm leading-none font-bold text-[#F3F1EC]">
                    {maxPotWon > 0 ? maxPotWon.toLocaleString() : "—"}
                  </div>
                </div>
              </div>
            </div>

            {/* Dynamic Win-Rate Composition Ring (Unboxed) */}
            <WinCompositionRing
              handsPlayed={handsPlayed}
              handsWon={handsWon}
              showdownWins={showdownWinsCount}
              foldWins={foldWinsCount}
            />
          </div>

          {/* Quiet Account Action */}
          <div className="mt-6 pt-4 border-t border-white/[0.08] space-y-2">
            {profile ? (
              <>
                {pwdOpen && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setPwdFeedback(null);
                      if (nextPwd.length < 6) {
                        setPwdFeedback({ ok: false, text: "新密码至少 6 位" });
                        return;
                      }
                      setPwdBusy(true);
                      const res = await changePassword({
                        currentPassword: profile.hasPassword ? currentPwd : undefined,
                        newPassword: nextPwd,
                      });
                      setPwdBusy(false);
                      if (res.ok) {
                        setCurrentPwd("");
                        setNextPwd("");
                        setPwdFeedback({ ok: true, text: "密码已更新" });
                      } else {
                        setPwdFeedback({ ok: false, text: res.error ?? "修改失败" });
                      }
                    }}
                    className="space-y-2 rounded border border-white/[0.09] bg-[#080A0B] p-2.5"
                  >
                    {profile.hasPassword && (
                      <input
                        type="password"
                        autoComplete="current-password"
                        placeholder="当前密码"
                        value={currentPwd}
                        onChange={(e) => setCurrentPwd(e.target.value)}
                        className="h-8 w-full rounded border border-white/[0.1] bg-[#0D1012] px-2.5 text-xs text-[#F3F1EC] placeholder:text-[#58625D] focus:border-[#D4A853] focus:outline-none"
                      />
                    )}
                    <input
                      type="password"
                      autoComplete="new-password"
                      placeholder="新密码（至少 6 位）"
                      value={nextPwd}
                      onChange={(e) => setNextPwd(e.target.value)}
                      className="h-8 w-full rounded border border-white/[0.1] bg-[#0D1012] px-2.5 text-xs text-[#F3F1EC] placeholder:text-[#58625D] focus:border-[#D4A853] focus:outline-none"
                    />
                    {pwdFeedback && (
                      <p className={`text-[10.5px] ${pwdFeedback.ok ? "text-[#6EE7B7]" : "text-[#F87171]"}`}>
                        {pwdFeedback.text}
                      </p>
                    )}
                    <div className="flex gap-1.5">
                      <button
                        type="submit"
                        disabled={pwdBusy}
                        className="h-7 flex-1 rounded bg-[#D4A853] text-[11px] font-bold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-50 cursor-pointer"
                      >
                        {pwdBusy ? "保存中…" : "保存"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPwdOpen(false);
                          setPwdFeedback(null);
                        }}
                        className="h-7 px-2.5 rounded border border-white/[0.1] text-[11px] text-[#9AA5A0] hover:text-white cursor-pointer"
                      >
                        取消
                      </button>
                    </div>
                  </form>
                )}
                <button
                  type="button"
                  data-testid="pc-password-btn"
                  onClick={() => {
                    setPwdOpen((v) => !v);
                    setPwdFeedback(null);
                  }}
                  className="touch-manipulation inline-flex h-8 w-full items-center justify-center gap-1.5 rounded border border-white/[0.1] bg-white/[0.03] text-[11.5px] text-[#C8D0CC] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
                >
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  <span>{profile.hasPassword ? "修改密码" : "设置登录密码"}</span>
                </button>
                <button
                  type="button"
                  data-testid="pc-signout-btn"
                  onClick={() => void handleSignOut()}
                  className="touch-manipulation inline-flex h-9 w-full items-center justify-center gap-1.5 rounded border border-white/[0.12] bg-transparent text-xs text-[#9AA5A0] hover:bg-white/[0.05] hover:text-white transition-colors cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>退出登录</span>
                </button>
              </>
            ) : onRequestEmailLogin ? (
              <button
                type="button"
                data-testid="pc-login-btn"
                onClick={() => {
                  onClose();
                  onRequestEmailLogin();
                }}
                className="touch-manipulation inline-flex h-9 w-full items-center justify-center gap-1.5 rounded bg-[#D4A853] text-xs font-bold text-[#0F1210] hover:bg-[#E1B968] transition-colors cursor-pointer"
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                <span>登录账号</span>
              </button>
            ) : null}
          </div>
        </aside>

        {/* Right Editorial Ledger Canvas */}
        <section className="flex min-h-0 flex-1 flex-col bg-[#0B0D0F]">
          {/* Restraint Underline Tab Header (matches TableAnalyticsDrawer) */}
          <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] bg-[#090B0C] px-5 sm:px-6">
            <div
              role="tablist"
              aria-label="个人中心分区"
              className="flex items-center gap-5"
            >
              <button
                type="button"
                role="tab"
                data-testid="pc-tab-achievements"
                aria-selected={activeTab === "achievements"}
                onClick={() => setActiveTab("achievements")}
                className={`inline-flex items-center py-3.5 border-b-2 -mb-px text-xs transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === "achievements"
                    ? "border-[#D4A853] font-semibold text-[#E8CF96]"
                    : "border-transparent text-[#8B9590] hover:text-white"
                }`}
              >
                <span>勋章陈列</span>
              </button>

              <button
                type="button"
                role="tab"
                data-testid="pc-tab-insights"
                aria-selected={activeTab === "insights"}
                onClick={() => setActiveTab("insights")}
                className={`inline-flex items-center py-3.5 border-b-2 -mb-px text-xs transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === "insights"
                    ? "border-[#D4A853] font-semibold text-[#E8CF96]"
                    : "border-transparent text-[#8B9590] hover:text-white"
                }`}
              >
                <span>打法画像</span>
              </button>

              <button
                type="button"
                role="tab"
                data-testid="pc-tab-profile"
                aria-selected={activeTab === "profile"}
                onClick={() => setActiveTab("profile")}
                className={`inline-flex items-center gap-1.5 py-3.5 border-b-2 -mb-px text-xs transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === "profile"
                    ? "border-[#D4A853] font-semibold text-[#E8CF96]"
                    : "border-transparent text-[#8B9590] hover:text-white"
                }`}
              >
                <span>形象设置</span>
              </button>
            </div>

            <button
              type="button"
              data-testid="personal-center-close-btn"
              onClick={onClose}
              aria-label="关闭个人中心"
              className="hidden md:flex h-8 w-8 items-center justify-center rounded border border-white/[0.08] text-[#9AA5A0] hover:bg-white/[0.05] hover:text-white transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {activeTab === "achievements" ? (
            <div className="flex min-h-0 flex-1 flex-col">
              {/* Secondary Hairline Category Filter */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 pt-3 sm:px-6">
                <div className="flex items-center gap-4 text-xs">
                  {(["all", "glory", "fun", "tactics"] as const).map((cat) => {
                    const active = category === cat;
                    const label =
                      cat === "all" ? "全部" : ACHIEVEMENT_CATEGORY_LABELS[cat];
                    return (
                      <button
                        key={cat}
                        type="button"
                        data-testid={`pc-ach-cat-${cat}`}
                        onClick={() => setCategory(cat)}
                        className={`pb-2.5 border-b-2 -mb-px transition-colors cursor-pointer ${
                          active
                            ? "border-[#D4A853] font-semibold text-[#E8CF96]"
                            : "border-transparent text-[#8B9590] hover:text-white"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                {activeEquippedDef && (
                  <div className="pb-2.5 text-[11px] text-[#7E8883]">
                    当前佩戴
                    <strong className="ml-1.5 font-semibold text-[#E8CF96]">
                      {activeEquippedDef.name}
                    </strong>
                  </div>
                )}
              </div>

              {/* Crisp Editorial Medal Grid */}
              <div className="chat-scroll flex-1 overflow-y-auto px-5 py-5 sm:px-6">
                {unlockedList.length > 0 && (
                  <div
                    data-testid="pc-unlocked-medals-grid"
                    className="grid grid-cols-2 sm:grid-cols-3 gap-3.5"
                  >
                    {unlockedList.map((ach) => {
                      const equipped = activeEquippedId === ach.id;
                      const unlockDate = achievementDates[ach.id]
                        ? formatAchievementDateTime(
                            achievementDates[ach.id],
                          ).split(" ")[0]
                        : null;
                      return (
                        <button
                          key={ach.id}
                          type="button"
                          data-testid={`equip-medal-btn-${ach.id}`}
                          data-achievement-card={ach.id}
                          aria-pressed={equipped}
                          onClick={() => handleEquipMedal(ach.id)}
                          className={`group touch-manipulation relative flex flex-col items-center rounded border px-4 py-4.5 text-center transition-all duration-200 ease-out hover:-translate-y-0.5 hover:scale-[1.02] hover:z-10 active:scale-[0.99] cursor-pointer ${
                            equipped
                              ? "border-[#D4A853]/70 bg-[#D4A853]/[0.07]"
                              : "border-white/[0.08] bg-white/[0.015] hover:border-[#D4A853]/45 hover:bg-white/[0.03]"
                          }`}
                        >
                          <span
                            className={`absolute top-2.5 right-2.5 inline-flex items-center gap-0.5 text-[10px] font-medium transition-opacity ${
                              equipped
                                ? "text-[#E8CF96]"
                                : "text-[#9AA5A0] opacity-0 group-hover:opacity-100"
                            }`}
                          >
                            {equipped ? (
                              <>
                                <Check className="h-3 w-3" aria-hidden="true" />
                                <span>已佩戴</span>
                              </>
                            ) : (
                              <span>佩戴</span>
                            )}
                          </span>

                          <div className="transition-transform duration-200 ease-out group-hover:scale-105">
                            <AchievementMedalIcon id={ach.id} size="md" />
                          </div>

                          <div className="mt-3 flex items-center justify-center gap-1.5 max-w-full">
                            <span className="truncate text-xs font-semibold text-[#F3F1EC]">
                              {ach.name}
                            </span>
                            <span
                              className={`text-[10px] font-medium shrink-0 ${TIER_TEXT_CLASS[ach.tier]}`}
                            >
                              {ACHIEVEMENT_TIER_LABELS[ach.tier]}
                            </span>
                          </div>

                          <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[#9AA5A0]">
                            {ach.description}
                          </p>

                          {unlockDate && (
                            <span className="mt-auto pt-2.5 font-mono-num text-[10px] text-[#7D8782]">
                              {unlockDate}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {lockedList.length > 0 && (
                  <div
                    className={
                      unlockedList.length > 0
                        ? "mt-6 pt-5 border-t border-white/[0.08]"
                        : ""
                    }
                  >
                    <div className="mb-3 flex items-center justify-between text-[11px] font-medium text-[#7E8883]">
                      <span>未解锁勋章</span>
                      <span className="font-mono-num">
                        {lockedList.length} 枚
                      </span>
                    </div>
                    <div
                      data-testid="pc-locked-medals-grid"
                      className="grid grid-cols-2 sm:grid-cols-3 gap-3.5"
                    >
                      {lockedList.map((ach) => (
                        <div
                          key={ach.id}
                          data-testid={`pc-achievement-card-${ach.id}`}
                          className="relative flex flex-col items-center rounded border border-white/[0.06] bg-[#090B0C] px-4 py-4 text-center opacity-55 transition-opacity hover:opacity-80"
                        >
                          <Lock
                            className="absolute top-2.5 right-2.5 h-3 w-3 text-[#6F7873]"
                            aria-hidden="true"
                          />

                          <AchievementMedalIcon id={ach.id} size="md" locked />

                          <div className="mt-3 flex items-center justify-center gap-1.5 max-w-full">
                            <span className="truncate text-xs font-medium text-[#C6D0CB]">
                              {ach.name}
                            </span>
                            <span
                              className={`text-[10px] shrink-0 ${TIER_TEXT_CLASS[ach.tier]}`}
                            >
                              {ACHIEVEMENT_TIER_LABELS[ach.tier]}
                            </span>
                          </div>

                          <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[#7E8883]">
                            {ach.description}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : activeTab === "insights" ? (
            (() => {
              const displayStrengths = activeAiAnalysis
                ? activeAiAnalysis.strengths.map((item, idx) => ({
                    id: `ai-str-${idx}`,
                    title: item.title,
                    evidence: item.evidence,
                    detail: item.detail,
                  }))
                : personaReport.strengths;

              const displayWeaknesses = activeAiAnalysis
                ? activeAiAnalysis.weaknesses.map((item, idx) => ({
                    id: `ai-weak-${idx}`,
                    title: item.title,
                    evidence: item.evidence,
                    detail: item.detail,
                  }))
                : personaReport.weaknesses;

              const displayGoodHabits = activeAiAnalysis
                ? activeAiAnalysis.habits
                    .filter((h) => h.kind === "good")
                    .map((item, idx) => ({
                      id: `ai-gh-${idx}`,
                      title: item.title,
                      evidence: item.evidence,
                      detail: item.detail,
                    }))
                : personaReport.goodHabits;

              const displayBadHabits = activeAiAnalysis
                ? activeAiAnalysis.habits
                    .filter((h) => h.kind === "bad")
                    .map((item, idx) => ({
                      id: `ai-bh-${idx}`,
                      title: item.title,
                      evidence: item.evidence,
                      detail: item.detail,
                    }))
                : personaReport.badHabits;

              const fallbackImprovements = [
                ...personaReport.weaknesses,
                ...personaReport.badHabits,
              ]
                .filter((item) => Boolean(item.actionableTip))
                .slice(0, 3)
                .map((item) => ({
                  focus: item.title,
                  targetMetric: item.evidence,
                  actionPlan: item.actionableTip ?? "",
                }));

              const displayImprovements = activeAiAnalysis
                ? activeAiAnalysis.improvements
                : fallbackImprovements;

              return (
                <div
                  data-testid="pc-insights-panel"
                  className="chat-scroll flex-1 overflow-y-auto px-5 py-5 sm:px-6 space-y-6"
                >
                  {/* Archetype Masthead */}
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <h3
                          data-testid="pc-persona-archetype"
                          className="font-display text-lg font-bold tracking-tight text-[#F5F2EB]"
                        >
                          {activeAiAnalysis?.archetypeTitle ||
                            personaReport.archetype.title}
                        </h3>
                        {!activeAiAnalysis && (
                          <span className="font-mono-num text-[11px] tracking-wider text-[#D4A853]">
                            {personaReport.archetype.englishTag}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 font-mono-num text-[11px] text-[#7E8883]">
                        <span>{personaReport.maturityLabel}</span>
                        {activeAiAnalysis && (
                          <>
                            <span aria-hidden="true" className="text-white/20">
                              ·
                            </span>
                            <span className="text-[#8CC9AA]">
                              已按近 {activeAiAnalysis.analyzedHands} 手实战更新
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {personaReport.handsPlayed > 0 && (
                      <button
                        type="button"
                        data-testid="pc-ai-analyze-btn"
                        disabled={aiLoading}
                        onClick={() => void requestAiPersonaAnalysis(true)}
                        className="touch-manipulation inline-flex h-8 items-center gap-1.5 rounded border border-white/[0.12] bg-transparent px-3 text-xs font-medium text-[#C6D0CB] hover:border-[#D4A853]/60 hover:bg-white/[0.05] hover:text-[#E8CF96] disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        {aiLoading ? (
                          <>
                            <Loader2
                              className="h-3.5 w-3.5 animate-spin text-[#D4A853]"
                              aria-hidden="true"
                            />
                            <span>解读中</span>
                          </>
                        ) : (
                          <>
                            <RefreshCw
                              className="h-3 w-3 text-[#D4A853]"
                              aria-hidden="true"
                            />
                            <span>
                              {activeAiAnalysis ? "更新解读" : "生成深度解读"}
                            </span>
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {/* Unboxed 6-Column Hairline Metrics Strip */}
                  <div className="grid grid-cols-3 sm:grid-cols-6 sm:divide-x divide-white/[0.08] border-y border-white/[0.08] py-2.5 gap-y-2.5 sm:gap-y-0">
                    {[
                      {
                        label: "入池 VPIP",
                        value:
                          personaReport.handsPlayed > 0
                            ? `${personaReport.metrics.vpipPct}%`
                            : "—",
                        tone: "text-[#F3F1EC]",
                      },
                      {
                        label: "加注 PFR",
                        value:
                          personaReport.handsPlayed > 0
                            ? `${personaReport.metrics.pfrPct}%`
                            : "—",
                        tone: "text-[#F3F1EC]",
                      },
                      {
                        label: "进攻 Agg%",
                        value:
                          personaReport.handsPlayed > 0
                            ? `${personaReport.metrics.aggPct}%`
                            : "—",
                        tone: "text-[#E8CF96]",
                      },
                      {
                        label: "持续下注",
                        value:
                          personaReport.metrics.cbetPct !== null
                            ? `${personaReport.metrics.cbetPct}%`
                            : "—",
                        tone: "text-[#F3F1EC]",
                      },
                      {
                        label: "摊牌 W$SD",
                        value:
                          personaReport.metrics.wsdPct !== null
                            ? `${personaReport.metrics.wsdPct}%`
                            : "—",
                        tone: "text-[#F3F1EC]",
                      },
                      {
                        label: "BB/100",
                        value:
                          personaReport.handsPlayed > 0
                            ? `${personaReport.metrics.bbPer100 >= 0 ? "+" : ""}${personaReport.metrics.bbPer100}`
                            : "—",
                        tone:
                          personaReport.metrics.bbPer100 >= 0
                            ? "text-[#8CC9AA]"
                            : "text-[#E07A7A]",
                      },
                    ].map((m) => (
                      <div
                        key={m.label}
                        className="sm:px-2.5 sm:first:pl-0 sm:last:pr-0"
                      >
                        <div className="text-[10px] text-[#7E8883] whitespace-nowrap">
                          {m.label}
                        </div>
                        <div
                          className={`mt-1 font-mono-num text-sm leading-none font-bold ${m.tone}`}
                        >
                          {m.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Unboxed 2-Column Hero Row: Radar + Executive Summary */}
                  <div className="grid grid-cols-1 lg:grid-cols-[276px_1fr] gap-5 lg:gap-0 lg:divide-x divide-white/[0.08] items-stretch">
                    <div className="lg:pr-5">
                      <PlayerRadarChart
                        axes={displayRadarAxes}
                        handsPlayed={personaReport.handsPlayed}
                        aiCalibrated={Boolean(activeAiAnalysis?.radarScores)}
                      />
                    </div>

                    <div
                      data-testid="pc-ai-summary-card"
                      className="flex flex-col justify-between lg:pl-5 space-y-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-baseline justify-between gap-2 border-b border-white/[0.08] pb-2">
                          <span className="text-xs font-semibold text-[#E8CF96]">
                            牌风总评
                          </span>
                          <span className="font-mono-num text-[11px] text-[#7E8883]">
                            AF{" "}
                            {personaReport.handsPlayed > 0
                              ? personaReport.metrics.aggressionFactor
                              : "—"}
                          </span>
                        </div>

                        {aiLoading ? (
                          <div
                            className="flex items-center gap-2 py-4 text-xs text-[#9AA5A0]"
                            data-testid="pc-ai-loading"
                          >
                            <Loader2
                              className="h-3.5 w-3.5 animate-spin text-[#D4A853]"
                              aria-hidden="true"
                            />
                            <span>正在整理近期对局指标…</span>
                          </div>
                        ) : (
                          <>
                            <p className="text-xs leading-[1.8] text-[#D2DCD7]">
                              {activeAiAnalysis?.summary ??
                                personaReport.archetype.summary}
                            </p>

                            {activeAiAnalysis?.radarInsight && (
                              <div className="border-t border-white/[0.08] pt-3 space-y-1">
                                <div className="text-[10px] font-medium text-[#7E8883]">
                                  形态注记
                                </div>
                                <p className="text-[11.5px] leading-relaxed text-[#9AA5A0]">
                                  {activeAiAnalysis.radarInsight}
                                </p>
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      {aiError && (
                        <div
                          data-testid="pc-ai-error"
                          className="flex items-start justify-between gap-3 border-t border-[#D4A853]/30 pt-2.5 text-[11px] leading-relaxed text-[#E8CF96]"
                        >
                          <span>{aiError}</span>
                          <button
                            type="button"
                            onClick={() => void requestAiPersonaAnalysis(true)}
                            className="shrink-0 underline underline-offset-2 text-[#F5E4B8] hover:text-white cursor-pointer"
                          >
                            重试
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Unboxed Hairline Trait Ledger + Actionable Plan */}
                  {personaReport.handsPlayed === 0 ? (
                    <div className="border-y border-white/[0.08] py-8 text-center text-xs leading-relaxed text-[#7E8883]">
                      完成对局后，系统将结合 VPIP、PFR、Agg%
                      与复盘记录绘制六维雷达，并归纳你的牌风优劣、对局习惯与改进建议。
                    </div>
                  ) : (
                    <>
                      {/* 2x2 Hairline Trait Ledger */}
                      <div className="border-y border-white/[0.08] divide-y divide-white/[0.08]">
                        {/* Row 1: Strengths | Weaknesses */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08]">
                          <div className="py-4 sm:pr-5 space-y-3">
                            <h4 className="text-xs font-semibold text-[#8CC9AA]">
                              核心优势
                            </h4>
                            {displayStrengths.length === 0 ? (
                              <p className="text-[11.5px] text-[#7E8883]">
                                随着对局增加将自动提炼核心优势。
                              </p>
                            ) : (
                              <div className="space-y-3">
                                {displayStrengths.map((item) => (
                                  <div key={item.id} className="space-y-0.5">
                                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                                      <span className="text-xs font-semibold text-[#F3F1EC]">
                                        {item.title}
                                      </span>
                                      {item.evidence && (
                                        <span className="font-mono-num text-[10px] text-[#7D8782]">
                                          {item.evidence}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[11.5px] leading-relaxed text-[#9AA5A0]">
                                      {item.detail}
                                    </p>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="py-4 sm:pl-5 space-y-3">
                            <h4 className="text-xs font-semibold text-[#E07A7A]">
                              主要短板与漏洞
                            </h4>
                            {displayWeaknesses.length === 0 ? (
                              <p className="text-[11.5px] text-[#7E8883]">
                                当前样本暂未检出明显结构性漏洞。
                              </p>
                            ) : (
                              <div className="space-y-3">
                                {displayWeaknesses.map((item) => (
                                  <div key={item.id} className="space-y-0.5">
                                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                                      <span className="text-xs font-semibold text-[#F3F1EC]">
                                        {item.title}
                                      </span>
                                      {item.evidence && (
                                        <span className="font-mono-num text-[10px] text-[#7D8782]">
                                          {item.evidence}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[11.5px] leading-relaxed text-[#9AA5A0]">
                                      {item.detail}
                                    </p>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Row 2: Good Habits | Bad Habits */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08]">
                          <div className="py-4 sm:pr-5 space-y-3">
                            <h4 className="text-xs font-semibold text-[#E8CF96]">
                              良好习惯
                            </h4>
                            {displayGoodHabits.length === 0 ? (
                              <p className="text-[11.5px] text-[#7E8883]">
                                完成 3 局以上后生成稳定习惯记录。
                              </p>
                            ) : (
                              <div className="space-y-3">
                                {displayGoodHabits.map((item) => (
                                  <div key={item.id} className="space-y-0.5">
                                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                                      <span className="text-xs font-semibold text-[#F3F1EC]">
                                        {item.title}
                                      </span>
                                      {item.evidence && (
                                        <span className="font-mono-num text-[10px] text-[#7D8782]">
                                          {item.evidence}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[11.5px] leading-relaxed text-[#9AA5A0]">
                                      {item.detail}
                                    </p>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="py-4 sm:pl-5 space-y-3">
                            <h4 className="text-xs font-semibold text-[#D4A853]">
                              需戒除的习惯
                            </h4>
                            {displayBadHabits.length === 0 ? (
                              <p className="text-[11.5px] text-[#7E8883]">
                                当前暂未检出重复性坏习惯。
                              </p>
                            ) : (
                              <div className="space-y-3">
                                {displayBadHabits.map((item) => (
                                  <div key={item.id} className="space-y-0.5">
                                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                                      <span className="text-xs font-semibold text-[#F3F1EC]">
                                        {item.title}
                                      </span>
                                      {item.evidence && (
                                        <span className="font-mono-num text-[10px] text-[#7D8782]">
                                          {item.evidence}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[11.5px] leading-relaxed text-[#9AA5A0]">
                                      {item.detail}
                                    </p>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Actionable Improvements Ledger */}
                      {displayImprovements.length > 0 && (
                        <div
                          data-testid="pc-ai-improvements"
                          className="space-y-2.5"
                        >
                          <div className="flex items-baseline justify-between gap-2">
                            <h4 className="text-xs font-semibold text-[#E8CF96]">
                              阶段改进建议
                            </h4>
                            <span className="font-mono-num text-[10px] text-[#7E8883]">
                              {activeAiAnalysis ? "基于实测数据" : "统计基线"}
                            </span>
                          </div>
                          <div className="divide-y divide-white/[0.08] border-y border-white/[0.08]">
                            {displayImprovements.map((imp, idx) => (
                              <div
                                key={`${imp.focus}-${idx}`}
                                className="grid grid-cols-[26px_1fr] gap-2 py-3"
                              >
                                <span className="font-mono-num text-[11px] font-semibold text-[#D4A853] pt-0.5">
                                  {String(idx + 1).padStart(2, "0")}
                                </span>
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                                    <span className="text-xs font-semibold text-[#F3F1EC]">
                                      {imp.focus}
                                    </span>
                                    {imp.targetMetric && (
                                      <span className="font-mono-num text-[10px] text-[#D4A853]">
                                        {imp.targetMetric}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11.5px] leading-relaxed text-[#9AA5A0]">
                                    {imp.actionPlan}
                                  </p>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {/* Long-Term Account Archive & Cross-Room Playstyle Shift */}
                  <div
                    data-testid="pc-account-archive-section"
                    className="space-y-3"
                  >
                    {!authToken ? (
                      <div className="rounded border border-white/[0.08] bg-white/[0.015] px-4 py-3 text-xs text-[#9AA5A0]">
                        登录账号后，可跨房间永久归档最多 10,000 手精确数据，并自动分析从第几手起打法发生转变（删房不丢失）。
                      </div>
                    ) : accountInsightsLoading ? (
                      <div className="flex items-center gap-2 border-y border-white/[0.08] py-4 text-xs text-[#9AA5A0]">
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin text-[#D4A853]"
                          aria-hidden="true"
                        />
                        <span>正在汇总跨房间长期存档与打法拐点…</span>
                      </div>
                    ) : accountInsightsError ? (
                      <div className="border-y border-[#E07A7A]/30 py-3 text-xs text-[#E07A7A]">
                        {accountInsightsError}
                      </div>
                    ) : accountInsights ? (
                      <div className="space-y-3">
                        <PlaystyleShiftPanel
                          analysis={accountInsights.playstyleAnalysis}
                          title="长期打法趋势 & 变化拐点（账号归档）"
                          subtitle={`已精确归档 ${accountInsights.archive.totalHands} 手 · 覆盖 ${accountInsights.archive.roomCount} 张牌桌（删房永久保留）`}
                          compact
                          testId="pc-account-playstyle-shift-panel"
                        />
                        {accountInsights.archive.rooms.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {accountInsights.archive.rooms.slice(0, 8).map((rm) => (
                              <span
                                key={rm.roomId}
                                className="rounded border border-white/[0.08] bg-white/[0.02] px-2 py-0.5 font-mono-num text-[10.5px] text-[#B8C1BC]"
                              >
                                {rm.roomId} · {rm.hands}手 ·{" "}
                                <span
                                  className={
                                    rm.netBB >= 0 ? "text-[#8CC9AA]" : "text-[#E07A7A]"
                                  }
                                >
                                  {rm.netBB > 0 ? `+${rm.netBB}` : rm.netBB} BB
                                </span>
                              </span>
                            ))}
                          </div>
                        )}
                        {accountInsights.archive.totalHands < personaReport.handsPlayed && (
                          <p className="text-[11px] leading-relaxed text-[#7E8883]">
                            注：累计统计共 {personaReport.handsPlayed} 手，其中旧版本产生的{" "}
                            {personaReport.handsPlayed - accountInsights.archive.totalHands}{" "}
                            手仅保留汇总数值；升级后产生的每手对局均逐手精确入库，趋势分析随新对局不断校准。
                          </p>
                        )}
                      </div>
                    ) : null}
                  </div>

                  {/* Linked Per-Hand Review & Session Profiler Ledger */}
                  {(personaReport.totalReviewedDecisions > 0 ||
                    personaReport.exposedPatterns.length > 0 ||
                    personaReport.recentSnapshots.length > 0) && (
                    <div
                      data-testid="pc-linked-session-profile"
                      className="border-t border-white/[0.08] pt-5 space-y-4"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h4 className="text-xs font-semibold text-[#EAE6DC]">
                          复盘与当局画像联动
                        </h4>
                        {personaReport.reviewAccuracyPct !== null && (
                          <span className="font-mono-num text-[11px] text-[#9AA5A0]">
                            决策达标率{" "}
                            <strong className="text-[#8CC9AA]">
                              {personaReport.reviewAccuracyPct}%
                            </strong>{" "}
                            （{personaReport.totalReviewedDecisions} 节点）
                          </span>
                        )}
                      </div>

                      {personaReport.exposedPatterns.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-[11px] text-[#7E8883]">
                            牌桌上最常被对手捕捉的倾向
                          </div>
                          <div className="divide-y divide-white/[0.08] border-y border-white/[0.08]">
                            {personaReport.exposedPatterns.map((ep) => (
                              <div key={ep.pattern} className="py-3 space-y-1">
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <span className="font-semibold text-[#E8CF96]">
                                    {ep.label}
                                  </span>
                                  <span className="font-mono-num text-[11px] text-[#7D8782]">
                                    触发 {ep.count} 局
                                  </span>
                                </div>
                                <p className="text-[11.5px] leading-relaxed text-[#9AA5A0]">
                                  反制风险：{ep.counterRisk}
                                </p>
                                <p className="text-[11.5px] leading-relaxed text-[#8CC9AA]">
                                  调整方向：{ep.adaptationTip}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {personaReport.recentSnapshots.length > 0 && (
                        <div className="space-y-2">
                          <div className="text-[11px] text-[#7E8883]">
                            近期对局轨迹
                          </div>
                          <div className="divide-y divide-white/[0.06] border-y border-white/[0.08]">
                            {[...personaReport.recentSnapshots]
                              .reverse()
                              .slice(0, 5)
                              .map((snap, idx) => (
                                <div
                                  key={`${snap.handNumber}-${snap.timestamp}-${idx}`}
                                  className="flex items-center justify-between gap-2 text-[11px] py-2"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span className="font-mono-num text-[#7D8782]">
                                      第 {snap.handNumber} 局
                                    </span>
                                    <span className="truncate text-[#F3F1EC]">
                                      {SESSION_PATTERN_META[
                                        snap.detectedPattern
                                      ]?.label ?? "均衡难读"}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-3 font-mono-num shrink-0">
                                    <span className="text-[#9AA5A0]">
                                      精准 {snap.optimalCount} / 失误{" "}
                                      {snap.mistakeCount}
                                    </span>
                                    <span
                                      className={
                                        snap.netBB >= 0
                                          ? "text-[#8CC9AA]"
                                          : "text-[#E07A7A]"
                                      }
                                    >
                                      {snap.netBB >= 0
                                        ? `+${snap.netBB}`
                                        : snap.netBB}{" "}
                                      BB
                                    </span>
                                  </div>
                                </div>
                              ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()
          ) : (
            <div className="chat-scroll flex-1 overflow-y-auto px-5 py-5 sm:px-6 space-y-6">
              {/* Emblem Gallery Section (Unboxed, includes default name monogram + system emblems) */}
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
                  <div>
                    <span className="text-xs font-semibold text-[#EAE6DC]">
                      系统头像与自定义形象
                    </span>
                    <p className="mt-0.5 text-[11px] text-[#7E8883]">
                      可选默认姓名头像、内置俱乐部徽章或上传本地图片
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {playerAvatar !== "default" && (
                      <button
                        type="button"
                        data-testid="reset-default-avatar-btn"
                        onClick={() => {
                          setUploadError(null);
                          onUpdateAvatar("default");
                        }}
                        className="touch-manipulation inline-flex h-8 items-center gap-1 rounded border border-white/[0.12] px-2.5 text-xs text-[#9AA5A0] hover:bg-white/[0.05] hover:text-white transition-colors cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        <span>恢复默认姓名</span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="upload-avatar-btn"
                      onClick={() => fileInputRef.current?.click()}
                      className="touch-manipulation inline-flex h-8 items-center gap-1.5 rounded border border-white/[0.12] bg-transparent px-3 text-xs font-medium text-[#C6D0CB] hover:border-[#D4A853]/60 hover:bg-white/[0.05] hover:text-[#E8CF96] transition-colors cursor-pointer"
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>上传图片</span>
                    </button>
                    <input
                      ref={fileInputRef}
                      data-testid="avatar-file-input"
                      type="file"
                      accept="image/*"
                      onChange={handleAvatarUpload}
                      className="hidden"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-4 sm:grid-cols-7 gap-2.5">
                  {AVATAR_PRESETS.map((preset) => {
                    const selected = playerAvatar === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`avatar-preset-${preset.id}`}
                        aria-pressed={selected}
                        onClick={() => {
                          setUploadError(null);
                          onUpdateAvatar(preset.id);
                        }}
                        className={`touch-manipulation flex flex-col items-center justify-center gap-2 rounded border py-3 px-1.5 transition-colors cursor-pointer ${
                          selected
                            ? "border-[#D4A853]/70 bg-[#D4A853]/[0.08] text-[#E8CF96]"
                            : "border-white/[0.06] bg-white/[0.015] text-[#9AA5A0] hover:border-white/[0.14] hover:text-white"
                        }`}
                      >
                        <PlayerAvatar
                          avatar={preset.id}
                          name={draftName || playerName || "V"}
                          size="sm"
                        />
                        <span className="text-[11px] leading-none whitespace-nowrap">
                          {preset.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {uploadError && (
                  <p role="alert" className="text-xs text-[#E07A7A]">
                    {uploadError}
                  </p>
                )}
              </div>

              {/* Equipped Medal Summary Section (Unboxed, No Redundant Unequip Button) */}
              <div className="border-t border-white/[0.08] pt-5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  {activeEquippedId && activeEquippedDef ? (
                    <>
                      <AchievementMedalIcon id={activeEquippedId} size="md" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#F3F1EC]">
                          {activeEquippedDef.name}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#7E8883]">
                          当前佩戴勋章 ·{" "}
                          {ACHIEVEMENT_TIER_LABELS[activeEquippedDef.tier]}
                        </div>
                      </div>
                    </>
                  ) : (
                    <div>
                      <div className="text-xs font-medium text-[#C6D0CB]">
                        暂未佩戴勋章
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#7E8883]">
                        前往勋章陈列挑选一枚展示在头像旁
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  data-testid="pc-goto-medals-btn"
                  onClick={() => setActiveTab("achievements")}
                  className="touch-manipulation shrink-0 h-8 rounded border border-white/[0.12] bg-transparent px-3.5 text-xs font-medium text-[#E8CF96] hover:border-[#D4A853]/60 hover:bg-white/[0.05] transition-colors cursor-pointer"
                >
                  {activeEquippedId ? "更换勋章" : "挑选勋章"}
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
