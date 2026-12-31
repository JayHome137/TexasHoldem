import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Plus,
  Smartphone,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  AchievementDatesMap,
  AchievementId,
  EquippedAchievementPref,
} from '../shared/achievements';
import { sanitizeAvatar } from '../shared/avatarUtils';
import { resolvePlayerAvatarProfile, type RankTier } from '../shared/playerProfile';
import type {
  AnteMode,
  BlindScheduleConfig,
  BlindScheduleMode,
  BlindSchedulePreset,
  BonusGamesConfig,
  LeaderboardEntry,
  RoomSummary,
  SquidGameConfig,
} from '../shared/types';
import { DEFAULT_SQUID_GAME_CONFIG, cloneSquidConfig } from '../shared/squidGame';
import { DEFAULT_BONUS_GAMES_CONFIG, cloneBonusGamesConfig, isAnyBonusGameActive } from '../shared/bonusGames';
import { useAuth } from '../context/AuthContext';
import type { PersonalCenterTab } from './PersonalCenterModal';
import { LobbyHandoffModal } from './LobbyHandoffModal';
import { PlayerAvatar } from './PlayerAvatar';
import { SeatEntryModal } from './SeatEntryModal';
import { SquidConfigEditor } from './SquidConfigEditor';
import { BonusGamesConfigEditor } from './BonusGamesConfigEditor';

interface TitleScreenProps {
  initialName: string;
  initialRoom: string;
  invitedRoomId?: string | null;
  initialAvatar: string;
  achievements?: AchievementId[];
  achievementDates?: AchievementDatesMap;
  equippedPref?: EquippedAchievementPref;
  isDesktop?: boolean;
  rooms: RoomSummary[];
  leaderboard?: LeaderboardEntry[];
  errorMessage: string | null;
  onEnterTable: (
    playerName: string,
    roomId: string,
    avatar: string,
    seatPin?: string
  ) => void;
  onClaimHandoffCode: (code: string) => Promise<{ ok: boolean; error?: string }>;
  onTakeoverByPin: (params: {
    roomId: string;
    playerName: string;
    pin: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onDismissInvite?: () => void;
  onCreateRoom: (params: {
    tableName: string;
    roomId?: string;
    smallBlind: number;
    bigBlind: number;
    ante?: number;
    anteMode?: AnteMode;
    blindSchedule?: Partial<BlindScheduleConfig> | null;
    squidGame?: Partial<SquidGameConfig> | null;
    bonusGames?: Partial<BonusGamesConfig> | null;
    startingChips: number;
    turnTimeoutSec: number;
    allowRebuy?: boolean;
    allowCustomRebuy?: boolean;
    botAutoReveal?: boolean;
    hideBotPersonality?: boolean;
  }) => Promise<RoomSummary | null>;
  onDeleteRoom: (roomId: string) => Promise<boolean | void> | void;
  onOpenPersonalCenter: (tab?: PersonalCenterTab) => void;
  onOpenEmailLogin: () => void;
  onOpenCardGallery: () => void;
  versionLabel?: string;
  hasUpdateAvailable?: boolean;
  onOpenVersionModal?: () => void;
  fadingOut?: boolean;
}

const BLIND_PRESETS = [
  { label: '5 / 10', sb: 5, bb: 10 },
  { label: '10 / 20', sb: 10, bb: 20 },
  { label: '25 / 50', sb: 25, bb: 50 },
  { label: '50 / 100', sb: 50, bb: 100 },
] as const;

const CHIP_PRESETS = [1000, 2000, 5000, 10000] as const;

const TURN_TIMER_PRESETS = [
  { label: '15s', sec: 15 },
  { label: '30s', sec: 30 },
  { label: '60s', sec: 60 },
  { label: '120s', sec: 120 },
  { label: '不限时', sec: 0 },
] as const;

const RANK_TIER_TEXT_CLASS: Record<RankTier, string> = {
  bronze: 'text-[#C8946D]',
  silver: 'text-[#BFCBD7]',
  gold: 'text-[#E3C682]',
  platinum: 'text-[#96C7C1]',
  diamond: 'text-[#94CBE8]',
  master: 'text-[#F0D994]',
};

export function TitleScreen({
  initialName,
  initialRoom,
  invitedRoomId = null,
  initialAvatar,
  achievements = [],
  achievementDates = {},
  equippedPref,
  isDesktop = true,
  rooms,
  leaderboard = [],
  errorMessage,
  onEnterTable,
  onClaimHandoffCode,
  onTakeoverByPin,
  onDismissInvite,
  onCreateRoom,
  onDeleteRoom,
  onOpenPersonalCenter,
  onOpenEmailLogin,
  onOpenCardGallery,
  versionLabel,
  hasUpdateAvailable = false,
  onOpenVersionModal,
  fadingOut = false,
}: TitleScreenProps) {
  const { profile, authError, clearAuthError } = useAuth();
  const [customCodeOpen, setCustomCodeOpen] = useState(false);
  const [handoffModalOpen, setHandoffModalOpen] = useState(false);
  const [customRoomCode, setCustomRoomCode] = useState(invitedRoomId || initialRoom || '');
  const [pendingSeatRoom, setPendingSeatRoom] = useState<{
    roomId: string;
    tableName: string;
  } | null>(null);
  const handledInviteRef = useRef<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newTableName, setNewTableName] = useState('');
  const [customSb, setCustomSb] = useState(10);
  const [customBb, setCustomBb] = useState(20);
  const [startingChips, setStartingChips] = useState<number>(2000);
  const [turnTimeoutSec, setTurnTimeoutSec] = useState<number>(30);
  const [allowRebuy, setAllowRebuy] = useState<boolean>(true);
  const [allowCustomRebuy, setAllowCustomRebuy] = useState<boolean>(true);
  const [prevAllowRebuyBeforeEsc, setPrevAllowRebuyBeforeEsc] = useState<boolean>(true);
  const [botAutoReveal, setBotAutoReveal] = useState<boolean>(false);
  const [hideBotPersonality, setHideBotPersonality] = useState<boolean>(false);
  const [scheduleMode, setScheduleMode] = useState<BlindScheduleMode>('off');
  const [schedulePreset, setSchedulePreset] = useState<Exclude<BlindSchedulePreset, 'custom'>>('standard');
  const [scheduleIntervalMinInput, setScheduleIntervalMinInput] = useState('');
  const [scheduleIntervalHandsInput, setScheduleIntervalHandsInput] = useState('');
  const [anteMode, setAnteMode] = useState<AnteMode>('none');
  const [squidConfig, setSquidConfig] = useState<SquidGameConfig>(() =>
    cloneSquidConfig(DEFAULT_SQUID_GAME_CONFIG)
  );
  const [bonusConfig, setBonusConfig] = useState<BonusGamesConfig>(() =>
    cloneBonusGamesConfig(DEFAULT_BONUS_GAMES_CONFIG)
  );
  const [creating, setCreating] = useState(false);

  const avatar = sanitizeAvatar(initialAvatar);

  const previewProfile = resolvePlayerAvatarProfile(
    {
      name: initialName.trim() || profile?.displayName || 'V',
      avatar,
      achievements: achievements.length > 0 ? achievements : (profile?.achievements ?? []),
      achievementDates:
        Object.keys(achievementDates).length > 0
          ? achievementDates
          : (profile?.achievementDates ?? {}),
      equippedAchievement: equippedPref ?? profile?.equippedAchievement,
      winStreak: profile?.currentWinStreak ?? 0,
      isBot: false,
    },
    leaderboard
  );

  const openSeatModalForRoom = (roomId: string, tableName?: string) => {
    const cleanId = roomId.trim().toUpperCase() || 'CLUB01';
    const matched = rooms.find((r) => r.roomId === cleanId);
    setPendingSeatRoom({
      roomId: cleanId,
      tableName: tableName || matched?.tableName || '私人牌桌',
    });
  };

  // Auto-open SeatEntryModal once when arriving via an explicit invite URL (?room=XXXX)
  useEffect(() => {
    if (!invitedRoomId || fadingOut) return;
    const cleanInvite = invitedRoomId.trim().toUpperCase();
    if (!cleanInvite || handledInviteRef.current === cleanInvite) return;
    handledInviteRef.current = cleanInvite;
    const matched = rooms.find((r) => r.roomId === cleanInvite);
    setCustomRoomCode(cleanInvite);
    setPendingSeatRoom({
      roomId: cleanInvite,
      tableName: matched?.tableName || `受邀牌桌 ${cleanInvite}`,
    });
  }, [invitedRoomId, rooms, fadingOut]);

  // Keep pending invite table name synced once rooms list arrives from server
  useEffect(() => {
    if (!pendingSeatRoom) return;
    const matched = rooms.find((r) => r.roomId === pendingSeatRoom.roomId);
    if (matched && matched.tableName !== pendingSeatRoom.tableName) {
      setPendingSeatRoom((curr) =>
        curr && curr.roomId === matched.roomId ? { ...curr, tableName: matched.tableName } : curr
      );
    }
  }, [rooms, pendingSeatRoom]);

  const handleCustomCodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = customRoomCode.trim().toUpperCase();
    if (!cleanCode) return;
    openSeatModalForRoom(cleanCode);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    const sb = Math.max(1, Math.min(5000, Math.floor(Number(customSb) || 10)));
    const bb = Math.max(sb + 1, Math.min(10000, Math.floor(Number(customBb) || sb * 2)));
    setCreating(true);
    const safeStarting = Math.max(
      bb * 10,
      Math.min(200_000, Math.floor(Number(startingChips) || 2000))
    );
    const safeTurnTimeout =
      turnTimeoutSec <= 0 ? 0 : Math.max(10, Math.min(180, Math.floor(Number(turnTimeoutSec) || 30)));
    try {
      const parsedIntervalMin = Number(scheduleIntervalMinInput.trim());
      const customIntervalSec =
        scheduleMode === 'time' &&
        scheduleIntervalMinInput.trim() !== '' &&
        Number.isFinite(parsedIntervalMin) &&
        parsedIntervalMin > 0
          ? Math.max(30, Math.min(3600, Math.round(parsedIntervalMin * 60)))
          : undefined;
      const parsedIntervalHands = Number(scheduleIntervalHandsInput.trim());
      const customIntervalHands =
        scheduleMode === 'hands' &&
        scheduleIntervalHandsInput.trim() !== '' &&
        Number.isFinite(parsedIntervalHands) &&
        parsedIntervalHands > 0
          ? Math.max(2, Math.min(100, Math.floor(parsedIntervalHands)))
          : undefined;
      const blindSchedule: Partial<BlindScheduleConfig> | null =
        scheduleMode === 'off'
          ? null
          : {
              mode: scheduleMode,
              preset: schedulePreset,
              anteMode,
              autoRebuyBots: allowRebuy,
              ...(customIntervalSec !== undefined ? { intervalSec: customIntervalSec } : {}),
              ...(customIntervalHands !== undefined ? { intervalHands: customIntervalHands } : {}),
            };
      const effectiveAnte =
        scheduleMode !== 'off' || anteMode === 'none'
          ? 0
          : anteMode === 'bb_ante'
            ? bb
            : Math.max(1, Math.round(bb * 0.125));
      const created = await onCreateRoom({
        tableName: newTableName.trim(),
        smallBlind: sb,
        bigBlind: bb,
        ante: effectiveAnte,
        anteMode,
        blindSchedule,
        squidGame: squidConfig.enabled ? squidConfig : null,
        bonusGames: isAnyBonusGameActive(bonusConfig) ? bonusConfig : null,
        startingChips: safeStarting,
        turnTimeoutSec: safeTurnTimeout,
        allowRebuy,
        allowCustomRebuy: allowRebuy && allowCustomRebuy,
        botAutoReveal,
        hideBotPersonality,
      });
      if (created) {
        setNewTableName('');
        setAllowRebuy(true);
        setAllowCustomRebuy(true);
        setBotAutoReveal(false);
        setHideBotPersonality(false);
        setScheduleMode('off');
        setSchedulePreset('standard');
        setScheduleIntervalMinInput('');
        setScheduleIntervalHandsInput('');
        setAnteMode('none');
        setSquidConfig(cloneSquidConfig(DEFAULT_SQUID_GAME_CONFIG));
        setBonusConfig(cloneBonusGamesConfig(DEFAULT_BONUS_GAMES_CONFIG));
        setCreateOpen(false);
        openSeatModalForRoom(created.roomId, created.tableName);
      }
    } finally {
      setCreating(false);
    }
  };

  const displayError = authError || errorMessage;

  return (
    <main
      data-testid="title-screen"
      aria-hidden={fadingOut || undefined}
      className={`${
        fadingOut
          ? 'fixed inset-0 z-30 pointer-events-none animate-lobby-fade-out'
          : 'relative z-10'
      } flex min-h-dvh flex-col justify-between overflow-x-hidden ${
        isDesktop
          ? 'bg-gradient-to-b from-[#080A0B]/74 via-[#080A0B]/34 to-[#080A0B]/78 lg:bg-gradient-to-r lg:from-[#080A0B]/92 lg:via-[#080A0B]/58 lg:to-[#080A0B]/12'
          : 'bg-[radial-gradient(ellipse_at_top,#10261E_0%,#090B0C_68%)]'
      }`}
    >
      {/* Slim Architectural Header */}
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-3.5 sm:gap-4 sm:px-8 sm:py-4">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <svg
            viewBox="0 0 36 36"
            className="h-6 w-6 sm:h-7 sm:w-7 shrink-0"
            aria-hidden="true"
          >
            <rect
              x="1"
              y="1"
              width="34"
              height="34"
              rx="6"
              fill="#0E261D"
              stroke="#D4A853"
              strokeWidth="1.2"
            />
            <path
              d="M18 8 C13.5 14 9.5 17.5 9.5 21.5 C9.5 24.5 11.8 26.5 14.5 26.5 C16.2 26.5 17.3 25.6 18 24.5 C18.7 25.6 19.8 26.5 21.5 26.5 C24.2 26.5 26.5 24.5 26.5 21.5 C26.5 17.5 22.5 14 18 8 Z M16.3 26.5 L14.5 30 L21.5 30 L19.7 26.5 Z"
              fill="#D4A853"
            />
          </svg>
          <span className="font-display text-lg sm:text-xl font-bold tracking-[0.08em] text-[#F3F1EC]">
            VELVET
          </span>
          {versionLabel && onOpenVersionModal && (
            <button
              type="button"
              data-testid="lobby-version-btn"
              onClick={onOpenVersionModal}
              title={hasUpdateAvailable ? '发现新版本，点击查看与手动更新' : '查看当前版本与检查更新'}
              className={`touch-manipulation inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono-num text-[10.5px] font-medium transition-colors cursor-pointer ${
                hasUpdateAvailable
                  ? 'border-[#D4A853]/75 bg-[#D4A853]/16 text-[#FCE29F] hover:bg-[#D4A853]/25'
                  : 'border-white/[0.1] bg-white/[0.03] text-[#8E9893] hover:border-white/[0.2] hover:text-[#E5E2D9]'
              }`}
            >
              <span>{versionLabel}</span>
              {hasUpdateAvailable && (
                <span
                  data-testid="lobby-update-badge"
                  className="inline-flex items-center gap-1 rounded-full bg-[#D4A853] px-1.5 py-[0.5px] text-[9.5px] font-bold text-[#0F1210]"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[#0F1210] animate-pulse" aria-hidden="true" />
                  <span>有更新</span>
                </span>
              )}
            </button>
          )}
        </div>

        <nav
          aria-label="大厅导航"
          className="flex items-center gap-2.5 sm:gap-5 text-xs font-medium shrink-0"
        >
          <button
            type="button"
            data-testid="open-card-gallery-btn"
            onClick={onOpenCardGallery}
            className="touch-manipulation py-1.5 text-[#A8B2AD] hover:text-[#F5F2EB] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            牌面图鉴
          </button>

          <span aria-hidden="true" className="h-3.5 w-px bg-white/[0.1]" />

          {profile ? (
            <button
              type="button"
              data-testid="open-personal-center-btn"
              onClick={() => onOpenPersonalCenter('achievements')}
              className="touch-manipulation inline-flex items-center gap-2 py-1 text-[#F3F1EC] hover:text-[#E8CF96] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PlayerAvatar
                avatar={previewProfile.avatar}
                name={initialName.trim() || profile.displayName || 'V'}
                size="xs"
                rankTier={previewProfile.rankTier}
                showRankAura
              />
              <span className="max-w-[72px] sm:max-w-[96px] truncate font-medium">
                {initialName.trim() || profile.displayName || '个人中心'}
              </span>
              <span
                data-testid="lobby-rank-tier"
                className={`text-[11px] font-semibold ${RANK_TIER_TEXT_CLASS[previewProfile.rankTier]}`}
              >
                {previewProfile.rankTierLabel}
              </span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="email-signin-btn"
              onClick={() => {
                clearAuthError();
                onOpenEmailLogin();
              }}
              className="touch-manipulation py-1.5 text-[#E6CF96] hover:text-[#F8E6B3] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              登录
            </button>
          )}
        </nav>
      </header>

      {/* Open Salon Canvas: Left Editorial Directory, Right Open 3D Table */}
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-5 py-6 sm:px-8 sm:py-8">
        <section className="w-full max-w-[540px]">
          <h1
            className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-[#F5F2EB] leading-[1.15]"
            style={{ textWrap: 'balance' }}
          >
            德州扑克私人牌室
          </h1>
          <p className="mt-2.5 max-w-md text-sm tracking-wide text-[#9DA7A2]">
            无上限德州扑克 · 两人即开，自定义盲注与筹码深度
          </p>

          {invitedRoomId && (
            <div
              data-testid="invite-room-banner"
              className="mt-5 flex items-center justify-between gap-3 rounded-md border border-white/[0.12] border-l-2 border-l-[#D4A853] bg-[#0C0F11]/92 px-3.5 py-2.5 text-xs"
            >
              <div className="min-w-0">
                <span className="text-[#9AA5A0]">收到牌桌邀请 · 房号 </span>
                <span className="font-mono-num font-bold text-[#E8CF96]">{invitedRoomId}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="join-invited-room-btn"
                  onClick={() => openSeatModalForRoom(invitedRoomId)}
                  className="touch-manipulation inline-flex h-7 items-center gap-1 rounded bg-[#D4A853] px-3 text-xs font-bold text-[#0F1210] hover:bg-[#E1B968] transition-colors cursor-pointer"
                >
                  <span>进入该桌</span>
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </button>
                {onDismissInvite && (
                  <button
                    type="button"
                    onClick={onDismissInvite}
                    aria-label="关闭邀请提示"
                    className="flex h-7 w-7 items-center justify-center rounded text-[#848F8A] hover:text-white cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Directory Toolbar */}
          <div className="mt-7 sm:mt-8 flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.08] pb-3">
            <div className="flex items-center gap-2 text-xs text-[#8D9792]">
              <span className="font-medium text-[#DEDAD2]">牌桌大厅</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num">{rooms.length} 桌在线</span>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
              <button
                type="button"
                data-testid="open-lobby-handoff-btn"
                onClick={() => setHandoffModalOpen(true)}
                className="touch-manipulation inline-flex items-center gap-1 text-xs text-[#E8CF96] hover:text-[#FCE29F] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                <span>换机续玩</span>
              </button>

              <span aria-hidden="true" className="h-3 w-px bg-white/[0.1]" />

              <button
                type="button"
                data-testid="toggle-room-code-btn"
                onClick={() => setCustomCodeOpen((prev) => !prev)}
                className="touch-manipulation text-xs text-[#9AA5A0] hover:text-[#E8CF96] transition-colors whitespace-nowrap cursor-pointer"
              >
                {customCodeOpen ? '收起房号' : '输房号加入'}
              </button>

              <button
                type="button"
                data-testid="toggle-create-room-btn"
                onClick={() => setCreateOpen((prev) => !prev)}
                className="touch-manipulation inline-flex h-8 items-center gap-1.5 rounded-md border border-[#D4A853]/50 bg-[#0D1012]/85 px-3 text-xs font-semibold text-[#F0D99F] backdrop-blur-sm hover:border-[#D4A853]/75 hover:bg-[#191710]/95 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {createOpen ? (
                  <>
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>收起</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>创建牌桌</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Compact Join-by-Room-Code Bar */}
          {customCodeOpen && (
            <form
              onSubmit={handleCustomCodeSubmit}
              className="mt-3 flex items-center gap-2"
            >
              <input
                id="room-code-input"
                type="text"
                maxLength={12}
                placeholder="输入好友分享的房间号"
                value={customRoomCode}
                onChange={(e) => setCustomRoomCode(e.target.value.toUpperCase())}
                className="font-mono-num h-9 flex-1 rounded border border-white/[0.12] bg-[#080A0B]/95 px-3 text-sm text-[#E8CF96] placeholder:text-[#5B6460] focus:border-[#D4A853] focus:outline-none"
              />
              <button
                type="submit"
                className="touch-manipulation inline-flex h-9 items-center gap-1 rounded bg-[#D4A853] px-3.5 text-xs font-bold text-[#0F1210] hover:bg-[#E1B968] transition-colors whitespace-nowrap cursor-pointer"
              >
                <span>进入</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </form>
          )}

          {/* Inline Create Table Form */}
          {createOpen && (
            <form
              onSubmit={handleCreateSubmit}
              className="mt-4 border border-[#D4A853]/30 bg-[#0E1113]/95 p-4 sm:p-5 rounded-md space-y-4"
            >
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="create-table-name"
                    className="text-[11px] font-medium text-[#A1ABA6]"
                  >
                    牌桌名称（可选）
                  </label>
                  <span className="text-[11px] text-[#78837E]">房间号将自动生成</span>
                </div>
                <input
                  id="create-table-name"
                  type="text"
                  maxLength={24}
                  placeholder="例：周末好友局"
                  value={newTableName}
                  onChange={(e) => setNewTableName(e.target.value)}
                  className="h-9 w-full rounded border border-white/[0.12] bg-[#080A0B] px-3 text-sm text-[#F3F1EC] placeholder:text-[#5B6460] focus:border-[#D4A853] focus:outline-none"
                />
              </div>

              <div>
                <span className="block text-[11px] font-medium text-[#A1ABA6] mb-1.5">
                  盲注级别
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {BLIND_PRESETS.map((preset) => {
                    const active = customSb === preset.sb && customBb === preset.bb;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setCustomSb(preset.sb);
                          setCustomBb(preset.bb);
                        }}
                        className={`touch-manipulation font-mono-num h-8 rounded border text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                            : 'border-white/[0.1] bg-[#080A0B] text-[#949E99] hover:text-white'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2 grid grid-cols-2 gap-2">
                  <div className="flex items-center gap-2 rounded border border-white/[0.1] bg-[#080A0B] px-2.5 h-8">
                    <span className="text-[11px] text-[#8E9893] shrink-0">小盲</span>
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      aria-label="自定义小盲"
                      value={customSb}
                      onChange={(e) => setCustomSb(Number(e.target.value))}
                      className="font-mono-num w-full bg-transparent text-right text-xs text-[#F3F1EC] focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-2 rounded border border-white/[0.1] bg-[#080A0B] px-2.5 h-8">
                    <span className="text-[11px] text-[#8E9893] shrink-0">大盲</span>
                    <input
                      type="number"
                      min={2}
                      max={10000}
                      aria-label="自定义大盲"
                      value={customBb}
                      onChange={(e) => {
                        const nextBb = Number(e.target.value);
                        setCustomBb(nextBb);
                        if (Number.isFinite(nextBb) && nextBb > 0 && startingChips < nextBb * 10) {
                          setStartingChips(nextBb * 10);
                        }
                      }}
                      className="font-mono-num w-full bg-transparent text-right text-xs text-[#E8CF96] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="create-starting-chips"
                    className="text-[11px] font-medium text-[#A1ABA6]"
                  >
                    初始筹码
                  </label>
                  <span className="font-mono-num text-[11px] text-[#7D8782]">
                    最低 {(Math.max(2, customBb) * 10).toLocaleString()}
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                  {CHIP_PRESETS.map((chips) => (
                    <button
                      key={chips}
                      type="button"
                      onClick={() => setStartingChips(chips)}
                      className={`touch-manipulation font-mono-num h-8 rounded border text-xs font-semibold transition-colors cursor-pointer ${
                        startingChips === chips
                          ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                          : 'border-white/[0.1] bg-[#080A0B] text-[#949E99] hover:text-white'
                      }`}
                    >
                      {chips.toLocaleString()}
                    </button>
                  ))}
                  <input
                    id="create-starting-chips"
                    type="number"
                    min={Math.max(2, customBb) * 10}
                    max={200000}
                    step={100}
                    aria-label="自定义初始筹码"
                    value={startingChips}
                    onChange={(e) => setStartingChips(Number(e.target.value))}
                    className="font-mono-num h-8 w-full rounded border border-white/[0.12] bg-[#080A0B] px-2 text-center text-xs text-[#E8CF96] focus:border-[#D4A853] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-medium text-[#A1ABA6]">回合倒计时</span>
                  <span className="font-mono-num text-[11px] text-[#8CC9AA]">
                    {turnTimeoutSec === 0 ? '已取消倒计时' : `每回合 ${turnTimeoutSec} 秒`}
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                  {TURN_TIMER_PRESETS.map((preset) => {
                    const active = turnTimeoutSec === preset.sec;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        data-testid={`turn-timer-preset-${preset.sec}`}
                        onClick={() => setTurnTimeoutSec(preset.sec)}
                        className={`touch-manipulation font-mono-num h-8 rounded border text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? preset.sec === 0
                              ? 'border-[#34D399]/75 bg-[#34D399]/16 text-[#8CE7C1]'
                              : 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                            : 'border-white/[0.1] bg-[#080A0B] text-[#949E99] hover:text-white'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <input
                    id="create-turn-timeout-slider"
                    data-testid="turn-timeout-slider"
                    type="range"
                    min={10}
                    max={185}
                    step={5}
                    aria-label="回合倒计时滑块（拉至最右取消倒计时）"
                    value={turnTimeoutSec === 0 ? 185 : turnTimeoutSec}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setTurnTimeoutSec(v > 180 ? 0 : v);
                    }}
                    className="poker-slider flex-1"
                  />
                  <span className="font-mono-num w-14 text-right text-[11px] text-[#C8D0CC] shrink-0">
                    {turnTimeoutSec === 0 ? '不限时' : `${turnTimeoutSec}s`}
                  </span>
                </div>
              </div>

              <label
                htmlFor="create-allow-rebuy-checkbox"
                className="flex items-start gap-2.5 rounded border border-white/[0.08] bg-[#080A0B]/70 px-3 py-2.5 cursor-pointer hover:border-white/[0.16] transition-colors select-none"
              >
                <input
                  id="create-allow-rebuy-checkbox"
                  data-testid="allow-rebuy-checkbox"
                  type="checkbox"
                  checked={allowRebuy}
                  onChange={(e) => setAllowRebuy(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/25 bg-[#101416] accent-[#D4A853] cursor-pointer"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 text-xs font-medium text-[#E8EDE9]">
                    <span>允许玩家随意补充筹码</span>
                    <span
                      className={`text-[10px] font-semibold ${
                        allowRebuy ? 'text-[#8CC9AA]' : 'text-[#F59E0B]'
                      }`}
                    >
                      {allowRebuy ? '可补码' : '禁补码'}
                    </span>
                  </span>
                  <span className="mt-0.5 block text-[11px] text-[#838D88]">
                    开启后玩家可在局间或出局时补满至初始筹码；取消勾选则本桌禁止补码（淘汰制）
                  </span>
                </span>
              </label>

              {allowRebuy && (
                <label
                  htmlFor="create-allow-custom-rebuy-checkbox"
                  className="flex items-start gap-2.5 rounded border border-white/[0.08] bg-[#080A0B]/70 px-3 py-2.5 cursor-pointer hover:border-white/[0.16] transition-colors select-none"
                >
                  <input
                    id="create-allow-custom-rebuy-checkbox"
                    data-testid="allow-custom-rebuy-checkbox"
                    type="checkbox"
                    checked={allowCustomRebuy}
                    onChange={(e) => setAllowCustomRebuy(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/25 bg-[#101416] accent-[#D4A853] cursor-pointer"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2 text-xs font-medium text-[#E8EDE9]">
                      <span>允许补码时自定义金额</span>
                      <span
                        className={`text-[10px] font-semibold ${
                          allowCustomRebuy ? 'text-[#8CC9AA]' : 'text-[#7D8882]'
                        }`}
                      >
                        {allowCustomRebuy ? '可自填金额' : '仅固定补满'}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-[11px] text-[#838D88]">
                      开启后玩家补码时可自行填入追加金额（与现有筹码相加，最低 1 BB，单次最高为初始筹码的 5 倍）
                    </span>
                  </span>
                </label>
              )}

              <label
                htmlFor="create-bot-auto-reveal-checkbox"
                className="flex items-start gap-2.5 rounded border border-white/[0.08] bg-[#080A0B]/70 px-3 py-2.5 cursor-pointer hover:border-white/[0.16] transition-colors select-none"
              >
                <input
                  id="create-bot-auto-reveal-checkbox"
                  data-testid="bot-auto-reveal-checkbox"
                  type="checkbox"
                  checked={botAutoReveal}
                  onChange={(e) => setBotAutoReveal(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/25 bg-[#101416] accent-[#D4A853] cursor-pointer"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 text-xs font-medium text-[#E8EDE9]">
                    <span>一局结束后 AI 陪练自动亮牌</span>
                    <span
                      className={`text-[10px] font-semibold ${
                        botAutoReveal ? 'text-[#8CC9AA]' : 'text-[#7D8882]'
                      }`}
                    >
                      {botAutoReveal ? '自动亮牌' : '按规则隐藏'}
                    </span>
                  </span>
                  <span className="mt-0.5 block text-[11px] text-[#838D88]">
                    开启后每手牌结束时，本手所有 AI 陪练自动展示底牌（含弃牌与偷池），方便复盘
                  </span>
                </span>
              </label>

              <div className="space-y-2 rounded border border-white/[0.08] bg-[#080A0B]/70 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#A1ABA6]">升盲打法 &amp; 前注</span>
                  <span className="text-[10px] text-[#7D8782]">
                    {scheduleMode === 'off' ? '常规现金局' : scheduleMode === 'hands' ? '按手数自动升盲' : '按时间自动升盲'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'off', label: '不升盲' },
                      { id: 'hands', label: '按手数升盲' },
                      { id: 'time', label: '按时间升盲' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (item.id !== 'off' && scheduleMode === 'off') {
                          setPrevAllowRebuyBeforeEsc(allowRebuy);
                          if (anteMode === 'none') setAnteMode('bb_ante');
                          setAllowRebuy(false);
                        } else if (item.id === 'off' && scheduleMode !== 'off') {
                          setAllowRebuy(prevAllowRebuyBeforeEsc);
                        }
                        setScheduleMode(item.id);
                      }}
                      className={`touch-manipulation h-7 rounded border text-[11px] font-medium transition-colors cursor-pointer ${
                        scheduleMode === item.id
                          ? 'border-[#34D399]/75 bg-[#34D399]/15 text-[#A7F3D0]'
                          : 'border-white/[0.1] bg-[#080A0B] text-[#949E99] hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                {scheduleMode !== 'off' && (
                  <div className="space-y-2 pt-0.5">
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'standard', label: '标准 SNG' },
                          { id: 'turbo', label: '快速 Turbo' },
                          { id: 'hyper', label: '超快 Hyper' },
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setSchedulePreset(p.id)}
                          className={`touch-manipulation h-7 rounded border text-[11px] font-medium transition-colors cursor-pointer ${
                            schedulePreset === p.id
                              ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                              : 'border-white/[0.1] bg-[#080A0B] text-[#949E99] hover:text-white'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    {scheduleMode === 'time' ? (
                      <div className="space-y-1.5 rounded border border-white/[0.06] bg-[#050708]/80 px-2.5 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <label
                            htmlFor="create-blind-interval-min"
                            className="text-[#A1ABA6]"
                          >
                            升盲周期（分钟，选填）
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              id="create-blind-interval-min"
                              data-testid="create-blind-interval-min"
                              type="number"
                              min={0.5}
                              max={60}
                              step="any"
                              placeholder={
                                schedulePreset === 'standard'
                                  ? '默认 5'
                                  : schedulePreset === 'turbo'
                                    ? '默认 3'
                                    : '默认 1.5'
                              }
                              value={scheduleIntervalMinInput}
                              onChange={(e) => setScheduleIntervalMinInput(e.target.value)}
                              className="font-mono-num h-7 w-20 rounded border border-white/[0.12] bg-[#080A0B] px-2 text-center text-xs text-[#F5E4B8] placeholder:text-[10px] placeholder:text-[#5E6863] focus:border-[#D4A853] focus:outline-none"
                            />
                            <span className="text-[#7D8782]">分钟</span>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {[1, 3, 5, 10, 15].map((minVal) => (
                            <button
                              key={minVal}
                              type="button"
                              onClick={() => setScheduleIntervalMinInput(String(minVal))}
                              className={`touch-manipulation font-mono-num h-6 rounded border px-2 text-[10px] transition-colors cursor-pointer ${
                                Number(scheduleIntervalMinInput) === minVal
                                  ? 'border-[#34D399]/70 bg-[#34D399]/16 text-[#A7F3D0]'
                                  : 'border-white/[0.08] bg-[#080A0B] text-[#8E9893] hover:text-white'
                              }`}
                            >
                              {minVal}分
                            </button>
                          ))}
                          {scheduleIntervalMinInput.trim() !== '' && (
                            <button
                              type="button"
                              onClick={() => setScheduleIntervalMinInput('')}
                              className="touch-manipulation h-6 rounded px-1.5 text-[10px] text-[#7D8782] hover:text-white cursor-pointer"
                            >
                              恢复默认
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-white/[0.06] bg-[#050708]/80 px-2.5 py-2 text-[11px]">
                        <label
                          htmlFor="create-blind-interval-hands"
                          className="text-[#A1ABA6]"
                        >
                          升盲周期（手数，选填）
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            id="create-blind-interval-hands"
                            data-testid="create-blind-interval-hands"
                            type="number"
                            min={2}
                            max={100}
                            step={1}
                            placeholder={
                              schedulePreset === 'standard'
                                ? '默认 10'
                                : schedulePreset === 'turbo'
                                  ? '默认 6'
                                  : '默认 4'
                            }
                            value={scheduleIntervalHandsInput}
                            onChange={(e) => setScheduleIntervalHandsInput(e.target.value)}
                            className="font-mono-num h-7 w-20 rounded border border-white/[0.12] bg-[#080A0B] px-2 text-center text-xs text-[#F5E4B8] placeholder:text-[10px] placeholder:text-[#5E6863] focus:border-[#D4A853] focus:outline-none"
                          />
                          <span className="text-[#7D8782]">手</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                  {(
                    [
                      { id: 'none', label: '无前注' },
                      {
                        id: 'bb_ante',
                        label: `大盲前注 (${Math.max(2, Math.floor(Number(customBb) || 20))})`,
                      },
                      {
                        id: 'classic_ante',
                        label: `全员前注 (${Math.max(1, Math.round(Math.max(2, Math.floor(Number(customBb) || 20)) * 0.125))})`,
                      },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setAnteMode(item.id)}
                      className={`touch-manipulation h-7 rounded border text-[11px] font-medium transition-colors cursor-pointer ${
                        anteMode === item.id
                          ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                          : 'border-white/[0.1] bg-[#080A0B] text-[#949E99] hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <SquidConfigEditor
                value={squidConfig}
                bigBlind={Math.max(2, Math.floor(Number(customBb) || 20))}
                compact
                onChange={setSquidConfig}
              />

              <BonusGamesConfigEditor
                value={bonusConfig}
                bigBlind={Math.max(2, Math.floor(Number(customBb) || 20))}
                compact
                radioPrefix="create-bonus"
                onChange={setBonusConfig}
              />

              <label
                htmlFor="create-hide-bot-style-checkbox"
                className="flex items-start gap-2.5 rounded border border-white/[0.08] bg-[#080A0B]/70 px-3 py-2.5 cursor-pointer hover:border-white/[0.16] transition-colors select-none"
              >
                <input
                  id="create-hide-bot-style-checkbox"
                  type="checkbox"
                  checked={hideBotPersonality}
                  onChange={(e) => setHideBotPersonality(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/25 bg-[#101416] accent-[#D4A853] cursor-pointer"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 text-xs font-medium text-[#E8EDE9]">
                    <span>AI 风格盲测模式（隐藏风格标签）</span>
                    <span
                      className={`text-[10px] font-semibold ${
                        hideBotPersonality ? 'text-[#8CC9AA]' : 'text-[#7D8882]'
                      }`}
                    >
                      {hideBotPersonality ? '隐藏风格' : '公开风格'}
                    </span>
                  </span>
                  <span className="mt-0.5 block text-[11px] text-[#838D88]">
                    开启后隐藏陪练的松凶/抓鸡狂/岩石等标签，考验真实读牌能力
                  </span>
                </span>
              </label>

              <button
                type="submit"
                data-testid="confirm-create-room-btn"
                disabled={creating}
                className="touch-manipulation flex h-9 w-full items-center justify-center gap-1.5 rounded bg-[#D4A853] px-4 text-xs font-bold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{creating ? '创建中...' : '确认创建牌桌'}</span>
              </button>
            </form>
          )}

          {displayError && (
            <p role="alert" className="mt-3 text-xs font-medium text-[#F87171]">
              {displayError}
            </p>
          )}

          {/* Architectural Hairline Table Directory */}
          <div className="mt-1 max-h-80 overflow-y-auto divide-y divide-white/[0.07]">
            {rooms.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#7E8782]">
                暂无活跃牌桌，点击上方「创建牌桌」开设新桌。
              </div>
            ) : (
              rooms.map((room) => (
                <div
                  key={room.roomId}
                  className="flex items-center justify-between gap-3 py-4 px-1 hover:bg-white/[0.02] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => openSeatModalForRoom(room.roomId, room.tableName)}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="truncate text-sm font-semibold text-[#F3F1EC]">
                        {room.tableName}
                      </span>
                      <span className="font-mono-num shrink-0 text-xs font-bold text-[#D4A853]">
                        {room.roomId}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8D9792]">
                      <span className="font-mono-num">
                        盲注 {room.smallBlind}/{room.bigBlind}
                        {room.anteMode && room.anteMode !== 'none' && (room.ante ?? 0) > 0
                          ? ` (${room.anteMode === 'bb_ante' ? 'BBA' : 'A'}${room.ante})`
                          : ''}
                      </span>
                      {room.blindEscalationMode && room.blindEscalationMode !== 'off' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#8CC9AA] font-medium">升盲赛</span>
                        </>
                      )}
                      {room.squidGameEnabled && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            data-testid={`room-squid-badge-${room.roomId}`}
                            className="text-[#FBCFE8] font-medium"
                          >
                            🦑 鱿鱼{' '}
                            {room.squidGameMode === 'classic_n_minus_1'
                              ? 'N-1'
                              : `N+${room.squidGameExtraK ?? 3}`}
                          </span>
                        </>
                      )}
                      {room.bonusGamesEnabled && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            data-testid={`room-bonus-badge-${room.roomId}`}
                            className="text-[#F5E4B8] font-medium"
                          >
                            {[
                              room.bounty27Enabled && '27',
                              room.bounty68Enabled && '68',
                              room.bombPotEnabled && '炸弹池',
                              room.bombHandEnabled && '炸弹牌',
                            ]
                              .filter(Boolean)
                              .join('/')}
                          </span>
                        </>
                      )}
                      {room.hideBotPersonality && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#E8CF96] font-medium">盲测</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-num">
                        初始 {room.startingChips.toLocaleString()}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-mono-num ${
                          room.turnTimeoutSec === 0 ? 'text-[#8CC9AA]' : ''
                        }`}
                      >
                        {room.turnTimeoutSec === 0 ? '不限时' : `${room.turnTimeoutSec ?? 30}s`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          room.allowRebuy === false ? 'text-[#F59E0B] font-medium' : 'text-[#8D9792]'
                        }
                      >
                        {room.allowRebuy === false ? '禁补码' : '可补码'}
                      </span>
                      {room.botAutoReveal && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#8CC9AA] font-medium">AI亮牌</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-mono-num text-[#B5BEB9]">
                        <Users className="h-3 w-3" aria-hidden="true" />
                        {room.playerCount}人
                      </span>
                      {room.hasMySeat && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="rounded bg-[#D4A853]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#FCE29F]">
                            保留座位{typeof room.mySeatChips === 'number' ? ` · ${room.mySeatChips.toLocaleString()}` : ''}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{room.phase === 'waiting' ? '等待开局' : '对局中'}</span>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      data-testid={`enter-room-btn-${room.roomId}`}
                      onClick={() => {
                        if (room.hasMySeat && room.mySeatName) {
                          onEnterTable(room.mySeatName, room.roomId, avatar);
                        } else {
                          openSeatModalForRoom(room.roomId, room.tableName);
                        }
                      }}
                      className={`touch-manipulation h-8 rounded border px-3.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        room.hasMySeat
                          ? 'border-[#D4A853] bg-[#D4A853] text-[#0F1210] hover:bg-[#E1B968]'
                          : 'border-[#D4A853]/40 bg-[#14181B]/90 text-[#E8CF96] hover:border-[#D4A853] hover:bg-[#D4A853] hover:text-[#0F1210]'
                      }`}
                    >
                      {room.hasMySeat ? '回到座位' : '进入'}
                    </button>
                    <button
                      type="button"
                      disabled={room.canDelete === false}
                      onClick={() => {
                        if (room.canDelete === false) return;
                        void onDeleteRoom(room.roomId);
                      }}
                      aria-label={
                        room.canDelete === false
                          ? `无权删除牌桌 ${room.tableName}`
                          : `删除牌桌 ${room.tableName}`
                      }
                      title={
                        room.canDelete === false
                          ? '仅房主或创建者可删除牌桌'
                          : '删除牌桌'
                      }
                      className={`touch-manipulation flex h-8 w-8 items-center justify-center rounded border border-white/[0.08] transition-colors ${
                        room.canDelete === false
                          ? 'opacity-30 text-[#6F7873] cursor-not-allowed'
                          : 'text-[#8E9893] hover:border-[#DC2626]/50 hover:bg-[#DC2626]/15 hover:text-[#FCA5A5] cursor-pointer'
                      }`}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Quiet Footer */}
      <footer className="mx-auto w-full max-w-6xl border-t border-white/[0.06] px-5 py-3.5 sm:px-8 text-center sm:text-left text-xs text-[#6F7873]">
        {isDesktop
          ? '快捷键：F 弃牌 · C / 空格 让牌或跟注 · R 加注 · T 对话 · M 静音'
          : '移动端极简 2D 牌桌模式 · 点击下方按钮操作'}
      </footer>

      {/* Lightweight Pre-Table Seat Registration Popup */}
      <SeatEntryModal
        open={Boolean(pendingSeatRoom)}
        roomId={pendingSeatRoom?.roomId ?? 'CLUB01'}
        tableName={pendingSeatRoom?.tableName ?? '私人牌桌'}
        initialName={initialName || profile?.displayName || ''}
        initialAvatar={profile ? sanitizeAvatar(profile.avatar || avatar) : avatar}
        isAuthenticated={Boolean(profile)}
        onClose={() => setPendingSeatRoom(null)}
        onConfirm={(chosenName, chosenAvatar, chosenPin) => {
          if (!pendingSeatRoom) return;
          const targetId = pendingSeatRoom.roomId;
          setPendingSeatRoom(null);
          onDismissInvite?.();
          onEnterTable(chosenName, targetId, chosenAvatar, chosenPin);
        }}
      />

      <LobbyHandoffModal
        open={handoffModalOpen}
        rooms={rooms}
        defaultRoomId={invitedRoomId || initialRoom || rooms[0]?.roomId || 'CLUB01'}
        defaultPlayerName={initialName || profile?.displayName || ''}
        onClaimCode={onClaimHandoffCode}
        onTakeoverByPin={onTakeoverByPin}
        onClose={() => setHandoffModalOpen(false)}
      />
    </main>
  );
}
