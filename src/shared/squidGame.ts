import { evaluateBestHand } from './handEvaluator';
import type {
  SquidBountyUnit,
  SquidGameConfig,
  SquidGameMode,
  SquidGameState,
  SquidSettlementPlayerSummary,
  SquidSettlementReport,
  SquidSettlementTransfer,
  SquidTierRule,
  TablePlayer,
  TableState,
  WinnerInfo,
} from './types';

export const SQUID_EXTRA_K_MIN = 3;
export const SQUID_EXTRA_K_MAX = 4;
export const SQUID_EXTRA_K_OPTIONS = [3, 4] as const;

export const DEFAULT_SQUID_TIERS: readonly SquidTierRule[] = [
  { minSquids: 3, multiplier: 2 },
  { minSquids: 5, multiplier: 4 },
  { minSquids: 7, multiplier: 8 },
];

export const DEFAULT_SQUID_TIERS_N3: readonly SquidTierRule[] = DEFAULT_SQUID_TIERS;

export const DEFAULT_SQUID_TIERS_N4: readonly SquidTierRule[] = [
  { minSquids: 3, multiplier: 2 },
  { minSquids: 5, multiplier: 4 },
  { minSquids: 7, multiplier: 8 },
  { minSquids: 9, multiplier: 16 },
];

export function getDefaultSquidTiersForK(extraSquidsK: number): SquidTierRule[] {
  const src = extraSquidsK === 4 ? DEFAULT_SQUID_TIERS_N4 : DEFAULT_SQUID_TIERS_N3;
  return src.map((t) => ({ ...t }));
}

export function areSquidTiersEqual(
  a: readonly SquidTierRule[],
  b: readonly SquidTierRule[]
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].minSquids !== b[i].minSquids || a[i].multiplier !== b[i].multiplier) {
      return false;
    }
  }
  return true;
}

/**
 * Computes how many squids the NEXT sole main-pot winner will receive in the active round.
 * In N+3 and N+4, the first awarded pot of each round grants 2 squids (+ any split carryover).
 * In N+4, the closing pot (remaining === 2) also grants 2 squids.
 */
export function getNextHandSquidStake(
  sg: Pick<SquidGameState, 'config' | 'squidsDealt' | 'remainingSquids' | 'carryoverSquids'>
): number {
  if (sg.remainingSquids <= 0) return 0;
  if (sg.config.mode === 'classic_n_minus_1') return 1;
  const isFirstPot = sg.squidsDealt === 0;
  const isN4LastPot =
    sg.config.extraSquidsK === 4 && sg.squidsDealt > 0 && sg.remainingSquids <= 2;
  const baseAward = isFirstPot || isN4LastPot ? 2 : 1;
  const carry = Math.max(0, Math.floor(sg.carryoverSquids ?? 0));
  return Math.min(sg.remainingSquids, baseAward + carry);
}

export const DEFAULT_SQUID_GAME_CONFIG: SquidGameConfig = {
  enabled: false,
  mode: 'multi_n_plus_k',
  extraSquidsK: 3,
  bountyUnit: 'bb',
  bountyValue: 2,
  baseMultiplier: 1,
  tiers: DEFAULT_SQUID_TIERS.map((t) => ({ ...t })),
  endOnAllSafe: true,
};

export function cloneSquidConfig(config: SquidGameConfig): SquidGameConfig {
  return {
    ...config,
    tiers: config.tiers.map((t) => ({ ...t })),
  };
}

export function sanitizeSquidTiers(
  rawTiers: unknown,
  fallback: readonly SquidTierRule[] = DEFAULT_SQUID_TIERS
): SquidTierRule[] {
  if (!Array.isArray(rawTiers)) {
    return fallback.map((t) => ({ ...t }));
  }
  const byThreshold = new Map<number, number>();
  for (const item of rawTiers) {
    if (!item || typeof item !== 'object') continue;
    const rawMin = Number((item as { minSquids?: unknown }).minSquids);
    const rawMult = Number((item as { multiplier?: unknown }).multiplier);
    if (!Number.isFinite(rawMin) || !Number.isFinite(rawMult)) continue;
    const minSquids = Math.max(2, Math.min(20, Math.floor(rawMin)));
    const mult = Math.max(1.5, Math.min(32, Math.round(rawMult * 2) / 2));
    byThreshold.set(minSquids, mult);
  }
  const sorted = Array.from(byThreshold.entries())
    .sort((a, b) => a[0] - b[0])
    .slice(0, 5);
  const out: SquidTierRule[] = [];
  let prevMult = 1;
  for (const [minSquids, mult] of sorted) {
    if (mult <= prevMult) continue;
    out.push({ minSquids, multiplier: mult });
    prevMult = mult;
  }
  // If user added/kept tier rows but left them blank/incomplete, fall back to default 3/5/7 presets
  if (out.length === 0 && rawTiers.length > 0) {
    return fallback.map((t) => ({ ...t }));
  }
  return out;
}

export function sanitizeSquidGameConfig(
  raw: Partial<SquidGameConfig> | null | undefined,
  fallback: SquidGameConfig = DEFAULT_SQUID_GAME_CONFIG
): SquidGameConfig {
  if (!raw || typeof raw !== 'object') {
    return cloneSquidConfig(fallback);
  }
  const enabled =
    typeof raw.enabled === 'boolean' ? raw.enabled : fallback.enabled;
  const mode: SquidGameMode =
    raw.mode === 'classic_n_minus_1' || raw.mode === 'multi_n_plus_k'
      ? raw.mode
      : fallback.mode;
  const rawK = Number(raw.extraSquidsK);
  const extraSquidsK = Number.isFinite(rawK)
    ? Math.max(SQUID_EXTRA_K_MIN, Math.min(SQUID_EXTRA_K_MAX, Math.floor(rawK)))
    : fallback.extraSquidsK;
  const bountyUnit: SquidBountyUnit =
    raw.bountyUnit === 'chips' || raw.bountyUnit === 'bb'
      ? raw.bountyUnit
      : fallback.bountyUnit;

  const rawBounty = Number(raw.bountyValue);
  let bountyValue: number;
  if (bountyUnit === 'bb') {
    const defVal = fallback.bountyUnit === 'bb' ? fallback.bountyValue : 2;
    bountyValue = Number.isFinite(rawBounty)
      ? Math.max(0.5, Math.min(50, Math.round(rawBounty * 2) / 2))
      : defVal;
  } else {
    const defVal = fallback.bountyUnit === 'chips' ? fallback.bountyValue : 40;
    bountyValue = Number.isFinite(rawBounty)
      ? Math.max(1, Math.min(50000, Math.floor(rawBounty)))
      : defVal;
  }

  const rawBaseMult = Number(raw.baseMultiplier);
  const baseMultiplier = Number.isFinite(rawBaseMult)
    ? Math.max(1, Math.min(10, Math.round(rawBaseMult * 2) / 2))
    : fallback.baseMultiplier;

  const tiers =
    raw.tiers !== undefined
      ? sanitizeSquidTiers(raw.tiers, getDefaultSquidTiersForK(extraSquidsK))
      : mode === 'multi_n_plus_k' && extraSquidsK !== fallback.extraSquidsK && areSquidTiersEqual(fallback.tiers, getDefaultSquidTiersForK(fallback.extraSquidsK))
        ? getDefaultSquidTiersForK(extraSquidsK)
        : fallback.tiers.map((t) => ({ ...t }));

  const endOnAllSafe =
    typeof raw.endOnAllSafe === 'boolean'
      ? raw.endOnAllSafe
      : fallback.endOnAllSafe !== false;

  return {
    enabled,
    mode,
    extraSquidsK,
    bountyUnit,
    bountyValue,
    baseMultiplier,
    tiers,
    endOnAllSafe,
  };
}

export function areSquidConfigsEqual(
  a: SquidGameConfig,
  b: SquidGameConfig
): boolean {
  if (
    a.enabled !== b.enabled ||
    a.mode !== b.mode ||
    a.extraSquidsK !== b.extraSquidsK ||
    a.bountyUnit !== b.bountyUnit ||
    a.bountyValue !== b.bountyValue ||
    a.baseMultiplier !== b.baseMultiplier ||
    (a.endOnAllSafe !== false) !== (b.endOnAllSafe !== false) ||
    a.tiers.length !== b.tiers.length
  ) {
    return false;
  }
  for (let i = 0; i < a.tiers.length; i++) {
    if (
      a.tiers[i].minSquids !== b.tiers[i].minSquids ||
      a.tiers[i].multiplier !== b.tiers[i].multiplier
    ) {
      return false;
    }
  }
  return true;
}

export function computeSquidUnitChipValue(
  config: SquidGameConfig,
  bigBlind: number
): number {
  const safeBb = Math.max(1, Math.floor(bigBlind || 20));
  const rawBase =
    config.bountyUnit === 'bb' ? config.bountyValue * safeBb : config.bountyValue;
  return Math.max(1, Math.round(rawBase * config.baseMultiplier));
}

export function getSquidTierMultiplier(
  squidCount: number,
  config: Pick<SquidGameConfig, 'mode' | 'tiers'>
): number {
  if (squidCount <= 0 || config.mode !== 'multi_n_plus_k') return 1;
  let mult = 1;
  for (const tier of config.tiers) {
    if (squidCount >= tier.minSquids && tier.multiplier > mult) {
      mult = tier.multiplier;
    }
  }
  return mult;
}

export function getNextSquidTier(
  squidCount: number,
  config: Pick<SquidGameConfig, 'mode' | 'tiers'>
): SquidTierRule | null {
  if (config.mode !== 'multi_n_plus_k') return null;
  const currentMult = getSquidTierMultiplier(squidCount, config);
  for (const tier of config.tiers) {
    if (tier.minSquids > squidCount && tier.multiplier > currentMult) {
      return tier;
    }
  }
  return null;
}

export function formatSquidConfigSummary(
  config: SquidGameConfig,
  bigBlind: number
): string {
  if (!config.enabled) return '已关闭';
  const modeLabel =
    config.mode === 'classic_n_minus_1'
      ? '经典 N-1'
      : config.extraSquidsK === 4
        ? '16倍 N+4'
        : '经典无限 N+3';
  const unitVal = computeSquidUnitChipValue(config, bigBlind);
  const bountyText =
    config.bountyUnit === 'bb'
      ? `${config.bountyValue}BB`
      : `${config.bountyValue}筹码`;
  const multText = config.baseMultiplier > 1 ? `×${config.baseMultiplier}` : '';
  return `${modeLabel} · 单条 ${bountyText}${multText}(${unitVal})`;
}

export function createInitialSquidGameState(
  rawConfig?: Partial<SquidGameConfig> | null
): SquidGameState | null {
  if (!rawConfig) return null;
  const config = sanitizeSquidGameConfig(rawConfig, DEFAULT_SQUID_GAME_CONFIG);
  if (!config.enabled) return null;
  return {
    config,
    pendingConfig: null,
    roundNumber: 0,
    roundActive: false,
    participantIds: [],
    counts: {},
    bonusUnits: {},
    firstSquidHolderId: null,
    lastSquidHolderId: null,
    totalSquids: 0,
    squidsDealt: 0,
    remainingSquids: 0,
    carryoverSquids: 0,
    unitChipValue: 0,
    lastAward: null,
    lastSettlement: null,
  };
}

function pushSquidLog(state: TableState, message: string): void {
  state.actionLog.unshift(message);
  if (state.actionLog.length > 24) {
    state.actionLog.length = 24;
  }
}

function forceRevealSquidWinner(state: TableState, winnerId: string): void {
  const winnerSeat = state.players.find((p) => p.id === winnerId);
  if (winnerSeat && winnerSeat.holeCards.length === 2) {
    winnerSeat.revealed = true;
  }
  for (let i = state.handHistory.length - 1; i >= 0; i--) {
    const rec = state.handHistory[i];
    if (rec.handNumber !== state.handNumber) continue;
    const snap = rec.players.find((p) => p.id === winnerId);
    if (snap) {
      snap.revealed = true;
      if (winnerSeat && winnerSeat.holeCards.length === 2) {
        snap.holeCards = [...winnerSeat.holeCards];
      }
    }
    break;
  }
}

export function updateSquidGameSettings(
  state: TableState,
  rawConfig: Partial<SquidGameConfig> | null,
  _now: number = Date.now()
): { ok: boolean; queued: boolean; error?: string } {
  const currentConfig = state.squidGame?.config ?? DEFAULT_SQUID_GAME_CONFIG;
  const nextConfig =
    rawConfig === null
      ? { ...cloneSquidConfig(currentConfig), enabled: false }
      : sanitizeSquidGameConfig(rawConfig, currentConfig);

  if (!state.squidGame) {
    if (!nextConfig.enabled) {
      return { ok: true, queued: false };
    }
    state.squidGame = {
      config: { ...cloneSquidConfig(nextConfig), enabled: false },
      pendingConfig: null,
      roundNumber: 0,
      roundActive: false,
      participantIds: [],
      counts: {},
      bonusUnits: {},
      firstSquidHolderId: null,
      lastSquidHolderId: null,
      totalSquids: 0,
      squidsDealt: 0,
      remainingSquids: 0,
      carryoverSquids: 0,
      unitChipValue: 0,
      lastAward: null,
      lastSettlement: null,
    };
  }

  const sg = state.squidGame;
  const isBetweenHands = state.phase === 'waiting' || state.phase === 'showdown';
  const mustQueue = sg.roundActive || !isBetweenHands;

  if (!mustQueue) {
    sg.config = nextConfig;
    sg.pendingConfig = null;
    if (nextConfig.enabled) {
      pushSquidLog(
        state,
        `🦑 房主已开启鱿鱼游戏（${formatSquidConfigSummary(nextConfig, state.bigBlind)}）`
      );
    } else {
      pushSquidLog(state, '🦑 房主已关闭鱿鱼游戏，恢复常规德州扑克');
    }
    return { ok: true, queued: false };
  }

  if (areSquidConfigsEqual(nextConfig, sg.config)) {
    const hadPending = sg.pendingConfig !== null;
    sg.pendingConfig = null;
    if (hadPending) {
      pushSquidLog(state, '🦑 已取消待生效的鱿鱼游戏设置变更');
    }
    return { ok: true, queued: false };
  }

  sg.pendingConfig = nextConfig;
  if (!nextConfig.enabled) {
    pushSquidLog(
      state,
      sg.roundActive
        ? '🦑 已预约本轮结束后关闭鱿鱼游戏'
        : '🦑 已预约下局关闭鱿鱼游戏'
    );
  } else {
    pushSquidLog(
      state,
      sg.roundActive
        ? `🦑 已预约下轮鱿鱼配置（${formatSquidConfigSummary(nextConfig, state.bigBlind)}）`
        : `🦑 已预约下局开启鱿鱼游戏（${formatSquidConfigSummary(nextConfig, state.bigBlind)}）`
    );
  }
  return { ok: true, queued: true };
}

/**
 * Starts a new Squid Game round at the beginning of a hand if Squid Game is enabled
 * and no round is currently active. Also promotes any queued pendingConfig before starting.
 */
export function startSquidRoundIfNeeded(
  state: TableState,
  eligiblePlayers: TablePlayer[],
  now: number = Date.now()
): boolean {
  const sg = state.squidGame;
  if (!sg) return false;
  let chipsMutated = false;

  // Deadlock guards:
  // 1) If NO original participant has chips left (e.g. all busted while newcomers play)
  // 2) Or in classic N-1, if no 0-squid participant has chips left
  if (sg.roundActive) {
    const playableParticipants = eligiblePlayers.filter((p) =>
      sg.participantIds.includes(p.id)
    );
    const classicZeroDeadlock =
      sg.config.mode === 'classic_n_minus_1' &&
      playableParticipants.filter((p) => (sg.counts[p.id] ?? 0) === 0).length === 0;

    if (playableParticipants.length === 0 || classicZeroDeadlock) {
      if (sg.squidsDealt > 0) {
        settleSquidRound(state, now);
        chipsMutated = true;
      } else {
        sg.roundActive = false;
        sg.participantIds = [];
        sg.counts = {};
        sg.bonusUnits = {};
        sg.firstSquidHolderId = null;
        sg.lastSquidHolderId = null;
        sg.totalSquids = 0;
        sg.squidsDealt = 0;
        sg.remainingSquids = 0;
        sg.carryoverSquids = 0;
        pushSquidLog(state, '🦑 原轮鱿鱼参与者已无有效筹码，本轮已结束');
        if (sg.pendingConfig) {
          sg.config = cloneSquidConfig(sg.pendingConfig);
          sg.pendingConfig = null;
        }
      }
    }
  }

  if (sg.roundActive) return chipsMutated;

  if (sg.pendingConfig) {
    sg.config = cloneSquidConfig(sg.pendingConfig);
    sg.pendingConfig = null;
  }

  if (!sg.config.enabled) return chipsMutated;
  const freshEligible = chipsMutated
    ? [...state.players].filter((p) => p.chips > 0).sort((a, b) => a.seatIndex - b.seatIndex)
    : eligiblePlayers;
  if (freshEligible.length < 2) return chipsMutated;

  const participantIds = freshEligible.map((p) => p.id);
  const counts: Record<string, number> = {};
  for (const id of participantIds) {
    counts[id] = 0;
  }
  const n = participantIds.length;
  const totalSquids =
    sg.config.mode === 'classic_n_minus_1'
      ? Math.max(1, n - 1)
      : n + sg.config.extraSquidsK;
  const unitChipValue = computeSquidUnitChipValue(sg.config, state.bigBlind);

  sg.roundNumber += 1;
  sg.roundActive = true;
  sg.participantIds = participantIds;
  sg.counts = counts;
  sg.bonusUnits = {};
  sg.firstSquidHolderId = null;
  sg.lastSquidHolderId = null;
  sg.totalSquids = totalSquids;
  sg.squidsDealt = 0;
  sg.remainingSquids = totalSquids;
  sg.carryoverSquids = 0;
  sg.unitChipValue = unitChipValue;
  sg.lastAward = null;

  const modeLabel =
    sg.config.mode === 'classic_n_minus_1'
      ? `经典 ${n - 1} 条`
      : sg.config.extraSquidsK === 4
        ? `16倍 N+4 (${totalSquids} 条 · 首尾各2条)`
        : `经典无限 N+3 (${totalSquids} 条 · 首局2条)`;
  pushSquidLog(
    state,
    `🦑 第 ${sg.roundNumber} 轮鱿鱼游戏开始（${modeLabel} · 单条 ${unitChipValue}）`
  );
  return chipsMutated;
}

/**
 * Settles an active Squid Game round with strict chip conservation.
 * Every 0-squid participant pays every >=1-squid participant.
 * If a loser's chips are insufficient, available chips are allocated pro-rata
 * by receivable share using the Largest Remainder (Hamilton) method so that:
 *   sum(paid_i) === min(loser.chips, totalOwed), paid_i <= owed_i, and
 *   total table chips before === total table chips after.
 */
export function settleSquidRound(
  state: TableState,
  now: number = Date.now()
): SquidSettlementReport | null {
  const sg = state.squidGame;
  if (!sg || !sg.roundActive) return null;

  const seatSpan = Math.max(
    1,
    state.dealerSeatIndex + 1,
    ...state.players.map((p) => p.seatIndex + 1)
  );
  const clockDist = (seatIndex: number) =>
    (((seatIndex - state.dealerSeatIndex - 1) % seatSpan) + seatSpan) % seatSpan;

  const seatedParticipants: TablePlayer[] = sg.participantIds
    .map((id) => state.players.find((p) => p.id === id))
    .filter((p): p is TablePlayer => Boolean(p))
    .sort((a, b) => a.seatIndex - b.seatIndex);

  const chipsBeforeMap = new Map<string, number>();
  for (const p of seatedParticipants) {
    chipsBeforeMap.set(p.id, p.chips);
  }

  const winners = seatedParticipants
    .filter((p) => (sg.counts[p.id] ?? 0) >= 1)
    .sort((a, b) => clockDist(a.seatIndex) - clockDist(b.seatIndex));
  const losers = seatedParticipants
    .filter((p) => (sg.counts[p.id] ?? 0) === 0)
    .sort((a, b) => a.seatIndex - b.seatIndex);

  const winnerOwedPerLoser = winners.map((w) => {
    const count = sg.counts[w.id] ?? 0;
    // Quantity-double rule (both N+3 & N+4): badge count IS the exact billable squid count.
    const bonusUnits = 0;
    const effectiveUnits = count;
    const mult = getSquidTierMultiplier(count, sg.config);
    const owed = Math.max(1, Math.round(effectiveUnits * mult * sg.unitChipValue));
    return { player: w, count, bonusUnits, effectiveUnits, mult, owed };
  });

  const expectedNetMap = new Map<string, number>();
  const actualNetMap = new Map<string, number>();
  for (const p of seatedParticipants) {
    expectedNetMap.set(p.id, 0);
    actualNetMap.set(p.id, 0);
  }

  const transfers: SquidSettlementTransfer[] = [];
  let totalTransferred = 0;
  let anyTruncated = false;

  if (losers.length > 0 && winnerOwedPerLoser.length > 0) {
    const totalOwedPerLoser = winnerOwedPerLoser.reduce((s, w) => s + w.owed, 0);

    for (const loser of losers) {
      const available = Math.max(0, Math.floor(loser.chips));
      const paidAmounts = new Array<number>(winnerOwedPerLoser.length).fill(0);

      if (available >= totalOwedPerLoser) {
        for (let i = 0; i < winnerOwedPerLoser.length; i++) {
          paidAmounts[i] = winnerOwedPerLoser[i].owed;
        }
      } else if (available > 0) {
        anyTruncated = true;
        let allocated = 0;
        const remainders: Array<{ idx: number; remNum: number; owed: number; order: number }> = [];
        for (let i = 0; i < winnerOwedPerLoser.length; i++) {
          const owed = winnerOwedPerLoser[i].owed;
          const numer = available * owed;
          const base = Math.floor(numer / totalOwedPerLoser);
          paidAmounts[i] = base;
          allocated += base;
          remainders.push({
            idx: i,
            remNum: numer % totalOwedPerLoser,
            owed,
            order: i, // already ordered clockwise from dealer
          });
        }
        let leftover = available - allocated;
        remainders.sort((a, b) => {
          if (b.remNum !== a.remNum) return b.remNum - a.remNum;
          if (b.owed !== a.owed) return b.owed - a.owed;
          return a.order - b.order;
        });
        for (let k = 0; k < remainders.length && leftover > 0; k++) {
          const targetIdx = remainders[k].idx;
          if (paidAmounts[targetIdx] < winnerOwedPerLoser[targetIdx].owed) {
            paidAmounts[targetIdx] += 1;
            leftover -= 1;
          }
        }
      } else {
        anyTruncated = true;
      }

      let loserActualPaid = 0;
      for (let i = 0; i < winnerOwedPerLoser.length; i++) {
        const w = winnerOwedPerLoser[i];
        const paid = paidAmounts[i];
        loserActualPaid += paid;
        w.player.chips += paid;
        expectedNetMap.set(
          w.player.id,
          (expectedNetMap.get(w.player.id) ?? 0) + w.owed
        );
        actualNetMap.set(
          w.player.id,
          (actualNetMap.get(w.player.id) ?? 0) + paid
        );
        transfers.push({
          fromPlayerId: loser.id,
          fromPlayerName: loser.name,
          toPlayerId: w.player.id,
          toPlayerName: w.player.name,
          squidCount: w.count,
          bonusUnits: w.bonusUnits > 0 ? w.bonusUnits : undefined,
          effectiveUnits: w.effectiveUnits,
          tierMultiplier: w.mult,
          owedAmount: w.owed,
          paidAmount: paid,
          truncated: paid < w.owed,
        });
      }

      loser.chips -= loserActualPaid;
      expectedNetMap.set(
        loser.id,
        (expectedNetMap.get(loser.id) ?? 0) - totalOwedPerLoser
      );
      actualNetMap.set(
        loser.id,
        (actualNetMap.get(loser.id) ?? 0) - loserActualPaid
      );
      totalTransferred += loserActualPaid;
    }
  }

  const allSafe = losers.length === 0;
  const playerSummaries: SquidSettlementPlayerSummary[] = seatedParticipants
    .map((p) => {
      const squidCount = sg.counts[p.id] ?? 0;
      const bonusUnits = 0;
      const effectiveUnits = squidCount;
      const tierMultiplier = getSquidTierMultiplier(squidCount, sg.config);
      const expectedNet = expectedNetMap.get(p.id) ?? 0;
      const actualNet = actualNetMap.get(p.id) ?? 0;
      const chipsBefore = chipsBeforeMap.get(p.id) ?? p.chips;
      const role: 'winner' | 'loser' | 'safe' = allSafe
        ? 'safe'
        : squidCount === 0
          ? 'loser'
          : 'winner';
      const shortfall =
        role === 'loser'
          ? Math.max(0, Math.abs(expectedNet) - Math.abs(actualNet))
          : Math.max(0, expectedNet - actualNet);

      // Keep sessionNetChips synchronized with actual table chip delta
      if (actualNet !== 0 && state.playerStats[p.id]) {
        state.playerStats[p.id].sessionNetChips =
          (state.playerStats[p.id].sessionNetChips ?? 0) + actualNet;
      }

      return {
        playerId: p.id,
        playerName: p.name,
        seatIndex: p.seatIndex,
        squidCount,
        bonusUnits: bonusUnits > 0 ? bonusUnits : undefined,
        effectiveUnits: squidCount > 0 ? effectiveUnits : 0,
        isFirstSquidHolder: sg.firstSquidHolderId === p.id,
        isLastSquidHolder: sg.lastSquidHolderId === p.id,
        tierMultiplier,
        role,
        expectedNet,
        actualNet,
        chipsBefore,
        chipsAfter: p.chips,
        shortfall,
      };
    })
    .sort((a, b) => {
      if (b.actualNet !== a.actualNet) return b.actualNet - a.actualNet;
      if (b.squidCount !== a.squidCount) return b.squidCount - a.squidCount;
      return a.seatIndex - b.seatIndex;
    });

  const report: SquidSettlementReport = {
    id: `${state.roomId}_r${sg.roundNumber}_h${state.handNumber}_${now}`,
    roundNumber: sg.roundNumber,
    settledAtHandNumber: state.handNumber,
    timestamp: now,
    mode: sg.config.mode,
    extraSquidsK: sg.config.mode === 'multi_n_plus_k' ? sg.config.extraSquidsK : undefined,
    totalSquids: sg.totalSquids,
    unitChipValue: sg.unitChipValue,
    bountyUnit: sg.config.bountyUnit,
    bountyValue: sg.config.bountyValue,
    baseMultiplier: sg.config.baseMultiplier,
    loserCount: losers.length,
    winnerCount: winners.length,
    allSafe,
    totalTransferred,
    anyTruncated,
    players: playerSummaries,
    transfers,
  };

  sg.lastSettlement = report;
  sg.roundActive = false;
  sg.participantIds = [];
  sg.counts = {};
  sg.bonusUnits = {};
  sg.firstSquidHolderId = null;
  sg.lastSquidHolderId = null;
  sg.totalSquids = 0;
  sg.squidsDealt = 0;
  sg.remainingSquids = 0;
  sg.carryoverSquids = 0;

  if (allSafe) {
    pushSquidLog(
      state,
      `🦑 第 ${report.roundNumber} 轮鱿鱼结算：全员脱险（无人 0 鱿鱼），无需赔付！`
    );
  } else {
    const loserNames = losers.map((l) => l.name).join('、');
    const truncTag = anyTruncated ? '（含筹码不足按占比截断）' : '';
    pushSquidLog(
      state,
      `🦑 第 ${report.roundNumber} 轮鱿鱼结算：${loserNames} 赔付总计 ${totalTransferred.toLocaleString()} 筹码${truncTag}`
    );
  }

  // Apply queued config for next round
  if (sg.pendingConfig) {
    sg.config = cloneSquidConfig(sg.pendingConfig);
    sg.pendingConfig = null;
    if (sg.config.enabled) {
      pushSquidLog(
        state,
        `🦑 新配置已生效（${formatSquidConfigSummary(sg.config, state.bigBlind)}）`
      );
    } else {
      pushSquidLog(state, '🦑 鱿鱼游戏已按预约关闭，下局恢复常规德州');
    }
  }

  return report;
}

/**
 * Processes Squid Game award & round completion at the end of a poker hand.
 * Enforces all 3 locked rules:
 *  1) N+k must deal all N+k squids before settling (all 0-squid players pay every >=1-squid player; short-stack truncated pro-rata).
 *  2) Single-player whole-stack tier doubling (3->2x, 5->4x, 7->8x or custom).
 *  3) Split pot / multi-winner pot awards NO squid.
 */
export function processSquidGameOnHandEnd(
  state: TableState,
  now: number = Date.now()
): SquidSettlementReport | null {
  const sg = state.squidGame;
  if (!sg || !sg.roundActive) return null;

  const winnerIds = state.winners.map((w) => w.playerId);
  const winnerNames = state.winners.map((w) => w.playerName);

  if (state.winners.length === 0) {
    return null;
  }

  // Distinguish a true Main-Pot split (multiple players tied for the strongest hand)
  // from a side-pot showdown where one short-stack uniquely won the Main Pot with the strongest hand.
  let soleMainPotWinner: WinnerInfo | null = null;
  if (state.winners.length === 1) {
    soleMainPotWinner = state.winners[0];
  } else if (state.winners.every((w) => Array.isArray(w.bestCards) && w.bestCards.length >= 5)) {
    let topScore = -1;
    let topWinners: WinnerInfo[] = [];
    for (const w of state.winners) {
      const sc = evaluateBestHand(w.bestCards).score;
      if (sc > topScore) {
        topScore = sc;
        topWinners = [w];
      } else if (sc === topScore) {
        topWinners.push(w);
      }
    }
    if (topWinners.length === 1) {
      soleMainPotWinner = topWinners[0];
    }
  }

  if (!soleMainPotWinner) {
    // True multi-way split pot on the Main Pot: awards NO squid (rolls over in multi_n_plus_k).
    const prevCarryover = Math.max(0, Math.floor(sg.carryoverSquids ?? 0));
    const isMulti = sg.config.mode === 'multi_n_plus_k';
    const isN4 = isMulti && sg.config.extraSquidsK === 4;
    if (isMulti && sg.remainingSquids > (isN4 ? 2 : 1)) {
      // N+4 protects the closing 2-squid tail pack as indivisible:
      // remaining - (baseAward + carryover) >= 2 always holds so the tail pot is ALWAYS 2 squids.
      const baseAwardNow = sg.squidsDealt === 0 ? 2 : 1;
      const maxCarryover = isN4
        ? Math.max(0, sg.remainingSquids - baseAwardNow - 2)
        : Math.max(0, sg.remainingSquids - 1);
      const nextCarryover = Math.min(maxCarryover, prevCarryover + 1);
      sg.carryoverSquids = nextCarryover;
      const nextHandStake = getNextHandSquidStake(sg);
      sg.lastAward = {
        handNumber: state.handNumber,
        awarded: false,
        reason: 'split_pot',
        winnerIds,
        winnerNames,
        awardedCount: 0,
        carryoverAfter: nextCarryover,
      };
      if (isN4 && nextCarryover === 0 && sg.remainingSquids <= 3) {
        pushSquidLog(
          state,
          `🦑 主池平分，本手不发鱿鱼（保留尾局 2 条包，剩余 ${sg.remainingSquids}/${sg.totalSquids}）`
        );
      } else {
        pushSquidLog(
          state,
          `🦑 主池平分，本手不发鱿鱼，顺延滚存！下局可赢 ${nextHandStake} 条（剩余 ${sg.remainingSquids}/${sg.totalSquids}）`
        );
      }
    } else {
      sg.carryoverSquids = 0;
      sg.lastAward = {
        handNumber: state.handNumber,
        awarded: false,
        reason: 'split_pot',
        winnerIds,
        winnerNames,
        awardedCount: 0,
        carryoverAfter: 0,
      };
      pushSquidLog(
        state,
        isN4
          ? `🦑 主池平分，本手不发鱿鱼（尾局仍保留完整 2 条，剩余 ${sg.remainingSquids}/${sg.totalSquids}）`
          : `🦑 主池平分，本手不发鱿鱼（剩余 ${sg.remainingSquids}/${sg.totalSquids}）`
      );
    }
  } else {
    const soleWinner = soleMainPotWinner;
    const isParticipant =
      sg.participantIds.includes(soleWinner.playerId) &&
      state.players.some((p) => p.id === soleWinner.playerId);

    if (!isParticipant) {
      sg.lastAward = {
        handNumber: state.handNumber,
        awarded: false,
        reason: 'not_participant',
        winnerIds,
        winnerNames,
        awardedCount: 0,
        carryoverAfter: sg.carryoverSquids ?? 0,
      };
    } else if (sg.remainingSquids <= 0) {
      sg.carryoverSquids = 0;
      sg.lastAward = {
        handNumber: state.handNumber,
        awarded: false,
        reason: 'no_remaining',
        winnerIds,
        winnerNames,
        awardedCount: 0,
        carryoverAfter: 0,
      };
    } else {
      const prevCount = sg.counts[soleWinner.playerId] ?? 0;
      if (sg.config.mode === 'classic_n_minus_1' && prevCount >= 1) {
        // Classic N-1: max 1 squid per player, still reveal the pot winner's hole cards by default
        forceRevealSquidWinner(state, soleWinner.playerId);
        sg.carryoverSquids = 0;
        sg.lastAward = {
          handNumber: state.handNumber,
          awarded: false,
          reason: 'already_safe',
          winnerIds,
          winnerNames,
          awardedPlayerId: soleWinner.playerId,
          awardedPlayerName: soleWinner.playerName,
          awardedCount: 0,
          carryoverAfter: 0,
          newCount: prevCount,
          tierMultiplier: 1,
          forcedReveal: true,
        };
        pushSquidLog(
          state,
          `🦑 ${soleWinner.playerName} 已有鱿鱼（安全），本手不发新鱿鱼 · 已默认亮牌（剩余 ${sg.remainingSquids}/${sg.totalSquids}）`
        );
      } else {
        const isMulti = sg.config.mode === 'multi_n_plus_k';
        const isN4 = isMulti && sg.config.extraSquidsK === 4;
        const prevDealt = sg.squidsDealt;
        const prevRemaining = sg.remainingSquids;
        const pendingCarry = isMulti
          ? Math.max(0, Math.floor(sg.carryoverSquids ?? 0))
          : 0;
        // Both N+3 and N+4: first awarded pot directly grants 2 squids.
        // N+4 only: closing pot when 2 squids remain also directly grants 2 squids.
        const firstPotDouble = isMulti && prevDealt === 0;
        const lastPotDouble = isN4 && prevDealt > 0 && prevRemaining === 2;
        const baseAward = firstPotDouble || lastPotDouble ? 2 : 1;
        const awardCount = Math.min(prevRemaining, baseAward + pendingCarry);
        const newCount = prevCount + awardCount;
        const prevMult = getSquidTierMultiplier(prevCount, sg.config);
        const newMult = getSquidTierMultiplier(newCount, sg.config);
        const tierUnlocked = newMult > prevMult;

        sg.counts[soleWinner.playerId] = newCount;
        sg.squidsDealt += awardCount;
        sg.remainingSquids = Math.max(0, sg.totalSquids - sg.squidsDealt);
        sg.carryoverSquids = 0;

        // Track first/last pot holders for HUD & settlement report labels (quantity already counted in squidCount)
        if (isMulti) {
          if (firstPotDouble) {
            sg.firstSquidHolderId = soleWinner.playerId;
          }
          if (isN4 && sg.squidsDealt >= sg.totalSquids) {
            sg.lastSquidHolderId = soleWinner.playerId;
          }
        }

        // Default Squid Game rule: every sole pot winner must reveal hole cards to the table
        const forcedReveal = true;
        forceRevealSquidWinner(state, soleWinner.playerId);

        sg.lastAward = {
          handNumber: state.handNumber,
          awarded: true,
          reason: 'awarded',
          winnerIds,
          winnerNames,
          awardedPlayerId: soleWinner.playerId,
          awardedPlayerName: soleWinner.playerName,
          awardedCount: awardCount,
          carryoverAfter: 0,
          newCount,
          tierMultiplier: newMult,
          tierUnlocked,
          firstPotDouble: firstPotDouble || undefined,
          lastPotDouble: lastPotDouble || undefined,
          forcedReveal: forcedReveal || undefined,
        };

        const multBadge = newMult > 1 ? ` · ${newMult}x` : '';
        const tierAlert = tierUnlocked ? ` 🔥 全量 ${newMult}x 翻倍！` : '';
        const revealText = forcedReveal ? ' · 已默认亮牌' : '';
        const gainText = firstPotDouble
          ? pendingCarry > 0
            ? `首局双倍+滚存独揽 ${awardCount} 条鱿鱼（`
            : `首局双倍获 ${awardCount} 条鱿鱼（`
          : lastPotDouble
            ? `尾局双倍获 ${awardCount} 条鱿鱼（`
            : awardCount > 1
              ? `独揽 ${awardCount} 条鱿鱼（含滚存，`
              : `获 1 条鱿鱼（`;
        pushSquidLog(
          state,
          `🦑 ${soleWinner.playerName} ${gainText}共 ${newCount} 条${multBadge}，剩余 ${sg.remainingSquids}/${sg.totalSquids}）${revealText}${tierAlert}`
        );
      }
    }
  }

  // Check end condition
  const seatedParticipants = sg.participantIds
    .map((id) => state.players.find((p) => p.id === id))
    .filter((p): p is TablePlayer => Boolean(p));

  if (seatedParticipants.length < 2) {
    sg.roundActive = false;
    sg.participantIds = [];
    sg.counts = {};
    sg.bonusUnits = {};
    sg.firstSquidHolderId = null;
    sg.lastSquidHolderId = null;
    sg.totalSquids = 0;
    sg.squidsDealt = 0;
    sg.remainingSquids = 0;
    sg.carryoverSquids = 0;
    pushSquidLog(state, '🦑 活跃参与者不足 2 人，本轮鱿鱼游戏已取消');
    if (sg.pendingConfig) {
      sg.config = cloneSquidConfig(sg.pendingConfig);
      sg.pendingConfig = null;
    }
    return null;
  }

  if (sg.remainingSquids <= 0) {
    return settleSquidRound(state, now);
  }

  // Multi-squid N+k optional all-safe early wash (default ON): avoid dead zero-payout zombie hands
  if (
    sg.config.mode === 'multi_n_plus_k' &&
    sg.config.endOnAllSafe !== false &&
    seatedParticipants.every((p) => (sg.counts[p.id] ?? 0) >= 1)
  ) {
    sg.remainingSquids = 0;
    sg.carryoverSquids = 0;
    pushSquidLog(state, '🦑 全员均已获得鱿鱼（本轮确定 0 赔付），提前结束本轮！');
    return settleSquidRound(state, now);
  }

  // Deadlock guards when rebuy is disabled
  if (!state.allowRebuy) {
    const playableParticipants = seatedParticipants.filter((p) => p.chips > 0);
    if (playableParticipants.length === 0) {
      if (sg.squidsDealt > 0) {
        return settleSquidRound(state, now);
      }
      sg.roundActive = false;
      sg.participantIds = [];
      sg.counts = {};
      sg.bonusUnits = {};
      sg.firstSquidHolderId = null;
      sg.lastSquidHolderId = null;
      sg.totalSquids = 0;
      sg.squidsDealt = 0;
      sg.remainingSquids = 0;
      sg.carryoverSquids = 0;
      pushSquidLog(state, '🦑 原轮鱿鱼参与者均已出局，本轮已结束');
      if (sg.pendingConfig) {
        sg.config = cloneSquidConfig(sg.pendingConfig);
        sg.pendingConfig = null;
      }
      return null;
    }
    if (sg.config.mode === 'classic_n_minus_1' && sg.squidsDealt > 0) {
      const playableZeroSquid = playableParticipants.filter(
        (p) => (sg.counts[p.id] ?? 0) === 0
      );
      if (playableZeroSquid.length === 0) {
        return settleSquidRound(state, now);
      }
    }
  }

  return null;
}

/**
 * Detaches a departing player from an active Squid Game round BEFORE mid-hand folding
 * can trigger resolveFoldWin -> processSquidGameOnHandEnd, preventing chips from being
 * settled to or from a player who is in the middle of leaving the table.
 */
export function detachSquidParticipantBeforeLeave(
  state: TableState,
  playerId: string
): void {
  const sg = state.squidGame;
  if (!sg || !sg.roundActive) return;
  if (!sg.participantIds.includes(playerId)) return;

  sg.participantIds = sg.participantIds.filter((id) => id !== playerId);
  delete sg.counts[playerId];
  if (sg.bonusUnits) delete sg.bonusUnits[playerId];
  if (sg.firstSquidHolderId === playerId) sg.firstSquidHolderId = null;
  if (sg.lastSquidHolderId === playerId) sg.lastSquidHolderId = null;

  const remainingSeatedCount = sg.participantIds.filter(
    (id) => id !== playerId && state.players.some((p) => p.id === id)
  ).length;

  if (remainingSeatedCount < 2) {
    sg.roundActive = false;
    sg.participantIds = [];
    sg.counts = {};
    sg.bonusUnits = {};
    sg.firstSquidHolderId = null;
    sg.lastSquidHolderId = null;
    sg.totalSquids = 0;
    sg.squidsDealt = 0;
    sg.remainingSquids = 0;
    sg.carryoverSquids = 0;
    pushSquidLog(state, '🦑 参与者离桌后不足 2 人，本轮鱿鱼游戏已取消');
    if (sg.pendingConfig) {
      sg.config = cloneSquidConfig(sg.pendingConfig);
      sg.pendingConfig = null;
    }
    return;
  }

  if (sg.config.mode === 'classic_n_minus_1') {
    const seatedSquids = sg.participantIds.reduce(
      (sum, id) => sum + (sg.counts[id] ?? 0),
      0
    );
    sg.squidsDealt = seatedSquids;
    sg.totalSquids = Math.max(seatedSquids, remainingSeatedCount - 1);
    sg.remainingSquids = Math.max(0, sg.totalSquids - sg.squidsDealt);
  }
}

/**
 * Handles a participant leaving the table mid-round without breaking chip conservation or causing deadlocks.
 */
export function handleSquidPlayerRemoved(
  state: TableState,
  playerId: string,
  now: number = Date.now()
): void {
  const sg = state.squidGame;
  if (!sg || !sg.roundActive) return;

  if (sg.participantIds.includes(playerId)) {
    detachSquidParticipantBeforeLeave(state, playerId);
  }

  if (!sg.roundActive) return;

  if (
    sg.config.mode === 'classic_n_minus_1' &&
    sg.remainingSquids === 0 &&
    sg.squidsDealt > 0 &&
    (state.phase === 'waiting' || state.phase === 'showdown')
  ) {
    settleSquidRound(state, now);
  }
}

/**
 * Migrates player ID inside SquidGameState when an existing human reconnects with a new session ID.
 */
export function rebindSquidPlayerId(
  sg: SquidGameState | null | undefined,
  oldId: string,
  newId: string
): void {
  if (!sg || !oldId || !newId || oldId === newId) return;
  sg.participantIds = sg.participantIds.map((id) => (id === oldId ? newId : id));
  if (Object.prototype.hasOwnProperty.call(sg.counts, oldId)) {
    sg.counts[newId] = sg.counts[oldId];
    delete sg.counts[oldId];
  }
  if (sg.bonusUnits && Object.prototype.hasOwnProperty.call(sg.bonusUnits, oldId)) {
    sg.bonusUnits[newId] = sg.bonusUnits[oldId];
    delete sg.bonusUnits[oldId];
  }
  if (sg.firstSquidHolderId === oldId) sg.firstSquidHolderId = newId;
  if (sg.lastSquidHolderId === oldId) sg.lastSquidHolderId = newId;
  if (sg.lastAward) {
    sg.lastAward.winnerIds = sg.lastAward.winnerIds.map((id) =>
      id === oldId ? newId : id
    );
    if (sg.lastAward.awardedPlayerId === oldId) {
      sg.lastAward.awardedPlayerId = newId;
    }
  }
  if (sg.lastSettlement) {
    for (const p of sg.lastSettlement.players) {
      if (p.playerId === oldId) p.playerId = newId;
    }
    for (const t of sg.lastSettlement.transfers) {
      if (t.fromPlayerId === oldId) t.fromPlayerId = newId;
      if (t.toPlayerId === oldId) t.toPlayerId = newId;
    }
  }
}
