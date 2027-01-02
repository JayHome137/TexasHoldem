import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  Eye,
  LogOut,
  Music,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Smartphone,
  UserPlus,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  CHAT_BUBBLE_TTL_MS,
  CHAT_WHISPER_TTL_MS,
  getActiveBubbleMap,
} from '../shared/chatUtils';
import type {
  AchievementDatesMap,
  AchievementId,
  EquippedAchievementPref,
} from '../shared/achievements';
import {
  resolvePlayerAvatarProfile,
  type ResolvedPlayerAvatarProfile,
} from '../shared/playerProfile';
import { calculateHandOuts } from '../shared/outsCalculator';
import {
  canPauseSoloBotTable,
  getEffectiveRebuyTargetChips,
  getMaxRebuyChips,
  resolveNextHandStarter,
} from '../shared/pokerEngine';
import { resolveTableHotkeyAction } from '../shared/tableHotkeys';
import {
  getHandOverviewStats,
  PHASE_STAGE_LABELS,
  resolveSeatPositions,
} from '../shared/tableOverview';
import type {
  AnteMode,
  BlindScheduleConfig,
  BotChatStatus,
  BotFillMode,
  BotPersonalityName,
  BotStrategyMode,
  ChatMessage,
  ClientPlayerView,
  ClientTableView,
  LeaderboardEntry,
  ManualBlindTarget,
  PlayerAction,
  PlayerNudgeEvent,
  SquidGameConfig,
  BonusGamesConfig,
} from '../shared/types';
import { computeSquidUnitChipValue, getNextHandSquidStake } from '../shared/squidGame';
import { isAnyBonusGameActive } from '../shared/bonusGames';
import type { AvatarImpactEvent, ImpactBubbleKind } from '../utils/avatarImpactFx';
import { ActionDock } from './ActionDock';
import {
  BlindSettingsModal,
  type BotChatConfigRequest,
  type SettingsTab,
} from './BlindSettingsModal';
import { BotRosterModal } from './BotRosterModal';
import { ChipStackVisual2D } from './ChipStack2D';
import { CommunityBoardPanel } from './CommunityBoardPanel';
import { DeviceHandoffModal, type HandoffTicketResponse } from './DeviceHandoffModal';
import {
  type HandReviewFetchResult,
  type SessionReviewFetchResult,
  HandReviewModal,
} from './HandReviewModal';
import type { SessionReviewScope } from '../shared/sessionReview';
import { PlayerProfileModal } from './PlayerProfileModal';
import { PlayingCard } from './PlayingCard';
import type { CameraPreset } from './PokerScene3D';
import { type SeatNudgeFx, SeatNode } from './SeatNode';
import { SquidSettlementModal } from './SquidSettlementModal';
import { TableAnalyticsDrawer } from './TableAnalyticsDrawer';
import { TableChatPanel } from './TableChatPanel';

interface PokerTableProps {
  table: ClientTableView;
  myPlayerId: string;
  leaderboard: LeaderboardEntry[];
  selfProfileFallback?: {
    avatar?: string;
    achievements?: AchievementId[];
    achievementDates?: AchievementDatesMap;
    equippedAchievement?: EquippedAchievementPref;
  };
  chatMessages: ChatMessage[];
  lastNudge: PlayerNudgeEvent | null;
  botChatStatus: BotChatStatus;
  muted: boolean;
  bgmEnabled: boolean;
  isDesktop?: boolean;
  externalModalOpen?: boolean;
  isReconnecting?: boolean;
  cameraPreset: CameraPreset;
  onToggleCameraPreset: () => void;
  onToggleMute: () => void;
  onToggleBgm: () => void;
  onOpenAchievements: () => void;
  onOpenPersonalInsights: () => void;
  onFetchSessionReview: (
    bookmarkedHandNumbers: number[],
    scope?: SessionReviewScope
  ) => Promise<SessionReviewFetchResult>;
  onFetchHandReview?: (handNumber: number) => Promise<HandReviewFetchResult>;
  onLeaveRoom: (mode?: 'sit_out' | 'leave') => void;
  onDeleteCurrentRoom?: () => Promise<void> | void;
  onStartHand: () => void;
  onRevealCards: () => void;
  onToggleAutoNext: (enabled: boolean) => void;
  onTogglePause: (paused: boolean) => void;
  onNudgePlayer: (targetPlayerId: string) => void;
  onAddBot: (options?: {
    personality?: BotPersonalityName | 'random';
    strategyMode?: BotStrategyMode;
    customName?: string;
  }) => void;
  onFillBots?: (options?: {
    targetCount?: number;
    mode?: BotFillMode;
    personality?: BotPersonalityName;
    strategyMode?: BotStrategyMode;
  }) => void;
  onRemoveBot: (botId: string) => void;
  onUpdateBotSettings?: (params: {
    hideBotPersonality?: boolean;
    defaultBotStrategyMode?: BotStrategyMode;
    botId?: string;
    personality?: BotPersonalityName;
    strategyMode?: BotStrategyMode;
  }) => void;
  onRebuy: (amount?: number) => void;
  onUpdateBlindSettings: (params: {
    smallBlind?: number;
    bigBlind?: number;
    ante?: number;
    anteMode?: AnteMode;
    blindSchedule?: Partial<BlindScheduleConfig> | null;
    manualBlindTarget?: ManualBlindTarget | null;
    allowCustomRebuy?: boolean;
  }) => void;
  onUpdateSquidGameSettings?: (config: Partial<SquidGameConfig> | null) => void;
  onUpdateBonusGamesSettings?: (config: Partial<BonusGamesConfig> | null) => void;
  onToggleBotAutoReveal?: (enabled: boolean) => void;
  onAction: (action: PlayerAction) => void;
  onSendChat: (text: string) => void;
  onConfigureBotChat: (
    params: BotChatConfigRequest
  ) => Promise<{ ok: boolean; error?: string; status?: BotChatStatus }>;
  versionLabel?: string;
  hasUpdateAvailable?: boolean;
  onOpenVersionModal?: () => void;
  onCreateHandoff?: () => Promise<HandoffTicketResponse>;
  onSaveSeatPin?: (pin: string | null) => Promise<{ ok: boolean; hasPin?: boolean; error?: string }>;
}

const PHASE_LABELS = PHASE_STAGE_LABELS;

function inferImpactKind(label: string): ImpactBubbleKind {
  if (label.includes('全下')) return 'allin';
  if (label.includes('加注') || label.includes('下注')) return 'raise';
  if (label.includes('跟注')) return 'call';
  if (label.includes('弃牌')) return 'fold';
  if (label.includes('亮牌')) return 'reveal';
  return 'check';
}

function getImpactTtlMs(kind: ImpactBubbleKind): number {
  if (kind === 'pot_win') return 3750;
  if (kind === 'allin') return 3350;
  if (kind === 'raise') return 1750;
  return 1550;
}

export function PokerTable({
  table,
  myPlayerId,
  leaderboard,
  selfProfileFallback,
  chatMessages,
  lastNudge,
  botChatStatus,
  muted,
  bgmEnabled,
  isDesktop = true,
  externalModalOpen = false,
  isReconnecting = false,
  cameraPreset,
  onToggleCameraPreset,
  onToggleMute,
  onToggleBgm,
  onOpenAchievements,
  onOpenPersonalInsights,
  onFetchSessionReview,
  onFetchHandReview,
  onLeaveRoom,
  onDeleteCurrentRoom,
  onStartHand,
  onRevealCards,
  onToggleAutoNext,
  onTogglePause,
  onNudgePlayer,
  onAddBot,
  onFillBots,
  onRemoveBot,
  onUpdateBotSettings,
  onRebuy,
  onUpdateBlindSettings,
  onUpdateSquidGameSettings,
  onUpdateBonusGamesSettings,
  onToggleBotAutoReveal,
  onAction,
  onSendChat,
  onConfigureBotChat,
  versionLabel,
  hasUpdateAvailable = false,
  onOpenVersionModal,
  onCreateHandoff,
  onSaveSeatPin,
}: PokerTableProps) {
  const [now, setNow] = useState(() => Date.now());
  const [chatNow, setChatNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [inspectedPlayerId, setInspectedPlayerId] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [blindModalOpen, setBlindModalOpen] = useState(false);
  const [blindModalTab, setBlindModalTab] = useState<SettingsTab>('blinds');
  const [handoffModalOpen, setHandoffModalOpen] = useState(false);
  const [squidSettlementOpen, setSquidSettlementOpen] = useState(false);
  const [dismissedRuleAlertHand, setDismissedRuleAlertHand] = useState<number | null>(null);
  const [boardCollapsed, setBoardCollapsed] = useState(false);
  const [showPersonalOuts, setShowPersonalOuts] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('velvet_holdem_show_outs');
      return saved === null ? true : saved !== '0';
    } catch {
      return true;
    }
  });
  const handleTogglePersonalOuts = () => {
    setShowPersonalOuts((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('velvet_holdem_show_outs', next ? '1' : '0');
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };
  const [customRebuyOpen, setCustomRebuyOpen] = useState(false);
  const [customRebuyInput, setCustomRebuyInput] = useState<string>(() =>
    String(table.startingChips)
  );
  const [customRebuyError, setCustomRebuyError] = useState<string | null>(null);
  const seenSettlementIdRef = useRef<string | null>(null);
  const [botRosterModalOpen, setBotRosterModalOpen] = useState(false);
  const [fillingBots, setFillingBots] = useState(false);
  const fillBotsTimerRef = useRef<number | null>(null);
  const [handReviewOpen, setHandReviewOpen] = useState(false);
  const [handReviewMode, setHandReviewMode] = useState<'browse' | 'leaving'>('browse');
  const [leavePromptOpen, setLeavePromptOpen] = useState(false);
  const [bookmarkedHands, setBookmarkedHands] = useState<number[]>([]);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const analyticsAutoPausedRef = useRef(false);
  const [analyticsAutoPaused, setAnalyticsAutoPaused] = useState(false);
  const [lastSeenCount, setLastSeenCount] = useState(0);

  const [impactFxMap, setImpactFxMap] = useState<Record<string, AvatarImpactEvent>>({});
  const [nudgeFxMap, setNudgeFxMap] = useState<Record<string, SeatNudgeFx>>({});
  const [newlyJoinedIds, setNewlyJoinedIds] = useState<Record<string, boolean>>({});

  const prevPlayersRef = useRef<
    Map<string, { label?: string; handNumber: number; revealed?: boolean; allIn: boolean }>
  >(new Map());
  const initializedPlayersRef = useRef(false);
  const lastWinFxKeyRef = useRef<string>('');
  const impactFxTimersRef = useRef<Map<string, number>>(new Map());
  const nudgeFxTimersRef = useRef<Map<string, number>>(new Map());
  const joinedTimersRef = useRef<Map<string, number>>(new Map());

  // Clean up all independent per-player FX timers on unmount
  useEffect(() => {
    const impactTimers = impactFxTimersRef.current;
    const nudgeTimers = nudgeFxTimersRef.current;
    const joinedTimers = joinedTimersRef.current;
    return () => {
      impactTimers.forEach((id) => window.clearTimeout(id));
      impactTimers.clear();
      nudgeTimers.forEach((id) => window.clearTimeout(id));
      nudgeTimers.clear();
      joinedTimers.forEach((id) => window.clearTimeout(id));
      joinedTimers.clear();
      if (fillBotsTimerRef.current !== null) {
        window.clearTimeout(fillBotsTimerRef.current);
        fillBotsTimerRef.current = null;
      }
    };
  }, []);

  // Reset all room-scoped modal, chat, and FX state when switching rooms
  useEffect(() => {
    setBookmarkedHands([]);
    setLeavePromptOpen(false);
    setHandReviewOpen(false);
    setBlindModalOpen(false);
    setBlindModalTab('blinds');
    setHandoffModalOpen(false);
    setSquidSettlementOpen(false);
    setDismissedRuleAlertHand(null);
    setCustomRebuyOpen(false);
    setCustomRebuyError(null);
    setCustomRebuyInput(String(table.startingChips));
    seenSettlementIdRef.current = table.squidGame?.lastSettlement?.id ?? null;
    setBotRosterModalOpen(false);
    setInspectedPlayerId(null);
    setAnalyticsOpen(false);
    analyticsAutoPausedRef.current = false;
    setAnalyticsAutoPaused(false);
    setChatOpen(false);
    setLastSeenCount(0);
    setFillingBots(false);
    setCopied(false);
    setImpactFxMap({});
    setNudgeFxMap({});
    setNewlyJoinedIds({});
    prevPlayersRef.current.clear();
    initializedPlayersRef.current = false;
  }, [table.roomId]);

  // Auto-open Squid Game settlement battle report once when a new round settles
  useEffect(() => {
    const latestId = table.squidGame?.lastSettlement?.id ?? null;
    if (!latestId) return;
    if (seenSettlementIdRef.current === latestId) return;
    seenSettlementIdRef.current = latestId;
    if (
      table.squidGame?.lastSettlement?.settledAtHandNumber === table.handNumber ||
      table.phase === 'showdown'
    ) {
      setSquidSettlementOpen(true);
    }
  }, [
    table.squidGame?.lastSettlement?.id,
    table.squidGame?.lastSettlement?.settledAtHandNumber,
    table.handNumber,
    table.phase,
  ]);

  useEffect(() => {
    if (!leavePromptOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setLeavePromptOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [leavePromptOpen]);

  // Tick timer for turn countdown, next-hand countdown, AND blind escalation timer (frozen while paused)
  useEffect(() => {
    if (table.isPaused) return;
    if (!table.turnDeadline && !table.nextHandAt && !table.blindEscalation?.nextLevelAt) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [table.isPaused, table.turnDeadline, table.nextHandAt, table.blindEscalation?.nextLevelAt]);

  // Detect player join entrances & action transitions for Canvas dynamic impact bubbles
  useEffect(() => {
    const prevMap = prevPlayersRef.current;
    const isInitial = !initializedPlayersRef.current;
    initializedPlayersRef.current = true;

    const joinedBatch: string[] = [];
    const fxBatch: { id: string; fx: AvatarImpactEvent }[] = [];

    for (const p of table.players) {
      const prev = prevMap.get(p.id);
      if (!prev && !isInitial) {
        joinedBatch.push(p.id);
      }
      const label = p.lastActionLabel;
      const isBlind = label?.startsWith('小盲') || label?.startsWith('大盲');
      const newlyAllIn = Boolean(prev && !prev.allIn && p.allIn && table.phase !== 'waiting');
      const labelChanged = Boolean(
        prev &&
          label &&
          !isBlind &&
          (prev.label !== label || prev.handNumber !== table.handNumber)
      );

      if (newlyAllIn || (labelChanged && label && label.includes('全下'))) {
        const wager = p.currentBet > 0 ? p.currentBet : undefined;
        fxBatch.push({
          id: p.id,
          fx: {
            id: `${p.id}_allin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            kind: 'allin',
            title: 'ALL-IN 全下',
            subtitle: wager ? `全押 ${wager.toLocaleString()}` : '全押决胜',
            amount: wager,
          },
        });
      } else if (labelChanged && label) {
        const kind = inferImpactKind(label);
        fxBatch.push({
          id: p.id,
          fx: {
            id: `${p.id}_${kind}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            kind,
            title: label,
            amount: p.currentBet > 0 ? p.currentBet : undefined,
          },
        });
      }
    }

    const nextSnapshot = new Map<
      string,
      { label?: string; handNumber: number; revealed?: boolean; allIn: boolean }
    >();
    for (const p of table.players) {
      nextSnapshot.set(p.id, {
        label: p.lastActionLabel,
        handNumber: table.handNumber,
        revealed: p.revealed,
        allIn: p.allIn,
      });
    }
    prevPlayersRef.current = nextSnapshot;

    if (joinedBatch.length > 0) {
      setNewlyJoinedIds((curr) => {
        const next = { ...curr };
        joinedBatch.forEach((id) => {
          next[id] = true;
        });
        return next;
      });
      joinedBatch.forEach((id) => {
        const existing = joinedTimersRef.current.get(id);
        if (existing) window.clearTimeout(existing);
        const timerId = window.setTimeout(() => {
          joinedTimersRef.current.delete(id);
          setNewlyJoinedIds((curr) => {
            if (!curr[id]) return curr;
            const next = { ...curr };
            delete next[id];
            return next;
          });
        }, 700);
        joinedTimersRef.current.set(id, timerId);
      });
    }

    if (fxBatch.length > 0) {
      const winnerIdsAtShowdown =
        table.phase === 'showdown'
          ? new Set(table.winners.map((w) => w.playerId))
          : null;

      const filteredBatch = fxBatch.filter(({ id, fx }) => {
        if (winnerIdsAtShowdown?.has(id) && fx.kind !== 'allin') {
          return false;
        }
        return true;
      });

      if (filteredBatch.length > 0) {
        setImpactFxMap((curr) => {
          const next = { ...curr };
          filteredBatch.forEach(({ id, fx }) => {
            if (curr[id]?.kind === 'pot_win' && fx.kind !== 'allin') {
              return;
            }
            next[id] = fx;
          });
          return next;
        });
        filteredBatch.forEach(({ id, fx }) => {
          const existing = impactFxTimersRef.current.get(id);
          if (existing) window.clearTimeout(existing);
          const timerId = window.setTimeout(() => {
            impactFxTimersRef.current.delete(id);
            setImpactFxMap((curr) => {
              if (curr[id]?.id !== fx.id) return curr;
              const next = { ...curr };
              delete next[id];
              return next;
            });
          }, getImpactTtlMs(fx.kind));
          impactFxTimersRef.current.set(id, timerId);
        });
      }
    }
  }, [table.players, table.handNumber, table.phase, table.winners]);

  // Trigger celebratory Canvas Pot Win chip splash fountain above every winning player's avatar
  useEffect(() => {
    if (table.phase !== 'showdown' || table.winners.length === 0) return;
    const winKey = `${table.handNumber}:${table.winners
      .map((w) => `${w.playerId}:${w.amount}`)
      .join(',')}`;
    if (lastWinFxKeyRef.current === winKey) return;
    lastWinFxKeyRef.current = winKey;

    const winBatch: { id: string; fx: AvatarImpactEvent }[] = table.winners.map((w) => ({
      id: w.playerId,
      fx: {
        id: `${w.playerId}_win_${table.handNumber}_${Date.now()}_${Math.random()
          .toString(36)
          .slice(2, 6)}`,
        kind: 'pot_win',
        title: `+${w.amount.toLocaleString()}`,
        subtitle: w.handName ? `赢取底池 · ${w.handName}` : '赢取底池',
        amount: w.amount,
        handName: w.handName,
      },
    }));

    setImpactFxMap((curr) => {
      const next = { ...curr };
      winBatch.forEach(({ id, fx }) => {
        next[id] = fx;
      });
      return next;
    });

    winBatch.forEach(({ id, fx }) => {
      const existing = impactFxTimersRef.current.get(id);
      if (existing) window.clearTimeout(existing);
      const timerId = window.setTimeout(() => {
        impactFxTimersRef.current.delete(id);
        setImpactFxMap((curr) => {
          if (curr[id]?.id !== fx.id) return curr;
          const next = { ...curr };
          delete next[id];
          return next;
        });
      }, getImpactTtlMs('pot_win'));
      impactFxTimersRef.current.set(id, timerId);
    });
  }, [table.phase, table.handNumber, table.winners]);

  // Display synchronized nudge bubble & pulse on target seat with independent per-player timer
  useEffect(() => {
    if (!lastNudge) return;
    const targetId = lastNudge.targetPlayerId;
    const fxId = `${targetId}_${lastNudge.createdAt}`;
    setNudgeFxMap((curr) => ({
      ...curr,
      [targetId]: {
        id: fxId,
        message: lastNudge.message,
      },
    }));
    const existing = nudgeFxTimersRef.current.get(targetId);
    if (existing) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      nudgeFxTimersRef.current.delete(targetId);
      setNudgeFxMap((curr) => {
        if (curr[targetId]?.id !== fxId) return curr;
        const next = { ...curr };
        delete next[targetId];
        return next;
      });
    }, 3200);
    nudgeFxTimersRef.current.set(targetId, timer);
  }, [lastNudge]);

  useEffect(() => {
    if (chatOpen) {
      setLastSeenCount(chatMessages.length);
    }
  }, [chatOpen, chatMessages.length]);

  useEffect(() => {
    setChatNow(Date.now());
  }, [chatMessages]);

  useEffect(() => {
    const current = Date.now();
    let nextExpiry = Infinity;
    for (const msg of chatMessages) {
      const bubbleExp = msg.createdAt + CHAT_BUBBLE_TTL_MS;
      if (bubbleExp > current && bubbleExp < nextExpiry) {
        nextExpiry = bubbleExp;
      }
      const whisperExp = msg.createdAt + CHAT_WHISPER_TTL_MS;
      if (whisperExp > current && whisperExp < nextExpiry) {
        nextExpiry = whisperExp;
      }
    }
    if (!Number.isFinite(nextExpiry)) return;
    const delay = Math.max(50, nextExpiry - current + 40);
    const id = window.setTimeout(() => setChatNow(Date.now()), delay);
    return () => window.clearTimeout(id);
  }, [chatMessages, chatNow]);

  const activeBubbles = useMemo(
    () => getActiveBubbleMap(chatMessages, chatNow, CHAT_BUBBLE_TTL_MS),
    [chatMessages, chatNow]
  );

  const unreadCount = chatOpen ? 0 : Math.max(0, chatMessages.length - lastSeenCount);

  const { selfPlayer, opponents } = useMemo(() => {
    const idx = table.players.findIndex((p) => p.id === myPlayerId);
    if (idx === -1) {
      return { selfPlayer: null, opponents: table.players };
    }
    const ordered: ClientPlayerView[] = [];
    for (let i = 0; i < table.players.length; i++) {
      ordered.push(table.players[(idx + i) % table.players.length]);
    }
    return { selfPlayer: ordered[0], opponents: ordered.slice(1) };
  }, [table.players, myPlayerId]);

  const selfPersonalOuts = useMemo(() => {
    if (!selfPlayer || !selfPlayer.inHand || selfPlayer.folded) return null;
    if (table.phase !== 'flop' && table.phase !== 'turn') return null;
    return calculateHandOuts(selfPlayer.holeCards, table.communityCards);
  }, [selfPlayer, table.phase, table.communityCards]);

  const winnerMap = useMemo(() => {
    return new Map(table.winners.map((w) => [w.playerId, w]));
  }, [table.winners]);

  const highlightedCards = useMemo(() => {
    if (table.phase !== 'showdown' || table.winners.length === 0) return [];
    return table.winners.flatMap((w) => w.bestCards);
  }, [table.phase, table.winners]);

  const activeTurnPlayer = table.players.find(
    (p) => p.id === table.currentTurnPlayerId
  );

  const isHost = !table.hostId || table.hostId === myPlayerId;

  const botsCanAutoRebuy =
    table.allowRebuy !== false &&
    (!table.blindEscalation || table.blindEscalation.config.autoRebuyBots);
  const hasEnoughPlayersToStart =
    (table.phase === 'waiting' || table.phase === 'showdown') &&
    table.players.filter((p) => p.chips > 0 || (botsCanAutoRebuy && p.isBot)).length >= 2;

  const nextHandStarter = useMemo(
    () => resolveNextHandStarter(table, table.previewNextBlinds.dealerSeatIndex),
    [table]
  );

  const canStart =
    hasEnoughPlayersToStart &&
    (!nextHandStarter.starterPlayerId || nextHandStarter.starterPlayerId === myPlayerId);
  const canTogglePause = canPauseSoloBotTable(table, myPlayerId);

  const openAnalytics = () => {
    if (!analyticsOpen && canTogglePause && !table.isPaused) {
      analyticsAutoPausedRef.current = true;
      setAnalyticsAutoPaused(true);
      onTogglePause(true);
    } else if (!analyticsOpen) {
      analyticsAutoPausedRef.current = false;
      setAnalyticsAutoPaused(false);
    }
    setAnalyticsOpen(true);
  };

  const closeAnalytics = () => {
    setAnalyticsOpen(false);
    if (analyticsAutoPausedRef.current) {
      analyticsAutoPausedRef.current = false;
      setAnalyticsAutoPaused(false);
      if (canTogglePause && table.isPaused) {
        onTogglePause(false);
      }
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextInputTarget = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );
      const isInteractiveTarget = Boolean(
        target &&
          target.closest('button, a, [role="button"], [role="menuitem"], summary')
      );
      const resolved = resolveTableHotkeyAction(
        {
          key: e.key,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          repeat: e.repeat,
          isTextInputTarget,
          isInteractiveTarget,
        },
        {
          modalBlocked:
            externalModalOpen ||
            blindModalOpen ||
            handoffModalOpen ||
            squidSettlementOpen ||
            botRosterModalOpen ||
            handReviewOpen ||
            leavePromptOpen ||
            inspectedPlayerId !== null,
          chatOpen,
          canStartHand: canStart,
          isReconnecting,
          hasActiveTurnActions: Boolean(table.myAvailableActions),
          canTogglePause,
          isPaused: table.isPaused,
        }
      );

      if (resolved === 'toggle_chat') {
        e.preventDefault();
        setChatOpen((prev) => !prev);
      } else if (resolved === 'toggle_pause') {
        e.preventDefault();
        analyticsAutoPausedRef.current = false;
        setAnalyticsAutoPaused(false);
        onTogglePause(!table.isPaused);
      } else if (resolved === 'start_next_hand') {
        e.preventDefault();
        onStartHand();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    externalModalOpen,
    blindModalOpen,
    handoffModalOpen,
    squidSettlementOpen,
    botRosterModalOpen,
    handReviewOpen,
    leavePromptOpen,
    inspectedPlayerId,
    chatOpen,
    canStart,
    isReconnecting,
    table.myAvailableActions,
    canTogglePause,
    table.isPaused,
    onTogglePause,
    onStartHand,
  ]);

  const canAddBot =
    isHost &&
    (table.phase === 'waiting' || table.phase === 'showdown') &&
    table.players.length < 22;

  const allowRebuy = table.allowRebuy !== false;
  const allowCustomRebuy = allowRebuy && table.allowCustomRebuy !== false;

  const isSelfIdleForRebuy =
    Boolean(selfPlayer) &&
    (table.phase === 'waiting' ||
      table.phase === 'showdown' ||
      !selfPlayer!.inHand ||
      selfPlayer!.folded);

  const isSelfBusted =
    Boolean(selfPlayer) && selfPlayer!.chips < table.bigBlind && isSelfIdleForRebuy;

  const effectiveRebuyTarget = getEffectiveRebuyTargetChips(table);
  const canTopUp =
    allowRebuy &&
    Boolean(selfPlayer) &&
    selfPlayer!.chips < effectiveRebuyTarget &&
    isSelfIdleForRebuy;

  const canCustomRebuy =
    allowCustomRebuy && Boolean(selfPlayer) && isSelfIdleForRebuy;

  const customRebuyMin = Math.max(1, table.bigBlind);
  const customRebuyMax = getMaxRebuyChips(effectiveRebuyTarget);
  const customRebuyPresets = useMemo(() => {
    const base = effectiveRebuyTarget;
    const raw = [
      Math.max(table.bigBlind * 10, Math.round(base * 0.5)),
      base,
      Math.min(customRebuyMax, base * 2),
      customRebuyMax,
    ];
    return Array.from(
      new Set(raw.filter((v) => v >= customRebuyMin && v <= customRebuyMax))
    ).sort((a, b) => a - b);
  }, [effectiveRebuyTarget, table.bigBlind, customRebuyMin, customRebuyMax]);

  const parsedCustomRebuyAdd = Math.floor(Number(customRebuyInput));
  const isCustomRebuyValidPreview =
    Number.isFinite(parsedCustomRebuyAdd) &&
    parsedCustomRebuyAdd >= customRebuyMin &&
    parsedCustomRebuyAdd <= customRebuyMax;
  const selfCurrentChips = selfPlayer?.chips ?? 0;

  const handleOpenCustomRebuy = () => {
    setCustomRebuyError(null);
    const defaultAdd = Math.max(
      customRebuyMin,
      Math.min(customRebuyMax, effectiveRebuyTarget)
    );
    setCustomRebuyInput(String(defaultAdd));
    setCustomRebuyOpen((prev) => !prev);
  };

  const handleSubmitCustomRebuy = (e: React.FormEvent) => {
    e.preventDefault();
    if (isReconnecting || !allowCustomRebuy) return;
    const parsed = Math.floor(Number(customRebuyInput));
    if (!Number.isFinite(parsed) || parsed < customRebuyMin || parsed > customRebuyMax) {
      setCustomRebuyError(
        `单次补码金额需在 ${customRebuyMin.toLocaleString()} 至 ${customRebuyMax.toLocaleString()}（初始筹码的 5 倍）之间`
      );
      return;
    }
    setCustomRebuyError(null);
    setCustomRebuyOpen(false);
    onRebuy(parsed);
  };

  const canRemoveBots =
    isHost &&
    !table.isPaused &&
    !isReconnecting &&
    (table.phase === 'waiting' || table.phase === 'showdown');
  const completedHeroHands = useMemo(
    () =>
      table.analytics.handHistory.filter((h) => h.players.some((p) => p.id === myPlayerId)).length,
    [table.analytics.handHistory, myPlayerId]
  );
  const myMatchStats = table.analytics.playerStats[myPlayerId] ?? null;
  const hasCompletedHands = completedHeroHands > 0;
  const isCurrentHandBookmarked =
    table.handNumber > 0 && bookmarkedHands.includes(table.handNumber);

  const handleToggleBookmarkHand = (handNumber: number) => {
    if (!Number.isFinite(handNumber) || handNumber <= 0) return;
    setBookmarkedHands((prev) =>
      prev.includes(handNumber)
        ? prev.filter((n) => n !== handNumber)
        : [...prev, handNumber]
    );
  };

  const handleRequestLeave = () => {
    setLeavePromptOpen(true);
  };

  const compactOpponents = opponents.length >= 4;
  const usePreviewBlinds = table.phase === 'waiting';
  const displayDealerSeat = usePreviewBlinds
    ? table.previewNextBlinds.dealerSeatIndex
    : table.dealerSeatIndex;
  const displaySbSeat = usePreviewBlinds
    ? table.previewNextBlinds.smallBlindSeatIndex
    : table.smallBlindSeatIndex;
  const displayBbSeat = usePreviewBlinds
    ? table.previewNextBlinds.bigBlindSeatIndex
    : table.bigBlindSeatIndex;

  const seatPositionMap = useMemo(
    () =>
      resolveSeatPositions({
        players: table.players,
        dealerSeatIndex: displayDealerSeat,
        smallBlindSeatIndex: displaySbSeat,
        bigBlindSeatIndex: displayBbSeat,
      }),
    [table.players, displayDealerSeat, displaySbSeat, displayBbSeat]
  );

  const nextHandSeconds =
    table.phase === 'showdown' && table.autoNextHandEnabled
      ? table.isPaused
        ? table.pausedNextHandRemainingMs !== null
          ? Math.max(0, Math.ceil(table.pausedNextHandRemainingMs / 1000))
          : null
        : table.nextHandAt
          ? Math.max(0, Math.ceil((table.nextHandAt - now) / 1000))
          : null
      : null;

  const handleCopyInvite = async () => {
    const basePath = window.location.pathname || '/';
    const url = `${window.location.origin}${basePath}?room=${encodeURIComponent(table.roomId)}`;
    let ok = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(url);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.setAttribute('readonly', 'true');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.pointerEvents = 'none';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, url.length);
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      window.prompt(`复制邀请链接发送给好友（房号 ${table.roomId}）：`, url);
    }
  };

  const getSecondsLeft = (playerId: string): number | null => {
    if (table.currentTurnPlayerId !== playerId) return null;
    if (table.isPaused) {
      if (table.pausedTurnRemainingMs === null) return null;
      return Math.max(0, Math.ceil(table.pausedTurnRemainingMs / 1000));
    }
    if (!table.turnDeadline) return null;
    return Math.max(0, Math.ceil((table.turnDeadline - now) / 1000));
  };

  const statusText = useMemo(() => {
    if (table.isPaused) {
      return '牌局已暂停 · 全局读秒与行动已冻结';
    }
    if (table.allInRunout) {
      return '全员全下 · 正在自动逐街翻牌决胜…';
    }
    if (table.phase === 'waiting') {
      return table.players.length < 2
        ? '当前需 2 人以上即可开局，可复制邀请或添加陪练'
        : `牌桌已就绪（${table.players.length} 人），点击「开始发牌」`;
    }
    if (table.phase === 'showdown') {
      if (table.winners.length > 0) {
        const names = table.winners.map((w) => `${w.playerName} (+${w.amount})`).join('、');
        return `本局结束：${names}`;
      }
      return '本局结算完成';
    }
    if (activeTurnPlayer) {
      return `等待 ${activeTurnPlayer.name} 行动…`;
    }
    return '发牌中…';
  }, [table.isPaused, table.allInRunout, table.phase, table.players.length, table.winners, activeTurnPlayer]);

  return (
    <div className="pointer-events-none relative z-10 flex min-h-dvh flex-col justify-between text-[#F3F1EC]">
      {/* Slim Perimeter Top Bar (clean unboxed luxury nav, zero duplicate chat/emoji buttons) */}
      <header className="pointer-events-auto relative z-30 flex items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0A0C0E]/82 backdrop-blur-md px-2 py-1.5 sm:gap-4 sm:px-6 sm:py-2 overflow-x-auto">
        <div className="flex items-center gap-1 sm:gap-3 shrink-0">
          <button
            type="button"
            data-testid="leave-table-btn"
            onClick={handleRequestLeave}
            aria-label="退出房间"
            className="touch-manipulation flex h-8 items-center gap-1 px-0.5 sm:px-1.5 text-xs text-[#9BA6A1] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">离桌</span>
          </button>

          <span aria-hidden="true" className="h-3.5 w-px bg-white/[0.09] hidden sm:inline-block" />

          <div className="flex items-center gap-1 sm:gap-2.5 text-[11px] sm:text-xs shrink-0">
            <span className="font-mono-num font-semibold tracking-wider text-[#E5C989] whitespace-nowrap shrink-0">
              {table.roomId}
            </span>
            <span aria-hidden="true" className="text-white/15 hidden sm:inline">·</span>
            <button
              type="button"
              data-testid="open-blind-settings-btn"
              onClick={() => {
                setBlindModalTab('blinds');
                setBlindModalOpen(true);
              }}
              title="查看或调整牌桌盲注与设置"
              className="touch-manipulation inline-flex items-center gap-1 font-mono-num text-[11px] sm:text-xs text-[#CBD3CF] hover:text-[#F0DFB3] transition-colors whitespace-nowrap shrink-0"
            >
              <span className="hidden sm:inline text-[#7D8883]">盲注</span>
              <span>
                {table.smallBlind}/{table.bigBlind}
                {table.anteMode && table.anteMode !== 'none' && (table.ante ?? 0) > 0 && (
                  <span className="hidden sm:inline">
                    {` (${table.anteMode === 'bb_ante' ? 'BBA' : 'A'}${table.ante})`}
                  </span>
                )}
              </span>
              {table.pendingBlinds && (
                <span className="hidden sm:inline text-[10px] text-[#8CC9AA]">
                  → {table.pendingBlinds.smallBlind}/{table.pendingBlinds.bigBlind}
                </span>
              )}
              {table.blindEscalation && table.blindEscalation.config.mode !== 'off' && (() => {
                const esc = table.blindEscalation;
                const levelNum = esc.currentLevelIndex + 1;
                const isMax = esc.currentLevelIndex >= esc.config.levels.length - 1;
                let suffix = isMax ? 'MAX' : '';
                if (!isMax && esc.config.mode === 'hands') {
                  const left = Math.max(0, esc.config.intervalHands - esc.handsAtCurrentLevel);
                  suffix = left === 0 ? '下局升盲' : `剩${left}手`;
                } else if (!isMax && esc.config.mode === 'time') {
                  const maxMs = esc.config.intervalSec * 1000;
                  const refNow = Math.max(now, esc.levelStartedAt ?? 0);
                  const rawRemMs = table.isPaused
                    ? (esc.pausedRemainingMs ??
                        (esc.nextLevelAt ? Math.max(0, esc.nextLevelAt - refNow) : maxMs))
                    : esc.nextLevelAt
                      ? Math.max(0, esc.nextLevelAt - refNow)
                      : maxMs;
                  const remMs = Math.max(0, Math.min(maxMs, rawRemMs));
                  if (esc.nextLevelAt !== null && remMs <= 0) {
                    suffix = '下局升盲';
                  } else {
                    const totalSec = Math.ceil(remMs / 1000);
                    const mm = Math.floor(totalSec / 60);
                    const ss = String(totalSec % 60).padStart(2, '0');
                    suffix = `${mm}:${ss}`;
                  }
                }
                return (
                  <span
                    data-testid="blind-escalation-badge"
                    className="hidden sm:inline-flex ml-0.5 rounded border border-[#34D399]/35 bg-[#34D399]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#8CE7C1]"
                  >
                    Lv.{levelNum}
                    {suffix ? ` · ${suffix}` : ''}
                  </span>
                );
              })()}
            </button>
            <span aria-hidden="true" className="text-white/15 hidden sm:inline">·</span>
            <span
              data-testid="table-turn-timer-label"
              className={`font-mono-num text-[11px] sm:text-xs whitespace-nowrap hidden sm:inline ${
                table.turnTimeoutSec === 0 ? 'text-[#8CC9AA]' : 'text-[#7D8883]'
              }`}
            >
              {table.turnTimeoutSec === 0 ? '不限时' : `${table.turnTimeoutSec}s`}
            </span>
            {!allowRebuy && (
              <>
                <span aria-hidden="true" className="text-white/15 hidden sm:inline">·</span>
                <span
                  data-testid="table-no-rebuy-badge"
                  title="本牌桌已禁止玩家补充筹码（淘汰制）"
                  className="hidden sm:inline rounded border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#FBBF24] whitespace-nowrap"
                >
                  禁补码
                </span>
              </>
            )}
            {table.handNumber > 0 && (
              <>
                <span aria-hidden="true" className="text-white/15 hidden md:inline">·</span>
                <span className="font-mono-num text-xs text-[#7D8883] whitespace-nowrap hidden md:inline">
                  第 {table.handNumber} 局
                </span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={handleCopyInvite}
            aria-label="复制邀请链接"
            className="touch-manipulation flex h-7 items-center gap-1 px-1 sm:px-1.5 text-xs text-[#939E99] hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#34D399]" aria-hidden="true" />
                <span className="text-[#34D399] hidden sm:inline">已复制</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">邀请</span>
              </>
            )}
          </button>
        </div>

        <div className="hidden xl:block font-display text-xs tracking-[0.2em] text-[#7D8782]/80 uppercase select-none">
          VELVET HOLD&apos;EM
        </div>

        {/* Clean Unboxed Right Controls */}
        <nav aria-label="牌桌工具" className="flex items-center gap-0.5 sm:gap-3 shrink-0">
          {isDesktop && (
            <button
              type="button"
              data-testid="camera-toggle-btn"
              onClick={onToggleCameraPreset}
              aria-label={cameraPreset === 'classic' ? '切换俯瞰视角' : '切换经典视角'}
              className="touch-manipulation h-8 px-2 text-xs text-[#B5C0BA] hover:text-white transition-colors whitespace-nowrap"
            >
              {cameraPreset === 'classic' ? '俯瞰视角' : '经典视角'}
            </button>
          )}

          {hasCompletedHands && (
            <button
              type="button"
              data-testid="open-hand-review-btn"
              disabled={isReconnecting}
              onClick={() => {
                setHandReviewMode('browse');
                setHandReviewOpen(true);
              }}
              aria-label="打开本场复盘"
              className="touch-manipulation h-8 px-1 sm:px-2 text-[11px] sm:text-xs text-[#E4CB96] hover:text-[#F5E4B8] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              复盘
              <span className="ml-0.5 sm:ml-1 font-mono-num text-[10.5px] sm:text-[11px] text-[#9A9388]">
                {completedHeroHands}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (!analyticsOpen) {
                openAnalytics();
              } else {
                closeAnalytics();
              }
            }}
            aria-label={analyticsOpen ? '收起牌局数据' : '打开牌局数据与局内排行'}
            aria-expanded={analyticsOpen}
            data-testid="toggle-analytics-btn"
            className={`touch-manipulation h-8 px-1 sm:px-2 text-[11px] sm:text-xs transition-colors whitespace-nowrap ${
              analyticsOpen
                ? 'text-[#F0DFB3] font-medium'
                : 'text-[#B5C0BA] hover:text-white'
            }`}
          >
            数据
          </button>

          {selfPlayer && onCreateHandoff && onSaveSeatPin && (
            <button
              type="button"
              data-testid="open-device-handoff-btn"
              onClick={() => setHandoffModalOpen(true)}
              aria-label="换设备无缝续玩"
              title="扫码或使用口令将本座位无缝转至手机等其他设备"
              className="touch-manipulation flex h-8 items-center gap-1 px-1.5 sm:px-2 text-xs text-[#E4CB96] hover:text-[#FCE29F] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Smartphone className="h-3.5 w-3.5 text-[#D4A853]" aria-hidden="true" />
              <span className="hidden sm:inline">换设备</span>
            </button>
          )}

          <button
            type="button"
            data-testid="open-table-settings-btn"
            onClick={() => {
              setBlindModalTab('blinds');
              setBlindModalOpen(true);
            }}
            aria-label="打开牌桌设置"
            className="touch-manipulation flex h-8 items-center gap-1 px-1.5 sm:px-2 text-xs text-[#B5C0BA] hover:text-[#F0DFB3] transition-colors whitespace-nowrap"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#C8A153]" aria-hidden="true" />
            <span className="hidden sm:inline">设置</span>
          </button>

          {versionLabel && onOpenVersionModal && (
            <button
              type="button"
              data-testid="table-version-btn"
              onClick={onOpenVersionModal}
              title={hasUpdateAvailable ? '发现新版本，点击查看与手动更新' : `当前版本 ${versionLabel}`}
              aria-label={hasUpdateAvailable ? '发现新版本，点击查看更新' : '查看版本与更新'}
              className={`touch-manipulation relative ${
                hasUpdateAvailable ? 'inline-flex' : 'hidden md:inline-flex'
              } h-7 items-center gap-1 rounded-full border px-2 font-mono-num text-[10.5px] transition-colors whitespace-nowrap cursor-pointer ${
                hasUpdateAvailable
                  ? 'border-[#D4A853]/70 bg-[#D4A853]/16 text-[#FCE29F] hover:bg-[#D4A853]/25'
                  : 'border-white/[0.1] bg-white/[0.03] text-[#8E9893] hover:border-white/[0.2] hover:text-[#E5E2D9]'
              }`}
            >
              <span>{versionLabel}</span>
              {hasUpdateAvailable && (
                <span
                  data-testid="table-update-dot"
                  className="h-1.5 w-1.5 rounded-full bg-[#F59E0B] animate-pulse"
                  aria-hidden="true"
                />
              )}
            </button>
          )}

          <button
            type="button"
            data-testid="toggle-bgm-btn"
            onClick={onToggleBgm}
            aria-pressed={bgmEnabled && !muted}
            aria-label={bgmEnabled && !muted ? '关闭爵士背景乐' : '开启爵士背景乐'}
            title={bgmEnabled && !muted ? '关闭爵士背景乐' : '开启爵士背景乐'}
            className={`touch-manipulation relative hidden sm:flex h-8 w-8 items-center justify-center rounded-full transition-colors cursor-pointer ${
              bgmEnabled && !muted
                ? 'text-[#E8CF96] hover:bg-white/[0.06] hover:text-[#F6E2B3]'
                : 'text-[#6F7A75] hover:bg-white/[0.06] hover:text-[#B5C0BA]'
            }`}
          >
            <Music className="h-3.5 w-3.5" aria-hidden="true" />
            {(!bgmEnabled || muted) && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute h-[1.5px] w-4 rotate-45 rounded-full bg-current opacity-85"
              />
            )}
          </button>

          <button
            type="button"
            data-testid="toggle-mute-btn"
            onClick={onToggleMute}
            aria-pressed={!muted}
            aria-label={muted ? '开启声音' : '静音'}
            title={muted ? '开启声音' : '静音'}
            className="touch-manipulation flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-full text-[#A7B2AC] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
        </nav>
      </header>

      {/* Main Spatial Overlay */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-between px-2.5 py-1.5 sm:px-6 sm:py-3">
        {/* Top Perimeter: Whisper-Quiet Table Strip + Opponents (spaced clearly so bubbles never overlap pot bar) */}
        <div className="flex flex-col items-start sm:items-center gap-2 sm:gap-5 w-full">
          {(() => {
            const overview = getHandOverviewStats(table);
            return (
              <section
                data-testid="hand-overview-panel"
                aria-label="本局状态"
                className="pointer-events-auto relative z-30 inline-flex max-w-[calc(100%-48px)] sm:max-w-full flex-wrap items-center justify-start sm:justify-center gap-x-1.5 gap-y-0.5 sm:gap-4 rounded-2xl sm:rounded-full border border-white/[0.08] bg-[#0A0C0E]/82 backdrop-blur-md px-2 sm:px-4 py-1 text-[10.5px] sm:text-xs shadow-[0_6px_20px_rgba(0,0,0,0.45)]"
              >
                {overview.isActiveHand && overview.currentStreetBets > 0 ? (
                  <div className="flex items-baseline gap-2 sm:gap-2.5">
                    <div className="flex items-baseline gap-1">
                      <span className="text-[11px] text-[#7E8984]">上街底池</span>
                      <span
                        data-testid="previous-street-pot"
                        className="font-mono-num text-xs sm:text-sm font-semibold text-[#C8D3CD]"
                      >
                        {overview.previousStreetPot.toLocaleString()}
                      </span>
                    </div>
                    <span aria-hidden="true" className="text-white/15">·</span>
                    <div className="flex items-baseline gap-1">
                      <span className="text-[11px] text-[#85908B]">总底池</span>
                      <span
                        data-testid="pot-amount"
                        className="font-mono-num text-sm font-bold text-[#ECCF8E]"
                      >
                        {overview.pot.toLocaleString()}
                      </span>
                    </div>
                    <span
                      data-testid="current-street-bets"
                      className="hidden sm:inline font-mono-num text-[11px] text-[#8CC9AA]"
                    >
                      (本街 +{overview.currentStreetBets.toLocaleString()})
                    </span>
                  </div>
                ) : (
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-[11px] text-[#85908B]">底池</span>
                    <span
                      data-testid="pot-amount"
                      className="font-mono-num text-sm font-bold text-[#ECCF8E]"
                    >
                      {overview.pot.toLocaleString()}
                    </span>
                  </div>
                )}

                <span aria-hidden="true" className="h-3 w-px bg-white/[0.1]" />

                <div
                  data-testid="current-phase-label"
                  className="text-xs font-medium text-[#E5E2D9] whitespace-nowrap"
                >
                  {table.allInRunout ? '全下翻牌' : overview.phaseLabel}
                </div>

                <span aria-hidden="true" className="h-3 w-px bg-white/[0.1]" />

                <div
                  data-testid="remaining-players"
                  className="font-mono-num text-xs text-[#A5AFA9] whitespace-nowrap"
                >
                  {overview.remainingPlayers < overview.totalPlayers
                    ? `${overview.remainingPlayers}/${overview.totalPlayers} 人`
                    : `${overview.remainingPlayers} 人`}
                </div>

                {table.handNumber > 0 && (
                  <>
                    <span aria-hidden="true" className="h-3 w-px bg-white/[0.1]" />
                    <button
                      type="button"
                      data-testid="bookmark-hand-btn"
                      aria-pressed={isCurrentHandBookmarked}
                      title={
                        isCurrentHandBookmarked
                          ? '取消标记本手（整场复盘时优先展示）'
                          : '标记本手，打完后置顶复盘'
                      }
                      onClick={() => handleToggleBookmarkHand(table.handNumber)}
                      className={`touch-manipulation inline-flex items-center gap-1 text-[11px] transition-colors whitespace-nowrap cursor-pointer ${
                        isCurrentHandBookmarked
                          ? 'font-medium text-[#E4CB96]'
                          : 'text-[#8C9590] hover:text-[#EFECE4]'
                      }`}
                    >
                      <Bookmark
                        className={`h-3 w-3 ${
                          isCurrentHandBookmarked ? 'fill-[#C9A25B] text-[#C9A25B]' : ''
                        }`}
                        aria-hidden="true"
                      />
                      <span>{isCurrentHandBookmarked ? '已标记' : '标记本手'}</span>
                    </button>
                  </>
                )}
              </section>
            );
          })()}

          {/* Squid Game Top Status Strip (round, remaining squids, tier rules, report button) */}
          {(() => {
            const sg = table.squidGame;
            const visible = Boolean(
              sg &&
                (sg.config.enabled ||
                  sg.roundActive ||
                  sg.pendingConfig?.enabled ||
                  sg.lastSettlement)
            );
            if (!visible || !sg) return null;

            const isRoundActive = sg.roundActive;
            const displayConfig = isRoundActive
              ? sg.config
              : (sg.pendingConfig ?? sg.config);
            const isDisplayEnabled = isRoundActive || displayConfig.enabled;
            const unitVal = isRoundActive
              ? sg.unitChipValue
              : computeSquidUnitChipValue(displayConfig, table.bigBlind);
            const modeText =
              displayConfig.mode === 'classic_n_minus_1'
                ? '经典 N-1'
                : displayConfig.extraSquidsK === 4
                  ? '16倍 N+4'
                  : '经典无限 N+3';
            const nextHandStake = isRoundActive ? getNextHandSquidStake(sg) : 0;
            const showFirstPotDouble =
              isRoundActive &&
              displayConfig.mode === 'multi_n_plus_k' &&
              sg.squidsDealt === 0;
            const showLastPotDouble =
              isRoundActive &&
              displayConfig.mode === 'multi_n_plus_k' &&
              displayConfig.extraSquidsK === 4 &&
              sg.squidsDealt > 0 &&
              sg.remainingSquids === 2;
            const urgent = isRoundActive && sg.remainingSquids <= 2;
            const showLastAward =
              isRoundActive &&
              sg.lastAward &&
              sg.lastAward.handNumber === table.handNumber &&
              table.phase === 'showdown';
            const tierSummary =
              isDisplayEnabled &&
              displayConfig.mode === 'multi_n_plus_k' &&
              displayConfig.tiers.length > 0
                ? displayConfig.tiers.map((t) => `${t.minSquids}→${t.multiplier}x`).join(' ')
                : null;

            return (
              <section
                data-testid="squid-game-hud-bar"
                aria-label="鱿鱼游戏状态栏"
                className={`pointer-events-auto relative z-30 inline-flex max-w-full flex-wrap items-center justify-center gap-x-2 sm:gap-x-2.5 gap-y-1 rounded-2xl sm:rounded-full border px-2.5 sm:px-4 py-1 text-[10.5px] sm:text-xs backdrop-blur-md shadow-[0_6px_18px_rgba(0,0,0,0.45)] ${
                  urgent
                    ? 'border-[#F87171]/55 bg-[#1B0D11]/90 text-[#FDE2E2]'
                    : 'border-[#F472B6]/35 bg-[#140D13]/86 text-[#F6E9F0]'
                }`}
              >
                <button
                  type="button"
                  data-testid="open-squid-settings-shortcut"
                  onClick={() => {
                    setBlindModalTab('squid');
                    setBlindModalOpen(true);
                  }}
                  title="查看或配置鱿鱼游戏规则"
                  className="touch-manipulation inline-flex items-center gap-1.5 font-semibold text-[#FBCFE8] hover:text-white transition-colors cursor-pointer"
                >
                  <span aria-hidden="true">🦑</span>
                  <span>
                    {isRoundActive
                      ? `第 ${sg.roundNumber} 轮`
                      : isDisplayEnabled
                        ? '鱿鱼待开轮'
                        : '鱿鱼已关闭'}
                  </span>
                  {isDisplayEnabled && (
                    <span className="rounded border border-[#F472B6]/35 bg-[#F472B6]/12 px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-[#FBCFE8]">
                      {modeText}
                    </span>
                  )}
                </button>

                {isRoundActive && (
                  <>
                    <span aria-hidden="true" className="h-3 w-px bg-white/[0.12]" />
                    <span
                      data-testid="squid-remaining-counter"
                      className={`font-mono-num font-bold whitespace-nowrap ${
                        urgent ? 'text-[#FCA5A5]' : 'text-[#F5E4B8]'
                      }`}
                    >
                      剩余 {sg.remainingSquids}/{sg.totalSquids} 条
                    </span>
                    {(sg.carryoverSquids > 0 || showFirstPotDouble || showLastPotDouble) && (
                      <>
                        <span aria-hidden="true" className="h-3 w-px bg-white/[0.12]" />
                        <span
                          data-testid="squid-carryover-badge"
                          title={
                            showFirstPotDouble
                              ? '本轮首局赢下主池直接获得 2 条鱿鱼（若之前平分顺延则叠加）'
                              : showLastPotDouble
                                ? '本轮尾局剩余 2 条鱿鱼，赢下主池直接获得全部 2 条'
                                : '上一手平分/分池未发鱿鱼，已滚存累积至本手'
                          }
                          className="rounded border border-[#F59E0B]/60 bg-[#F59E0B]/18 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-[#FDE68A] whitespace-nowrap"
                        >
                          {showFirstPotDouble
                            ? `🔥 首局 ${nextHandStake} 条`
                            : showLastPotDouble
                              ? `🔥 尾局 ${nextHandStake} 条`
                              : `🔥 本手 ${nextHandStake} 条`}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true" className="h-3 w-px bg-white/[0.12] hidden sm:inline-block" />
                    <span className="hidden sm:inline font-mono-num text-[11px] text-[#C8D0CC] whitespace-nowrap">
                      单条 {unitVal.toLocaleString()}
                    </span>
                  </>
                )}

                {!isRoundActive && isDisplayEnabled && (
                  <>
                    <span aria-hidden="true" className="h-3 w-px bg-white/[0.12]" />
                    <span className="font-mono-num text-[11px] text-[#CBD3CF] whitespace-nowrap">
                      下局开轮 · 单条 {unitVal.toLocaleString()}
                    </span>
                  </>
                )}

                {tierSummary && (
                  <>
                    <span aria-hidden="true" className="h-3 w-px bg-white/[0.12] hidden md:inline-block" />
                    <span className="hidden md:inline font-mono-num text-[10.5px] text-[#E8CF96]/90 whitespace-nowrap">
                      翻倍 {tierSummary}
                    </span>
                  </>
                )}

                {showLastAward && sg.lastAward && (
                  <>
                    <span aria-hidden="true" className="hidden sm:inline-block h-3 w-px bg-white/[0.12]" />
                    <span
                      data-testid="squid-last-award-pill"
                      className={`hidden sm:inline font-medium whitespace-nowrap ${
                        sg.lastAward.awarded ? 'text-[#8CC9AA]' : 'text-[#FBBF24]'
                      }`}
                    >
                      {sg.lastAward.awarded
                        ? `+${sg.lastAward.awardedCount ?? 1}🦑 ${sg.lastAward.awardedPlayerName}${
                            sg.lastAward.firstPotDouble
                              ? ' (首局×2)'
                              : sg.lastAward.lastPotDouble
                                ? ' (尾局×2)'
                                : ''
                          }${
                            sg.lastAward.tierUnlocked
                              ? ` (${sg.lastAward.tierMultiplier}x!)`
                              : ''
                          }${sg.lastAward.forcedReveal ? ' · 亮牌' : ''}`
                        : sg.lastAward.reason === 'split_pot'
                          ? (sg.lastAward.carryoverAfter ?? 0) > 0
                            ? `平分滚存 · 下手 ${nextHandStake} 条`
                            : '平分底池未发鱿鱼'
                          : sg.lastAward.reason === 'already_safe'
                            ? `${sg.lastAward.awardedPlayerName} 已安全未发`
                            : '本手未发鱿鱼'}
                    </span>
                  </>
                )}

                {sg.pendingConfig && (
                  <>
                    <span aria-hidden="true" className="h-3 w-px bg-white/[0.12]" />
                    <span
                      data-testid="squid-pending-badge"
                      className="rounded border border-[#D4A853]/45 bg-[#D4A853]/12 px-1.5 py-0.5 text-[10px] font-medium text-[#F5E4B8] whitespace-nowrap"
                    >
                      {sg.pendingConfig.enabled ? '下轮改规则' : '下轮关闭'}
                    </span>
                  </>
                )}

                {sg.lastSettlement && (
                  <>
                    <span aria-hidden="true" className="h-3 w-px bg-white/[0.12]" />
                    <button
                      type="button"
                      data-testid="open-squid-settlement-btn"
                      onClick={() => setSquidSettlementOpen(true)}
                      className="touch-manipulation rounded border border-[#D4A853]/50 bg-[#D4A853]/14 px-2 py-0.5 text-[10.5px] font-semibold text-[#F5E4B8] hover:bg-[#D4A853]/25 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      第 {sg.lastSettlement.roundNumber} 轮战报
                    </button>
                  </>
                )}
              </section>
            );
          })()}

          {/* Bonus Games Top Status Strip (27/68 bounties & bomb/straight-flush/royal awards) */}
          {(() => {
            const bg = table.bonusGames;
            if (!bg) return null;
            const active = isAnyBonusGameActive(bg.config);
            const showAwards =
              bg.lastAwards.length > 0 && table.phase === 'showdown';
            if (!active && !bg.pendingConfig && !showAwards) {
              return null;
            }

            return (
              <section
                data-testid="bonus-games-hud-bar"
                aria-label="27/68 赏金状态"
                className="pointer-events-auto relative z-30 inline-flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-2xl sm:rounded-full border border-[#D4A853]/35 bg-[#12100B]/86 px-2.5 sm:px-3.5 py-1 text-[10.5px] sm:text-xs text-[#F0DFB3] backdrop-blur-md shadow-[0_6px_18px_rgba(0,0,0,0.45)]"
              >
                <button
                  type="button"
                  data-testid="open-bonus-settings-shortcut"
                  onClick={() => {
                    setBlindModalTab('bonus');
                    setBlindModalOpen(true);
                  }}
                  title="查看或配置 27/68 赏金"
                  className="touch-manipulation inline-flex items-center gap-1.5 font-semibold hover:text-white transition-colors cursor-pointer"
                >
                  <span>
                    {[
                      bg.config.enable27 && '27赏金',
                      bg.config.enable68 && '68赏金',
                    ]
                      .filter(Boolean)
                      .join(' · ') || '27/68 赏金'}
                  </span>
                </button>

                {showAwards &&
                  bg.lastAwards.map((aw) => (
                    <span
                      key={aw.id}
                      data-testid={`bonus-award-pill-${aw.kind}`}
                      className="rounded border border-[#8CC9AA]/50 bg-[#0D2118]/90 px-1.5 py-0.5 font-medium text-[#A7F3D0] whitespace-nowrap"
                    >
                      🎯 {aw.winnerName} · {aw.label} +{aw.totalPaid.toLocaleString()}
                      {aw.forcedReveal ? ' · 亮牌' : ''}
                    </span>
                  ))}

                {bg.pendingConfig && (
                  <>
                    <span aria-hidden="true" className="h-3 w-px bg-white/[0.12]" />
                    <span className="rounded border border-[#D4A853]/45 bg-[#D4A853]/12 px-1.5 py-0.5 text-[10px] font-medium text-[#F5E4B8] whitespace-nowrap">
                      {isAnyBonusGameActive(bg.pendingConfig) ? '下局改规则' : '下局关闭'}
                    </span>
                  </>
                )}
              </section>
            );
          })()}

          {/* Prominent Showdown Rule Reveal & Chip Deduction Alert Banner */}
          {(() => {
            if (table.phase !== 'showdown' || dismissedRuleAlertHand === table.handNumber) {
              return null;
            }
            const bonusAwards = table.bonusGames?.lastAwards ?? [];
            const sg = table.squidGame;
            const squidAward =
              sg?.lastAward &&
              sg.lastAward.handNumber === table.handNumber &&
              (sg.lastAward.awarded || sg.lastAward.forcedReveal)
                ? sg.lastAward
                : null;
            const squidSettlement =
              sg?.lastSettlement &&
              sg.lastSettlement.settledAtHandNumber === table.handNumber &&
              !sg.lastSettlement.allSafe
                ? sg.lastSettlement
                : null;

            if (bonusAwards.length === 0 && !squidAward && !squidSettlement) {
              return null;
            }

            const hasDeduction = bonusAwards.length > 0 || Boolean(squidSettlement);
            const mySettlementRow = squidSettlement?.players.find(
              (pl) => pl.playerId === myPlayerId
            );

            return (
              <div
                role="alert"
                data-testid="rule-deduction-alert"
                className={`pointer-events-auto relative z-40 mt-1 w-full max-w-lg rounded-xl border px-3.5 py-2.5 backdrop-blur-md shadow-[0_14px_34px_rgba(0,0,0,0.62)] ${
                  hasDeduction
                    ? 'border-[#F59E0B]/70 bg-[#1B1207]/94 text-[#FEF3C7]'
                    : 'border-[#F472B6]/55 bg-[#190D16]/92 text-[#FCE7F3]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1.5 text-xs">
                    {bonusAwards.map((aw) => {
                      const myTransfer = aw.transfers.find(
                        (t) => t.fromPlayerId === myPlayerId
                      );
                      const iWon = aw.winnerId === myPlayerId;
                      return (
                        <div
                          key={aw.id}
                          data-testid={`rule-deduction-item-${aw.kind}`}
                          className="space-y-0.5"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                            <span>🎯</span>
                            <span className="text-[#FDE68A]">
                              {aw.winnerName} 达成【{aw.label}】
                            </span>
                            <span className="rounded border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#FDE68A]">
                              已展示手牌
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                            {iWon ? (
                              <span className="font-bold text-[#6EE7B7]">
                                你共获赔 +{aw.totalPaid.toLocaleString()} 筹码（向 {aw.transfers.length} 名玩家收取）
                              </span>
                            ) : myTransfer && myTransfer.paidAmount > 0 ? (
                              <span className="font-bold text-[#FCA5A5]">
                                你已被扣费 -{myTransfer.paidAmount.toLocaleString()} 筹码
                                {myTransfer.truncated ? '（短码截断）' : ''}
                              </span>
                            ) : (
                              <span className="text-[#E7DEC8]">
                                其余 {aw.transfers.length} 名参与者每人扣费 {aw.unitChipValue.toLocaleString()} 筹码
                              </span>
                            )}
                            {!iWon && (
                              <span className="font-mono-num text-[#BFA982]">
                                赢家实收 +{aw.totalPaid.toLocaleString()}
                              </span>
                            )}
                            {aw.anyTruncated && (
                              <span className="text-[10px] text-[#FDBA74]">含筹码不足截断</span>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    {squidAward && (
                      <div
                        data-testid="rule-squid-reveal-item"
                        className="flex flex-wrap items-center gap-1.5 text-[11.5px]"
                      >
                        <span aria-hidden="true">🦑</span>
                        <span className="font-semibold text-[#FBCFE8]">
                          {squidAward.awardedPlayerName}
                          {squidAward.awarded
                            ? ` 收池获 ${squidAward.awardedCount ?? 1} 条鱿鱼`
                            : ' 收池赢下底池'}
                        </span>
                        <span className="rounded border border-[#F472B6]/45 bg-[#F472B6]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#FCE7F3]">
                          已默认亮牌
                        </span>
                        {squidAward.tierUnlocked && (
                          <span className="font-bold text-[#FDE68A]">
                            全量 {squidAward.tierMultiplier}x 翻倍！
                          </span>
                        )}
                      </div>
                    )}

                    {squidSettlement && (
                      <div
                        data-testid="rule-squid-settlement-item"
                        className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-t border-white/[0.1] pt-1 text-[11px]"
                      >
                        <span className="font-semibold text-[#FBCFE8]">
                          🦑 第 {squidSettlement.roundNumber} 轮鱿鱼结算扣费：
                        </span>
                        {mySettlementRow && mySettlementRow.actualNet < 0 ? (
                          <span className="font-bold text-[#FCA5A5]">
                            你已被扣费 -{Math.abs(mySettlementRow.actualNet).toLocaleString()} 筹码
                          </span>
                        ) : mySettlementRow && mySettlementRow.actualNet > 0 ? (
                          <span className="font-bold text-[#6EE7B7]">
                            你共获赔 +{mySettlementRow.actualNet.toLocaleString()} 筹码
                          </span>
                        ) : (
                          <span className="text-[#E7DEC8]">
                            总扣费赔付 {squidSettlement.totalTransferred.toLocaleString()} 筹码
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setSquidSettlementOpen(true)}
                          className="rounded border border-[#D4A853]/50 bg-[#D4A853]/16 px-1.5 py-0.5 text-[10px] font-semibold text-[#F5E4B8] hover:bg-[#D4A853]/28 cursor-pointer"
                        >
                          查看战报
                        </button>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    aria-label="关闭规则扣费提示"
                    onClick={() => setDismissedRuleAlertHand(table.handNumber)}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[#9CA3AF] hover:bg-white/[0.08] hover:text-white cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Desktop Dedicated 2D Community Cards Showcase (unobstructed center display) */}
          {isDesktop && (
            <CommunityBoardPanel
              communityCards={table.communityCards}
              phase={table.phase}
              allInRunout={table.allInRunout}
              pot={table.pot}
              sidePots={table.sidePots}
              highlightedCards={highlightedCards}
              handEvaluationName={table.myHandEvaluation?.categoryName ?? null}
              collapsed={boardCollapsed}
              onToggleCollapsed={() => setBoardCollapsed((prev) => !prev)}
            />
          )}

          {/* Opponents: On Desktop, dock neatly along Left & Right screen edges so center felt & cards stay 100% clear; on Mobile, keep compact top strip */}
          {isDesktop ? (
            opponents.length === 0 ? (
              <div className="pointer-events-auto rounded border border-white/[0.08] bg-[#0B0D0E]/88 px-4 py-2 text-center text-xs text-[#9BA5A0]">
                当前牌桌仅你 1 人 · 2 人以上即可开局，可复制邀请或添加陪练
              </div>
            ) : (() => {
              const leftCount = Math.ceil(opponents.length / 2);
              const leftOpponents = opponents.slice(0, leftCount);
              const rightOpponents = opponents.slice(leftCount);
              const renderEdgeOpponent = (opp: ClientPlayerView, side: 'left' | 'right') => {
                const win = winnerMap.get(opp.id);
                const oppProfile = resolvePlayerAvatarProfile(opp, leaderboard);
                return (
                  <SeatNode
                    key={opp.id}
                    player={opp}
                    positionLabel={seatPositionMap.get(opp.id)}
                    syncedProfile={oppProfile}
                    isSelf={false}
                    dockSide={side}
                    isTurn={table.currentTurnPlayerId === opp.id}
                    isDealer={displayDealerSeat === opp.seatIndex}
                    isSmallBlind={displaySbSeat === opp.seatIndex}
                    isBigBlind={displayBbSeat === opp.seatIndex}
                    isWinner={Boolean(win)}
                    winAmount={win?.amount}
                    highlightedCards={highlightedCards}
                    secondsRemaining={getSecondsLeft(opp.id)}
                    turnTimeoutSec={table.turnTimeoutSec}
                    chatBubble={activeBubbles.get(opp.id) ?? null}
                    impactFx={impactFxMap[opp.id] ?? null}
                    nudgeFx={nudgeFxMap[opp.id] ?? null}
                    isNewlyJoined={Boolean(newlyJoinedIds[opp.id])}
                    compact
                    canRemoveBot={canRemoveBots}
                    squidRemaining={
                      table.squidGame?.roundActive ? table.squidGame.remainingSquids : null
                    }
                    onRemoveBot={onRemoveBot}
                    onNudgePlayer={onNudgePlayer}
                    onInspectPlayer={setInspectedPlayerId}
                  />
                );
              };

              return (
                <>
                  <aside
                    data-testid="opponent-rail-left"
                    aria-label="左侧对手座位"
                    className={`pointer-events-none fixed left-2.5 xl:left-4 top-[76px] bottom-16 z-20 flex flex-col ${
                      leftOpponents.length > 5 ? 'pointer-events-auto overflow-y-auto pr-1' : 'overflow-visible'
                    }`}
                  >
                    <div className="pointer-events-auto my-auto flex flex-col-reverse gap-2 py-2">
                      {leftOpponents.map((opp) => renderEdgeOpponent(opp, 'left'))}
                    </div>
                  </aside>

                  {rightOpponents.length > 0 && (
                    <aside
                      data-testid="opponent-rail-right"
                      aria-label="右侧对手座位"
                      className={`pointer-events-none fixed right-2.5 xl:right-4 top-[76px] bottom-16 z-20 flex flex-col ${
                        rightOpponents.length > 5 ? 'pointer-events-auto overflow-y-auto pl-1' : 'overflow-visible'
                      }`}
                    >
                      <div className="pointer-events-auto my-auto flex flex-col gap-2 py-2">
                        {rightOpponents.map((opp) => renderEdgeOpponent(opp, 'right'))}
                      </div>
                    </aside>
                  )}
                </>
              );
            })()
          ) : (
            <section
              aria-label="对手座位"
              className="pointer-events-auto relative z-40 mt-0.5 flex w-full flex-nowrap sm:flex-wrap items-start justify-start sm:justify-center gap-1.5 overflow-x-auto pb-1 pt-2.5"
            >
              {opponents.length === 0 ? (
                <div className="rounded border border-white/[0.08] bg-[#0B0D0E]/88 px-4 py-2 text-center text-xs text-[#9BA5A0]">
                  当前牌桌仅你 1 人 · 2 人以上即可开局，可复制邀请或添加陪练
                </div>
              ) : (
                opponents.map((opp) => {
                  const win = winnerMap.get(opp.id);
                  const oppProfile = resolvePlayerAvatarProfile(opp, leaderboard);
                  return (
                    <SeatNode
                      key={opp.id}
                      player={opp}
                      positionLabel={seatPositionMap.get(opp.id)}
                      syncedProfile={oppProfile}
                      isSelf={false}
                      dockSide="top"
                      isTurn={table.currentTurnPlayerId === opp.id}
                      isDealer={displayDealerSeat === opp.seatIndex}
                      isSmallBlind={displaySbSeat === opp.seatIndex}
                      isBigBlind={displayBbSeat === opp.seatIndex}
                      isWinner={Boolean(win)}
                      winAmount={win?.amount}
                      highlightedCards={highlightedCards}
                      secondsRemaining={getSecondsLeft(opp.id)}
                      turnTimeoutSec={table.turnTimeoutSec}
                      chatBubble={activeBubbles.get(opp.id) ?? null}
                      impactFx={impactFxMap[opp.id] ?? null}
                      nudgeFx={nudgeFxMap[opp.id] ?? null}
                      isNewlyJoined={Boolean(newlyJoinedIds[opp.id])}
                      compact={compactOpponents}
                      canRemoveBot={canRemoveBots}
                      squidRemaining={
                        table.squidGame?.roundActive ? table.squidGame.remainingSquids : null
                      }
                      onRemoveBot={onRemoveBot}
                      onNudgePlayer={onNudgePlayer}
                      onInspectPlayer={setInspectedPlayerId}
                    />
                  );
                })
              )}
            </section>
          )}
        </div>

        {/* Center: Clean 2D Felt Board on Mobile (<768px) or Open 3D Arena on Desktop */}
        <div className="flex flex-1 flex-col items-center justify-end gap-1.5 sm:gap-2 pb-1.5 sm:pb-2">
          {!isDesktop && (
            <section
              data-testid="mobile-2d-board"
              aria-label="移动端 2D 牌桌"
              className="pointer-events-auto my-auto w-full rounded-2xl border border-[#D4A853]/35 bg-gradient-to-b from-[#134230] to-[#0A251B] px-2.5 py-2 sm:px-3 sm:py-3 shadow-[inset_0_0_24px_rgba(0,0,0,0.45)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2 mb-2">
                <div className="flex items-center gap-2.5">
                  <ChipStackVisual2D amount={Math.max(5, table.pot)} maxLayers={7} />
                  <div>
                    <div className="text-[11px] text-[#9BC4B2]">
                      {table.allInRunout ? 'All-in 自动逐街发牌' : PHASE_LABELS[table.phase]}
                    </div>
                    {(() => {
                      const mobileStats = getHandOverviewStats(table);
                      return (
                        <div className="font-mono-num text-sm font-bold text-[#F5E4B8]">
                          {mobileStats.isActiveHand && mobileStats.currentStreetBets > 0
                            ? `上街 ${mobileStats.previousStreetPot.toLocaleString()} · 总池 ${mobileStats.pot.toLocaleString()}`
                            : `底池 ${mobileStats.pot.toLocaleString()}`}
                        </div>
                      );
                    })()}
                  </div>
                </div>
                <div className="text-right font-mono-num text-[11px] text-[#9BC4B2]">
                  <div className="flex items-center justify-end gap-1.5">
                    <span>
                      盲注 {table.smallBlind}/{table.bigBlind}
                      {table.anteMode && table.anteMode !== 'none' && (table.ante ?? 0) > 0
                        ? ` (${table.anteMode === 'bb_ante' ? 'BBA' : 'A'}${table.ante})`
                        : ''}
                    </span>
                    {table.blindEscalation && table.blindEscalation.config.mode !== 'off' && (
                      <span className="rounded border border-[#34D399]/35 bg-[#34D399]/10 px-1 py-0.5 text-[9.5px] font-semibold text-[#8CE7C1]">
                        Lv.{table.blindEscalation.currentLevelIndex + 1}
                      </span>
                    )}
                  </div>
                  {(() => {
                    const activeSb =
                      table.phase === 'waiting'
                        ? table.previewNextBlinds.smallBlindSeatIndex
                        : table.smallBlindSeatIndex;
                    const activeBb =
                      table.phase === 'waiting'
                        ? table.previewNextBlinds.bigBlindSeatIndex
                        : table.bigBlindSeatIndex;
                    const sbName = table.players.find((p) => p.seatIndex === activeSb)?.name;
                    const bbName = table.players.find((p) => p.seatIndex === activeBb)?.name;
                    if (!sbName && !bbName) {
                      return table.handNumber > 0 ? <div>第 {table.handNumber} 局</div> : null;
                    }
                    return (
                      <div className="mt-0.5 flex items-center justify-end gap-1.5 text-[10px]">
                        {sbName && <span className="text-[#9ED7E6]">小盲 {sbName}</span>}
                        {bbName && <span className="text-[#F5DA9A]">大盲 {bbName}</span>}
                      </div>
                    );
                  })()}
                </div>
              </div>

              <div className="flex items-center justify-center gap-1.5">
                {Array.from({ length: 5 }).map((_, idx) => {
                  const card = table.communityCards[idx];
                  if (!card) {
                    return (
                      <div
                        key={`empty-${idx}`}
                        className="h-[68px] w-12 rounded-md border border-dashed border-[#D4A853]/25 bg-[#081D15]/55"
                        aria-hidden="true"
                      />
                    );
                  }
                  const isHighlighted =
                    highlightedCards.length > 0 &&
                    highlightedCards.some(
                      (hc) => hc.rank === card.rank && hc.suit === card.suit
                    );
                  return (
                    <PlayingCard
                      key={`${card.suit}-${card.rank}-${idx}`}
                      card={card}
                      size="md"
                      highlighted={isHighlighted}
                    />
                  );
                })}
              </div>
            </section>
          )}

          {/* All-in Runout Indicator */}
          {table.allInRunout && (
            <div
              data-testid="allin-runout-banner"
              className="pointer-events-auto flex items-center gap-2 rounded border border-[#D4A853]/45 bg-[#0C0E10]/94 px-4 py-1.5 text-xs sm:text-sm font-medium text-[#E8CF96] shadow-lg animate-chip-impact"
            >
              <span className="text-[#D4A853]" aria-hidden="true">◆</span>
              <span>全员全下 · 正在逐街自动翻牌决胜</span>
            </div>
          )}

          {/* Showdown Winner Banner */}
          {table.phase === 'showdown' && table.winners.length > 0 && (
            <div
              data-testid="winner-banner"
              className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 rounded border border-[#D4A853]/45 bg-[#0B0D0E]/94 px-4 py-1.5 text-xs sm:text-sm animate-chip-impact"
            >
              {table.winners.map((w, idx) => (
                <span key={w.playerId} className="flex items-center gap-1.5">
                  {idx > 0 && <span className="text-white/25">·</span>}
                  <strong className="text-[#F3F1EC]">{w.playerName}</strong>
                  <span className="text-[#D4A853] font-medium">{w.handName}</span>
                  <span className="font-mono-num font-bold text-[#8CC9AA]">
                    +{w.amount}
                  </span>
                </span>
              ))}
            </div>
          )}

          {/* Pre-hand / Between-hands Controls */}
          {(table.phase === 'waiting' || table.phase === 'showdown') && (
            <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2">
              {canStart ? (
                <button
                  type="button"
                  data-testid="start-hand-btn"
                  title="快捷键：N / Enter / 空格"
                  disabled={isReconnecting || table.isPaused}
                  onClick={onStartHand}
                  className="touch-manipulation flex h-11 sm:h-9 items-center gap-1.5 rounded bg-[#D4A853] px-4 text-xs sm:text-sm font-bold text-[#0F1210] hover:bg-[#E1B968] transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  <span>
                    {table.phase === 'showdown'
                      ? nextHandSeconds !== null
                        ? `立即下一局 (${nextHandSeconds}s)`
                        : '下一局'
                      : '开始发牌'}
                  </span>
                  <span className="hidden sm:inline text-xs font-semibold opacity-70">[N]</span>
                </button>
              ) : hasEnoughPlayersToStart && nextHandStarter.starterPlayerName ? (
                <span
                  data-testid="waiting-dealer-next-hand"
                  className="inline-flex h-9 items-center rounded border border-white/[0.1] bg-[#0B0E10]/88 px-3.5 text-xs text-[#9AA5A0] whitespace-nowrap"
                >
                  等待庄位「{nextHandStarter.starterPlayerName}」提前开局
                  {nextHandSeconds !== null ? ` · ${nextHandSeconds}s 后自动发牌` : ''}
                </span>
              ) : null}

              {table.canRevealMyCards && (
                <button
                  type="button"
                  data-testid="reveal-cards-btn"
                  disabled={isReconnecting}
                  onClick={onRevealCards}
                  className="touch-manipulation flex h-11 sm:h-9 items-center gap-1.5 rounded border border-[#D4A853]/50 bg-[#0D1012]/94 px-3.5 text-xs sm:text-sm font-semibold text-[#E8CF96] hover:bg-[#171C1F] transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Eye className="h-3.5 w-3.5 text-[#D4A853]" aria-hidden="true" />
                  <span>亮牌</span>
                </button>
              )}

              {table.phase === 'showdown' && canStart && (
                <button
                  type="button"
                  data-testid="toggle-auto-next-btn"
                  disabled={isReconnecting}
                  onClick={() => onToggleAutoNext(!table.autoNextHandEnabled)}
                  className={`touch-manipulation flex h-11 sm:h-9 items-center gap-1.5 rounded border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed ${
                    table.autoNextHandEnabled
                      ? 'border-[#5E9E82]/45 bg-[#0D1713]/92 text-[#9AD4B8]'
                      : 'border-white/[0.14] bg-[#0D1012]/92 text-[#9AA5A0]'
                  }`}
                >
                  <span>
                    自动开局: {table.autoNextHandEnabled ? '开' : '关'}
                  </span>
                </button>
              )}

              {canAddBot && (
                <button
                  type="button"
                  data-testid="add-bot-btn"
                  disabled={isReconnecting}
                  onClick={() => onAddBot()}
                  className="touch-manipulation flex h-11 sm:h-9 items-center gap-1.5 rounded border border-white/[0.1] bg-[#0B0E10]/88 backdrop-blur-sm px-3.5 text-xs sm:text-sm font-medium text-[#D6DDD9] hover:bg-[#151A1D] hover:text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <UserPlus className="h-3.5 w-3.5 text-[#C8A153]" aria-hidden="true" />
                  <span>添加陪练</span>
                </button>
              )}

              {canAddBot && onFillBots && table.players.length < 8 && (
                <button
                  type="button"
                  data-testid="fill-bots-btn"
                  disabled={isReconnecting || fillingBots}
                  onClick={() => {
                    if (fillingBots) return;
                    setFillingBots(true);
                    onFillBots({
                      targetCount: table.players.length < 6 ? 6 : 8,
                      mode: 'mixed',
                    });
                    if (fillBotsTimerRef.current !== null) {
                      window.clearTimeout(fillBotsTimerRef.current);
                    }
                    fillBotsTimerRef.current = window.setTimeout(() => {
                      fillBotsTimerRef.current = null;
                      setFillingBots(false);
                    }, 600);
                  }}
                  className="touch-manipulation flex h-11 sm:h-9 items-center gap-1.5 rounded border border-[#D4A853]/35 bg-[#0B0E10]/88 backdrop-blur-sm px-3 text-xs sm:text-sm font-medium text-[#E8CF96] hover:border-[#D4A853]/70 hover:bg-[#171510] transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <span>
                    {fillingBots
                      ? '补入中…'
                      : table.players.length < 6
                        ? '补满6人'
                        : '补满8人'}
                  </span>
                </button>
              )}

              {isHost && onUpdateBotSettings && (
                <button
                  type="button"
                  data-testid="open-bot-roster-btn"
                  disabled={isReconnecting}
                  onClick={() => setBotRosterModalOpen(true)}
                  className="touch-manipulation flex h-11 sm:h-9 items-center gap-1.5 rounded border border-white/[0.12] bg-[#0B0E10]/88 backdrop-blur-sm px-3 text-xs sm:text-sm font-medium text-[#C8D4CE] hover:border-[#D4A853]/55 hover:text-[#F5E4B8] transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[#D4A853]" aria-hidden="true" />
                  <span>陪练风格</span>
                </button>
              )}

              {canTopUp && !isSelfBusted && (
                <button
                  type="button"
                  data-testid="topup-chips-btn"
                  disabled={isReconnecting}
                  onClick={() => onRebuy()}
                  className="touch-manipulation flex h-11 sm:h-9 items-center gap-1.5 rounded border border-[#D4A853]/35 bg-[#0B0E10]/90 px-3.5 text-xs sm:text-sm font-medium text-[#E8CF96] hover:border-[#D4A853]/70 hover:bg-[#171510] transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-[#D4A853]" aria-hidden="true" />
                  <span>补满筹码 ({table.startingChips.toLocaleString()})</span>
                </button>
              )}

              {canCustomRebuy && !isSelfBusted && (
                <button
                  type="button"
                  data-testid="toggle-custom-rebuy-btn"
                  disabled={isReconnecting}
                  onClick={handleOpenCustomRebuy}
                  className={`touch-manipulation flex h-11 sm:h-9 items-center gap-1 rounded border px-3 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ${
                    customRebuyOpen
                      ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                      : 'border-white/[0.14] bg-[#0B0E10]/90 text-[#CBD3CF] hover:border-[#D4A853]/60 hover:text-[#F5E4B8]'
                  }`}
                >
                  <span>自定义补码</span>
                </button>
              )}
            </div>
          )}

          {/* Inline Custom Rebuy Panel (additive rebuy while idle and not busted) */}
          {canCustomRebuy && !isSelfBusted && customRebuyOpen && (
            <form
              onSubmit={handleSubmitCustomRebuy}
              data-testid="custom-rebuy-form"
              className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 rounded-md border border-[#D4A853]/45 bg-[#0B0E10]/95 backdrop-blur-md px-3.5 py-2 text-xs shadow-[0_12px_28px_rgba(0,0,0,0.65)]"
            >
              <span className="text-[#9BA5A0] whitespace-nowrap">追加补码</span>
              {customRebuyPresets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setCustomRebuyInput(String(preset));
                    setCustomRebuyError(null);
                  }}
                  className={`touch-manipulation font-mono-num h-7 rounded border px-2 text-[11px] font-semibold transition-colors cursor-pointer ${
                    Number(customRebuyInput) === preset
                      ? 'border-[#D4A853] bg-[#D4A853]/20 text-[#F5E4B8]'
                      : 'border-white/[0.12] bg-[#080A0B] text-[#9BA5A0] hover:text-white'
                  }`}
                >
                  +{preset.toLocaleString()}
                </button>
              ))}
              <input
                type="number"
                data-testid="custom-rebuy-input"
                aria-label="自定义追加补码金额"
                min={customRebuyMin}
                max={customRebuyMax}
                step={1}
                value={customRebuyInput}
                onChange={(e) => {
                  setCustomRebuyInput(e.target.value);
                  setCustomRebuyError(null);
                }}
                className="font-mono-num h-7 w-28 rounded border border-white/[0.16] bg-[#080A0B] px-2 text-center text-xs text-[#F5E4B8] focus:border-[#D4A853] focus:outline-none"
              />
              <button
                type="submit"
                data-testid="custom-rebuy-submit-btn"
                disabled={isReconnecting}
                className="touch-manipulation h-7 rounded bg-[#D4A853] px-3 text-xs font-bold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap"
              >
                确认补码
              </button>
              {isCustomRebuyValidPreview && (
                <span
                  data-testid="custom-rebuy-preview"
                  className="w-full text-center font-mono-num text-[11px] text-[#9CCBB4]"
                >
                  现有 {selfCurrentChips.toLocaleString()} + {parsedCustomRebuyAdd.toLocaleString()} ={' '}
                  <strong className="text-[#F5E4B8]">
                    {(selfCurrentChips + parsedCustomRebuyAdd).toLocaleString()}
                  </strong>
                  <span className="ml-1.5 text-[#7F8B85]">
                    (单次上限 {customRebuyMax.toLocaleString()})
                  </span>
                </span>
              )}
              {customRebuyError && (
                <span role="alert" className="w-full text-center text-[11px] text-[#FCA5A5]">
                  {customRebuyError}
                </span>
              )}
            </form>
          )}

          {/* Restrained Busted Rebuy / Freezeout Banner (matches DESIGN.md) */}
          {isSelfBusted && (
            <div
              data-testid="busted-rebuy-banner"
              className="pointer-events-auto flex flex-col items-center gap-2.5 rounded-md border border-white/[0.12] border-l-2 border-l-[#D4A853] bg-[#0B0E10]/95 backdrop-blur-md px-4 py-3 text-xs text-[#D6DDD9] shadow-[0_12px_32px_rgba(0,0,0,0.65)]"
            >
              <div className="flex flex-wrap items-center justify-center gap-3">
                <span>
                  {allowRebuy
                    ? '筹码不足无法参与本局，可补充筹码后在下局继续上桌'
                    : '筹码已归零出局，本牌桌未开启补充筹码，可继续观战或复盘本场牌局'}
                </span>
                <div className="flex flex-wrap items-center justify-center gap-2 shrink-0">
                  {allowRebuy && (
                    <button
                      type="button"
                      data-testid="rebuy-chips-btn"
                      disabled={isReconnecting}
                      onClick={() => onRebuy()}
                      className="touch-manipulation inline-flex h-8 items-center gap-1.5 rounded bg-[#D4A853] px-3.5 text-xs font-bold text-[#0F1210] hover:bg-[#E1B968] transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>补充筹码 ({table.startingChips.toLocaleString()})</span>
                    </button>
                  )}
                  {allowRebuy && allowCustomRebuy && (
                    <button
                      type="button"
                      data-testid="toggle-custom-rebuy-btn"
                      disabled={isReconnecting}
                      onClick={handleOpenCustomRebuy}
                      className={`touch-manipulation inline-flex h-8 items-center rounded border px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ${
                        customRebuyOpen
                          ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                          : 'border-[#D4A853]/45 bg-[#12100B] text-[#E8CF96] hover:border-[#D4A853] hover:text-[#F5E4B8]'
                      }`}
                    >
                      <span>自定义金额</span>
                    </button>
                  )}
                  {hasCompletedHands && (
                    <button
                      type="button"
                      data-testid="busted-review-session-btn"
                      disabled={isReconnecting}
                      onClick={() => {
                        setHandReviewMode('leaving');
                        setHandReviewOpen(true);
                      }}
                      className="touch-manipulation inline-flex h-8 items-center rounded border border-white/[0.12] bg-transparent px-3.5 text-xs font-medium text-[#C8D0CC] hover:bg-white/[0.06] hover:text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <span>结束并复盘</span>
                    </button>
                  )}
                </div>
              </div>

              {allowRebuy && allowCustomRebuy && customRebuyOpen && (
                <form
                  onSubmit={handleSubmitCustomRebuy}
                  data-testid="custom-rebuy-form"
                  className="flex w-full flex-wrap items-center justify-center gap-2 border-t border-white/[0.08] pt-2.5"
                >
                  <span className="text-[11px] text-[#9BA5A0] whitespace-nowrap">
                    追加补码
                  </span>
                  {customRebuyPresets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setCustomRebuyInput(String(preset));
                        setCustomRebuyError(null);
                      }}
                      className={`touch-manipulation font-mono-num h-7 rounded border px-2 text-[11px] font-semibold transition-colors cursor-pointer ${
                        Number(customRebuyInput) === preset
                          ? 'border-[#D4A853] bg-[#D4A853]/20 text-[#F5E4B8]'
                          : 'border-white/[0.12] bg-[#080A0B] text-[#9BA5A0] hover:text-white'
                      }`}
                    >
                      +{preset.toLocaleString()}
                    </button>
                  ))}
                  <input
                    type="number"
                    data-testid="custom-rebuy-input"
                    aria-label="自定义追加补码金额"
                    min={customRebuyMin}
                    max={customRebuyMax}
                    step={1}
                    value={customRebuyInput}
                    onChange={(e) => {
                      setCustomRebuyInput(e.target.value);
                      setCustomRebuyError(null);
                    }}
                    className="font-mono-num h-7 w-28 rounded border border-white/[0.16] bg-[#080A0B] px-2 text-center text-xs text-[#F5E4B8] focus:border-[#D4A853] focus:outline-none"
                  />
                  <button
                    type="submit"
                    data-testid="custom-rebuy-submit-btn"
                    disabled={isReconnecting}
                    className="touch-manipulation h-7 rounded bg-[#D4A853] px-3 text-xs font-bold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    确认补码
                  </button>
                  {isCustomRebuyValidPreview && (
                    <span
                      data-testid="custom-rebuy-preview"
                      className="w-full text-center font-mono-num text-[11px] text-[#9CCBB4]"
                    >
                      现有 {selfCurrentChips.toLocaleString()} + {parsedCustomRebuyAdd.toLocaleString()} ={' '}
                      <strong className="text-[#F5E4B8]">
                        {(selfCurrentChips + parsedCustomRebuyAdd).toLocaleString()}
                      </strong>
                      <span className="ml-1.5 text-[#7F8B85]">
                        (单次上限 {customRebuyMax.toLocaleString()})
                      </span>
                    </span>
                  )}
                  {customRebuyError && (
                    <span role="alert" className="w-full text-center text-[11px] text-[#FCA5A5]">
                      {customRebuyError}
                    </span>
                  )}
                </form>
              )}
            </div>
          )}

          {table.actionLog.length > 0 && (
            <div className="rounded bg-[#0B0D0E]/82 px-3 py-0.5 text-[11px] text-[#98A49F] truncate max-w-full sm:max-w-md md:hidden">
              {table.actionLog[0]}
            </div>
          )}
        </div>

        {/* Bottom Zone: Local Player Seat + Action Dock */}
        <section
          aria-label="我的手牌与操作区"
          className="pointer-events-auto relative z-30 mx-auto flex w-full max-w-[808px] flex-col gap-2"
        >
          {selfPlayer && (
            <SeatNode
              player={selfPlayer}
              positionLabel={seatPositionMap.get(selfPlayer.id)}
              syncedProfile={resolvePlayerAvatarProfile(
                selfPlayer,
                leaderboard,
                selfProfileFallback
              )}
              isSelf
              isTurn={table.currentTurnPlayerId === selfPlayer.id}
              isDealer={displayDealerSeat === selfPlayer.seatIndex}
              isSmallBlind={displaySbSeat === selfPlayer.seatIndex}
              isBigBlind={displayBbSeat === selfPlayer.seatIndex}
              isWinner={winnerMap.has(selfPlayer.id)}
              winAmount={winnerMap.get(selfPlayer.id)?.amount}
              highlightedCards={highlightedCards}
              secondsRemaining={getSecondsLeft(selfPlayer.id)}
              turnTimeoutSec={table.turnTimeoutSec}
              chatBubble={activeBubbles.get(selfPlayer.id) ?? null}
              impactFx={impactFxMap[selfPlayer.id] ?? null}
              nudgeFx={nudgeFxMap[selfPlayer.id] ?? null}
              isNewlyJoined={Boolean(newlyJoinedIds[selfPlayer.id])}
              squidRemaining={
                table.squidGame?.roundActive ? table.squidGame.remainingSquids : null
              }
              personalOutsSummary={selfPersonalOuts}
              showPersonalOuts={showPersonalOuts}
              onTogglePersonalOuts={handleTogglePersonalOuts}
              onInspectPlayer={setInspectedPlayerId}
              onOpenAchievements={onOpenAchievements}
            />
          )}

          <ActionDock
            available={table.myAvailableActions}
            pot={table.pot}
            bigBlind={table.bigBlind}
            myCurrentBet={selfPlayer?.currentBet ?? 0}
            phase={table.phase}
            handEvaluationName={table.myHandEvaluation?.categoryName ?? null}
            statusMessage={isReconnecting ? '网络重连中，恢复后可继续操作…' : statusText}
            disabled={isReconnecting || table.isPaused}
            disabledReason={
              isReconnecting
                ? '网络重连中，请稍候…'
                : table.isPaused
                  ? '牌局已暂停 · 全局读秒与行动已冻结'
                  : undefined
            }
            hotkeysDisabled={
              isReconnecting ||
              table.isPaused ||
              externalModalOpen ||
              inspectedPlayerId !== null ||
              chatOpen ||
              blindModalOpen ||
              handoffModalOpen ||
              squidSettlementOpen ||
              botRosterModalOpen ||
              handReviewOpen ||
              leavePromptOpen ||
              analyticsOpen
            }
            canPause={canTogglePause}
            isPaused={table.isPaused}
            pauseDisabled={isReconnecting}
            onTogglePause={() => {
              analyticsAutoPausedRef.current = false;
              setAnalyticsAutoPaused(false);
              onTogglePause(!table.isPaused);
            }}
            onAction={onAction}
          />
        </section>
      </main>

      <TableChatPanel
        open={chatOpen}
        messages={chatMessages}
        myPlayerId={myPlayerId}
        unreadCount={unreadCount}
        nowMs={chatNow}
        onOpenChange={setChatOpen}
        onSendChat={onSendChat}
      />

      <TableAnalyticsDrawer
        open={analyticsOpen}
        table={table}
        myPlayerId={myPlayerId}
        autoPausedByAnalytics={analyticsAutoPaused}
        canPause={canTogglePause}
        onClose={closeAnalytics}
      />

      <BlindSettingsModal
        open={blindModalOpen}
        initialTab={blindModalTab}
        table={table}
        isHost={isHost}
        isReconnecting={isReconnecting}
        botChatStatus={botChatStatus}
        bgmEnabled={bgmEnabled}
        muted={muted}
        onToggleBgm={onToggleBgm}
        onToggleMute={onToggleMute}
        onSave={onUpdateBlindSettings}
        onUpdateSquidGameSettings={onUpdateSquidGameSettings}
        onUpdateBonusGamesSettings={onUpdateBonusGamesSettings}
        onToggleBotAutoReveal={onToggleBotAutoReveal}
        onConfigureBotChat={onConfigureBotChat}
        onClose={() => setBlindModalOpen(false)}
      />

      <SquidSettlementModal
        open={squidSettlementOpen}
        report={table.squidGame?.lastSettlement ?? null}
        myPlayerId={myPlayerId}
        nextRoundEnabled={Boolean(table.squidGame?.config.enabled)}
        onClose={() => setSquidSettlementOpen(false)}
      />

      {/* End-of-Session Leave Prompt (3-button explicit semantics) */}
      {leavePromptOpen && (() => {
        const humanCount = table.players.filter((p) => !p.isBot).length;
        const canDeleteTableOnLeave = Boolean(
          onDeleteCurrentRoom && isHost && humanCount <= 1,
        );
        const hasPin = Boolean(table.myHasSeatPin);
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="离开牌桌确认"
            data-testid="leave-session-prompt"
            className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/72 backdrop-blur-sm p-3 sm:p-4"
            onClick={() => setLeavePromptOpen(false)}
          >
            <div
              className="w-full max-w-[440px] overflow-hidden rounded-lg border border-white/[0.1] bg-[#0B0D0F] text-[#F3F1EC] shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Editorial Header */}
              <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">
                <h2 className="font-display text-base font-bold tracking-tight text-[#F5F2EB]">
                  选择离开方式
                </h2>
                <button
                  type="button"
                  aria-label="留在牌桌"
                  onClick={() => setLeavePromptOpen(false)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-white/[0.08] text-[#9AA5A0] hover:bg-white/[0.05] hover:text-white transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {/* Unboxed Ledger Body */}
              <div className="px-5 py-4 space-y-3.5">
                {hasCompletedHands && (
                  <div className="grid grid-cols-3 divide-x divide-white/[0.08] border-y border-white/[0.08] py-2.5">
                    <div className="pr-2">
                      <div className="text-[11px] text-[#7E8883]">本场手数</div>
                      <div className="font-mono-num mt-0.5 text-sm font-semibold text-[#F3F1EC]">
                        {completedHeroHands} 手
                      </div>
                    </div>
                    <div className="px-3">
                      <div className="text-[11px] text-[#7E8883]">本场净盈亏</div>
                      <div
                        className={`font-mono-num mt-0.5 text-sm font-semibold ${
                          myMatchStats
                            ? myMatchStats.sessionNetChips > 0
                              ? 'text-[#8CC9AA]'
                              : myMatchStats.sessionNetChips < 0
                                ? 'text-[#E07A7A]'
                                : 'text-[#E8CF96]'
                            : 'text-[#9AA5A0]'
                        }`}
                      >
                        {myMatchStats
                          ? myMatchStats.sessionNetChips >= 0
                            ? `+${myMatchStats.sessionNetChips.toLocaleString()}`
                            : myMatchStats.sessionNetChips.toLocaleString()
                          : '—'}
                      </div>
                    </div>
                    <div className="pl-3">
                      <div className="text-[11px] text-[#7E8883]">已标记手牌</div>
                      <div className="font-mono-num mt-0.5 text-sm font-semibold text-[#E8CF96]">
                        {bookmarkedHands.length} 手
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5 text-xs leading-relaxed text-[#9AA5A0]">
                  <p>
                    <span className="font-medium text-[#E8CF96]">暂离保留座位：</span>
                    保留当前筹码、手牌、鱿鱼数与 4 位口令（{hasPin ? '已设口令永久保留' : '未设口令保留 10 分钟'}）{humanCount <= 1 ? '，单人牌局将自动暂停' : ''}。
                  </p>
                  <p>
                    <span className="font-medium text-[#C6D0CB]">彻底退座：</span>
                    立即结算离座并清除本桌 4 位口令，无法再通过换机续玩找回此座位。
                  </p>
                  {canDeleteTableOnLeave && (
                    <p>
                      <span className="font-medium text-[#FCA5A5]">退出并删桌：</span>
                      直接解散并删除当前单人牌桌（无需回大厅再点删除）。
                    </p>
                  )}
                </div>

                {hasCompletedHands && (
                  <button
                    type="button"
                    data-testid="prompt-review-session-btn"
                    onClick={() => {
                      setLeavePromptOpen(false);
                      setHandReviewMode('leaving');
                      setHandReviewOpen(true);
                    }}
                    className="text-xs font-medium text-[#D4A853] hover:text-[#F0CF82] underline underline-offset-4 cursor-pointer"
                  >
                    离开前先复盘本场 →
                  </button>
                )}
              </div>

              {/* 3-Button Action Footer */}
              <div
                className={`grid gap-2 border-t border-white/[0.08] bg-[#090B0C] px-4 py-3 sm:px-5 ${
                  canDeleteTableOnLeave ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2'
                }`}
              >
                <button
                  type="button"
                  data-testid="prompt-sit-out-btn"
                  onClick={() => {
                    setLeavePromptOpen(false);
                    onLeaveRoom('sit_out');
                  }}
                  className="touch-manipulation h-9 rounded bg-[#D4A853] px-3 text-xs font-bold text-[#0F1210] hover:bg-[#E1B968] transition-colors cursor-pointer whitespace-nowrap"
                >
                  暂离保留座位
                </button>
                <button
                  type="button"
                  data-testid="prompt-leave-direct-btn"
                  onClick={() => {
                    setLeavePromptOpen(false);
                    onLeaveRoom('leave');
                  }}
                  className="touch-manipulation h-9 rounded border border-white/[0.14] bg-transparent px-3 text-xs font-medium text-[#C6D0CB] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  彻底退座
                </button>
                {canDeleteTableOnLeave && (
                  <button
                    type="button"
                    data-testid="prompt-delete-table-btn"
                    onClick={() => {
                      setLeavePromptOpen(false);
                      void onDeleteCurrentRoom?.();
                    }}
                    className="touch-manipulation h-9 rounded border border-[#DC2626]/45 bg-[#DC2626]/14 px-3 text-xs font-semibold text-[#FCA5A5] hover:bg-[#DC2626]/26 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                  >
                    退出并删桌
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      <HandReviewModal
        open={handReviewOpen}
        handHistory={table.analytics.handHistory}
        myPlayerId={myPlayerId}
        roomId={table.roomId}
        mode={handReviewMode}
        bookmarkedHands={bookmarkedHands}
        onToggleBookmark={handleToggleBookmarkHand}
        onFetchSessionReview={onFetchSessionReview}
        onFetchHandReview={onFetchHandReview}
        onOpenPersonalInsights={onOpenPersonalInsights}
        onConfirmLeave={() => onLeaveRoom('leave')}
        onClose={() => setHandReviewOpen(false)}
      />

      {selfPlayer && onCreateHandoff && onSaveSeatPin && (
        <DeviceHandoffModal
          open={handoffModalOpen}
          roomId={table.roomId}
          playerName={selfPlayer.name}
          playerAvatar={
            resolvePlayerAvatarProfile(selfPlayer, leaderboard, selfProfileFallback).avatar
          }
          playerChips={selfPlayer.chips}
          isHost={isHost}
          hasSeatPin={Boolean(table.myHasSeatPin)}
          onCreateHandoff={onCreateHandoff}
          onSaveSeatPin={onSaveSeatPin}
          onClose={() => setHandoffModalOpen(false)}
        />
      )}

      {onUpdateBotSettings && (
        <BotRosterModal
          open={botRosterModalOpen}
          table={table}
          isHost={isHost}
          isReconnecting={isReconnecting}
          onAddBot={onAddBot}
          onFillBots={(opts) => onFillBots?.(opts)}
          onRemoveBot={onRemoveBot}
          onUpdateBotSettings={onUpdateBotSettings}
          onClose={() => setBotRosterModalOpen(false)}
        />
      )}

      {(() => {
        const inspectedPlayer = inspectedPlayerId
          ? table.players.find((p) => p.id === inspectedPlayerId) ?? null
          : null;
        const inspectedLeaderboard = inspectedPlayer
          ? leaderboard.find((e) => e.playerName === inspectedPlayer.name) ?? null
          : null;
        const inspectedSyncedProfile: ResolvedPlayerAvatarProfile | null = inspectedPlayer
          ? resolvePlayerAvatarProfile(
              inspectedPlayer,
              leaderboard,
              inspectedPlayer.id === myPlayerId ? selfProfileFallback : undefined
            )
          : null;
        return (
          <PlayerProfileModal
            player={inspectedPlayer}
            syncedProfile={inspectedSyncedProfile}
            isSelf={inspectedPlayer?.id === myPlayerId}
            isDealer={Boolean(inspectedPlayer && displayDealerSeat === inspectedPlayer.seatIndex)}
            isSmallBlind={Boolean(inspectedPlayer && displaySbSeat === inspectedPlayer.seatIndex)}
            isBigBlind={Boolean(inspectedPlayer && displayBbSeat === inspectedPlayer.seatIndex)}
            matchStats={
              inspectedPlayer ? table.analytics.playerStats[inspectedPlayer.id] ?? null : null
            }
            leaderboardEntry={inspectedLeaderboard}
            onClose={() => setInspectedPlayerId(null)}
            onOpenAllAchievements={onOpenAchievements}
          />
        );
      })()}
    </div>
  );
}
