import type {
  AchievementDatesMap,
  AchievementId,
  EquippedAchievementPref,
} from './achievements';
import { evaluateBestHand } from './handEvaluator';
import type {
  AnteMode,
  AvailableActions,
  BlindEscalationState,
  BlindLevel,
  BlindScheduleConfig,
  BlindScheduleMode,
  BlindSchedulePreset,
  BotPersonalityName,
  BotStrategyMode,
  Card,
  ClientPlayerView,
  ClientTableView,
  HandReplayAction,
  HandReplayRecord,
  ManualBlindTarget,
  NextBlindPreview,
  PlayerAction,
  PotTimelinePoint,
  Rank,
  SidePotInfo,
  SquidGameConfig,
  StreetPhase,
  Suit,
  TablePlayer,
  TableState,
  WinnerInfo,
} from './types';
import { getBotPersonalityProfile } from './botPersonalities';
import {
  createInitialSquidGameState,
  detachSquidParticipantBeforeLeave,
  getSquidTierMultiplier,
  handleSquidPlayerRemoved,
  processSquidGameOnHandEnd,
  rebindSquidPlayerId,
  startSquidRoundIfNeeded,
} from './squidGame';
import {
  createInitialBonusGamesState,
  prepareBonusGamesForHandStart,
  processBonusGamesOnHandEnd,
  rebindBonusGamesPlayerId,
} from './bonusGames';
import type { BonusGamesConfig } from './types';

export const STARTING_CHIPS = 2000;
export const MAX_REBUY_MULTIPLIER = 5;

/** Custom rebuy cap = 5x the table's configured starting chips (e.g. 200,000 -> 1,000,000). */
export function getMaxRebuyChips(startingChips: number): number {
  return Math.max(1, Math.floor(startingChips)) * MAX_REBUY_MULTIPLIER;
}
export const DEFAULT_SMALL_BLIND = 10;
export const DEFAULT_BIG_BLIND = 20;
export const DEFAULT_TURN_TIMEOUT_SEC = 30;
export const MIN_TURN_TIMEOUT_SEC = 10;
export const MAX_TURN_TIMEOUT_SEC = 180;
export const TURN_TIMEOUT_MS = DEFAULT_TURN_TIMEOUT_SEC * 1000;
export const AUTO_NEXT_HAND_DELAY_MS = 8000;
export const MAX_HAND_HISTORY = 50;

/**
 * Sanitizes per-turn countdown seconds.
 * 0 disables turn countdown completely (unlimited thinking time, no auto-fold).
 */
export function sanitizeTurnTimeoutSec(raw?: number | null): number {
  if (raw === 0) return 0;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_TURN_TIMEOUT_SEC;
  }
  const floored = Math.floor(raw);
  if (floored <= 0) return 0;
  return Math.max(MIN_TURN_TIMEOUT_SEC, Math.min(MAX_TURN_TIMEOUT_SEC, floored));
}

function computeTurnDeadline(state: TableState, now: number): number | null {
  if (state.turnTimeoutSec <= 0) return null;
  return now + state.turnTimeoutSec * 1000;
}

const SUITS: Suit[] = ['spades', 'hearts', 'diamonds', 'clubs'];
const RANKS: Rank[] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

export interface EngineOptions {
  stepAllIn?: boolean;
  /** Optional unbiased integer RNG returning an integer in [0, maxExclusive). */
  intRng?: (maxExclusive: number) => number;
}

export const DEFAULT_BLIND_SCHEDULE_MULTIPLIERS: Record<
  Exclude<BlindSchedulePreset, 'custom'>,
  {
    intervalHands: number;
    intervalSec: number;
    anteMode: AnteMode;
    steps: Array<{ mult: number; anteRatio: number }>;
  }
> = {
  standard: {
    intervalHands: 10,
    intervalSec: 300,
    anteMode: 'bb_ante',
    steps: [
      { mult: 1, anteRatio: 0 },
      { mult: 1.5, anteRatio: 0 },
      { mult: 2, anteRatio: 0.5 },
      { mult: 3, anteRatio: 1 },
      { mult: 5, anteRatio: 1 },
      { mult: 7.5, anteRatio: 1 },
      { mult: 10, anteRatio: 1 },
      { mult: 15, anteRatio: 1 },
      { mult: 25, anteRatio: 1 },
      { mult: 40, anteRatio: 1 },
    ],
  },
  turbo: {
    intervalHands: 6,
    intervalSec: 180,
    anteMode: 'bb_ante',
    steps: [
      { mult: 1, anteRatio: 0 },
      { mult: 2, anteRatio: 0.5 },
      { mult: 3, anteRatio: 1 },
      { mult: 5, anteRatio: 1 },
      { mult: 8, anteRatio: 1 },
      { mult: 12, anteRatio: 1 },
      { mult: 20, anteRatio: 1 },
      { mult: 35, anteRatio: 1 },
      { mult: 50, anteRatio: 1 },
    ],
  },
  hyper: {
    intervalHands: 4,
    intervalSec: 90,
    anteMode: 'bb_ante',
    steps: [
      { mult: 1, anteRatio: 0.5 },
      { mult: 2, anteRatio: 1 },
      { mult: 4, anteRatio: 1 },
      { mult: 8, anteRatio: 1 },
      { mult: 15, anteRatio: 1 },
      { mult: 30, anteRatio: 1 },
      { mult: 50, anteRatio: 1 },
    ],
  },
};

function roundBlindValue(raw: number): number {
  if (raw <= 10) return Math.max(1, Math.round(raw));
  if (raw <= 50) return Math.round(raw / 5) * 5;
  if (raw <= 250) return Math.round(raw / 10) * 10;
  if (raw <= 1000) return Math.round(raw / 25) * 25;
  return Math.round(raw / 50) * 50;
}

export function buildBlindLevelsFromPreset(
  preset: Exclude<BlindSchedulePreset, 'custom'>,
  baseSb: number,
  baseBb: number,
  anteMode: AnteMode
): BlindLevel[] {
  const def = DEFAULT_BLIND_SCHEDULE_MULTIPLIERS[preset] ?? DEFAULT_BLIND_SCHEDULE_MULTIPLIERS.standard;
  const levels: BlindLevel[] = [];
  for (let i = 0; i < def.steps.length; i++) {
    const step = def.steps[i];
    const sb = i === 0 ? Math.max(1, Math.min(5000, Math.floor(baseSb))) : Math.max(1, Math.min(5000, roundBlindValue(baseSb * step.mult)));
    const rawBb = i === 0 ? Math.max(sb + 1, Math.min(10000, Math.floor(baseBb))) : Math.max(sb + 1, Math.min(10000, roundBlindValue(baseBb * step.mult)));
    const ante =
      anteMode === 'none' || step.anteRatio <= 0
        ? 0
        : anteMode === 'bb_ante'
          ? Math.max(1, Math.min(rawBb, roundBlindValue(rawBb * step.anteRatio)))
          : Math.max(1, Math.min(sb, roundBlindValue(rawBb * 0.125 * step.anteRatio)));
    levels.push({ smallBlind: sb, bigBlind: rawBb, ante });
  }
  return levels;
}

export function sanitizeBlindScheduleConfig(
  raw: Partial<BlindScheduleConfig> | null | undefined,
  baseSb: number,
  baseBb: number
): BlindScheduleConfig | null {
  if (!raw || raw.mode === 'off' || !raw.mode) return null;
  const mode: BlindScheduleMode = raw.mode === 'time' ? 'time' : 'hands';
  const preset: BlindSchedulePreset =
    raw.preset === 'turbo' || raw.preset === 'hyper' || raw.preset === 'custom'
      ? raw.preset
      : 'standard';
  const anteMode: AnteMode =
    raw.anteMode === 'classic_ante' || raw.anteMode === 'none' ? raw.anteMode : 'bb_ante';
  const presetDef =
    DEFAULT_BLIND_SCHEDULE_MULTIPLIERS[preset === 'custom' ? 'standard' : preset];
  const intervalHands = Math.max(
    2,
    Math.min(100, Math.floor(Number(raw.intervalHands) || presetDef.intervalHands))
  );
  const intervalSec = Math.max(
    30,
    Math.min(3600, Math.floor(Number(raw.intervalSec) || presetDef.intervalSec))
  );

  let levels: BlindLevel[] = [];
  if (Array.isArray(raw.levels) && raw.levels.length >= 2) {
    for (const lv of raw.levels.slice(0, 20)) {
      const sb = Math.floor(Number(lv?.smallBlind));
      const bb = Math.floor(Number(lv?.bigBlind));
      const ante = Math.max(0, Math.floor(Number(lv?.ante) || 0));
      if (Number.isFinite(sb) && Number.isFinite(bb) && sb >= 1 && sb <= 5000 && bb > sb && bb <= 10000) {
        levels.push({
          smallBlind: sb,
          bigBlind: bb,
          ante: anteMode === 'none' ? 0 : Math.min(bb, ante),
        });
      }
    }
  }
  if (levels.length < 2) {
    levels = buildBlindLevelsFromPreset(
      preset === 'custom' ? 'standard' : preset,
      baseSb,
      baseBb,
      anteMode
    );
  }

  return {
    mode,
    preset,
    anteMode,
    intervalHands,
    intervalSec,
    levels,
    autoRebuyBots: raw.autoRebuyBots === true,
  };
}

export function createBlindEscalationState(
  config: BlindScheduleConfig | null,
  _now: number = Date.now(),
  isPaused: boolean = false
): BlindEscalationState | null {
  if (!config || config.mode === 'off' || config.levels.length === 0) return null;
  return {
    config,
    currentLevelIndex: 0,
    handsAtCurrentLevel: 0,
    // Time-based escalation starts ticking on Hand 1 (not while waiting in lobby)
    levelStartedAt: null,
    nextLevelAt: null,
    pausedRemainingMs:
      isPaused && config.mode === 'time' ? config.intervalSec * 1000 : null,
  };
}

export function createDeck(
  rng: () => number = Math.random,
  intRng?: (maxExclusive: number) => number
): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ suit, rank });
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = intRng
      ? Math.max(0, Math.min(i, intRng(i + 1)))
      : Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function createTableState(
  roomId: string,
  smallBlind: number = DEFAULT_SMALL_BLIND,
  bigBlind: number = DEFAULT_BIG_BLIND,
  startingChips: number = STARTING_CHIPS,
  turnTimeoutSec: number = DEFAULT_TURN_TIMEOUT_SEC,
  allowRebuy: boolean = true,
  botAutoReveal: boolean = false,
  extra?: {
    ante?: number;
    anteMode?: AnteMode;
    blindSchedule?: Partial<BlindScheduleConfig> | null;
    squidGame?: Partial<SquidGameConfig> | null;
    bonusGames?: Partial<BonusGamesConfig> | null;
    allowCustomRebuy?: boolean;
    hideBotPersonality?: boolean;
    defaultBotStrategyMode?: BotStrategyMode;
    now?: number;
  }
): TableState {
  const safeTurnTimeoutSec = sanitizeTurnTimeoutSec(turnTimeoutSec);
  const sanitizedSchedule = sanitizeBlindScheduleConfig(
    extra?.blindSchedule,
    smallBlind,
    bigBlind
  );
  const blindEscalation = createBlindEscalationState(sanitizedSchedule, extra?.now ?? Date.now());
  const effectiveSb = blindEscalation?.config.levels[0]?.smallBlind ?? smallBlind;
  const effectiveBb = blindEscalation?.config.levels[0]?.bigBlind ?? bigBlind;
  const safeStarting = Math.max(effectiveBb * 5, Math.floor(startingChips || STARTING_CHIPS));
  const effectiveAnteMode: AnteMode =
    blindEscalation?.config.anteMode ??
    (extra?.anteMode === 'bb_ante' || extra?.anteMode === 'classic_ante'
      ? extra.anteMode
      : extra?.ante && extra.ante > 0
        ? 'bb_ante'
        : 'none');
  const effectiveAnte =
    blindEscalation?.config.levels[0]?.ante ??
    (effectiveAnteMode === 'none'
      ? 0
      : Math.max(0, Math.min(effectiveBb, Math.floor(Number(extra?.ante) || 0))));

  return {
    roomId,
    hostId: null,
    phase: 'waiting',
    handNumber: 0,
    smallBlind: effectiveSb,
    bigBlind: effectiveBb,
    ante: effectiveAnte,
    anteMode: effectiveAnteMode,
    antePot: 0,
    blindEscalation,
    squidGame: createInitialSquidGameState(extra?.squidGame),
    bonusGames: createInitialBonusGamesState(extra?.bonusGames),
    startingChips: safeStarting,
    allowRebuy: allowRebuy !== false,
    allowCustomRebuy: allowRebuy !== false && extra?.allowCustomRebuy !== false,
    botAutoReveal: Boolean(botAutoReveal),
    hideBotPersonality: Boolean(extra?.hideBotPersonality),
    defaultBotStrategyMode: extra?.defaultBotStrategyMode ?? 'balanced',
    dealerSeatIndex: -1,
    smallBlindSeatIndex: null,
    bigBlindSeatIndex: null,
    manualBlindTarget: null,
    pendingBlinds: null,
    currentTurnPlayerId: null,
    turnTimeoutSec: safeTurnTimeoutSec,
    turnDeadline: null,
    allInRunout: false,
    nextHandAt: null,
    autoNextHandEnabled: true,
    isPaused: false,
    pausedTurnRemainingMs: null,
    pausedNextHandRemainingMs: null,
    pot: 0,
    deadContributions: [],
    currentBet: 0,
    lastFullBet: 0,
    minRaise: effectiveBb,
    raiseLockedPlayerIds: [],
    communityCards: [],
    deck: [],
    players: [],
    winners: [],
    actionLog: [],
    currentPotTimeline: [],
    currentHandActions: [],
    handHistory: [],
    playerStats: {},
    currentHandVpipIds: [],
    currentHandRecorded: false,
  };
}

function getSortedPlayers(state: TableState): TablePlayer[] {
  return [...state.players].sort((a, b) => a.seatIndex - b.seatIndex);
}

function findNextSeatPlayer(
  players: TablePlayer[],
  afterSeatIndex: number,
  predicate: (p: TablePlayer) => boolean
): TablePlayer | null {
  const sorted = [...players].sort((a, b) => a.seatIndex - b.seatIndex);
  if (sorted.length === 0) return null;
  const afterList = sorted.filter((p) => p.seatIndex > afterSeatIndex && predicate(p));
  if (afterList.length > 0) return afterList[0];
  const wrapList = sorted.filter((p) => predicate(p));
  return wrapList[0] ?? null;
}

function findPreviousSeatPlayer(
  players: TablePlayer[],
  beforeSeatIndex: number,
  predicate: (p: TablePlayer) => boolean
): TablePlayer | null {
  const sorted = [...players].sort((a, b) => b.seatIndex - a.seatIndex);
  if (sorted.length === 0) return null;
  const beforeList = sorted.filter((p) => p.seatIndex < beforeSeatIndex && predicate(p));
  if (beforeList.length > 0) return beforeList[0];
  const wrapList = sorted.filter((p) => predicate(p));
  return wrapList[0] ?? null;
}

/**
 * Computes the Dealer / Small Blind / Big Blind seat indices for the next hand,
 * honoring any manually pinned blind/dealer position if that player is eligible.
 */
export function resolveNextHandSeats(state: TableState): NextBlindPreview {
  let eligible = getSortedPlayers(state).filter((p) => p.chips > 0);
  if (eligible.length < 2) {
    return {
      dealerSeatIndex: null,
      smallBlindSeatIndex: null,
      bigBlindSeatIndex: null,
    };
  }

  const target = state.manualBlindTarget;
  const matched = target
    ? eligible.find((p) => p.seatIndex === target.seatIndex) ?? null
    : null;

  let dealer: TablePlayer;
  let sb: TablePlayer;
  let bb: TablePlayer;

  if (matched && target) {
    if (target.role === 'dealer') {
      dealer = matched;
      sb =
        eligible.length === 2
          ? dealer
          : findNextSeatPlayer(eligible, dealer.seatIndex, () => true)!;
      bb = findNextSeatPlayer(eligible, sb.seatIndex, () => true)!;
    } else if (target.role === 'sb') {
      sb = matched;
      if (eligible.length === 2) {
        dealer = sb;
        bb = findNextSeatPlayer(eligible, sb.seatIndex, () => true)!;
      } else {
        dealer = findPreviousSeatPlayer(eligible, sb.seatIndex, () => true)!;
        bb = findNextSeatPlayer(eligible, sb.seatIndex, () => true)!;
      }
    } else {
      // target.role === 'bb'
      bb = matched;
      if (eligible.length === 2) {
        sb = findNextSeatPlayer(eligible, bb.seatIndex, () => true)!;
        dealer = sb;
      } else {
        sb = findPreviousSeatPlayer(eligible, bb.seatIndex, () => true)!;
        dealer = findPreviousSeatPlayer(eligible, sb.seatIndex, () => true)!;
      }
    }
  } else {
    dealer = findNextSeatPlayer(eligible, state.dealerSeatIndex, () => true)!;
    sb =
      eligible.length === 2
        ? dealer
        : findNextSeatPlayer(eligible, dealer.seatIndex, () => true)!;
    bb = findNextSeatPlayer(eligible, sb.seatIndex, () => true)!;
  }

  return {
    dealerSeatIndex: dealer.seatIndex,
    smallBlindSeatIndex: sb.seatIndex,
    bigBlindSeatIndex: bb.seatIndex,
  };
}

/**
 * Determines which human player is authorized to start / trigger the next hand early.
 * - Whoever currently holds the Dealer button (庄位: `dealerSeatIndex` in showdown, or
 *   `previewDealerSeatIndex` in waiting) decides whether to start the next hand early.
 * - If the Dealer seat is occupied by a Bot (or offline/absent), falls back to the room host
 *   (or first seated human) so solo-vs-bot practice tables never stall.
 */
export function resolveNextHandStarter(
  state: {
    phase: TableState['phase'];
    hostId: string | null;
    dealerSeatIndex: number;
    players: Array<{ id: string; name: string; seatIndex: number; isBot: boolean; connected: boolean }>;
  },
  previewDealerSeatIndex?: number | null
): {
  starterPlayerId: string | null;
  starterPlayerName: string | null;
  isDealerControlled: boolean;
} {
  const effectiveDealerSeat =
    state.phase === 'waiting'
      ? (previewDealerSeatIndex ?? (state.dealerSeatIndex >= 0 ? state.dealerSeatIndex : null))
      : state.dealerSeatIndex >= 0
        ? state.dealerSeatIndex
        : (previewDealerSeatIndex ?? null);

  if (effectiveDealerSeat !== null && effectiveDealerSeat >= 0) {
    const dealer = state.players.find((p) => p.seatIndex === effectiveDealerSeat);
    if (dealer && !dealer.isBot && dealer.connected) {
      return {
        starterPlayerId: dealer.id,
        starterPlayerName: dealer.name,
        isDealerControlled: true,
      };
    }
  }

  if (state.hostId) {
    const host = state.players.find((p) => p.id === state.hostId && !p.isBot && p.connected);
    if (host) {
      return {
        starterPlayerId: host.id,
        starterPlayerName: host.name,
        isDealerControlled: false,
      };
    }
  }

  const firstConnectedHuman = state.players.find((p) => !p.isBot && p.connected);
  if (firstConnectedHuman) {
    return {
      starterPlayerId: firstConnectedHuman.id,
      starterPlayerName: firstConnectedHuman.name,
      isDealerControlled: false,
    };
  }

  return {
    starterPlayerId: null,
    starterPlayerName: null,
    isDealerControlled: false,
  };
}

export function updateTableBlindSettings(
  state: TableState,
  params: {
    smallBlind?: number;
    bigBlind?: number;
    ante?: number;
    anteMode?: AnteMode;
    blindSchedule?: Partial<BlindScheduleConfig> | null;
    manualBlindTarget?: ManualBlindTarget | null;
    allowCustomRebuy?: boolean;
  },
  now: number = Date.now()
): { ok: boolean; queued?: boolean; error?: string } {
  const hasBlindChange =
    params.smallBlind !== undefined || params.bigBlind !== undefined;
  const hasAnteChange =
    params.ante !== undefined || params.anteMode !== undefined;
  const hasScheduleChange = params.blindSchedule !== undefined;

  if (typeof params.allowCustomRebuy === 'boolean') {
    state.allowCustomRebuy = state.allowRebuy && params.allowCustomRebuy;
    pushLog(
      state,
      state.allowCustomRebuy
        ? '房主已开启：允许玩家自定义补码金额'
        : '房主已关闭：自定义补码金额（仅按初始筹码补满）'
    );
  }

  let nextSb = state.pendingBlinds?.smallBlind ?? state.smallBlind;
  let nextBb = state.pendingBlinds?.bigBlind ?? state.bigBlind;

  if (hasBlindChange) {
    if (params.smallBlind !== undefined) {
      nextSb = Math.floor(Number(params.smallBlind));
    }
    if (params.bigBlind !== undefined) {
      nextBb = Math.floor(Number(params.bigBlind));
    }
    if (
      !Number.isFinite(nextSb) ||
      !Number.isFinite(nextBb) ||
      nextSb < 1 ||
      nextSb > 5000 ||
      nextBb <= nextSb ||
      nextBb > 10000
    ) {
      return {
        ok: false,
        error: '小盲须在 1–5000 之间，且大盲须大于小盲（上限 10000）',
      };
    }
  }

  let nextAnteMode: AnteMode = state.anteMode ?? 'none';
  let nextAnte = state.ante ?? 0;
  if (hasAnteChange) {
    if (params.anteMode !== undefined) {
      if (
        params.anteMode !== 'none' &&
        params.anteMode !== 'bb_ante' &&
        params.anteMode !== 'classic_ante'
      ) {
        return { ok: false, error: '无效的前注模式' };
      }
      nextAnteMode = params.anteMode;
    }
    if (params.ante !== undefined) {
      const parsedAnte = Math.floor(Number(params.ante));
      if (!Number.isFinite(parsedAnte) || parsedAnte < 0 || parsedAnte > nextBb) {
        return { ok: false, error: '前注须在 0 至大盲金额之间' };
      }
      nextAnte = parsedAnte;
    }
    if (nextAnteMode === 'none') {
      nextAnte = 0;
    } else if (nextAnte > nextBb) {
      nextAnte = nextBb;
    }
  }

  let nextTarget: ManualBlindTarget | null | undefined = undefined;
  if (params.manualBlindTarget !== undefined) {
    if (params.manualBlindTarget === null) {
      nextTarget = null;
    } else {
      const role = params.manualBlindTarget.role;
      const seatIndex = Math.floor(Number(params.manualBlindTarget.seatIndex));
      if (role !== 'dealer' && role !== 'sb' && role !== 'bb') {
        return { ok: false, error: '无效的盲位角色设置' };
      }
      const targetPlayer = state.players.find((p) => p.seatIndex === seatIndex);
      if (!targetPlayer || targetPlayer.chips <= 0) {
        return { ok: false, error: '所选玩家暂无有效筹码，无法指定为盲位' };
      }
      nextTarget = { role, seatIndex };
    }
  }

  const isBetweenHands = state.phase === 'waiting' || state.phase === 'showdown';

  if (hasScheduleChange && params.blindSchedule !== null && typeof params.blindSchedule !== 'object') {
    return { ok: false, error: '无效的自动升盲配置' };
  }
  if (
    hasScheduleChange &&
    params.blindSchedule &&
    params.blindSchedule.mode !== undefined &&
    params.blindSchedule.mode !== 'off' &&
    params.blindSchedule.mode !== 'hands' &&
    params.blindSchedule.mode !== 'time'
  ) {
    return { ok: false, error: '无效的升盲模式' };
  }

  if (isBetweenHands) {
    if (hasScheduleChange) {
      const sanitized = sanitizeBlindScheduleConfig(params.blindSchedule, nextSb, nextBb);
      state.blindEscalation = createBlindEscalationState(sanitized, now, state.isPaused);
      state.hasPendingBlindSchedule = false;
      state.pendingBlindSchedule = undefined;
      if (state.blindEscalation) {
        const lv0 = state.blindEscalation.config.levels[0];
        nextSb = lv0.smallBlind;
        nextBb = lv0.bigBlind;
        nextAnteMode = state.blindEscalation.config.anteMode;
        nextAnte = lv0.ante;
        const modeDesc =
          state.blindEscalation.config.mode === 'hands'
            ? `每 ${state.blindEscalation.config.intervalHands} 手升盲`
            : `每 ${state.blindEscalation.config.intervalSec >= 60 ? `${Number((state.blindEscalation.config.intervalSec / 60).toFixed(1))} 分钟` : `${state.blindEscalation.config.intervalSec} 秒`}升盲`;
        pushLog(state, `已开启自动升盲（${modeDesc}，共 ${state.blindEscalation.config.levels.length} 级）`);
      } else {
        pushLog(state, '已关闭自动升盲，恢复常规盲注');
      }
    } else if (hasBlindChange && state.blindEscalation) {
      // Explicit manual blind override disables conflicting escalation schedule
      state.blindEscalation = null;
    }

    if (hasBlindChange || hasScheduleChange) {
      state.smallBlind = nextSb;
      state.bigBlind = nextBb;
      state.minRaise = nextBb;
      state.pendingBlinds = null;
      if (!hasScheduleChange) {
        pushLog(state, `盲注级别已调整为 ${nextSb}/${nextBb}`);
      }
    }
    if (hasAnteChange || hasScheduleChange) {
      state.anteMode = nextAnteMode;
      state.ante = nextAnte;
      state.pendingAnte = null;
      state.pendingAnteMode = null;
      if (hasAnteChange && !hasScheduleChange) {
        pushLog(
          state,
          nextAnteMode === 'none' || nextAnte <= 0
            ? '前注已关闭'
            : `前注已调整为 ${nextAnte}（${nextAnteMode === 'bb_ante' ? '大盲前注' : '全员前注'}）`
        );
      }
    }
    if (nextTarget !== undefined) {
      state.manualBlindTarget = nextTarget;
      if (nextTarget === null) {
        pushLog(state, '下局盲位已恢复自动顺时针轮转');
      } else {
        const p = state.players.find((pl) => pl.seatIndex === nextTarget!.seatIndex);
        const roleName =
          nextTarget.role === 'sb'
            ? '小盲位 (SB)'
            : nextTarget.role === 'bb'
              ? '大盲位 (BB)'
              : '庄位 (D)';
        pushLog(state, `已指定 ${p?.name ?? '玩家'} 担任下局${roleName}`);
      }
    }
    return { ok: true, queued: false };
  }

  // Mid-hand: queue safely for the next hand without mutating active hand ante/schedule/blinds
  if (hasScheduleChange) {
    state.hasPendingBlindSchedule = true;
    state.pendingBlindSchedule = params.blindSchedule;
    const sanitized = sanitizeBlindScheduleConfig(params.blindSchedule, nextSb, nextBb);
    if (sanitized) {
      const lv0 = sanitized.levels[0];
      state.pendingBlinds = { smallBlind: lv0.smallBlind, bigBlind: lv0.bigBlind };
      state.pendingAnteMode = sanitized.anteMode;
      state.pendingAnte = lv0.ante;
      pushLog(state, `已预约下局开启自动升盲（初始 ${lv0.smallBlind}/${lv0.bigBlind}）`);
    } else {
      pushLog(state, '已预约下局关闭自动升盲');
    }
  } else {
    if (hasAnteChange) {
      state.pendingAnteMode = nextAnteMode;
      state.pendingAnte = nextAnte;
    }
    if (hasBlindChange) {
      if (nextSb === state.smallBlind && nextBb === state.bigBlind) {
        state.pendingBlinds = null;
      } else {
        state.pendingBlinds = { smallBlind: nextSb, bigBlind: nextBb };
        pushLog(state, `已预约下局盲注调整为 ${nextSb}/${nextBb}`);
      }
    }
  }
  if (nextTarget !== undefined) {
    state.manualBlindTarget = nextTarget;
    if (nextTarget === null) {
      pushLog(state, '已预约下局恢复自动盲位轮转');
    } else {
      const p = state.players.find((pl) => pl.seatIndex === nextTarget!.seatIndex);
      const roleName =
        nextTarget.role === 'sb'
          ? '小盲位 (SB)'
          : nextTarget.role === 'bb'
            ? '大盲位 (BB)'
            : '庄位 (D)';
      pushLog(state, `已预约 ${p?.name ?? '玩家'} 担任下局${roleName}`);
    }
  }
  return { ok: true, queued: true };
}

export function addPlayerToTable(
  state: TableState,
  params: {
    id: string;
    name: string;
    avatar?: string;
    achievements?: AchievementId[];
    achievementDates?: AchievementDatesMap;
    equippedAchievement?: EquippedAchievementPref;
    winStreak?: number;
    level?: number;
    isBot?: boolean;
    botPersonality?: BotPersonalityName;
    botStrategyMode?: BotStrategyMode;
    chips?: number;
  }
): { ok: boolean; error?: string } {
  const existing = state.players.find((p) => p.id === params.id);
  if (existing) {
    existing.connected = true;
    existing.name = params.name;
    if (params.avatar) {
      existing.avatar = params.avatar;
    }
    if (params.achievements) {
      existing.achievements = params.achievements;
    }
    if (params.achievementDates) {
      existing.achievementDates = params.achievementDates;
    }
    if (params.equippedAchievement !== undefined) {
      existing.equippedAchievement = params.equippedAchievement;
    }
    if (typeof params.winStreak === 'number') {
      existing.winStreak = params.winStreak;
    }
    if (typeof params.level === 'number' && params.level >= 1) {
      existing.level = Math.floor(params.level);
    }
    return { ok: true };
  }

  // Standard 52-card deck supports up to 22 players (22*2 + 5 community + 3 burn = 52)
  if (state.players.length >= 22) {
    return { ok: false, error: '当前牌桌人数已达标准扑克牌组上限（22 人）' };
  }

  const usedSeats = new Set(state.players.map((p) => p.seatIndex));
  let seatIndex = 0;
  while (usedSeats.has(seatIndex)) {
    seatIndex++;
  }

  const now = Date.now();
  const isBot = Boolean(params.isBot);
  const resolvedBotProfile = isBot
    ? getBotPersonalityProfile(params.botPersonality ?? params.name)
    : null;
  const player: TablePlayer = {
    id: params.id,
    name: params.name,
    avatar: params.avatar ?? 'default',
    achievements: params.achievements ?? [],
    achievementDates: params.achievementDates ?? {},
    equippedAchievement: params.equippedAchievement,
    winStreak: params.winStreak ?? 0,
    level: typeof params.level === 'number' && params.level >= 1 ? Math.floor(params.level) : 1,
    seatIndex,
    isBot,
    botPersonality: resolvedBotProfile?.name,
    botPersonalityLabel: resolvedBotProfile?.label,
    botStrategyMode: isBot ? (params.botStrategyMode ?? state.defaultBotStrategyMode ?? 'balanced') : undefined,
    connected: true,
    chips: params.chips ?? state.startingChips,
    holeCards: [],
    inHand: false,
    folded: false,
    allIn: false,
    revealed: false,
    joinedAt: now,
    currentBet: 0,
    totalContributed: 0,
    anteContributed: 0,
    actedThisRound: false,
  };

  state.players.push(player);
  if (!state.playerStats[player.id]) {
    state.playerStats[player.id] = {
      playerId: player.id,
      playerName: player.name,
      handsPlayed: 0,
      vpipHands: 0,
      handsWon: 0,
      showdownReached: 0,
      showdownWon: 0,
      sessionNetChips: 0,
    };
  }
  if (!state.hostId && !player.isBot) {
    state.hostId = player.id;
  }
  pushLog(state, `${player.name} 加入了牌桌`);
  return { ok: true };
}

/**
 * Seamlessly migrates an existing human seat from an older session playerId to a new playerId
 * (e.g., same logged-in account re-entering from a new tab or device), preventing duplicate seats.
 */
export function rebindPlayerIdInTable(
  state: TableState,
  oldPlayerId: string,
  newPlayerId: string
): boolean {
  if (!oldPlayerId || !newPlayerId) return false;
  if (oldPlayerId === newPlayerId) return true;
  const player = state.players.find((p) => p.id === oldPlayerId && !p.isBot);
  if (!player) return false;
  if (state.players.some((p) => p.id === newPlayerId)) return false;

  player.id = newPlayerId;
  if (state.hostId === oldPlayerId) {
    state.hostId = newPlayerId;
  }
  if (state.currentTurnPlayerId === oldPlayerId) {
    state.currentTurnPlayerId = newPlayerId;
  }
  state.raiseLockedPlayerIds = state.raiseLockedPlayerIds.map((id) =>
    id === oldPlayerId ? newPlayerId : id
  );
  state.currentHandVpipIds = state.currentHandVpipIds.map((id) =>
    id === oldPlayerId ? newPlayerId : id
  );
  if (state.playerStats[oldPlayerId]) {
    const existingNew = state.playerStats[newPlayerId];
    const oldStats = state.playerStats[oldPlayerId];
    state.playerStats[newPlayerId] = existingNew
      ? {
          ...oldStats,
          playerId: newPlayerId,
          handsPlayed: oldStats.handsPlayed + existingNew.handsPlayed,
          vpipHands: oldStats.vpipHands + existingNew.vpipHands,
          handsWon: oldStats.handsWon + existingNew.handsWon,
          showdownReached: oldStats.showdownReached + existingNew.showdownReached,
          showdownWon: oldStats.showdownWon + existingNew.showdownWon,
          sessionNetChips: oldStats.sessionNetChips + existingNew.sessionNetChips,
        }
      : { ...oldStats, playerId: newPlayerId };
    delete state.playerStats[oldPlayerId];
  }
  for (const act of state.currentHandActions) {
    if (act.playerId === oldPlayerId) act.playerId = newPlayerId;
  }
  for (const w of state.winners) {
    if (w.playerId === oldPlayerId) w.playerId = newPlayerId;
  }
  for (const h of state.handHistory) {
    for (const hp of h.players) {
      if (hp.id === oldPlayerId) hp.id = newPlayerId;
    }
    for (const ha of h.actions) {
      if (ha.playerId === oldPlayerId) ha.playerId = newPlayerId;
    }
    for (const hw of h.winners) {
      if (hw.playerId === oldPlayerId) hw.playerId = newPlayerId;
    }
  }
  rebindSquidPlayerId(state.squidGame, oldPlayerId, newPlayerId);
  rebindBonusGamesPlayerId(state.bonusGames, oldPlayerId, newPlayerId);
  return true;
}

export function removePlayerFromTable(state: TableState, playerId: string): void {
  const idx = state.players.findIndex((p) => p.id === playerId);
  if (idx === -1) return;
  const removed = state.players[idx];

  // Detach from any active Squid Game round BEFORE folding can resolve the hand,
  // so settlement never pays to or deducts from a player in the middle of leaving.
  detachSquidParticipantBeforeLeave(state, playerId);

  // If currently in an active hand, preserve any dead money and fold them first so game doesn't stall
  const wasActiveHand = state.phase !== 'waiting' && state.phase !== 'showdown';
  if (wasActiveHand && removed.inHand && !removed.folded) {
    if (state.currentTurnPlayerId === playerId) {
      applyPlayerAction(state, playerId, { type: 'fold' }, Date.now(), { stepAllIn: true });
    } else {
      removed.folded = true;
      removed.actedThisRound = true;
      removed.lastActionLabel = '离开弃牌';
      checkAndAdvanceAfterPassiveFold(state, { stepAllIn: true });
    }
  }

  // If the hand is still running after folding, preserve the departed player's pot contribution
  if (
    state.phase !== 'waiting' &&
    state.phase !== 'showdown' &&
    removed.totalContributed > 0
  ) {
    if (!state.deadContributions) state.deadContributions = [];
    state.deadContributions.push(removed.totalContributed);
  }

  const removedName = removed.name;
  state.players.splice(idx, 1);
  if (state.manualBlindTarget?.seatIndex === removed.seatIndex) {
    state.manualBlindTarget = null;
  }
  pushLog(state, `${removedName} 离开了牌桌`);

  if (state.hostId === playerId) {
    const nextHuman = getSortedPlayers(state).find((p) => !p.isBot && p.connected);
    state.hostId = nextHuman?.id ?? null;
  }

  if (state.phase !== 'waiting' && state.phase !== 'showdown') {
    const remainingContenders = state.players.filter((p) => p.inHand && !p.folded);
    if (remainingContenders.length === 1) {
      resolveFoldWin(state, Date.now());
    } else if (remainingContenders.length === 0) {
      state.phase = 'waiting';
      state.allInRunout = false;
      state.nextHandAt = null;
      state.currentTurnPlayerId = null;
      state.turnDeadline = null;
      state.pot = 0;
      state.antePot = 0;
      state.deadContributions = [];
    }
  } else if (state.phase === 'showdown') {
    const activePlayers = state.players.filter((p) => p.chips > 0);
    if (activePlayers.length < 2) {
      state.nextHandAt = null;
    }
  }

  handleSquidPlayerRemoved(state, playerId, Date.now());
  if (state.phase === 'showdown' && !canStartHand(state)) {
    state.nextHandAt = null;
  }
}

export function rebuyPlayerChipsDetailed(
  state: TableState,
  playerId: string,
  customAddChips?: number
): { ok: boolean; targetChips?: number; addedChips?: number; error?: string } {
  if (state.allowRebuy === false) {
    return { ok: false, error: '本牌桌已禁止补充筹码' };
  }
  const player = state.players.find((p) => p.id === playerId);
  if (!player) {
    return { ok: false, error: '未找到该座位玩家' };
  }
  if (player.inHand && !player.folded && state.phase !== 'waiting' && state.phase !== 'showdown') {
    return { ok: false, error: '本局进行中，暂不可补充筹码' };
  }

  // Custom rebuy: the entered number is ADDED on top of the player's actual remaining chips.
  // Only the added amount is capped (5x table starting chips); the resulting stack is not.
  if (customAddChips !== undefined) {
    if (state.allowCustomRebuy === false) {
      return { ok: false, error: '本牌桌未开启自定义补码金额' };
    }
    if (typeof customAddChips !== 'number' || !Number.isFinite(customAddChips)) {
      return { ok: false, error: '请输入有效的补码金额' };
    }
    const minAdd = Math.max(1, state.bigBlind);
    const maxAdd = getMaxRebuyChips(state.startingChips);
    const add = Math.floor(customAddChips);
    if (add < minAdd || add > maxAdd) {
      return {
        ok: false,
        error: `单次补码金额需在 ${minAdd.toLocaleString()} 至 ${maxAdd.toLocaleString()} 之间`,
      };
    }
    const target = player.chips + add;
    player.chips = target;
    player.lastActionLabel = '补充筹码';
    pushLog(
      state,
      `${player.name} 补码 +${add.toLocaleString()}（筹码达 ${target.toLocaleString()}）`
    );
    return { ok: true, targetChips: target, addedChips: add };
  }

  if (player.chips >= state.startingChips) {
    return { ok: false, error: '当前筹码已满，无需补充' };
  }
  player.chips = state.startingChips;
  player.lastActionLabel = '补充筹码';
  pushLog(state, `${player.name} 补充了筹码至 ${state.startingChips}`);
  return { ok: true, targetChips: state.startingChips };
}

export function rebuyPlayerChips(
  state: TableState,
  playerId: string,
  customAddChips?: number
): boolean {
  return rebuyPlayerChipsDetailed(state, playerId, customAddChips).ok;
}

function pushLog(state: TableState, message: string): void {
  state.actionLog.unshift(message);
  if (state.actionLog.length > 24) {
    state.actionLog.length = 24;
  }
}

function recordActionAndPot(
  state: TableState,
  params: {
    playerId: string;
    playerName: string;
    actionType: string;
    actionLabel: string;
    amountAdded: number;
    timestamp: number;
  }
): void {
  const actionItem: HandReplayAction = {
    street: state.phase,
    playerId: params.playerId,
    playerName: params.playerName,
    actionType: params.actionType,
    actionLabel: params.actionLabel,
    amountAdded: params.amountAdded,
    potAfter: state.pot,
    timestamp: params.timestamp,
  };
  state.currentHandActions.push(actionItem);

  if (params.amountAdded > 0) {
    const pt: PotTimelinePoint = {
      step: state.currentPotTimeline.length + 1,
      street: state.phase,
      actorId: params.playerId,
      actorName: params.playerName,
      actionType: params.actionType,
      actionLabel: params.actionLabel,
      amountAdded: params.amountAdded,
      potAfter: state.pot,
      timestamp: params.timestamp,
    };
    state.currentPotTimeline.push(pt);
  }
}

export function canStartHand(state: TableState): boolean {
  if (state.phase !== 'waiting' && state.phase !== 'showdown') {
    return false;
  }
  const eligible = state.players.filter((p) => p.chips > 0);
  return eligible.length >= 2;
}

export function canPauseSoloBotTable(
  state: Pick<TableState, 'players'> | Pick<ClientTableView, 'players'>,
  actorId?: string
): boolean {
  const humans = state.players.filter((p) => !p.isBot);
  const bots = state.players.filter((p) => p.isBot);
  if (humans.length !== 1 || bots.length < 1) {
    return false;
  }
  if (actorId && humans[0].id !== actorId) {
    return false;
  }
  return true;
}

export function setTablePaused(
  state: TableState,
  paused: boolean,
  now: number = Date.now(),
  options?: { force?: boolean }
): { ok: boolean; changed: boolean; error?: string } {
  if (paused) {
    if (!options?.force && !canPauseSoloBotTable(state)) {
      return {
        ok: false,
        changed: false,
        error: '仅在除你以外全部为陪练时可使用暂停功能',
      };
    }
    if (state.isPaused) {
      return { ok: true, changed: false };
    }
    if (
      state.phase !== 'waiting' &&
      state.phase !== 'showdown' &&
      !state.allInRunout &&
      state.currentTurnPlayerId &&
      state.turnDeadline !== null
    ) {
      state.pausedTurnRemainingMs = Math.max(1000, state.turnDeadline - now);
      state.turnDeadline = null;
    } else {
      state.pausedTurnRemainingMs = null;
    }

    if (state.phase === 'showdown' && state.autoNextHandEnabled && state.nextHandAt !== null) {
      state.pausedNextHandRemainingMs = Math.max(500, state.nextHandAt - now);
      state.nextHandAt = null;
    } else {
      state.pausedNextHandRemainingMs = null;
    }

    if (
      state.blindEscalation &&
      state.blindEscalation.config.mode === 'time' &&
      state.blindEscalation.nextLevelAt !== null
    ) {
      state.blindEscalation.pausedRemainingMs = Math.max(
        1000,
        state.blindEscalation.nextLevelAt - now
      );
      state.blindEscalation.nextLevelAt = null;
    }

    state.isPaused = true;
    return { ok: true, changed: true };
  }

  if (!state.isPaused) {
    return { ok: true, changed: false };
  }

  state.isPaused = false;
  if (
    state.phase !== 'waiting' &&
    state.phase !== 'showdown' &&
    !state.allInRunout &&
    state.currentTurnPlayerId
  ) {
    if (state.pausedTurnRemainingMs !== null) {
      state.turnDeadline = now + Math.max(1000, state.pausedTurnRemainingMs);
    } else if (state.turnTimeoutSec > 0 && state.turnDeadline === null) {
      state.turnDeadline = computeTurnDeadline(state, now);
    }
  }
  state.pausedTurnRemainingMs = null;

  if (state.phase === 'showdown' && state.autoNextHandEnabled && state.pausedNextHandRemainingMs !== null) {
    state.nextHandAt = now + Math.max(500, state.pausedNextHandRemainingMs);
  }
  state.pausedNextHandRemainingMs = null;

  if (
    state.blindEscalation &&
    state.blindEscalation.config.mode === 'time' &&
    state.blindEscalation.pausedRemainingMs !== null
  ) {
    state.blindEscalation.nextLevelAt = now + Math.max(1000, state.blindEscalation.pausedRemainingMs);
    state.blindEscalation.pausedRemainingMs = null;
  }

  return { ok: true, changed: true };
}

export function startNewHand(
  state: TableState,
  rng: () => number = Math.random,
  now: number = Date.now(),
  options: EngineOptions = {}
): { ok: boolean; error?: string } {
  if (state.isPaused) {
    return { ok: false, error: '牌局已暂停，请先继续牌局' };
  }
  let eligible = getSortedPlayers(state).filter((p) => p.chips > 0);
  if (eligible.length < 2) {
    return { ok: false, error: '至少需要 2 名有筹码的玩家才能开始牌局' };
  }

  if (state.hasPendingBlindSchedule) {
    const baseSb = state.pendingBlinds?.smallBlind ?? state.smallBlind;
    const baseBb = state.pendingBlinds?.bigBlind ?? state.bigBlind;
    const sanitized = sanitizeBlindScheduleConfig(state.pendingBlindSchedule, baseSb, baseBb);
    state.blindEscalation = createBlindEscalationState(sanitized, now, false);
    state.hasPendingBlindSchedule = false;
    state.pendingBlindSchedule = undefined;
    state.pendingBlinds = null;
    state.pendingAnte = null;
    state.pendingAnteMode = null;
    if (state.blindEscalation) {
      const lv0 = state.blindEscalation.config.levels[0];
      state.smallBlind = lv0.smallBlind;
      state.bigBlind = lv0.bigBlind;
      state.anteMode = state.blindEscalation.config.anteMode;
      state.ante = lv0.ante;
    }
  } else {
    if (state.pendingBlinds) {
      state.smallBlind = state.pendingBlinds.smallBlind;
      state.bigBlind = state.pendingBlinds.bigBlind;
      state.pendingBlinds = null;
      // Explicit manual blind override disables conflicting automatic schedule
      state.blindEscalation = null;
    }
    if (state.pendingAnteMode !== undefined && state.pendingAnteMode !== null) {
      state.anteMode = state.pendingAnteMode;
      state.pendingAnteMode = null;
    }
    if (state.pendingAnte !== undefined && state.pendingAnte !== null) {
      state.ante = state.anteMode === 'none' ? 0 : Math.min(state.bigBlind, state.pendingAnte);
      state.pendingAnte = null;
    }
  }

  // Advance blind escalation schedule if active
  if (state.blindEscalation && state.blindEscalation.config.mode !== 'off') {
    const esc = state.blindEscalation;
    const { config } = esc;
    const maxLevelIdx = Math.max(0, config.levels.length - 1);
    let leveledUp = false;

    if (config.mode === 'hands') {
      if (state.handNumber > 0 && esc.handsAtCurrentLevel >= config.intervalHands && esc.currentLevelIndex < maxLevelIdx) {
        esc.currentLevelIndex += 1;
        esc.handsAtCurrentLevel = 0;
        leveledUp = true;
      }
      esc.handsAtCurrentLevel += 1;
    } else if (config.mode === 'time') {
      if (state.handNumber === 0 || esc.levelStartedAt === null || esc.nextLevelAt === null) {
        esc.levelStartedAt = now;
        esc.nextLevelAt = esc.currentLevelIndex < maxLevelIdx ? now + config.intervalSec * 1000 : null;
      } else if (now >= esc.nextLevelAt && esc.currentLevelIndex < maxLevelIdx) {
        esc.currentLevelIndex += 1;
        esc.handsAtCurrentLevel = 0;
        esc.levelStartedAt = now;
        esc.nextLevelAt = esc.currentLevelIndex < maxLevelIdx ? now + config.intervalSec * 1000 : null;
        leveledUp = true;
      }
      esc.handsAtCurrentLevel += 1;
    }

    const activeLevel = config.levels[Math.min(esc.currentLevelIndex, maxLevelIdx)];
    if (activeLevel) {
      state.smallBlind = activeLevel.smallBlind;
      state.bigBlind = activeLevel.bigBlind;
      state.anteMode = config.anteMode;
      state.ante = config.anteMode === 'none' ? 0 : activeLevel.ante;
      if (leveledUp) {
        const anteSuffix =
          state.ante > 0
            ? ` · ${state.anteMode === 'bb_ante' ? '大盲前注' : '前注'} ${state.ante}`
            : '';
        pushLog(
          state,
          `⬆ 盲注升级至 Level ${esc.currentLevelIndex + 1} (${state.smallBlind}/${state.bigBlind}${anteSuffix})`
        );
      }
    }
  }

  if (startSquidRoundIfNeeded(state, eligible, now)) {
    eligible = getSortedPlayers(state).filter((p) => p.chips > 0);
  }

  const bombPotPlan = prepareBonusGamesForHandStart(state, eligible.length);

  state.handNumber += 1;
  state.phase = 'preflop';
  state.allInRunout = false;
  state.nextHandAt = null;
  state.pausedTurnRemainingMs = null;
  state.pausedNextHandRemainingMs = null;
  state.pot = 0;
  state.antePot = 0;
  state.deadContributions = [];
  state.currentBet = 0;
  state.lastFullBet = state.bigBlind;
  state.minRaise = state.bigBlind;
  state.raiseLockedPlayerIds = [];
  state.communityCards = [];
  state.winners = [];
  state.currentPotTimeline = [];
  state.currentHandActions = [];
  state.currentHandVpipIds = [];
  state.currentHandRecorded = false;
  state.deck = createDeck(rng, options.intRng);

  for (const p of state.players) {
    p.holeCards = [];
    p.inHand = p.chips > 0;
    p.folded = !p.inHand;
    p.allIn = false;
    p.revealed = false;
    p.currentBet = 0;
    p.totalContributed = 0;
    p.anteContributed = 0;
    p.actedThisRound = false;
    p.lastActionLabel = undefined;
  }

  // Resolve Dealer / SB / BB seats (respecting any one-shot manual blind target, then resuming clockwise rotation)
  const resolvedSeats = resolveNextHandSeats(state);
  state.manualBlindTarget = null;

  const dealer = state.players.find((p) => p.seatIndex === resolvedSeats.dealerSeatIndex)!;
  const sbPlayer = state.players.find((p) => p.seatIndex === resolvedSeats.smallBlindSeatIndex)!;
  const bbPlayer = state.players.find((p) => p.seatIndex === resolvedSeats.bigBlindSeatIndex)!;

  state.dealerSeatIndex = dealer.seatIndex;
  state.smallBlindSeatIndex = sbPlayer.seatIndex;
  state.bigBlindSeatIndex = bbPlayer.seatIndex;

  if (bombPotPlan.isBombPot && bombPotPlan.bombPotAnteChips > 0) {
    // Bomb Pot: every eligible player posts fixed bomb pot contribution into main/side pots,
    // skip preflop completely, and deal 3 flop cards directly (first actor left of Dealer).
    for (const p of eligible) {
      const actual = Math.min(p.chips, bombPotPlan.bombPotAnteChips);
      if (actual <= 0) continue;
      p.chips -= actual;
      p.totalContributed += actual;
      state.pot += actual;
      if (p.chips === 0) {
        p.allIn = true;
        p.lastActionLabel = `炸弹全下 ${actual}`;
      } else {
        p.lastActionLabel = `炸弹底池 ${actual}`;
      }
      recordActionAndPot(state, {
        playerId: p.id,
        playerName: p.name,
        actionType: 'ante',
        actionLabel: p.lastActionLabel,
        amountAdded: actual,
        timestamp: now,
      });
    }

    const inHandSorted = getSortedPlayers(state).filter((p) => p.inHand);
    const sbIdx = inHandSorted.findIndex((p) => p.seatIndex === sbPlayer.seatIndex);
    const dealOrder =
      sbIdx >= 0
        ? [...inHandSorted.slice(sbIdx), ...inHandSorted.slice(0, sbIdx)]
        : inHandSorted;
    for (let round = 0; round < 2; round++) {
      for (const p of dealOrder) {
        const card = state.deck.pop();
        if (card) p.holeCards.push(card);
      }
    }

    state.phase = 'flop';
    state.currentBet = 0;
    state.lastFullBet = 0;
    state.minRaise = state.bigBlind;
    dealCommunityCards(state, 3);
    pushLog(
      state,
      `--- 第 ${state.handNumber} 局 💣 炸弹底池 (每人投入 ${bombPotPlan.bombPotAnteChips} · 跳过翻前直接发翻牌) ---`
    );

    const firstPostflopActor = findNextSeatPlayer(
      state.players,
      state.dealerSeatIndex,
      (p) => p.inHand && !p.folded && !p.allIn
    );
    if (firstPostflopActor && countPlayersAbleToAct(state) >= 2) {
      state.currentTurnPlayerId = firstPostflopActor.id;
      state.turnDeadline = computeTurnDeadline(state, now);
    } else if (options.stepAllIn) {
      state.allInRunout = true;
      state.currentTurnPlayerId = null;
      state.turnDeadline = null;
    } else {
      runOutToShowdown(state, now);
    }
    return { ok: true };
  }

  // Classic ante is posted by all active players before blinds
  const effectiveAnte = Math.max(0, Math.floor(state.ante ?? 0));
  const effectiveAnteMode: AnteMode = state.anteMode ?? 'none';
  if (effectiveAnte > 0 && effectiveAnteMode === 'classic_ante') {
    for (const p of eligible) {
      postAnte(state, p, effectiveAnte, '前注', now);
    }
  }

  postBlind(state, sbPlayer, state.smallBlind, '小盲', now);
  postBlind(state, bbPlayer, state.bigBlind, '大盲', now);

  // WSOP/TDA BB-first rule: BB covers live Big Blind first, then posts BB Ante from remaining chips
  if (effectiveAnte > 0 && effectiveAnteMode === 'bb_ante' && bbPlayer.chips > 0) {
    postAnte(state, bbPlayer, effectiveAnte, '大盲前注', now);
  }

  // Official No-Limit Hold'em: in 3+ player pots, opening call remains full bigBlind even if BB is short-stacked all-in,
  // unless fewer than 2 players remain able to act after antes/blinds (so no lone player is forced to call a phantom blind).
  state.currentBet =
    eligible.length === 2 || countPlayersAbleToAct(state) < 2
      ? Math.max(sbPlayer.currentBet, bbPlayer.currentBet)
      : state.bigBlind;
  state.lastFullBet = state.currentBet;

  // Deal 2 hole cards clockwise starting from Small Blind (first active seat left of Dealer)
  const inHandSorted = getSortedPlayers(state).filter((p) => p.inHand);
  const sbIdx = inHandSorted.findIndex((p) => p.seatIndex === sbPlayer.seatIndex);
  const dealOrder =
    sbIdx >= 0
      ? [...inHandSorted.slice(sbIdx), ...inHandSorted.slice(0, sbIdx)]
      : inHandSorted;

  for (let round = 0; round < 2; round++) {
    for (const p of dealOrder) {
      const card = state.deck.pop();
      if (card) p.holeCards.push(card);
    }
  }

  const anteLogText =
    effectiveAnte > 0 && effectiveAnteMode !== 'none'
      ? ` · ${effectiveAnteMode === 'bb_ante' ? '大盲前注' : '前注'} ${effectiveAnte}`
      : '';
  pushLog(state, `--- 第 ${state.handNumber} 局开始 (盲注 ${state.smallBlind}/${state.bigBlind}${anteLogText}) ---`);

  // Determine first actor preflop
  const firstCandidate =
    eligible.length === 2
      ? sbPlayer
      : findNextSeatPlayer(state.players, bbPlayer.seatIndex, (p) => p.inHand && !p.folded && !p.allIn);

  if (firstCandidate && !firstCandidate.allIn && countPlayersAbleToAct(state) >= 2) {
    state.currentTurnPlayerId = firstCandidate.id;
    state.turnDeadline = computeTurnDeadline(state, now);
  } else if (
    firstCandidate &&
    !firstCandidate.allIn &&
    firstCandidate.currentBet < state.currentBet
  ) {
    state.currentTurnPlayerId = firstCandidate.id;
    state.turnDeadline = computeTurnDeadline(state, now);
  } else if (options.stepAllIn) {
    state.allInRunout = true;
    state.currentTurnPlayerId = null;
    state.turnDeadline = null;
  } else {
    runOutToShowdown(state, now);
  }

  return { ok: true };
}

function postAnte(
  state: TableState,
  player: TablePlayer,
  amount: number,
  label: string,
  now: number
): void {
  const actual = Math.min(player.chips, amount);
  if (actual <= 0) return;
  player.chips -= actual;
  player.anteContributed = (player.anteContributed ?? 0) + actual;
  state.antePot = (state.antePot ?? 0) + actual;
  state.pot += actual;
  if (player.chips === 0) {
    player.allIn = true;
    player.lastActionLabel = `${label}全下 ${actual}`;
  } else if (!player.lastActionLabel) {
    player.lastActionLabel = `${label} ${actual}`;
  }
  recordActionAndPot(state, {
    playerId: player.id,
    playerName: player.name,
    actionType: 'ante',
    actionLabel: `${label} ${actual}`,
    amountAdded: actual,
    timestamp: now,
  });
}

function postBlind(
  state: TableState,
  player: TablePlayer,
  amount: number,
  label: string,
  now: number
): void {
  const actual = Math.min(player.chips, amount);
  if (actual <= 0) return;
  player.chips -= actual;
  player.currentBet += actual;
  player.totalContributed += actual;
  state.pot += actual;
  if (player.chips === 0) {
    player.allIn = true;
    player.lastActionLabel = `${label}全下 ${actual}`;
  } else {
    player.lastActionLabel = `${label} ${actual}`;
  }
  recordActionAndPot(state, {
    playerId: player.id,
    playerName: player.name,
    actionType: 'blind',
    actionLabel: player.lastActionLabel,
    amountAdded: actual,
    timestamp: now,
  });
}

function countNonFoldedPlayers(state: TableState): number {
  return state.players.filter((p) => p.inHand && !p.folded).length;
}

function countPlayersAbleToAct(state: TableState): number {
  return state.players.filter((p) => p.inHand && !p.folded && !p.allIn).length;
}

export function getAvailableActions(state: TableState, playerId: string): AvailableActions | null {
  if (
    state.phase === 'waiting' ||
    state.phase === 'showdown' ||
    state.allInRunout ||
    state.currentTurnPlayerId !== playerId
  ) {
    return null;
  }

  const player = state.players.find((p) => p.id === playerId);
  if (!player || !player.inHand || player.folded || player.allIn) {
    return null;
  }

  const toCall = Math.max(0, state.currentBet - player.currentBet);
  const canCheck = toCall === 0;
  const canCall = toCall > 0;
  const callAmount = Math.min(toCall, player.chips);

  const maxTotalBet = player.currentBet + player.chips;
  const isOpeningBet = state.currentBet === 0;
  const isRaiseLocked = state.raiseLockedPlayerIds.includes(playerId);
  const minRaiseTarget = Math.min(
    maxTotalBet,
    isOpeningBet ? state.bigBlind : state.currentBet + state.minRaise
  );
  const canRaise = !isRaiseLocked && maxTotalBet > state.currentBet &&
    state.players.some(p => p.id !== playerId && p.inHand && !p.folded && !p.allIn &&
      p.currentBet + p.chips > state.currentBet);

  return {
    canFold: true,
    canCheck,
    canCall,
    callAmount,
    canRaise,
    isOpeningBet,
    minRaiseTo: minRaiseTarget,
    maxRaiseTo: maxTotalBet,
  };
}

export function applyPlayerAction(
  state: TableState,
  playerId: string,
  action: PlayerAction,
  now: number = Date.now(),
  options: EngineOptions = {}
): { ok: boolean; error?: string; handFinished?: boolean } {
  if (state.isPaused) {
    return { ok: false, error: '牌局已暂停，请先继续牌局' };
  }
  const available = getAvailableActions(state, playerId);
  if (!available) {
    return { ok: false, error: '当前不是你的行动回合' };
  }

  const player = state.players.find((p) => p.id === playerId)!;

  if (action.type === 'fold') {
    player.folded = true;
    player.actedThisRound = true;
    player.lastActionLabel = '弃牌';
    pushLog(state, `${player.name} 弃牌`);
    recordActionAndPot(state, {
      playerId: player.id,
      playerName: player.name,
      actionType: 'fold',
      actionLabel: '弃牌',
      amountAdded: 0,
      timestamp: now,
    });
  } else if (action.type === 'check') {
    if (!available.canCheck) {
      return { ok: false, error: '当前需要跟注或弃牌，不能让牌' };
    }
    player.actedThisRound = true;
    player.lastActionLabel = '让牌';
    pushLog(state, `${player.name} 让牌`);
    recordActionAndPot(state, {
      playerId: player.id,
      playerName: player.name,
      actionType: 'check',
      actionLabel: '让牌',
      amountAdded: 0,
      timestamp: now,
    });
  } else if (action.type === 'call') {
    if (!available.canCall) {
      player.actedThisRound = true;
      player.lastActionLabel = '让牌';
      pushLog(state, `${player.name} 让牌`);
      recordActionAndPot(state, {
        playerId: player.id,
        playerName: player.name,
        actionType: 'check',
        actionLabel: '让牌',
        amountAdded: 0,
        timestamp: now,
      });
    } else {
      const paid = available.callAmount;
      player.chips -= paid;
      player.currentBet += paid;
      player.totalContributed += paid;
      state.pot += paid;
      player.actedThisRound = true;
      if (state.phase === 'preflop' && !state.currentHandVpipIds.includes(player.id)) {
        state.currentHandVpipIds.push(player.id);
      }
      if (player.chips === 0) {
        player.allIn = true;
        player.lastActionLabel = `全下 ${player.currentBet}`;
        pushLog(state, `${player.name} 跟注全下 ${paid}`);
      } else {
        player.lastActionLabel = `跟注 ${paid}`;
        pushLog(state, `${player.name} 跟注 ${paid}`);
      }
      recordActionAndPot(state, {
        playerId: player.id,
        playerName: player.name,
        actionType: player.allIn ? 'allin' : 'call',
        actionLabel: player.lastActionLabel,
        amountAdded: paid,
        timestamp: now,
      });
    }
  } else if (action.type === 'raise') {
    if (!available.canRaise) {
      return { ok: false, error: '当前筹码不足以加注' };
    }
    if (
      action.amount !== undefined &&
      (typeof action.amount !== 'number' || !Number.isFinite(action.amount))
    ) {
      return { ok: false, error: '加注金额无效' };
    }
    const targetBet = Math.floor(action.amount ?? available.minRaiseTo);
    const clampedTarget = Math.max(
      available.minRaiseTo,
      Math.min(available.maxRaiseTo, targetBet)
    );
    const addedChips = clampedTarget - player.currentBet;
    if (!Number.isFinite(addedChips) || addedChips <= 0) {
      return { ok: false, error: '加注金额无效' };
    }

    const prevCurrentBet = state.currentBet;
    const isOpeningBet = prevCurrentBet === 0;
    const deltaFromFullBet = clampedTarget - state.lastFullBet;
    const isFullRaise = isOpeningBet
      ? clampedTarget >= state.bigBlind
      : deltaFromFullBet >= state.minRaise;

    player.chips -= addedChips;
    player.currentBet = clampedTarget;
    player.totalContributed += addedChips;
    state.pot += addedChips;
    player.actedThisRound = true;

    if (state.phase === 'preflop' && !state.currentHandVpipIds.includes(player.id)) {
      state.currentHandVpipIds.push(player.id);
    }

    if (clampedTarget > prevCurrentBet) {
      state.currentBet = clampedTarget;

      if (isFullRaise) {
        state.minRaise = isOpeningBet
          ? Math.max(state.bigBlind, clampedTarget)
          : deltaFromFullBet;
        state.lastFullBet = clampedTarget;
        state.raiseLockedPlayerIds = [];
        for (const other of state.players) {
          if (other.id !== player.id && other.inHand && !other.folded && !other.allIn) {
            other.actedThisRound = false;
          }
        }
      } else {
        // WSOP/TDA Rule 47: an incomplete (short) all-in raise does NOT lower minRaise
        // and does NOT reopen raising for players who already acted on the last full bet.
        for (const other of state.players) {
          if (
            other.id !== player.id &&
            other.inHand &&
            !other.folded &&
            !other.allIn &&
            other.actedThisRound &&
            !state.raiseLockedPlayerIds.includes(other.id)
          ) {
            state.raiseLockedPlayerIds.push(other.id);
          }
        }
      }
    }

    if (player.chips === 0) {
      player.allIn = true;
      player.lastActionLabel = `全下 ${clampedTarget}`;
      pushLog(state, `${player.name} 全下至 ${clampedTarget}`);
    } else if (isOpeningBet) {
      player.lastActionLabel = `下注 ${clampedTarget}`;
      pushLog(state, `${player.name} 下注 ${clampedTarget}`);
    } else {
      player.lastActionLabel = `加注至 ${clampedTarget}`;
      pushLog(state, `${player.name} 加注至 ${clampedTarget}`);
    }
    recordActionAndPot(state, {
      playerId: player.id,
      playerName: player.name,
      actionType: player.allIn ? 'allin' : isOpeningBet ? 'bet' : 'raise',
      actionLabel: player.lastActionLabel,
      amountAdded: addedChips,
      timestamp: now,
    });
  } else {
    // Runtime callers (e.g. WebSocket payloads) can send an unknown action type.
    // Reject it before advancing, otherwise the turn would silently pass (or be
    // re-armed to the same player) and the turn deadline would be refreshed.
    return { ok: false, error: '未知操作类型' };
  }

  return advanceAfterAction(state, player.seatIndex, now, options);
}

function checkAndAdvanceAfterPassiveFold(
  state: TableState,
  options: EngineOptions = {}
): void {
  const now = Date.now();
  if (countNonFoldedPlayers(state) <= 1) {
    resolveFoldWin(state, now);
    return;
  }

  // If a passive fold reduced able-to-act players below 2 and all remaining bets are matched,
  // avoid prompting a lone non-all-in player into a dry street — advance into all-in runout/showdown.
  const ableToAct = state.players.filter((p) => p.inHand && !p.folded && !p.allIn);
  const pendingActors = ableToAct.filter(
    (p) => !p.actedThisRound || p.currentBet < state.currentBet
  );
  if (ableToAct.length < 2 && pendingActors.length === 0) {
    if (options.stepAllIn && state.phase !== 'river') {
      state.allInRunout = true;
      state.currentTurnPlayerId = null;
      state.turnDeadline = null;
      return;
    }
    runOutToShowdown(state, now);
  }
}

function advanceAfterAction(
  state: TableState,
  lastActorSeatIndex: number,
  now: number,
  options: EngineOptions = {}
): { ok: boolean; handFinished?: boolean } {
  // 1. Only one non-folded player left -> instant pot win
  if (countNonFoldedPlayers(state) <= 1) {
    resolveFoldWin(state, now);
    return { ok: true, handFinished: true };
  }

  // 2. Check if betting round is complete
  const ableToAct = state.players.filter((p) => p.inHand && !p.folded && !p.allIn);
  const pendingActors = ableToAct.filter(
    (p) => !p.actedThisRound || p.currentBet < state.currentBet
  );

  if (pendingActors.length > 0) {
    const nextActor = findNextSeatPlayer(
      state.players,
      lastActorSeatIndex,
      (p) => p.inHand && !p.folded && !p.allIn && (!p.actedThisRound || p.currentBet < state.currentBet)
    );
    if (nextActor) {
      state.currentTurnPlayerId = nextActor.id;
      state.turnDeadline = computeTurnDeadline(state, now);
      return { ok: true, handFinished: false };
    }
  }

  // Betting round finished!
  // If fewer than 2 players can act (others are all-in), run out remaining community cards
  if (ableToAct.length < 2) {
    if (options.stepAllIn && state.phase !== 'river') {
      state.allInRunout = true;
      state.currentTurnPlayerId = null;
      state.turnDeadline = null;
      return { ok: true, handFinished: false };
    }
    runOutToShowdown(state, now);
    return { ok: true, handFinished: true };
  }

  // Otherwise advance to next street
  advanceToNextStreet(state, now, options);
  return { ok: true, handFinished: state.phase === 'showdown' };
}

function resetStreetBets(state: TableState): void {
  for (const p of state.players) {
    p.currentBet = 0;
    p.actedThisRound = false;
    if (p.inHand && !p.folded && !p.allIn) {
      p.lastActionLabel = undefined;
    }
  }
  state.currentBet = 0;
  state.lastFullBet = 0;
  state.minRaise = state.bigBlind;
  state.raiseLockedPlayerIds = [];
}

function advanceToNextStreet(
  state: TableState,
  now: number,
  options: EngineOptions = {}
): void {
  resetStreetBets(state);

  if (state.phase === 'preflop') {
    state.phase = 'flop';
    dealCommunityCards(state, 3);
    pushLog(state, '发出翻牌 (Flop)');
  } else if (state.phase === 'flop') {
    state.phase = 'turn';
    dealCommunityCards(state, 1);
    pushLog(state, '发出转牌 (Turn)');
  } else if (state.phase === 'turn') {
    state.phase = 'river';
    dealCommunityCards(state, 1);
    pushLog(state, '发出河牌 (River)');
  } else if (state.phase === 'river') {
    resolveShowdown(state, now);
    return;
  }

  const firstPostflopActor = findNextSeatPlayer(
    state.players,
    state.dealerSeatIndex,
    (p) => p.inHand && !p.folded && !p.allIn
  );

  if (!firstPostflopActor || countPlayersAbleToAct(state) < 2) {
    if (options.stepAllIn && state.phase !== 'river') {
      state.allInRunout = true;
      state.currentTurnPlayerId = null;
      state.turnDeadline = null;
      return;
    }
    runOutToShowdown(state, now);
    return;
  }

  state.currentTurnPlayerId = firstPostflopActor.id;
  state.turnDeadline = computeTurnDeadline(state, now);
}

/**
 * Advances exactly ONE community street during an active All-in automatic runout.
 */
export function advanceAllInRunoutStep(
  state: TableState,
  now: number = Date.now()
): { ok: boolean; street?: StreetPhase; finished: boolean } {
  if (state.isPaused) {
    return { ok: false, finished: false };
  }
  if (!state.allInRunout || state.phase === 'waiting' || state.phase === 'showdown') {
    return { ok: false, finished: state.phase === 'showdown' };
  }

  resetStreetBets(state);

  if (state.phase === 'preflop') {
    state.phase = 'flop';
    dealCommunityCards(state, 3);
    pushLog(state, 'All-in 自动发出翻牌 (Flop)');
    return { ok: true, street: 'flop', finished: false };
  }
  if (state.phase === 'flop') {
    state.phase = 'turn';
    dealCommunityCards(state, 1);
    pushLog(state, 'All-in 自动发出转牌 (Turn)');
    return { ok: true, street: 'turn', finished: false };
  }
  if (state.phase === 'turn') {
    state.phase = 'river';
    dealCommunityCards(state, 1);
    pushLog(state, 'All-in 自动发出河牌 (River)');
    return { ok: true, street: 'river', finished: false };
  }

  state.allInRunout = false;
  resolveShowdown(state, now);
  return { ok: true, street: 'showdown', finished: true };
}

/**
 * Allows a seated player to voluntarily reveal their hole cards at showdown / hand end.
 */
export function revealPlayerCards(
  state: TableState,
  playerId: string
): { ok: boolean; error?: string } {
  if (state.phase !== 'showdown') {
    return { ok: false, error: '仅可在牌局结束后亮牌' };
  }
  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.holeCards.length !== 2) {
    return { ok: false, error: '当前没有可展示的底牌' };
  }
  if (player.revealed) {
    return { ok: true };
  }
  player.revealed = true;
  player.lastActionLabel = '亮牌';
  pushLog(state, `${player.name} 亮出了手牌`);

  const latestRecord = state.handHistory[state.handHistory.length - 1];
  if (latestRecord && latestRecord.handNumber === state.handNumber) {
    const snap = latestRecord.players.find((sp) => sp.id === playerId);
    if (snap) {
      snap.revealed = true;
      snap.holeCards = [...player.holeCards];
    }
  }
  return { ok: true };
}

/**
 * Reveals all in-hand bots' hole cards for the current finished showdown hand
 * (used when the host enables botAutoReveal while already at showdown).
 */
export function revealAllBotCardsInShowdown(state: TableState): boolean {
  if (state.phase !== 'showdown') return false;
  let changed = false;
  const latestRecord = state.handHistory[state.handHistory.length - 1];
  const matchesCurrentHand = Boolean(latestRecord && latestRecord.handNumber === state.handNumber);

  for (const p of state.players) {
    if (!p.isBot || !p.inHand || p.holeCards.length !== 2) continue;
    if (!p.revealed) {
      p.revealed = true;
      changed = true;
    }
    if (matchesCurrentHand && latestRecord) {
      const snap = latestRecord.players.find((sp) => sp.id === p.id);
      if (snap && !snap.revealed) {
        snap.revealed = true;
        snap.holeCards = [...p.holeCards];
        changed = true;
      }
    }
  }
  return changed;
}

function dealCommunityCards(state: TableState, count: number): void {
  if (state.deck.length > count) {
    state.deck.pop();
  }
  for (let i = 0; i < count; i++) {
    const card = state.deck.pop();
    if (card) state.communityCards.push(card);
  }
}

function runOutToShowdown(state: TableState, now: number): void {
  while (state.communityCards.length < 5 && state.deck.length > 0) {
    const needed = state.communityCards.length === 0 ? 3 : 1;
    dealCommunityCards(state, Math.min(needed, 5 - state.communityCards.length));
  }
  resolveShowdown(state, now);
}

function finalizeHandReplayAndStats(state: TableState, now: number): void {
  if (state.currentHandRecorded) return;
  state.currentHandRecorded = true;

  const winnerMap = new Map(state.winners.map((w) => [w.playerId, w]));
  const nonFoldedCount = countNonFoldedPlayers(state);
  const wonByFoldOnly = nonFoldedCount <= 1;

  for (const p of state.players) {
    if (!p.inHand) continue;
    const prev = state.playerStats[p.id] ?? {
      playerId: p.id,
      playerName: p.name,
      handsPlayed: 0,
      vpipHands: 0,
      handsWon: 0,
      showdownReached: 0,
      showdownWon: 0,
      sessionNetChips: 0,
    };
    prev.playerName = p.name;
    prev.handsPlayed += 1;
    if (state.currentHandVpipIds.includes(p.id)) {
      prev.vpipHands += 1;
    }
    const w = winnerMap.get(p.id);
    const won = Boolean(w);
    const totalInvested = p.totalContributed + (p.anteContributed ?? 0);
    const handNet = w ? w.netChange : -totalInvested;
    prev.sessionNetChips = (prev.sessionNetChips ?? 0) + handNet;
    if (won) {
      prev.handsWon += 1;
    }
    if (!wonByFoldOnly && !p.folded) {
      prev.showdownReached += 1;
      if (won) {
        prev.showdownWon += 1;
      }
    }
    state.playerStats[p.id] = prev;
  }

  if (state.botAutoReveal) {
    for (const p of state.players) {
      if (p.isBot && p.inHand && p.holeCards.length === 2) {
        p.revealed = true;
      }
    }
  }

  const record: HandReplayRecord = {
    handNumber: state.handNumber,
    timestamp: now,
    smallBlind: state.smallBlind,
    bigBlind: state.bigBlind,
    pot: state.pot,
    dealerSeatIndex: state.dealerSeatIndex,
    smallBlindSeatIndex: state.smallBlindSeatIndex,
    bigBlindSeatIndex: state.bigBlindSeatIndex,
    communityCards: [...state.communityCards],
    winners: [...state.winners],
    players: getSortedPlayers(state)
      .filter((p) => p.inHand)
      .map((p) => {
        const w = winnerMap.get(p.id);
        const totalInvested = p.totalContributed + (p.anteContributed ?? 0);
        const netChange = w ? w.netChange : -totalInvested;
        const autoPublic = !wonByFoldOnly && !p.folded;
        return {
          id: p.id,
          name: p.name,
          avatar: p.avatar,
          seatIndex: p.seatIndex,
          chipsAfter: p.chips,
          netChange,
          folded: p.folded,
          allIn: p.allIn,
          revealed: Boolean(p.revealed || autoPublic),
          holeCards: p.holeCards.length > 0 ? [...p.holeCards] : null,
        };
      }),
    actions: [...state.currentHandActions],
    potTimeline: [...state.currentPotTimeline],
  };

  state.handHistory.push(record);
  if (state.handHistory.length > MAX_HAND_HISTORY) {
    state.handHistory.splice(0, state.handHistory.length - MAX_HAND_HISTORY);
  }

  processSquidGameOnHandEnd(state, now);
  processBonusGamesOnHandEnd(state, now);

  state.nextHandAt =
    state.autoNextHandEnabled && canStartHand(state)
      ? now + AUTO_NEXT_HAND_DELAY_MS
      : null;
}

function resolveFoldWin(state: TableState, now: number = Date.now()): void {
  const winner = state.players.find((p) => p.inHand && !p.folded);
  state.phase = 'showdown';
  state.allInRunout = false;
  state.currentTurnPlayerId = null;
  state.turnDeadline = null;

  if (!winner) return;

  // Official rule: refund any uncalled excess bet above the highest other contribution
  const otherContribs = [
    ...state.players.filter((p) => p.id !== winner.id).map((p) => p.totalContributed),
    ...(state.deadContributions ?? []),
  ];
  const maxOtherContrib = otherContribs.length > 0 ? Math.max(0, ...otherContribs) : 0;
  const uncalledExcess = Math.max(0, winner.totalContributed - maxOtherContrib);
  if (uncalledExcess > 0) {
    winner.chips += uncalledExcess;
    winner.totalContributed = Math.max(0, winner.totalContributed - uncalledExcess);
    state.pot = Math.max(0, state.pot - uncalledExcess);
    // Uncalled shove is NOT a contested all-in (prevents free all-in achievement farming)
    if (winner.chips > 0) {
      winner.allIn = false;
    }
    const refundStreet =
      state.currentPotTimeline.length > 0
        ? state.currentPotTimeline[state.currentPotTimeline.length - 1].street
        : 'preflop';
    state.currentPotTimeline.push({
      step: state.currentPotTimeline.length + 1,
      street: refundStreet,
      actorId: winner.id,
      actorName: winner.name,
      actionType: 'refund',
      actionLabel: `退回超额 ${uncalledExcess}`,
      amountAdded: -uncalledExcess,
      potAfter: state.pot,
      timestamp: now,
    });
  }

  const totalPot = state.pot;
  winner.chips += totalPot;
  const totalInvested = winner.totalContributed + (winner.anteContributed ?? 0);
  const netChange = totalPot - totalInvested;

  state.winners = [
    {
      playerId: winner.id,
      playerName: winner.name,
      amount: totalPot,
      handName: '对手全部弃牌',
      bestCards: [],
      netChange,
    },
  ];
  pushLog(state, `${winner.name} 赢得底池 ${totalPot}（对手弃牌）`);
  finalizeHandReplayAndStats(state, now);
}

function resolveShowdown(state: TableState, now: number = Date.now()): void {
  state.phase = 'showdown';
  state.allInRunout = false;
  state.currentTurnPlayerId = null;
  state.turnDeadline = null;

  const contenders = state.players.filter((p) => p.inHand && !p.folded);
  if (contenders.length === 0) return;

  const evals = new Map<string, ReturnType<typeof evaluateBestHand>>();
  for (const p of contenders) {
    evals.set(p.id, evaluateBestHand([...p.holeCards, ...state.communityCards]));
  }

  const deadContribs = (state.deadContributions ?? []).filter((c) => c > 0);
  const levels = Array.from(
    new Set([
      ...state.players.filter((p) => p.totalContributed > 0).map((p) => p.totalContributed),
      ...deadContribs,
    ])
  ).sort((a, b) => a - b);

  const payouts = new Map<string, number>();
  for (const p of state.players) {
    payouts.set(p.id, 0);
  }

  // Dead antes always belong to the Main Pot (all contenders are eligible, never refunded as uncalled bet)
  let remainingAntePot = Math.max(0, state.antePot ?? 0);
  if (levels.length === 0 && remainingAntePot > 0) {
    let bestScore = -1;
    let anteWinners: TablePlayer[] = [];
    for (const p of contenders) {
      const score = evals.get(p.id)!.score;
      if (score > bestScore) {
        bestScore = score;
        anteWinners = [p];
      } else if (score === bestScore) {
        anteWinners.push(p);
      }
    }
    const baseShare = Math.floor(remainingAntePot / anteWinners.length);
    let remainder = remainingAntePot % anteWinners.length;
    const seatSpan = Math.max(
      1,
      state.dealerSeatIndex + 1,
      ...state.players.map((p) => p.seatIndex + 1)
    );
    const orderedWinners = [...anteWinners].sort((a, b) => {
      const distA = (((a.seatIndex - state.dealerSeatIndex - 1) % seatSpan) + seatSpan) % seatSpan;
      const distB = (((b.seatIndex - state.dealerSeatIndex - 1) % seatSpan) + seatSpan) % seatSpan;
      return distA - distB;
    });
    for (const w of orderedWinners) {
      const extra = remainder > 0 ? 1 : 0;
      if (remainder > 0) remainder--;
      payouts.set(w.id, (payouts.get(w.id) ?? 0) + baseShare + extra);
    }
    remainingAntePot = 0;
  }

  let prevLevel = 0;
  for (const level of levels) {
    let sliceAmount = 0;
    let deadInSlice = 0;
    const contributorsInSlice: TablePlayer[] = [];
    for (const p of state.players) {
      const sliceContrib = Math.max(0, Math.min(p.totalContributed, level) - prevLevel);
      if (sliceContrib > 0) {
        sliceAmount += sliceContrib;
        contributorsInSlice.push(p);
      }
    }
    for (const dc of deadContribs) {
      const sliceContrib = Math.max(0, Math.min(dc, level) - prevLevel);
      if (sliceContrib > 0) {
        sliceAmount += sliceContrib;
        deadInSlice += sliceContrib;
      }
    }
    prevLevel = level;
    if (sliceAmount === 0) continue;

    let eligible = contenders.filter((p) => p.totalContributed >= level);
    if (eligible.length === 0) {
      // Dead money above the highest contender's contribution rolls into the top eligible tier
      const maxContenderContrib = Math.max(...contenders.map((p) => p.totalContributed));
      eligible = contenders.filter((p) => p.totalContributed === maxContenderContrib);
    }
    if (eligible.length === 0) continue;

    // Official rule: an excess bet slice contributed solely by one player is an uncalled bet refund,
    // NOT a won pot (so it must not credit handsWon / showdownWon or list them as a showdown winner).
    if (
      deadInSlice === 0 &&
      eligible.length === 1 &&
      contributorsInSlice.length === 1 &&
      contributorsInSlice[0].id === eligible[0].id
    ) {
      const refundedPlayer = eligible[0];
      refundedPlayer.chips += sliceAmount;
      refundedPlayer.totalContributed = Math.max(0, refundedPlayer.totalContributed - sliceAmount);
      state.pot = Math.max(0, state.pot - sliceAmount);
      if (refundedPlayer.chips > 0) {
        refundedPlayer.allIn = false;
      }
      const refundStreet =
        state.currentPotTimeline.length > 0
          ? state.currentPotTimeline[state.currentPotTimeline.length - 1].street
          : 'river';
      state.currentPotTimeline.push({
        step: state.currentPotTimeline.length + 1,
        street: refundStreet,
        actorId: refundedPlayer.id,
        actorName: refundedPlayer.name,
        actionType: 'refund',
        actionLabel: `退回超额 ${sliceAmount}`,
        amountAdded: -sliceAmount,
        potAfter: state.pot,
        timestamp: now,
      });
      pushLog(state, `${refundedPlayer.name} 退回未被跟注筹码 ${sliceAmount}`);
      continue;
    }

    if (remainingAntePot > 0) {
      // Main pot receives all dead antes; ensure even contenders all-in via ante alone compete for it
      const mainAnteEligible = contenders;
      if (eligible.length < mainAnteEligible.length) {
        // Award dead ante pot across all non-folded contenders separately from live bet slice
        let bestAnteScore = -1;
        let anteWinners: TablePlayer[] = [];
        for (const p of mainAnteEligible) {
          const score = evals.get(p.id)!.score;
          if (score > bestAnteScore) {
            bestAnteScore = score;
            anteWinners = [p];
          } else if (score === bestAnteScore) {
            anteWinners.push(p);
          }
        }
        const anteBase = Math.floor(remainingAntePot / anteWinners.length);
        let anteRem = remainingAntePot % anteWinners.length;
        const seatSpanAnte = Math.max(
          1,
          state.dealerSeatIndex + 1,
          ...state.players.map((p) => p.seatIndex + 1)
        );
        const orderedAnteWinners = [...anteWinners].sort((a, b) => {
          const distA = (((a.seatIndex - state.dealerSeatIndex - 1) % seatSpanAnte) + seatSpanAnte) % seatSpanAnte;
          const distB = (((b.seatIndex - state.dealerSeatIndex - 1) % seatSpanAnte) + seatSpanAnte) % seatSpanAnte;
          return distA - distB;
        });
        for (const w of orderedAnteWinners) {
          const extra = anteRem > 0 ? 1 : 0;
          if (anteRem > 0) anteRem--;
          payouts.set(w.id, (payouts.get(w.id) ?? 0) + anteBase + extra);
        }
        remainingAntePot = 0;
      } else {
        sliceAmount += remainingAntePot;
        remainingAntePot = 0;
      }
    }

    let bestScore = -1;
    let sliceWinners: TablePlayer[] = [];
    for (const p of eligible) {
      const score = evals.get(p.id)!.score;
      if (score > bestScore) {
        bestScore = score;
        sliceWinners = [p];
      } else if (score === bestScore) {
        sliceWinners.push(p);
      }
    }

    const baseShare = Math.floor(sliceAmount / sliceWinners.length);
    let remainder = sliceAmount % sliceWinners.length;

    const seatSpan = Math.max(
      1,
      state.dealerSeatIndex + 1,
      ...state.players.map((p) => p.seatIndex + 1)
    );
    const orderedWinners = [...sliceWinners].sort((a, b) => {
      const distA = (((a.seatIndex - state.dealerSeatIndex - 1) % seatSpan) + seatSpan) % seatSpan;
      const distB = (((b.seatIndex - state.dealerSeatIndex - 1) % seatSpan) + seatSpan) % seatSpan;
      return distA - distB;
    });

    for (const w of orderedWinners) {
      const extra = remainder > 0 ? 1 : 0;
      if (remainder > 0) remainder--;
      payouts.set(w.id, (payouts.get(w.id) ?? 0) + baseShare + extra);
    }
  }

  // Fallback if all live slices were uncalled refunds while dead ante pot remained
  if (remainingAntePot > 0) {
    let bestScore = -1;
    let anteWinners: TablePlayer[] = [];
    for (const p of contenders) {
      const score = evals.get(p.id)!.score;
      if (score > bestScore) {
        bestScore = score;
        anteWinners = [p];
      } else if (score === bestScore) {
        anteWinners.push(p);
      }
    }
    const baseShare = Math.floor(remainingAntePot / anteWinners.length);
    let remainder = remainingAntePot % anteWinners.length;
    const seatSpanFallback = Math.max(
      1,
      state.dealerSeatIndex + 1,
      ...state.players.map((p) => p.seatIndex + 1)
    );
    const orderedFallback = [...anteWinners].sort((a, b) => {
      const distA =
        (((a.seatIndex - state.dealerSeatIndex - 1) % seatSpanFallback) + seatSpanFallback) %
        seatSpanFallback;
      const distB =
        (((b.seatIndex - state.dealerSeatIndex - 1) % seatSpanFallback) + seatSpanFallback) %
        seatSpanFallback;
      return distA - distB;
    });
    for (const w of orderedFallback) {
      const extra = remainder > 0 ? 1 : 0;
      if (remainder > 0) remainder--;
      payouts.set(w.id, (payouts.get(w.id) ?? 0) + baseShare + extra);
    }
  }

  const winners: WinnerInfo[] = [];
  for (const p of contenders) {
    const won = payouts.get(p.id) ?? 0;
    if (won > 0) {
      p.chips += won;
      const ev = evals.get(p.id)!;
      const totalInvested = p.totalContributed + (p.anteContributed ?? 0);
      winners.push({
        playerId: p.id,
        playerName: p.name,
        amount: won,
        handName: ev.categoryName,
        bestCards: ev.bestCards,
        netChange: won - totalInvested,
      });
      pushLog(state, `${p.name} 以【${ev.categoryName}】赢得 ${won}`);
    }
  }

  state.winners = winners;
  finalizeHandReplayAndStats(state, now);
}

/**
 * Computes itemized Main Pot + Side Pot(s) from current contributions and dead money.
 */
export function computeSidePots(state: TableState): SidePotInfo[] {
  if (state.pot <= 0) return [];
  const contenders = state.players.filter((p) => p.inHand && !p.folded);
  if (contenders.length === 0) return [];

  const deadContribs = (state.deadContributions ?? []).filter((c) => c > 0);
  const levels = Array.from(
    new Set([
      ...state.players.filter((p) => p.totalContributed > 0).map((p) => p.totalContributed),
      ...deadContribs,
    ])
  ).sort((a, b) => a - b);

  const rawTiers: Array<{ amount: number; eligibleIds: string[] }> = [];
  let prevLevel = 0;

  for (const level of levels) {
    let sliceAmount = 0;
    for (const p of state.players) {
      sliceAmount += Math.max(0, Math.min(p.totalContributed, level) - prevLevel);
    }
    for (const dc of deadContribs) {
      sliceAmount += Math.max(0, Math.min(dc, level) - prevLevel);
    }
    prevLevel = level;
    if (sliceAmount <= 0) continue;

    let eligible = contenders.filter((p) => p.totalContributed >= level);
    if (eligible.length === 0) {
      const maxC = Math.max(...contenders.map((p) => p.totalContributed));
      eligible = contenders.filter((p) => p.totalContributed === maxC);
    }
    const eligibleIds = eligible.map((p) => p.id).sort();
    const prevTier = rawTiers[rawTiers.length - 1];
    if (
      prevTier &&
      prevTier.eligibleIds.length === eligibleIds.length &&
      prevTier.eligibleIds.every((id, idx) => id === eligibleIds[idx])
    ) {
      prevTier.amount += sliceAmount;
    } else {
      rawTiers.push({ amount: sliceAmount, eligibleIds });
    }
  }

  const antePot = Math.max(0, state.antePot ?? 0);
  if (antePot > 0) {
    const allContenderIds = contenders.map((p) => p.id).sort();
    if (rawTiers.length === 0) {
      rawTiers.push({ amount: antePot, eligibleIds: allContenderIds });
    } else if (
      rawTiers[0].eligibleIds.length === allContenderIds.length &&
      rawTiers[0].eligibleIds.every((id, idx) => id === allContenderIds[idx])
    ) {
      rawTiers[0].amount += antePot;
    } else {
      rawTiers.unshift({ amount: antePot, eligibleIds: allContenderIds });
    }
  }

  return rawTiers.map((tier, idx) => ({
    amount: tier.amount,
    eligiblePlayerIds: tier.eligibleIds,
    isMain: idx === 0,
  }));
}

export interface SanitizeTableOptions {
  includeHandHistory?: boolean;
}

/**
 * Produces a player-specific copy of a single completed hand replay record,
 * hiding unrevealed opponents' hole cards from the viewer.
 */
export function sanitizeHandReplayRecord(
  record: HandReplayRecord,
  viewerId: string
): HandReplayRecord {
  return {
    ...record,
    players: record.players.map((sp) => ({
      ...sp,
      holeCards: sp.id === viewerId || sp.revealed ? sp.holeCards : null,
    })),
  };
}

/**
 * Produces a player-specific view where opponents' hole cards remain hidden until showdown/all-in runout/reveal.
 */
export function sanitizeTableForPlayer(
  state: TableState,
  viewerId: string,
  options: SanitizeTableOptions = {}
): ClientTableView {
  const showAllContenders =
    (state.phase === 'showdown' || state.allInRunout) && countNonFoldedPlayers(state) >= 2;

  const players: ClientPlayerView[] = getSortedPlayers(state).map((p) => {
    const isSelf = p.id === viewerId;
    const revealCards =
      isSelf || Boolean(p.revealed) || (showAllContenders && p.inHand && !p.folded);
    const holeCards = revealCards && p.holeCards.length > 0 ? p.holeCards : null;
    const handEvaluation =
      holeCards && holeCards.length === 2 && !p.folded
        ? evaluateBestHand([...holeCards, ...state.communityCards])
        : null;

    const sg = state.squidGame;
    const isSquidParticipant = Boolean(sg?.roundActive && sg.participantIds.includes(p.id));
    const squidCount = isSquidParticipant ? (sg?.counts[p.id] ?? 0) : undefined;
    const squidMultiplier =
      isSquidParticipant && sg
        ? getSquidTierMultiplier(squidCount ?? 0, sg.config)
        : undefined;

    return {
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      seatIndex: p.seatIndex,
      isBot: p.isBot,
      botPersonality: p.isBot && !state.hideBotPersonality ? p.botPersonality : undefined,
      botPersonalityLabel: p.isBot && !state.hideBotPersonality ? p.botPersonalityLabel : undefined,
      botStrategyMode: p.isBot && !state.hideBotPersonality ? p.botStrategyMode : undefined,
      connected: p.connected,
      chips: p.chips,
      holeCards,
      cardCount: p.holeCards.length,
      inHand: p.inHand,
      folded: p.folded,
      allIn: p.allIn,
      revealed: Boolean(p.revealed),
      joinedAt: p.joinedAt,
      currentBet: p.currentBet,
      totalContributed: p.totalContributed,
      anteContributed: p.anteContributed ?? 0,
      lastActionLabel: p.lastActionLabel,
      handEvaluation,
      achievements: p.achievements ?? [],
      achievementDates: p.achievementDates ?? {},
      equippedAchievement: p.equippedAchievement,
      winStreak: p.winStreak ?? 0,
      level: p.level ?? 1,
      squidCount,
      squidMultiplier,
      squidParticipant: isSquidParticipant ? true : undefined,
    };
  });

  const viewer = state.players.find((p) => p.id === viewerId);
  const myHandEvaluation =
    viewer && viewer.holeCards.length === 2 && !viewer.folded
      ? evaluateBestHand([...viewer.holeCards, ...state.communityCards])
      : null;

  const alreadyPublicContender = Boolean(
    viewer && showAllContenders && viewer.inHand && !viewer.folded
  );
  const canRevealMyCards = Boolean(
    state.phase === 'showdown' &&
      viewer &&
      viewer.holeCards.length === 2 &&
      !viewer.revealed &&
      !alreadyPublicContender
  );

  const sanitizedHistory: HandReplayRecord[] =
    options.includeHandHistory === false
      ? []
      : state.handHistory.map((h) => sanitizeHandReplayRecord(h, viewerId));

  return {
    roomId: state.roomId,
    hostId: state.hostId,
    phase: state.phase,
    handNumber: state.handNumber,
    smallBlind: state.smallBlind,
    bigBlind: state.bigBlind,
    ante: state.ante ?? 0,
    anteMode: state.anteMode ?? 'none',
    blindEscalation: state.blindEscalation ?? null,
    squidGame: state.squidGame ?? null,
    bonusGames: state.bonusGames ?? null,
    startingChips: state.startingChips,
    allowRebuy: state.allowRebuy,
    allowCustomRebuy: state.allowRebuy && state.allowCustomRebuy !== false,
    botAutoReveal: Boolean(state.botAutoReveal),
    hideBotPersonality: Boolean(state.hideBotPersonality),
    defaultBotStrategyMode: state.defaultBotStrategyMode ?? 'balanced',
    dealerSeatIndex: state.dealerSeatIndex,
    smallBlindSeatIndex: state.smallBlindSeatIndex,
    bigBlindSeatIndex: state.bigBlindSeatIndex,
    manualBlindTarget: state.manualBlindTarget,
    pendingBlinds: state.pendingBlinds,
    previewNextBlinds: resolveNextHandSeats(state),
    currentTurnPlayerId: state.currentTurnPlayerId,
    turnTimeoutSec: state.turnTimeoutSec,
    turnDeadline: state.turnDeadline,
    allInRunout: state.allInRunout,
    nextHandAt: state.nextHandAt,
    autoNextHandEnabled: state.autoNextHandEnabled,
    isPaused: Boolean(state.isPaused),
    pausedTurnRemainingMs: state.pausedTurnRemainingMs ?? null,
    pausedNextHandRemainingMs: state.pausedNextHandRemainingMs ?? null,
    canRevealMyCards,
    pot: state.pot,
    sidePots: computeSidePots(state),
    currentBet: state.currentBet,
    minRaise: state.minRaise,
    communityCards: state.communityCards,
    players,
    winners: state.winners,
    actionLog: state.actionLog,
    analytics: {
      currentPotTimeline: state.currentPotTimeline,
      handHistory: sanitizedHistory,
      playerStats: state.playerStats,
    },
    myAvailableActions: getAvailableActions(state, viewerId),
    myHandEvaluation,
  };
}
