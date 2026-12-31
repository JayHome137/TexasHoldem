import { evaluateBestHand } from './handEvaluator';
import type {
  BonusBountyTransfer,
  BonusBountyUnit,
  BonusGamesConfig,
  BonusGamesState,
  BonusHandAwardKind,
  BonusHandAwardReport,
  Card,
  TablePlayer,
  TableState,
  WinnerInfo,
} from './types';

export const BONUS_BOMB_EVERY_MIN = 2;
export const BONUS_BOMB_EVERY_MAX = 50;
const MAX_RECENT_BONUS_AWARDS = 10;

export const DEFAULT_BONUS_GAMES_CONFIG: BonusGamesConfig = {
  enable27: false,
  bounty27Value: 5,
  enable68: false,
  bounty68Value: 5,
  bountyUnit: 'bb',
  bombPotEnabled: false,
  bombPotEveryHands: 10,
  bombPotUnit: 'bb',
  bombPotValue: 2,
  bombHandEnabled: false,
  bombHandUnit: 'bb',
  quadsValue: 5,
  straightFlushValue: 10,
  royalFlushValue: 20,
};

export function cloneBonusGamesConfig(config: BonusGamesConfig): BonusGamesConfig {
  return { ...config };
}

function sanitizeUnit(raw: unknown, fallback: BonusBountyUnit): BonusBountyUnit {
  return raw === 'chips' || raw === 'bb' ? raw : fallback;
}

function sanitizeBonusAmount(
  raw: unknown,
  unit: BonusBountyUnit,
  fallback: number,
  defaultBb: number,
  defaultChips: number
): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    return fallback > 0 ? fallback : unit === 'bb' ? defaultBb : defaultChips;
  }
  if (unit === 'bb') {
    return Math.max(0.5, Math.min(200, Math.round(num * 2) / 2));
  }
  return Math.max(1, Math.min(1_000_000, Math.floor(num)));
}

export function sanitizeBonusGamesConfig(
  raw: Partial<BonusGamesConfig> | null | undefined,
  fallback: BonusGamesConfig = DEFAULT_BONUS_GAMES_CONFIG
): BonusGamesConfig {
  if (!raw || typeof raw !== 'object') {
    return cloneBonusGamesConfig(fallback);
  }
  const enable27 = typeof raw.enable27 === 'boolean' ? raw.enable27 : fallback.enable27;
  const enable68 = typeof raw.enable68 === 'boolean' ? raw.enable68 : fallback.enable68;
  const bountyUnit = sanitizeUnit(raw.bountyUnit, fallback.bountyUnit);
  const bounty27Value = sanitizeBonusAmount(
    raw.bounty27Value,
    bountyUnit,
    bountyUnit === fallback.bountyUnit ? fallback.bounty27Value : 0,
    5,
    1000
  );
  const bounty68Value = sanitizeBonusAmount(
    raw.bounty68Value,
    bountyUnit,
    bountyUnit === fallback.bountyUnit ? fallback.bounty68Value : 0,
    5,
    1000
  );

  const bombPotEnabled =
    typeof raw.bombPotEnabled === 'boolean' ? raw.bombPotEnabled : fallback.bombPotEnabled;
  const rawEvery = Number(raw.bombPotEveryHands);
  const bombPotEveryHands = Number.isFinite(rawEvery)
    ? Math.max(BONUS_BOMB_EVERY_MIN, Math.min(BONUS_BOMB_EVERY_MAX, Math.floor(rawEvery)))
    : fallback.bombPotEveryHands;
  const bombPotUnit = sanitizeUnit(raw.bombPotUnit, fallback.bombPotUnit);
  const bombPotValue = sanitizeBonusAmount(
    raw.bombPotValue,
    bombPotUnit,
    bombPotUnit === fallback.bombPotUnit ? fallback.bombPotValue : 0,
    2,
    400
  );

  const bombHandEnabled =
    typeof raw.bombHandEnabled === 'boolean' ? raw.bombHandEnabled : fallback.bombHandEnabled;
  const bombHandUnit = sanitizeUnit(raw.bombHandUnit, fallback.bombHandUnit);
  const quadsValue = sanitizeBonusAmount(
    raw.quadsValue,
    bombHandUnit,
    bombHandUnit === fallback.bombHandUnit ? fallback.quadsValue : 0,
    5,
    1000
  );
  const straightFlushValue = sanitizeBonusAmount(
    raw.straightFlushValue,
    bombHandUnit,
    bombHandUnit === fallback.bombHandUnit ? fallback.straightFlushValue : 0,
    10,
    2000
  );
  const royalFlushValue = sanitizeBonusAmount(
    raw.royalFlushValue,
    bombHandUnit,
    bombHandUnit === fallback.bombHandUnit ? fallback.royalFlushValue : 0,
    20,
    4000
  );

  return {
    enable27,
    bounty27Value,
    enable68,
    bounty68Value,
    bountyUnit,
    bombPotEnabled,
    bombPotEveryHands,
    bombPotUnit,
    bombPotValue,
    bombHandEnabled,
    bombHandUnit,
    quadsValue,
    straightFlushValue,
    royalFlushValue,
  };
}

export function isAnyBonusGameActive(config: BonusGamesConfig | null | undefined): boolean {
  if (!config) return false;
  return Boolean(
    config.enable27 || config.enable68 || config.bombPotEnabled || config.bombHandEnabled
  );
}

export function areBonusGamesConfigsEqual(
  a: BonusGamesConfig,
  b: BonusGamesConfig
): boolean {
  return (
    a.enable27 === b.enable27 &&
    a.bounty27Value === b.bounty27Value &&
    a.enable68 === b.enable68 &&
    a.bounty68Value === b.bounty68Value &&
    a.bountyUnit === b.bountyUnit &&
    a.bombPotEnabled === b.bombPotEnabled &&
    a.bombPotEveryHands === b.bombPotEveryHands &&
    a.bombPotUnit === b.bombPotUnit &&
    a.bombPotValue === b.bombPotValue &&
    a.bombHandEnabled === b.bombHandEnabled &&
    a.bombHandUnit === b.bombHandUnit &&
    a.quadsValue === b.quadsValue &&
    a.straightFlushValue === b.straightFlushValue &&
    a.royalFlushValue === b.royalFlushValue
  );
}

export function computeBonusChipValue(
  unit: BonusBountyUnit,
  value: number,
  bigBlind: number
): number {
  const safeBb = Math.max(1, Math.floor(bigBlind || 20));
  const safeVal = Math.max(0.5, Number.isFinite(value) ? value : 1);
  return Math.max(1, Math.round(unit === 'bb' ? safeVal * safeBb : safeVal));
}

/** Matches both suited and offsuit 7-2 hole cards. */
export function is72HoleCards(holeCards: readonly Card[] | null | undefined): boolean {
  if (!holeCards || holeCards.length !== 2) return false;
  const r1 = Number(holeCards[0].rank);
  const r2 = Number(holeCards[1].rank);
  return (r1 === 7 && r2 === 2) || (r1 === 2 && r2 === 7);
}

/** Matches both suited and offsuit 6-8 hole cards. */
export function is68HoleCards(holeCards: readonly Card[] | null | undefined): boolean {
  if (!holeCards || holeCards.length !== 2) return false;
  const r1 = Number(holeCards[0].rank);
  const r2 = Number(holeCards[1].rank);
  return (r1 === 6 && r2 === 8) || (r1 === 8 && r2 === 6);
}

export function createInitialBonusGamesState(
  rawConfig?: Partial<BonusGamesConfig> | null
): BonusGamesState | null {
  if (!rawConfig) return null;
  const config = sanitizeBonusGamesConfig(rawConfig, DEFAULT_BONUS_GAMES_CONFIG);
  if (!isAnyBonusGameActive(config)) return null;
  return {
    config,
    pendingConfig: null,
    isBombPotHand: false,
    bombPotUnitChips: 0,
    handsSinceLastBombPot: 0,
    lastAwards: [],
    recentAwards: [],
  };
}

export function formatBonusGamesSummary(
  config: BonusGamesConfig | null | undefined,
  bigBlind: number
): string {
  if (!config || !isAnyBonusGameActive(config)) return '已关闭';
  const parts: string[] = [];
  if (config.enable27) {
    const val = computeBonusChipValue(config.bountyUnit, config.bounty27Value, bigBlind);
    parts.push(`27赏金(${config.bountyUnit === 'bb' ? `${config.bounty27Value}BB` : val})`);
  }
  if (config.enable68) {
    const val = computeBonusChipValue(config.bountyUnit, config.bounty68Value, bigBlind);
    parts.push(`68赏金(${config.bountyUnit === 'bb' ? `${config.bounty68Value}BB` : val})`);
  }
  if (config.bombPotEnabled) {
    const val = computeBonusChipValue(config.bombPotUnit, config.bombPotValue, bigBlind);
    parts.push(
      `炸弹底池(每${config.bombPotEveryHands}手·${config.bombPotUnit === 'bb' ? `${config.bombPotValue}BB` : val})`
    );
  }
  if (config.bombHandEnabled) {
    const q = config.bombHandUnit === 'bb' ? `${config.quadsValue}BB` : `${config.quadsValue}`;
    const sf =
      config.bombHandUnit === 'bb'
        ? `${config.straightFlushValue}BB`
        : `${config.straightFlushValue}`;
    const rf =
      config.bombHandUnit === 'bb' ? `${config.royalFlushValue}BB` : `${config.royalFlushValue}`;
    parts.push(`炸弹牌型(四条${q}/同花顺${sf}/皇同${rf})`);
  }
  return parts.join(' · ');
}

function pushBonusLog(state: TableState, message: string): void {
  state.actionLog.unshift(message);
  if (state.actionLog.length > 24) {
    state.actionLog.length = 24;
  }
}

export function updateBonusGamesSettings(
  state: TableState,
  rawConfig: Partial<BonusGamesConfig> | null
): { ok: boolean; queued: boolean } {
  const currentConfig = state.bonusGames?.config ?? DEFAULT_BONUS_GAMES_CONFIG;
  const nextConfig =
    rawConfig === null
      ? cloneBonusGamesConfig(DEFAULT_BONUS_GAMES_CONFIG)
      : sanitizeBonusGamesConfig(rawConfig, currentConfig);

  if (!state.bonusGames) {
    if (!isAnyBonusGameActive(nextConfig)) {
      return { ok: true, queued: false };
    }
    state.bonusGames = {
      config: cloneBonusGamesConfig(DEFAULT_BONUS_GAMES_CONFIG),
      pendingConfig: null,
      isBombPotHand: false,
      bombPotUnitChips: 0,
      handsSinceLastBombPot: 0,
      lastAwards: [],
      recentAwards: [],
    };
  }

  const bg = state.bonusGames;
  const isBetweenHands = state.phase === 'waiting' || state.phase === 'showdown';

  if (isBetweenHands) {
    const wasBombEnabled = bg.config.bombPotEnabled;
    bg.config = nextConfig;
    bg.pendingConfig = null;
    if (!nextConfig.bombPotEnabled) {
      bg.handsSinceLastBombPot = 0;
    } else if (!wasBombEnabled) {
      bg.handsSinceLastBombPot = 0;
    }
    if (isAnyBonusGameActive(nextConfig)) {
      pushBonusLog(
        state,
        `🎉 房主已更新额外玩法（${formatBonusGamesSummary(nextConfig, state.bigBlind)}）`
      );
    } else {
      pushBonusLog(state, '🎉 房主已关闭 27/68 与炸弹玩法，恢复常规德州');
    }
    return { ok: true, queued: false };
  }

  if (areBonusGamesConfigsEqual(nextConfig, bg.config)) {
    const hadPending = bg.pendingConfig !== null;
    bg.pendingConfig = null;
    if (hadPending) {
      pushBonusLog(state, '🎉 已取消待生效的 27/68/炸弹玩法变更');
    }
    return { ok: true, queued: false };
  }

  bg.pendingConfig = nextConfig;
  pushBonusLog(
    state,
    isAnyBonusGameActive(nextConfig)
      ? `🎉 已预约下局生效额外玩法（${formatBonusGamesSummary(nextConfig, state.bigBlind)}）`
      : '🎉 已预约下局关闭 27/68 与炸弹玩法'
  );
  return { ok: true, queued: true };
}

/**
 * Promotes pending config at hand start and determines whether this hand is a Bomb Pot.
 * Updates handsSinceLastBombPot and resets per-hand award buffers.
 */
export function prepareBonusGamesForHandStart(
  state: TableState,
  eligibleCount: number
): { isBombPot: boolean; bombPotAnteChips: number } {
  const bg = state.bonusGames;
  if (!bg) return { isBombPot: false, bombPotAnteChips: 0 };

  if (bg.pendingConfig) {
    const prevBombEnabled = bg.config.bombPotEnabled;
    bg.config = cloneBonusGamesConfig(bg.pendingConfig);
    bg.pendingConfig = null;
    if (!bg.config.bombPotEnabled || !prevBombEnabled) {
      bg.handsSinceLastBombPot = 0;
    }
    if (isAnyBonusGameActive(bg.config)) {
      pushBonusLog(
        state,
        `🎉 额外玩法新配置已生效（${formatBonusGamesSummary(bg.config, state.bigBlind)}）`
      );
    } else {
      pushBonusLog(state, '🎉 27/68 与炸弹玩法已按预约关闭');
    }
  }

  bg.isBombPotHand = false;
  bg.bombPotUnitChips = 0;
  bg.lastAwards = [];

  if (!bg.config.bombPotEnabled || eligibleCount < 2) {
    return { isBombPot: false, bombPotAnteChips: 0 };
  }

  const nextCounter = bg.handsSinceLastBombPot + 1;
  if (nextCounter >= bg.config.bombPotEveryHands) {
    const unitChips = computeBonusChipValue(
      bg.config.bombPotUnit,
      bg.config.bombPotValue,
      state.bigBlind
    );
    bg.handsSinceLastBombPot = 0;
    bg.isBombPotHand = true;
    bg.bombPotUnitChips = unitChips;
    return { isBombPot: true, bombPotAnteChips: unitChips };
  }

  bg.handsSinceLastBombPot = nextCounter;
  return { isBombPot: false, bombPotAnteChips: 0 };
}

function getAwardLabel(kind: BonusHandAwardKind): string {
  switch (kind) {
    case '27':
      return '27 杂色/同色';
    case '68':
      return '68 杂色/同色';
    case 'quads':
      return '四条炸弹';
    case 'straight_flush':
      return '同花顺炸弹';
    case 'royal_flush':
      return '皇家同花顺炸弹';
  }
}

function executeBonusAward(
  state: TableState,
  winner: TablePlayer,
  kind: BonusHandAwardKind,
  unitChipValue: number,
  now: number,
  forceReveal: boolean
): BonusHandAwardReport {
  const payers = state.players
    .filter((p) => p.inHand && p.id !== winner.id)
    .sort((a, b) => a.seatIndex - b.seatIndex);

  const transfers: BonusBountyTransfer[] = [];
  let totalPaid = 0;
  let anyTruncated = false;

  for (const payer of payers) {
    const available = Math.max(0, Math.floor(payer.chips));
    const paid = Math.min(available, unitChipValue);
    if (paid < unitChipValue) {
      anyTruncated = true;
    }
    if (paid > 0) {
      payer.chips -= paid;
      winner.chips += paid;
      totalPaid += paid;
      if (state.playerStats[payer.id]) {
        state.playerStats[payer.id].sessionNetChips =
          (state.playerStats[payer.id].sessionNetChips ?? 0) - paid;
      }
      if (state.playerStats[winner.id]) {
        state.playerStats[winner.id].sessionNetChips =
          (state.playerStats[winner.id].sessionNetChips ?? 0) + paid;
      }
    }
    transfers.push({
      fromPlayerId: payer.id,
      fromPlayerName: payer.name,
      toPlayerId: winner.id,
      toPlayerName: winner.name,
      owedAmount: unitChipValue,
      paidAmount: paid,
      truncated: paid < unitChipValue,
    });
  }

  if (forceReveal && winner.holeCards.length === 2) {
    winner.revealed = true;
  }

  // Synchronize latest handHistory snapshot with post-bounty chip stacks & forced reveal
  for (let i = state.handHistory.length - 1; i >= 0; i--) {
    const rec = state.handHistory[i];
    if (rec.handNumber !== state.handNumber) continue;
    for (const snap of rec.players) {
      const live = state.players.find((pl) => pl.id === snap.id);
      if (live) {
        snap.chipsAfter = live.chips;
      }
      if (forceReveal && snap.id === winner.id && winner.holeCards.length === 2) {
        snap.revealed = true;
        snap.holeCards = [...winner.holeCards];
      }
    }
    break;
  }

  const report: BonusHandAwardReport = {
    id: `${state.roomId}_bonus_${kind}_h${state.handNumber}_${now}`,
    handNumber: state.handNumber,
    timestamp: now,
    kind,
    label: getAwardLabel(kind),
    winnerId: winner.id,
    winnerName: winner.name,
    unitChipValue,
    totalPaid,
    anyTruncated,
    forcedReveal: forceReveal || undefined,
    transfers,
  };

  const truncNote = anyTruncated ? '（含筹码不足截断）' : '';
  const revealNote = forceReveal ? ' · 已强制亮牌' : '';
  const emoji = kind === '27' || kind === '68' ? '🎯' : '💣';
  pushBonusLog(
    state,
    `${emoji} ${winner.name} 达成【${report.label}】独赢主池，赢得赏金 +${totalPaid.toLocaleString()}${truncNote}${revealNote}`
  );
  return report;
}

/**
 * Resolves 27/68 bounties (fold-win & showdown) and Special-Hand Bomb bounties (showdown only)
 * at the end of a poker hand. Strictly requires a sole Main-Pot winner and conserves total table chips.
 */
export function processBonusGamesOnHandEnd(
  state: TableState,
  now: number = Date.now()
): BonusHandAwardReport[] {
  const bg = state.bonusGames;
  if (!bg || !isAnyBonusGameActive(bg.config)) {
    if (bg) bg.lastAwards = [];
    return [];
  }
  bg.lastAwards = [];

  if (state.winners.length === 0) return [];

  // Identify sole Main-Pot winner (identical logic to squidGame.ts)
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
    // Split main pot -> zero bounties awarded
    return [];
  }

  const winnerSeat = state.players.find((p) => p.id === soleMainPotWinner!.playerId);
  if (!winnerSeat || !winnerSeat.inHand || winnerSeat.holeCards.length !== 2) {
    return [];
  }

  const awards: BonusHandAwardReport[] = [];

  // 1) 27 / 68 Bounties (sole main-pot winner, both fold-win & showdown, suited & offsuit, forced reveal)
  if (bg.config.enable27 && is72HoleCards(winnerSeat.holeCards)) {
    const unitVal = computeBonusChipValue(
      bg.config.bountyUnit,
      bg.config.bounty27Value,
      state.bigBlind
    );
    awards.push(executeBonusAward(state, winnerSeat, '27', unitVal, now, true));
  } else if (bg.config.enable68 && is68HoleCards(winnerSeat.holeCards)) {
    const unitVal = computeBonusChipValue(
      bg.config.bountyUnit,
      bg.config.bounty68Value,
      state.bigBlind
    );
    awards.push(executeBonusAward(state, winnerSeat, '68', unitVal, now, true));
  }

  // 2) Special-Hand Bomb Bounties (showdown only — winner must reach showdown with 5 community cards)
  const nonFoldedCount = state.players.filter((p) => p.inHand && !p.folded).length;
  if (
    bg.config.bombHandEnabled &&
    nonFoldedCount >= 2 &&
    state.communityCards.length === 5
  ) {
    const ev = evaluateBestHand([...winnerSeat.holeCards, ...state.communityCards]);
    const boardEval = evaluateBestHand(state.communityCards);
    if (ev.category === 9 && ev.score > boardEval.score) {
      const unitVal = computeBonusChipValue(
        bg.config.bombHandUnit,
        bg.config.royalFlushValue,
        state.bigBlind
      );
      awards.push(executeBonusAward(state, winnerSeat, 'royal_flush', unitVal, now, false));
    } else if (ev.category === 8 && ev.score > boardEval.score) {
      const unitVal = computeBonusChipValue(
        bg.config.bombHandUnit,
        bg.config.straightFlushValue,
        state.bigBlind
      );
      awards.push(executeBonusAward(state, winnerSeat, 'straight_flush', unitVal, now, false));
    } else if (ev.category === 7 && boardEval.category < 7) {
      const unitVal = computeBonusChipValue(
        bg.config.bombHandUnit,
        bg.config.quadsValue,
        state.bigBlind
      );
      awards.push(executeBonusAward(state, winnerSeat, 'quads', unitVal, now, false));
    }
  }

  if (awards.length > 0) {
    bg.lastAwards = awards;
    bg.recentAwards = [...awards, ...bg.recentAwards].slice(0, MAX_RECENT_BONUS_AWARDS);
  }
  return awards;
}

export function rebindBonusGamesPlayerId(
  bg: BonusGamesState | null | undefined,
  oldId: string,
  newId: string
): void {
  if (!bg || !oldId || !newId || oldId === newId) return;
  const rebindList = (list: BonusHandAwardReport[]) => {
    for (const r of list) {
      if (r.winnerId === oldId) r.winnerId = newId;
      for (const t of r.transfers) {
        if (t.fromPlayerId === oldId) t.fromPlayerId = newId;
        if (t.toPlayerId === oldId) t.toPlayerId = newId;
      }
    }
  };
  rebindList(bg.lastAwards);
  rebindList(bg.recentAwards);
}
