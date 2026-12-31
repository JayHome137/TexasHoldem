import { opponentLines } from './opponentLines';
import { resolveSeatPositions } from '../src/shared/tableOverview';
import { evaluatePostflopDraws, postflopStrategy } from './postflopStrategy';
import { evaluateBestHand } from '../src/shared/handEvaluator';
import { priorBarrels } from '../src/shared/handReplay';
import { getAvailableActions } from '../src/shared/pokerEngine';
import { getNextSquidTier, getSquidTierMultiplier } from '../src/shared/squidGame';
import {
  computeBonusChipValue,
  is68HoleCards,
  is72HoleCards,
} from '../src/shared/bonusGames';
import type { BotPersonalityName, Card, PlayerAction, TableState } from '../src/shared/types';
import {
  analyzeBoardTexture,
  computeGeometricBetFraction,
  getGtoPreflopMix,
  toCanonicalHandKey,
  type GtoPosition,
  type RangeTilt,
} from './gtoRanges';
import {
  BOT_PERSONALITY_PROFILES,
  getBotPersonalityProfile,
  type BotPersonalityProfile,
} from '../src/shared/botPersonalities';
import {
  NEUTRAL_EXPLOIT_PLAN,
  type ExploitPlan,
  type SessionOpponentProfiler,
} from './opponentProfiler';
import {
  NEUTRAL_BOT_PSYCH,
  getPersonalityAdaptationIQ,
  type BotPsychSnapshot,
} from './botPsychology';

export type BotPersonality = BotPersonalityProfile;
export { BOT_PERSONALITY_PROFILES };

export function getBotPersonality(seed: string): BotPersonality {
  return getBotPersonalityProfile(seed);
}

export function evaluatePreflopStrength(holeCards: Card[]): number {
  if (holeCards.length < 2) return 0.2;
  const r1 = Number(holeCards[0].rank);
  const r2 = Number(holeCards[1].rank);
  const high = Math.max(r1, r2);
  const low = Math.min(r1, r2);
  const suited = holeCards[0].suit === holeCards[1].suit;
  const gap = high - low;

  const baseHighScore = (r: number): number => {
    if (r === 14) return 10;
    if (r === 13) return 8;
    if (r === 12) return 7;
    if (r === 11) return 6;
    return r / 2;
  };

  let chen = baseHighScore(high);
  if (high === low) {
    chen = Math.max(5, chen * 2);
    if (high === 5) chen += 1;
  } else {
    if (suited) chen += 2;
    if (gap === 1) {
      if (high < 12) chen += 1;
    } else if (gap === 2) {
      chen -= 1;
      if (high < 12) chen += 0.5;
    } else if (gap === 3) {
      chen -= 2;
    } else if (gap === 4) {
      chen -= 4;
    } else {
      chen -= 5;
    }
    if (high >= 13 && low >= 12) {
      chen += 3.2;
    } else if (high === 14 && low >= 10) {
      chen += 1.6;
    }
  }

  const clampedChen = Math.max(-1.5, Math.min(20, chen));
  let normalized: number;
  if (clampedChen >= 10) {
    normalized = 0.7 + ((clampedChen - 10) / 10) * 0.27;
  } else {
    normalized = 0.09 + ((clampedChen + 1.5) / 11.5) * 0.61;
  }
  return Math.max(0.08, Math.min(0.98, normalized));
}

export function countStraightDrawCompletionRanks(holeCards: Card[], board: Card[]): number {
  const all = [...holeCards, ...board];
  const existingRanks = new Set<number>(all.map((c) => Number(c.rank)));
  const holeRanks = new Set<number>(holeCards.map((c) => Number(c.rank)));

  const hasHoleStraight = (ranks: Set<number>): boolean => {
    for (let start = 1; start <= 10; start++) {
      let ok = true;
      let usesHole = false;
      for (let r = start; r < start + 5; r++) {
        const actual = r === 1 ? 14 : r;
        if (!ranks.has(actual)) {
          ok = false;
          break;
        }
        if (holeRanks.has(actual)) {
          usesHole = true;
        }
      }
      if (ok && usesHole) return true;
    }
    return false;
  };

  if (hasHoleStraight(existingRanks)) return 0;

  let completionRanks = 0;
  for (let cand = 2; cand <= 14; cand++) {
    if (existingRanks.has(cand)) continue;
    const trial = new Set<number>(existingRanks);
    trial.add(cand);
    if (hasHoleStraight(trial)) {
      completionRanks++;
    }
  }
  return completionRanks;
}

export function estimateDrawBonus(holeCards: Card[], board: Card[]): number {
  if (board.length < 3 || board.length >= 5) return 0;
  const all = [...holeCards, ...board];
  const streetsLeft = 5 - board.length;
  let bonus = 0;

  const suitCounts = new Map<string, number>();
  for (const c of all) {
    suitCounts.set(c.suit, (suitCounts.get(c.suit) ?? 0) + 1);
  }
  for (const [suit, cnt] of suitCounts.entries()) {
    if (cnt === 4 && holeCards.some((h) => h.suit === suit)) {
      bonus += streetsLeft === 2 ? 0.17 : 0.1;
    }
  }

  const straightRankOuts = countStraightDrawCompletionRanks(holeCards, board);
  if (straightRankOuts >= 2) {
    bonus += streetsLeft === 2 ? 0.14 : 0.08;
  } else if (straightRankOuts === 1) {
    bonus += streetsLeft === 2 ? 0.06 : 0.035;
  }

  return Math.min(0.28, bonus);
}

export function evaluatePostflopStrength(holeCards: Card[], board: Card[]): number {
  const all = [...holeCards, ...board];
  const ev = evaluateBestHand(all);
  const boardEval = board.length >= 5 ? evaluateBestHand(board) : null;
  const boardHigh = Math.max(...board.map((c) => Number(c.rank)));
  const holeHigh = Math.max(Number(holeCards[0]?.rank ?? 2), Number(holeCards[1]?.rank ?? 2));
  const holeLow = Math.min(Number(holeCards[0]?.rank ?? 2), Number(holeCards[1]?.rank ?? 2));
  const isPocketPair = holeHigh === holeLow;

  const boardFreq = new Map<number, number>();
  for (const c of board) {
    const r = Number(c.rank);
    boardFreq.set(r, (boardFreq.get(r) ?? 0) + 1);
  }
  const boardPairCount = Array.from(boardFreq.values()).filter((v) => v >= 2).length;
  const boardHasPair = boardPairCount >= 1;
  const boardHasDoublePair = boardPairCount >= 2;
  const boardHasTrips = Array.from(boardFreq.values()).some((v) => v >= 3);

  let base = 0.2;
  switch (ev.category) {
    case 0:
      base = 0.14 + (holeHigh >= 13 ? 0.07 : 0) + (holeHigh > boardHigh ? 0.05 : 0);
      break;
    case 1: {
      const matchedHigh = board.some((c) => Number(c.rank) === holeHigh);
      const matchedLow = board.some((c) => Number(c.rank) === holeLow);
      const matchedTopBoard =
        (matchedHigh && holeHigh === boardHigh) || (matchedLow && holeLow === boardHigh);

      if (isPocketPair && holeHigh > boardHigh) {
        base = 0.74 + (holeHigh / 14) * 0.08;
      } else if (matchedTopBoard) {
        const kicker = matchedHigh && holeHigh === boardHigh ? holeLow : holeHigh;
        base = 0.62 + (kicker / 14) * 0.14;
      } else if (matchedHigh || matchedLow || isPocketPair) {
        const pairRank = isPocketPair ? holeHigh : matchedHigh ? holeHigh : holeLow;
        base = 0.42 + (pairRank / Math.max(14, boardHigh)) * 0.14;
      } else if (boardHasPair) {
        base = 0.22 + (holeHigh >= 13 ? 0.08 : 0);
      } else {
        base = 0.44;
      }
      break;
    }
    case 2: {
      const holeMatchesBoard =
        board.some((c) => Number(c.rank) === holeHigh) ||
        board.some((c) => Number(c.rank) === holeLow);
      if (boardHasDoublePair && !holeMatchesBoard && !isPocketPair) {
        base = 0.28 + (holeHigh >= 13 ? 0.08 : 0);
      } else {
        base = boardHasPair ? 0.66 : 0.8;
      }
      break;
    }
    case 3:
      base = boardHasTrips ? 0.52 : 0.86;
      break;
    case 4:
      base = 0.89;
      break;
    case 5:
      base = 0.92;
      break;
    case 6:
      base = 0.95;
      break;
    default:
      base = 0.98;
      break;
  }

  if (boardEval && ev.score === boardEval.score) {
    base = Math.min(base, 0.25);
  }

  const drawBonus = ev.category < 4 ? estimateDrawBonus(holeCards, board) : 0;
  return Math.max(0.08, Math.min(0.99, base + drawBonus));
}

/**
 * Computes true poker positional advantage on [0, 1] among active players in the hand.
 * - Postflop: exact clockwise acting order from Dealer (first left of BTN = 0.0, BTN = 1.0).
 * - Preflop: BTN is true late position (1.0) and UTG is earliest (0.0); blinds (SB/BB) are
 *   out of position on all postflop streets so they are scored in the early/OOP range (0.15 / 0.25)
 *   and never falsely receive a late-position bonus.
 */
export function computePositionRatio(state: TableState, playerSeatIndex: number): number {
  const activeSeats = state.players
    .filter((p) => p.inHand && !p.folded)
    .map((p) => p.seatIndex)
    .sort((a, b) => a - b);
  if (activeSeats.length <= 1) return 1;

  if (state.phase === 'preflop') {
    // Heads-up: Dealer/SB has postflop position over BB
    if (activeSeats.length === 2) {
      return playerSeatIndex === state.dealerSeatIndex ? 0.7 : 0.3;
    }

    // 3+ players: Blinds act out-of-position on every postflop street
    if (playerSeatIndex === state.smallBlindSeatIndex) return 0.15;
    if (playerSeatIndex === state.bigBlindSeatIndex) return 0.25;

    const anchorSeat = state.bigBlindSeatIndex ?? state.dealerSeatIndex;
    const nonBlindOrdered: number[] = [
      ...activeSeats.filter((s) => s > anchorSeat),
      ...activeSeats.filter((s) => s <= anchorSeat),
    ].filter((s) => s !== state.smallBlindSeatIndex && s !== state.bigBlindSeatIndex);

    const idx = nonBlindOrdered.indexOf(playerSeatIndex);
    if (idx === -1) return 0.5;
    if (nonBlindOrdered.length === 1) return 1;
    return idx / (nonBlindOrdered.length - 1);
  }

  // Postflop: first active seat clockwise from Dealer acts first (0.0), Dealer acts last (1.0)
  const anchorSeat = state.dealerSeatIndex;
  const ordered: number[] = [
    ...activeSeats.filter((s) => s > anchorSeat),
    ...activeSeats.filter((s) => s <= anchorSeat),
  ];
  const idx = ordered.indexOf(playerSeatIndex);
  if (idx === -1) return 0.5;
  return idx / Math.max(1, ordered.length - 1);
}

export function resolveGtoPosition(state: TableState, playerSeatIndex: number): GtoPosition {
  if (state.bigBlindSeatIndex !== null && playerSeatIndex === state.bigBlindSeatIndex) {
    return 'BB';
  }
  if (state.smallBlindSeatIndex !== null && playerSeatIndex === state.smallBlindSeatIndex) {
    return 'SB';
  }
  if (playerSeatIndex === state.dealerSeatIndex) {
    return 'BTN';
  }

  const inHandSeats = state.players
    .filter((p) => p.inHand)
    .map((p) => p.seatIndex)
    .sort((a, b) => a - b);
  const nonBlindSeats = inHandSeats.filter(
    (s) => s !== state.smallBlindSeatIndex && s !== state.bigBlindSeatIndex
  );
  if (nonBlindSeats.length <= 1) return 'BTN';

  const anchor = state.bigBlindSeatIndex ?? state.dealerSeatIndex;
  const clockwise = [
    ...nonBlindSeats.filter((s) => s > anchor),
    ...nonBlindSeats.filter((s) => s <= anchor),
  ];
  const distFromBtn = clockwise.length - 1 - clockwise.indexOf(playerSeatIndex);
  if (distFromBtn <= 0) return 'BTN';
  if (distFromBtn === 1) return 'CO';
  if (distFromBtn === 2) return 'HJ';
  return 'UTG';
}

const SQUEEZE_CORE_VALUE = new Set(['AA', 'KK', 'QQ', 'JJ', 'AKs', 'AKo', 'AQs']);
const SQUEEZE_MERGED = new Set(['TT', '99', 'AJs', 'ATs', 'AQo', 'KQs', 'KJs', 'QJs', 'JTs']);
const SQUEEZE_BLOCKER_BLUFF = new Set([
  'A5s',
  'A4s',
  'A3s',
  'A2s',
  'KTs',
  'QTs',
  'T9s',
  '98s',
  '87s',
  '76s',
]);

/**
 * Counts preflop cold-callers behind the latest raiser (including fractional short-stack
 * all-in callers), dead-money limpers before the first raise, and true preflop raises
 * (excluding short-stack all-in calls that did not raise the current bet).
 */
export function countPreflopCallersAndLimpers(
  state: TableState,
  botId: string
): {
  callersCount: number;
  deadLimpersCount: number;
  preflopRaisesCount: number;
  openerId: string | null;
  lastRaiserId: string | null;
} {
  let openerId: string | null = null;
  let lastRaiserId: string | null = null;
  let firstRaiseIdx = -1;
  let preflopRaisesCount = 0;

  let runningBet = state.bigBlind;
  const actorStreetBet = new Map<string, number>();

  for (let i = 0; i < state.currentPotTimeline.length; i++) {
    const pt = state.currentPotTimeline[i];
    if (pt.street !== 'preflop') continue;
    if (pt.actionType === 'ante' || pt.actionType === 'refund') continue;
    const nextBet = (actorStreetBet.get(pt.actorId) ?? 0) + pt.amountAdded;
    actorStreetBet.set(pt.actorId, nextBet);
    if (
      (pt.actionType === 'raise' || pt.actionType === 'allin') &&
      nextBet > runningBet
    ) {
      runningBet = nextBet;
      preflopRaisesCount += 1;
      if (firstRaiseIdx === -1) {
        firstRaiseIdx = i;
        openerId = pt.actorId;
      }
      lastRaiserId = pt.actorId;
    }
  }

  const callThreshold = Math.max(state.bigBlind + 1, Math.floor(state.currentBet * 0.85));
  const callerIds = new Set<string>();
  let callersCount = 0;

  if (preflopRaisesCount > 0) {
    for (const p of state.players) {
      if (
        !p.inHand ||
        p.folded ||
        p.id === botId ||
        p.id === lastRaiserId
      ) {
        continue;
      }
      if (p.currentBet >= callThreshold) {
        callerIds.add(p.id);
        callersCount += 1;
      } else if (
        preflopRaisesCount === 1 &&
        p.allIn &&
        p.currentBet > state.bigBlind
      ) {
        callerIds.add(p.id);
        callersCount += Math.min(1, p.currentBet / Math.max(1, state.currentBet));
      }
    }
  }

  const deadLimperIds = new Set<string>();
  const scanLimit = firstRaiseIdx >= 0 ? firstRaiseIdx : state.currentPotTimeline.length;
  for (let i = 0; i < scanLimit; i++) {
    const pt = state.currentPotTimeline[i];
    if (
      pt.street === 'preflop' &&
      pt.actionType === 'call' &&
      pt.actorId !== botId &&
      pt.actorId !== openerId &&
      !callerIds.has(pt.actorId)
    ) {
      deadLimperIds.add(pt.actorId);
    }
  }
  for (const p of state.players) {
    if (
      p.inHand &&
      !p.folded &&
      p.id !== botId &&
      p.id !== openerId &&
      !callerIds.has(p.id) &&
      p.currentBet === state.bigBlind &&
      p.seatIndex !== state.bigBlindSeatIndex
    ) {
      deadLimperIds.add(p.id);
    }
  }

  return {
    callersCount: Number(callersCount.toFixed(2)),
    deadLimpersCount: deadLimperIds.size,
    preflopRaisesCount,
    openerId,
    lastRaiserId,
  };
}

/**
 * Computes range-uniform GTO/cash preflop open-raise and isolation-raise sizes in BB.
 * Scales by position, table size, limpers, stack depth, and table archetype without
 * leaking specific hand strength through bet-sizing tells.
 */
export function computePreflopOpenSizeBB(params: {
  position: GtoPosition;
  inHandCount: number;
  limpersCount: number;
  effectiveStackBB: number;
  targetArchetype?: string;
  personalityName?: BotPersonalityName;
  jitterRoll?: number;
}): number {
  const {
    position,
    inHandCount,
    limpersCount,
    effectiveStackBB,
    targetArchetype,
    personalityName,
    jitterRoll,
  } = params;
  const isOop = position === 'SB' || position === 'BB';

  if (limpersCount > 0) {
    let isoBB = (isOop ? 3.5 : 3.0) + limpersCount * 1.0;
    if (effectiveStackBB >= 140) isoBB += 0.5;
    if (personalityName === 'maniac') isoBB += 0.5;
    else if (personalityName === 'lag') isoBB += 0.25;
    return Math.min(8.0, isoBB);
  }

  let baseBB: number;
  if (inHandCount <= 2) {
    baseBB = 2.5;
  } else if (inHandCount <= 5) {
    baseBB = isOop ? 3.0 : 2.5;
  } else {
    baseBB =
      isOop
        ? 3.0
        : position === 'UTG' || position === 'HJ'
          ? 2.8
          : 2.5;
  }

  if (effectiveStackBB >= 140 || targetArchetype === 'calling_station') {
    baseBB += 0.5;
  }

  // Personality-flavored open sizing & natural human variation (non-GTO live table only)
  if (personalityName) {
    const roll = jitterRoll ?? 0.5;
    if (personalityName === 'maniac') {
      baseBB += 0.5 + roll * 0.6;
    } else if (personalityName === 'lag') {
      baseBB += 0.15 + roll * 0.35;
    } else if (personalityName === 'nit') {
      baseBB += 0.3;
    } else if (personalityName === 'gto_pro') {
      baseBB -= 0.2;
    } else if (personalityName === 'calling_station') {
      baseBB += 0.2;
    } else {
      baseBB += (roll - 0.5) * 0.35;
    }
  }

  return Math.max(2.2, Math.min(6.0, baseBB));
}

/**
 * Computes preflop 3-bet or multiway squeeze sizing, accounting for callers, dead limpers, and OOP tax.
 */
export function computePreflopSqueezeOrThreeBetTarget(params: {
  currentBet: number;
  bigBlind: number;
  position: GtoPosition;
  callersCount: number;
  deadLimpersCount: number;
  effectiveStack: number;
  botChips: number;
  botCurrentBet?: number;
  minRaiseTo: number;
  maxRaiseTo: number;
  facingAllIn?: boolean;
}): { target: number; isCommitShove: boolean } {
  const {
    currentBet,
    bigBlind,
    position,
    callersCount,
    deadLimpersCount,
    effectiveStack,
    botChips,
    botCurrentBet = 0,
    minRaiseTo,
    maxRaiseTo,
    facingAllIn = false,
  } = params;
  const isOop = position === 'SB' || position === 'BB';
  const botTotalStack = botChips + botCurrentBet;
  const currentBetBB = currentBet / Math.max(1, bigBlind);
  const isDeepVsShortJam =
    facingAllIn && currentBetBB <= 22 && botTotalStack >= currentBet * 2.4;

  let rawTarget: number;
  if (isDeepVsShortJam) {
    // Isolating a short-stack all-in with a deep stack behind: use compact ~2.15x-2.35x sizing
    // instead of 3.0x-3.8x so deep stacks don't needlessly over-shove 45-60 BB over a 10 BB jam.
    const isoMult = (isOop ? 2.35 : 2.15) + (callersCount >= 0.5 ? 0.7 * callersCount : 0);
    rawTarget = currentBet * isoMult + deadLimpersCount * bigBlind;
  } else if (callersCount >= 0.5) {
    const mult = isOop ? 3.8 + 1.15 * callersCount : 3.2 + 1.0 * callersCount;
    rawTarget = currentBet * mult + deadLimpersCount * bigBlind;
  } else {
    rawTarget = isOop
      ? Math.max(currentBet * 3.8, bigBlind * 9.5)
      : Math.max(currentBet * 3.0, bigBlind * 7.5);
  }

  const target = Math.min(maxRaiseTo, Math.max(minRaiseTo, rawTarget));
  const isCommitShove = isDeepVsShortJam
    ? target >= botTotalStack * 0.78 || target >= maxRaiseTo
    : target >= effectiveStack * 0.55 || target >= botTotalStack * 0.7 || target >= maxRaiseTo;
  return {
    target: isCommitShove ? maxRaiseTo : target,
    isCommitShove,
  };
}

function streetAggression(state: TableState) {
  let bettor: string | undefined;
  const paid = new Map<string, number>();
  let raises = 0;
  let bet = 0;
  for (const pt of state.currentPotTimeline) {
    if (pt.street !== state.phase) continue;
    if (pt.actionType === 'ante' || pt.actionType === 'refund') continue;
    const total = (paid.get(pt.actorId) ?? 0) + pt.amountAdded;
    paid.set(pt.actorId, total);
    if (total > bet) {
      bet = total;
      if (pt.actionType !== 'blind') {
        raises++;
        bettor = pt.actorId;
      }
    }
  }
  return { raises, bettor };
}

function findPrimaryOpponentId(state: TableState, botId: string): string | null {
  // Prefer the most recent aggressor on the current street
  for (let i = state.currentPotTimeline.length - 1; i >= 0; i--) {
    const pt = state.currentPotTimeline[i];
    if (pt.street !== state.phase) break;
    if (
      pt.actorId !== botId &&
      (pt.actionType === 'raise' || pt.actionType === 'bet' || pt.actionType === 'allin')
    ) {
      return pt.actorId;
    }
  }
  // Otherwise prefer the last active non-folded human/opponent remaining in the hand
  const activeOpponents = state.players.filter((p) => p.inHand && !p.folded && p.id !== botId);
  const human = activeOpponents.find((p) => !p.isBot);
  return human?.id ?? activeOpponents[0]?.id ?? null;
}

function flopCheckedThrough(state: TableState): boolean {
  if (state.phase !== 'turn') return false;
  const flopEvents = state.currentHandActions.filter((pt) => pt.street === 'flop');
  return (
    flopEvents.length > 0 &&
    flopEvents.every((pt) => pt.actionType === 'check')
  );
}

/**
 * Counts active players who can still call behind/react cheaply if hero flats (instead of raising to isolate).
 * - Facing a bet (toCall > 0): every live opponent other than the bettor whose currentBet < state.currentBet.
 * - Checked to (toCall === 0): active players acting strictly after hero in clockwise postflop order.
 */
export function countPlayersLeftToActBehind(
  state: TableState,
  botId: string,
  bettorId: string | undefined,
  toCall: number
): number {
  const bot = state.players.find((p) => p.id === botId);
  if (!bot) return 0;
  if (toCall > 0) {
    return state.players.filter(
      (p) =>
        p.inHand &&
        !p.folded &&
        !p.allIn &&
        p.id !== botId &&
        p.id !== bettorId &&
        p.currentBet < state.currentBet
    ).length;
  }
  const ableSeats = state.players
    .filter((p) => p.inHand && !p.folded && !p.allIn)
    .map((p) => p.seatIndex)
    .sort((a, b) => a - b);
  const ordered = [
    ...ableSeats.filter((s) => s > state.dealerSeatIndex),
    ...ableSeats.filter((s) => s <= state.dealerSeatIndex),
  ];
  const myIdx = ordered.indexOf(bot.seatIndex);
  if (myIdx === -1) return 0;
  return ordered.length - 1 - myIdx;
}

/**
 * Detects a genuine busted draw arriving at the river with zero showdown value (high card only)
 * after hero actively called or bet chasing a draw on the flop or turn.
 */
function detectBustedDrawOnRiver(
  state: TableState,
  botId: string,
  holeCards: Card[],
  board: Card[]
): boolean {
  if (board.length !== 5 || holeCards.length < 2) return false;
  const madeCategory = evaluateBestHand([...holeCards, ...board]).category;
  if (madeCategory !== 0) return false; // only true zero-SDV air (paired/better can check back)

  const chasedEarlier = state.currentHandActions.some(
    (a) =>
      a.playerId === botId &&
      (a.street === 'flop' || a.street === 'turn') &&
      (a.actionType === 'call' || a.actionType === 'raise' || a.actionType === 'allin') &&
      a.amountAdded > 0
  );
  if (!chasedEarlier) return false;

  const flopDraws = evaluatePostflopDraws(holeCards, board.slice(0, 3));
  const turnDraws = evaluatePostflopDraws(holeCards, board.slice(0, 4));
  return (
    flopDraws.hasFlushDraw ||
    flopDraws.hasOesd ||
    flopDraws.hasComboDraw ||
    turnDraws.hasFlushDraw ||
    turnDraws.hasOesd ||
    turnDraws.hasComboDraw ||
    (turnDraws.hasGutshot && turnDraws.hasTwoOvercards)
  );
}

/**
 * Detects the classic IP Float -> Turn Stab spot: hero called a flop bet in position,
 * opponent then checked the turn, leaving a capped checking range to attack.
 */
function detectIpFloatTurnSpot(
  state: TableState,
  botId: string,
  isPfa: boolean,
  inPosition: boolean,
  streetRaises: number,
  activeOpponents: number
): boolean {
  if (state.phase !== 'turn' || !inPosition || isPfa || streetRaises > 0 || activeOpponents !== 1) {
    return false;
  }
  const heroCalledFlop = state.currentHandActions.some(
    (a) => a.street === 'flop' && a.playerId === botId && a.actionType === 'call' && a.amountAdded > 0
  );
  if (!heroCalledFlop) return false;
  const flopAggressor = [...state.currentHandActions]
    .reverse()
    .find(
      (a) =>
        a.street === 'flop' &&
        a.playerId !== botId &&
        (a.actionType === 'raise' || a.actionType === 'bet' || a.actionType === 'allin') &&
        a.amountAdded > 0
    );
  if (!flopAggressor) return false;
  return state.currentHandActions.some(
    (a) => a.street === 'turn' && a.playerId === flopAggressor.playerId && a.actionType === 'check'
  );
}

/**
 * Estimates Hero's Range Advantage & Nut Advantage on the current board (inspired by
 * GTO Wizard / TexasSolver / Pluribus postflop structural heuristics):
 * - PFA on dry A/K/Q high boards holds strong range & nut advantage -> high-frequency small c-bet.
 * - Low connected two-tone boards (e.g., 7-6-5ss) shift nut/range advantage toward BB caller ->
 *   check more often OOP and polarize sizings.
 */
export function computeBoardRangeAdvantage(params: {
  board: Card[];
  isPfa: boolean;
  inPosition: boolean;
  texture: ReturnType<typeof analyzeBoardTexture>;
}): { rangeAdv: number; nutAdv: number } {
  const { board, isPfa, inPosition, texture } = params;
  if (board.length < 3) return { rangeAdv: 0, nutAdv: 0 };

  const ranks = board.map((c) => Number(c.rank)).sort((a, b) => b - a);
  const highCard = ranks[0] ?? 10;
  const broadwayCount = ranks.filter((r) => r >= 10).length;

  let rangeAdv = isPfa ? 0.06 : -0.05;
  let nutAdv = isPfa ? 0.07 : -0.04;

  if (highCard >= 13 && texture.wetness < 0.45) {
    // High dry board strongly favors preflop aggressor's uncapped overpairs & AK/AQ
    rangeAdv += isPfa ? 0.08 : -0.08;
    nutAdv += isPfa ? 0.09 : -0.07;
  } else if (highCard <= 9 && texture.connectedness >= 0.55) {
    // Low connected board favors BB defender's two-pair/straight/set density
    rangeAdv += isPfa ? -0.09 : 0.08;
    nutAdv += isPfa ? -0.08 : 0.09;
  }

  if (broadwayCount >= 2) {
    rangeAdv += isPfa ? 0.04 : -0.03;
  }
  if (texture.isPaired) {
    // Paired boards compress equity and reward small range bets from IP/PFA
    rangeAdv += inPosition ? 0.04 : -0.02;
  }
  if (inPosition) {
    rangeAdv += 0.03;
  }

  return {
    rangeAdv: Math.max(-0.22, Math.min(0.22, Number(rangeAdv.toFixed(3)))),
    nutAdv: Math.max(-0.22, Math.min(0.22, Number(nutAdv.toFixed(3)))),
  };
}

/**
 * Detects whether the turn card is a "scare card" (overcard A/K/Q or completing flush/straight texture)
 * that shifts range advantage toward the preflop aggressor for high-EV double-barrelling.
 */
function isTurnScareCard(board: Card[], texture: ReturnType<typeof analyzeBoardTexture>): boolean {
  if (board.length !== 4) return false;
  const turnCard = board[3];
  const flopMax = Math.max(...board.slice(0, 3).map((c) => Number(c.rank)));
  const isOvercard = Number(turnCard.rank) > flopMax && Number(turnCard.rank) >= 12;
  const completesThreeFlush =
    texture.maxSuitCount >= 3 &&
    board.filter((c) => c.suit === turnCard.suit).length >= 3;
  return isOvercard || completesThreeFlush;
}

/**
 * GTO v3 + Restricted Nash Response (RNR) Safe-Exploitative Texas Hold'em AI Engine:
 * - Preflop: 6-max / Heads-Up 169-hand GTO frequency charts + <=15BB Nash push/fold + limp isolation + RNR exploit overlay
 * - Postflop: Zero-allocation Monte Carlo equity vs aggression-weighted range,
 *   range/nut advantage c-betting, turn probes & scare-card double barrels, OOP check-raise traps/semi-bluffs,
 *   Position- and price-aware defense, blocker-driven river polarized bluffs/overbets, geometric sizing, AND real-time Bayesian
 *   Dirichlet-Beta opponent profiling with RNR safety margin.
 */
export interface SquidBotPressure {
  active: boolean;
  regime: 'neutral' | 'desperate_zero' | 'sprint_tier' | 'safe_trap';
  mySquids: number;
  remainingSquids: number;
  zeroSquidCount: number;
  preflopRaiseDelta: number;
  preflopCallDelta: number;
  bluffFreqMult: number;
  bluffCatchDelta: number;
  trapBonus: number;
  valueThresholdDelta: number;
  villainRangeTilt?: RangeTilt;
  /** Realizable marginal chip EV of winning this hand's squid stake */
  marginalSquidEvChips: number;
  /** Expected settlement penalty capped by own stack for 0-squid players */
  expectedPenaltyChips: number;
  /** True in Classic N-1 2-zero-squid bubble when the other 0-squid player already folded */
  bubbleRivalFolded?: boolean;
  /** True in Multi N+k when an active opponent is 1 hand from 3/5/7x tier doubling */
  denialUrgency?: boolean;
  /** [0..1] Urgency to deny a runaway high-squid leader in Multi N+k from stealing free pots */
  denialIntensity?: number;
}

const NEUTRAL_SQUID_PRESSURE: SquidBotPressure = {
  active: false,
  regime: 'neutral',
  mySquids: 0,
  remainingSquids: 0,
  zeroSquidCount: 0,
  preflopRaiseDelta: 0,
  preflopCallDelta: 0,
  bluffFreqMult: 1,
  bluffCatchDelta: 0,
  trapBonus: 0,
  valueThresholdDelta: 0,
  marginalSquidEvChips: 0,
  expectedPenaltyChips: 0,
};

export interface BonusHandBountyPressure {
  active: boolean;
  kind: '27' | '68' | null;
  bountyChips: number;
  bountyBB: number;
  bountyScale: number;
  preflopOpenDelta: number;
  preflopCallDelta: number;
  preflopThreeBetDelta: number;
  bluffFreqMult: number;
}

const NEUTRAL_BONUS_PRESSURE: BonusHandBountyPressure = {
  active: false,
  kind: null,
  bountyChips: 0,
  bountyBB: 0,
  bountyScale: 0,
  preflopOpenDelta: 0,
  preflopCallDelta: 0,
  preflopThreeBetDelta: 0,
  bluffFreqMult: 1,
};

/**
 * Balanced Bot AI overlay when holding 72 or 68 with the matching bounty rule enabled.
 * Boosts steal/small-price bluff frequency modestly (personality-gated, never blind shoves).
 */
export function computeBonusHandBountyPressure(
  state: TableState,
  botId: string,
  personalityName: BotPersonalityName = 'balanced'
): BonusHandBountyPressure {
  const bg = state.bonusGames;
  if (!bg || (!bg.config.enable27 && !bg.config.enable68)) {
    return NEUTRAL_BONUS_PRESSURE;
  }
  const bot = state.players.find((p) => p.id === botId);
  if (!bot || bot.holeCards.length !== 2) {
    return NEUTRAL_BONUS_PRESSURE;
  }
  let kind: '27' | '68' | null = null;
  let rawValue = 0;
  if (bg.config.enable27 && is72HoleCards(bot.holeCards)) {
    kind = '27';
    rawValue = bg.config.bounty27Value;
  } else if (bg.config.enable68 && is68HoleCards(bot.holeCards)) {
    kind = '68';
    rawValue = bg.config.bounty68Value;
  }
  if (!kind) return NEUTRAL_BONUS_PRESSURE;

  const bountyChips = computeBonusChipValue(bg.config.bountyUnit, rawValue, state.bigBlind);
  const bountyBB = bountyChips / Math.max(1, state.bigBlind);
  const bountyScale = Math.max(0.25, Math.min(1.0, Math.log2(1 + bountyBB) / 3.2));
  const persScale =
    personalityName === 'maniac'
      ? 1.25
      : personalityName === 'lag'
        ? 1.1
        : personalityName === 'nit'
          ? 0.35
          : personalityName === 'calling_station'
            ? 0.5
            : personalityName === 'hero_caller'
              ? 0.65
              : 0.85;

  return {
    active: true,
    kind,
    bountyChips,
    bountyBB,
    bountyScale,
    preflopOpenDelta: Math.min(0.36, 0.22 * bountyScale * persScale),
    preflopCallDelta: Math.min(0.24, 0.14 * bountyScale * persScale),
    preflopThreeBetDelta: Math.min(0.16, 0.09 * bountyScale * persScale),
    bluffFreqMult: Math.min(1.38, 1 + 0.28 * bountyScale * persScale),
  };
}

/**
 * Computes Squid Game tactical adjustments for Bot AI using real realizable bounty EV:
 * 1) Desperate 0-squid survival odds & pot stealing as remaining squids run out
 * 2) 2/4/6-squid sprint in N+k mode scaled by actual zero-squid loser count & stacks
 * 3) Classic N-1 tight safe_trap (no air bluffs vs 0-squid, let 0-squids fight, trap with value)
 * 4) Multi N+k 1-squid build-tier transitional urgency & denial vs sprinting opponents
 */
export function computeSquidBotPressure(
  state: TableState,
  botId: string,
  primaryOpponentId: string | null = null
): SquidBotPressure {
  const sg = state.squidGame;
  if (!sg || !sg.roundActive || sg.remainingSquids <= 0) {
    return NEUTRAL_SQUID_PRESSURE;
  }
  if (!sg.participantIds.includes(botId)) {
    return NEUTRAL_SQUID_PRESSURE;
  }

  const seatedParticipants = sg.participantIds
    .map((id) => state.players.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  const zeroSquidPlayers = seatedParticipants.filter((p) => (sg.counts[p.id] ?? 0) === 0);
  const zeroSquidCount = zeroSquidPlayers.length;

  // All participants already have >=1 squid (0 losers -> 0 payout guaranteed): return neutral immediately!
  if (zeroSquidCount === 0) {
    return NEUTRAL_SQUID_PRESSURE;
  }

  const botPlayer = state.players.find((p) => p.id === botId);
  const myStackChips = botPlayer ? botPlayer.chips + botPlayer.currentBet : state.startingChips;
  const mySquids = sg.counts[botId] ?? 0;
  const remaining = sg.remainingSquids;
  const carryover =
    sg.config.mode === 'multi_n_plus_k'
      ? Math.max(0, Math.floor(sg.carryoverSquids ?? 0))
      : 0;
  const handSquidStake = Math.min(remaining, 1 + carryover);
  const carryoverBoost = 1 + 0.18 * Math.min(3, handSquidStake - 1);
  const unitChips = Math.max(1, sg.unitChipValue);
  const unitBB = Math.max(0.5, unitChips / Math.max(1, state.bigBlind));
  const stakeScale = Math.max(0.75, Math.min(1.55, 0.72 + Math.log2(1 + unitBB) * 0.42));

  // Compute current total winner units on the table (for realistic 0-squid penalty estimation)
  let currentWinnerUnits = 0;
  for (const p of seatedParticipants) {
    const cnt = sg.counts[p.id] ?? 0;
    if (cnt > 0) {
      currentWinnerUnits += cnt * getSquidTierMultiplier(cnt, sg.config);
    }
  }
  // Remaining undealt squids will also add winner units if bot stays at 0
  const projectedExtraUnits = remaining * (sg.config.mode === 'multi_n_plus_k' ? 1.5 : 1.0);
  const rawExpectedPenalty = (currentWinnerUnits + projectedExtraUnits) * unitChips;
  const expectedPenaltyChips = Math.min(myStackChips, Math.round(rawExpectedPenalty));

  const activeOpps = state.players.filter((p) => p.inHand && !p.folded && p.id !== botId);
  const isParticipant = (id: string | null) => Boolean(id && sg.participantIds.includes(id));
  const oppSquids = isParticipant(primaryOpponentId) ? (sg.counts[primaryOpponentId!] ?? 0) : null;
  const oppIsZero = oppSquids === 0;
  const oppNextTier = oppSquids !== null ? getNextSquidTier(oppSquids, sg.config) : null;
  const oppIsSprinting = Boolean(
    sg.config.mode === 'multi_n_plus_k' &&
      oppSquids !== null &&
      oppSquids > 0 &&
      oppNextTier &&
      oppNextTier.minSquids - oppSquids <= handSquidStake &&
      zeroSquidCount > 0
  );
  // Runaway-leader denial intensity: prevents a single high-squid maniac (3-8 squids)
  // from stealing uncontested small pots and locking in 4x/8x/16x round sweeps!
  const denialIntensity =
    sg.config.mode === 'multi_n_plus_k' && zeroSquidCount > 0 && oppSquids !== null
      ? oppSquids >= 5 || (oppSquids >= 4 && oppIsSprinting)
        ? 0.9
        : oppSquids >= 3 || (oppSquids >= 2 && oppIsSprinting)
          ? 0.55
          : 0
      : 0;
  const anyOppSprinting = activeOpps.some((p) => {
    const cnt = sg.counts[p.id] ?? 0;
    const nt = cnt > 0 ? getNextSquidTier(cnt, sg.config) : null;
    return Boolean(
      sg.config.mode === 'multi_n_plus_k' &&
        nt &&
        nt.minSquids - cnt <= handSquidStake
    );
  });

  // Regime 1: 0-squid desperation pot stealing
  if (mySquids === 0) {
    const isClassic = sg.config.mode === 'classic_n_minus_1';
    const bubbleRivalFolded = Boolean(
      isClassic &&
        remaining <= 1 &&
        zeroSquidCount === 2 &&
        zeroSquidPlayers.some((p) => p.id !== botId && (!p.inHand || p.folded))
    );
    const urgency =
      remaining <= handSquidStake
        ? 1.0
        : remaining <= Math.max(2, zeroSquidCount)
          ? 0.68 + 0.24 * (1 - (remaining - 1) / Math.max(1, zeroSquidCount))
          : Math.max(0.32, 0.56 - (remaining - zeroSquidCount) * 0.06);
    const bubbleMult = bubbleRivalFolded ? 1.25 : anyOppSprinting || denialIntensity > 0 ? 1.15 : 1.0;
    const intensity = Math.min(1.5, urgency * stakeScale * carryoverBoost * bubbleMult);
    const marginalSquidEvChips = Math.round(
      Math.max(unitChips * handSquidStake, expectedPenaltyChips * (0.35 + 0.65 * urgency))
    );
    return {
      active: true,
      regime: 'desperate_zero',
      mySquids,
      remainingSquids: remaining,
      zeroSquidCount,
      preflopRaiseDelta: Math.min(0.4, 0.27 * intensity),
      preflopCallDelta: Math.min(0.24, 0.14 * intensity + denialIntensity * 0.05),
      bluffFreqMult: Math.min(1.9, 1 + 0.62 * intensity),
      bluffCatchDelta: Math.min(0.18, 0.09 * intensity + denialIntensity * 0.07),
      trapBonus: -Math.min(0.24, 0.17 * intensity),
      valueThresholdDelta: -Math.min(0.08, 0.06 * intensity),
      marginalSquidEvChips,
      expectedPenaltyChips,
      bubbleRivalFolded,
      denialUrgency: anyOppSprinting || denialIntensity >= 0.5,
      denialIntensity,
    };
  }

  // Regime 2: N+k within-one-hand tier sprint (e.g., 2 -> 3 on 1-squid hand, or 1 -> 3 on 2-squid rollover hand!)
  const nextTier = getNextSquidTier(mySquids, sg.config);
  const withinOneHandOfTier = Boolean(
    sg.config.mode === 'multi_n_plus_k' &&
      nextTier &&
      nextTier.minSquids - mySquids <= handSquidStake &&
      remaining >= 1 &&
      zeroSquidCount > 0
  );
  if (withinOneHandOfTier && nextTier) {
    const curMult = getSquidTierMultiplier(mySquids, sg.config);
    const projectedSquids = mySquids + handSquidStake;
    const projectedMult = getSquidTierMultiplier(projectedSquids, sg.config);
    const jumpUnits = projectedSquids * projectedMult - mySquids * curMult;
    const jumpChipsPerLoser = jumpUnits * unitChips;
    // Cap realizable jump EV by actual loser stacks so bots don't spew chasing a busted 0-squid player
    const realizableJumpChips = zeroSquidPlayers.reduce(
      (sum, z) => sum + Math.min(z.chips + z.currentBet, jumpChipsPerLoser),
      0
    );
    const loserCountScale = Math.max(0.55, Math.min(1.35, 0.72 + zeroSquidCount * 0.22));
    const solvencyScale =
      jumpChipsPerLoser * zeroSquidCount > 0
        ? Math.max(0.35, Math.min(1.0, realizableJumpChips / (jumpChipsPerLoser * zeroSquidCount)))
        : 0.5;
    const sprintBase =
      Math.min(1.0, 0.46 + Math.log2(1 + Math.max(1, jumpUnits)) * 0.13) *
      (remaining <= Math.max(2, handSquidStake) ? 1.16 : 1.0) *
      loserCountScale *
      solvencyScale;
    const intensity = Math.min(1.4, sprintBase * stakeScale * carryoverBoost);
    return {
      active: true,
      regime: 'sprint_tier',
      mySquids,
      remainingSquids: remaining,
      zeroSquidCount,
      preflopRaiseDelta: Math.min(0.34, 0.23 * intensity),
      preflopCallDelta: Math.min(0.2, 0.11 * intensity + denialIntensity * 0.04),
      bluffFreqMult: Math.min(1.7, 1 + 0.5 * intensity),
      bluffCatchDelta: Math.min(0.14, 0.06 * intensity + denialIntensity * 0.05),
      trapBonus: -Math.min(0.18, 0.14 * intensity),
      valueThresholdDelta: -Math.min(0.06, 0.05 * intensity),
      marginalSquidEvChips: Math.round(realizableJumpChips),
      expectedPenaltyChips: 0,
      denialUrgency: anyOppSprinting || denialIntensity >= 0.5,
      denialIntensity,
    };
  }

  // Regime 3: Already safe -> catch desperate/sprinting opponents' bluffs & trap
  const anyDesperateOpp = activeOpps.some(
    (p) => sg.participantIds.includes(p.id) && (sg.counts[p.id] ?? 0) === 0
  );
  const isClassicSafe = sg.config.mode === 'classic_n_minus_1';

  // Classic N-1 safe player facing ONLY other safe players: play tight normal poker (no pointless collision!)
  if (isClassicSafe && !oppIsZero && !anyDesperateOpp) {
    return {
      ...NEUTRAL_SQUID_PRESSURE,
      active: true,
      regime: 'safe_trap',
      mySquids,
      remainingSquids: remaining,
      zeroSquidCount,
      preflopRaiseDelta: -0.14,
      preflopCallDelta: -0.1,
      bluffFreqMult: 0.45,
      bluffCatchDelta: 0,
      trapBonus: 0,
      valueThresholdDelta: 0.02,
      marginalSquidEvChips: 0,
      expectedPenaltyChips: 0,
    };
  }

  const oppUrgency = oppIsZero
    ? remaining <= 1
      ? 1.0
      : remaining <= 2
        ? 0.82
        : 0.58
    : oppIsSprinting
      ? 0.62
      : anyDesperateOpp
        ? 0.38
        : 0.14;
  const intensity = Math.min(1.3, oppUrgency * stakeScale);
  const tiltFactor = Math.min(1, intensity);

  // In Multi N+k, holding 1 squid still has real marginal value (builds toward 3/5/7x doubling!)
  const realizableUnitChips = zeroSquidPlayers.reduce(
    (sum, z) => sum + Math.min(z.chips + z.currentBet, unitChips * handSquidStake),
    0
  );
  const multiBuildBoost = !isClassicSafe && mySquids === 1 && zeroSquidCount > 0 ? 0.1 : 0;

  return {
    active: true,
    regime: 'safe_trap',
    mySquids,
    remainingSquids: remaining,
    zeroSquidCount,
    preflopRaiseDelta: isClassicSafe ? -Math.min(0.16, 0.11 * intensity) : 0.05 + multiBuildBoost,
    preflopCallDelta: isClassicSafe ? -Math.min(0.1, 0.06 * intensity) : Math.min(0.14, 0.08 * intensity + multiBuildBoost * 0.5),
    bluffFreqMult: isClassicSafe
      ? Math.max(0.28, 1 - 0.65 * intensity)
      : Math.max(0.74, 1 - 0.18 * intensity + multiBuildBoost),
    bluffCatchDelta: Math.min(0.24, 0.2 * intensity),
    trapBonus: Math.min(0.2, 0.15 * intensity),
    valueThresholdDelta: -Math.min(0.05, 0.03 * intensity),
    villainRangeTilt:
      oppIsZero || oppIsSprinting
        ? {
            air: Number((1 + 0.36 * tiltFactor).toFixed(2)),
            draws: Number((1 + 0.2 * tiltFactor).toFixed(2)),
            pair: Number((1 + 0.08 * tiltFactor).toFixed(2)),
          }
        : undefined,
    marginalSquidEvChips: isClassicSafe ? 0 : Math.round(realizableUnitChips),
    expectedPenaltyChips: 0,
    denialUrgency: anyOppSprinting || denialIntensity >= 0.5,
    denialIntensity,
  };
}

export function chooseBotAction(
  state: TableState,
  botId: string,
  rng: () => number = Math.random,
  profiler?: Pick<SessionOpponentProfiler, 'buildExploitPlan'>,
  onStrategy?: (strategy: ReturnType<typeof postflopStrategy>) => void,
  tilt?: import('./gtoRanges').RangeTilt,
  training = false,
  psych?: BotPsychSnapshot
): PlayerAction {
  const available = getAvailableActions(state, botId);
  if (!available) return { type: 'fold' };

  const bot = state.players.find((p) => p.id === botId);
  if (!bot) return available.canCheck ? { type: 'check' } : { type: 'fold' };

  const isPureGto = training || bot.botStrategyMode === 'gto';
  const isDeepExploit = !isPureGto && bot.botStrategyMode === 'exploit';
  const personality = isPureGto
    ? { ...BOT_PERSONALITY_PROFILES[0], aggression: 0, bluffCatchBias: 0, trapBias: 0, gtoDiscipline: 1 }
    : getBotPersonality(bot.botPersonality ?? (bot.name || bot.id));
  const botPsych: BotPsychSnapshot = isPureGto
    ? NEUTRAL_BOT_PSYCH
    : psych ?? { ...NEUTRAL_BOT_PSYCH, adaptationIQ: getPersonalityAdaptationIQ(personality.name) };
  const { raises: streetRaises, bettor } = streetAggression(state);
  const primaryOpponentId = bettor && bettor !== botId ? bettor : findPrimaryOpponentId(state, botId);
  const squidPressure = isPureGto
    ? NEUTRAL_SQUID_PRESSURE
    : computeSquidBotPressure(state, botId, primaryOpponentId);
  const bonusPressure = isPureGto
    ? NEUTRAL_BONUS_PRESSURE
    : computeBonusHandBountyPressure(state, botId, personality.name);
  const rawExploit: ExploitPlan = !isPureGto && profiler
    ? profiler.buildExploitPlan(primaryOpponentId)
    : NEUTRAL_EXPLOIT_PLAN;
  // Bounded rationality: personality `adaptationIQ` prevents calling_station / maniac from acting like hive-mind RNR solvers.
  // In `exploit` mode, bots sharpen adaptationIQ (+0.25) and scale counter-exploits up to 1.5x.
  const effectiveIQ = isPureGto
    ? 0
    : Math.min(1, botPsych.adaptationIQ + (isDeepExploit ? 0.25 : 0));
  const exploitScale = (isDeepExploit ? 1.5 : 1.0) * effectiveIQ;
  const exploit: ExploitPlan = exploitScale === 1.0
    ? rawExploit
    : {
        ...rawExploit,
        confidence: Number((rawExploit.confidence * Math.min(1, effectiveIQ)).toFixed(2)),
        preflopOpenDelta: Math.max(-0.16, Math.min(0.28, rawExploit.preflopOpenDelta * exploitScale)),
        threeBetBluffDelta: Math.max(-0.14, Math.min(0.24, rawExploit.threeBetBluffDelta * exploitScale)),
        bluffFreqMult: Math.max(0.12, Math.min(1.95, 1 + (rawExploit.bluffFreqMult - 1) * exploitScale)),
        riverBluffFreqMult: Math.max(0.1, Math.min(2.0, 1 + (rawExploit.riverBluffFreqMult - 1) * exploitScale)),
        valueThresholdDelta: Math.max(-0.14, Math.min(0.09, rawExploit.valueThresholdDelta * exploitScale)),
        valueSizeMult: Math.max(0.85, Math.min(1.48, 1 + (rawExploit.valueSizeMult - 1) * exploitScale)),
        callRequiredEquityDelta: Math.max(-0.16, Math.min(0.13, rawExploit.callRequiredEquityDelta * exploitScale)),
        riverCallBonus: Math.max(-0.24, Math.min(0.32, rawExploit.riverCallBonus * exploitScale)),
        trapSlowplayBonus: Math.min(0.45, rawExploit.trapSlowplayBonus * exploitScale),
        floatCheckRaiseBonus: Math.min(0.38, rawExploit.floatCheckRaiseBonus * exploitScale),
        preflopDefendVsAggroDelta: Math.min(0.3, (rawExploit.preflopDefendVsAggroDelta ?? 0) * exploitScale),
        overbetFearDiscount: Math.min(0.55, (rawExploit.overbetFearDiscount ?? 0) * exploitScale),
      };

  // Personality-gated emotional momentum & pairwise beef (subtle, disciplined, zero effect on pure GTO)
  const tiltSensitivity =
    personality.name === 'gto_pro'
      ? 0.05
      : personality.name === 'maniac'
        ? 0.9
        : personality.name === 'lag'
          ? 0.65
          : personality.name === 'hero_caller'
            ? 0.7
            : personality.name === 'nit'
              ? -0.5 // nit tightens up when tilted!
              : 0.4;
  const psychAggDelta = isPureGto
    ? 0
    : botPsych.tilt * tiltSensitivity * 0.09 +
      botPsych.confidence * 0.04 +
      botPsych.pairwiseBeef * (isDeepExploit ? 0.07 : 0.045);
  const psychBluffCatchDelta = isPureGto
    ? 0
    : (botPsych.tilt * Math.max(0, tiltSensitivity) * 0.08 + botPsych.pairwiseBeef * 0.05) *
      (personality.name === 'nit' ? 0.2 : 1);
  const selfImageBluffScale = !isPureGto && botPsych.selfImageTightenForValue ? 0.6 : 1;
  const selfImageValueDelta = !isPureGto && botPsych.selfImageTightenForValue ? -0.04 : 0;
  const selfImageValueSizeMult = !isPureGto && botPsych.selfImageTightenForValue ? 1.12 : 1;
  const r = rng();
  const activeOpponents = Math.max(
    1,
    state.players.filter((p) => p.inHand && !p.folded && p.id !== bot.id).length
  );
  const inHandCount = state.players.filter((p) => p.inHand).length;
  const isHeadsUp = inHandCount <= 2;
  const position = resolveGtoPosition(state, bot.seatIndex);

  const effectiveStack = Math.min(
    bot.chips + bot.currentBet,
    Math.max(
      state.bigBlind,
      ...state.players
        .filter((p) => p.inHand && !p.folded && p.id !== bot.id)
        .map((p) => p.chips + p.currentBet)
    )
  );
  const effectiveStackBB = effectiveStack / Math.max(1, state.bigBlind);

  // Hand-independent sizing jitter in [-1, +1] (never depends on hole cards -> zero sizing tell)
  const rawNoise = Math.sin(
    (state.handNumber + 1) * 12.9898 +
      (bot.seatIndex + 1) * 78.233 +
      state.currentHandActions.length * 37.719 +
      r * 93.17
  );
  const sizingNoise = (rawNoise - Math.floor(rawNoise)) * 2 - 1;

  const snapBet = (desired: number, allowAllInSnap = false): number => {
    const unit = Math.max(1, state.smallBlind);
    const snapped = Math.round(desired / unit) * unit;
    const clamped = Math.min(available.maxRaiseTo, Math.max(available.minRaiseTo, snapped));
    if (allowAllInSnap && state.phase !== 'preflop' && clamped < available.maxRaiseTo) {
      const added = clamped - bot.currentBet;
      const remainingBehind = bot.chips - added;
      const resultingPot = Math.max(1, state.pot + added + Math.max(0, clamped - state.currentBet));
      if (added >= bot.chips * 0.78 || remainingBehind <= resultingPot * 0.15) {
        return available.maxRaiseTo;
      }
    }
    return clamped;
  };

  const pickPotSizedBet = (potMultiplier: number): number => {
    const basePot = Math.max(state.pot, state.bigBlind * 2);
    const callAmt = available.canCall ? available.callAmount : 0;
    const personalitySizeMult =
      isPureGto || state.phase === 'preflop'
        ? 1.0
        : personality.name === 'maniac'
          ? 1.12
          : personality.name === 'lag'
            ? 1.04
            : 1.0;
    const effectiveMult =
      isPureGto || state.phase === 'preflop'
        ? potMultiplier
        : Math.max(0.24, potMultiplier * personalitySizeMult * (1 + sizingNoise * 0.09));
    const desired =
      state.currentBet === 0
        ? Math.round(basePot * effectiveMult)
        : Math.round(state.currentBet + (basePot + callAmt) * effectiveMult);
    return snapBet(desired, true);
  };

  const callAmt = available.callAmount;
  const excess = state.players.reduce((sum, p) =>
    sum + Math.max(0, p.currentBet - bot.chips - bot.currentBet), 0);
  const contestablePot = Math.max(1, state.pot - excess);

  // --- PHASE 1: PREFLOP GTO MATRIX ENGINE ---
  if (state.phase === 'preflop' || state.communityCards.length === 0) {
    const { callersCount, deadLimpersCount, preflopRaisesCount, openerId } =
      countPreflopCallersAndLimpers(state, bot.id);
    const facingRaises = state.currentBet <= state.bigBlind ? 0 : Math.max(1, preflopRaisesCount);
    const facingBetBB = state.currentBet / Math.max(1, state.bigBlind);
    const openerPlayer = openerId ? state.players.find((p) => p.id === openerId) : undefined;
    const openerPosition = openerPlayer ? resolveGtoPosition(state, openerPlayer.seatIndex) : undefined;
    const deadMoneyBB = (state.antePot ?? 0) / Math.max(1, state.bigBlind);

    const coldFacingThreeBet = facingRaises === 2 && !state.currentHandActions.some(
      (a) =>
        a.street === 'preflop' &&
        a.playerId === botId &&
        a.actionType !== 'blind' &&
        a.actionType !== 'ante'
    );
    const facingAllIn = state.players.some(
      (p) =>
        p.inHand &&
        !p.folded &&
        p.id !== botId &&
        p.allIn &&
        p.currentBet >= state.currentBet &&
        p.currentBet > bot.currentBet
    );
    const gtoMix = getGtoPreflopMix({
      coldFacingThreeBet,
      activeOpponents,
      potOddsPct: Number((100 * callAmt / (contestablePot + callAmt)).toFixed(1)),
      canRaise: available.canRaise,
      facingAllIn,
      holeCards: bot.holeCards,
      position,
      openerPosition,
      tableSize: inHandCount,
      deadMoneyBB,
      facingRaises,
      facingBetBB,
      effectiveStackBB,
      isHeadsUp,
      canCheck: available.canCheck,
    });

    const preStrength = evaluatePreflopStrength(bot.holeCards);
    const prePotOdds = callAmt / Math.max(1, contestablePot + callAmt);

    // A jam or an incomplete raise can close the action. Skip all squeeze adjustments.
    if (!available.canRaise) {
      if (available.canCheck) return { type: 'check' };
      const jamScale = callAmt > state.bigBlind * 50 ? 0.45 : callAmt > state.bigBlind * 25 ? 0.72 : 1.0;
      const handSquidStakeClosed = Math.min(
        squidPressure.remainingSquids,
        1 +
          (state.squidGame?.config.mode === 'multi_n_plus_k'
            ? Math.max(0, Math.floor(state.squidGame.carryoverSquids ?? 0))
            : 0)
      );
      const isFinalHandSurvival =
        squidPressure.active &&
        squidPressure.regime === 'desperate_zero' &&
        squidPressure.remainingSquids <= handSquidStakeClosed &&
        squidPressure.expectedPenaltyChips > 0 &&
        callAmt <= squidPressure.expectedPenaltyChips * 0.35;
      const allowSquidCallBoost =
        squidPressure.active &&
        squidPressure.preflopCallDelta >= 0 &&
        (gtoMix.call > 0 || (preStrength >= 0.44 && prePotOdds <= 0.42));
      let effectiveShortCall = Math.max(
        0,
        Math.min(
          1,
          gtoMix.call + (allowSquidCallBoost ? squidPressure.preflopCallDelta * jamScale : 0)
        )
      );
      // Non-GTO personality looseness facing closed-action jams (only for reasonable hands, never 72o/32o/Q8o!)
      if (!isPureGto) {
        const keyClosed = toCanonicalHandKey(bot.holeCards);
        const isLockPremium =
          keyClosed === 'AA' || keyClosed === 'KK' || keyClosed === 'QQ' || keyClosed === 'AKs';
        const r1c = Number(bot.holeCards[0]?.rank ?? 2);
        const r2c = Number(bot.holeCards[1]?.rank ?? 2);
        const isPairClosed = r1c === r2c;
        const canRecCallWide =
          (gtoMix.call > 0 && gtoMix.call < 1) ||
          (effectiveStackBB <= 25 && (preStrength >= 0.54 || (isPairClosed && r1c >= 4))) ||
          (preStrength >= 0.62 || (isPairClosed && r1c >= 8));
        if (canRecCallWide && !isLockPremium) {
          const persJamDelta =
            personality.name === 'calling_station'
              ? 0.18
              : personality.name === 'hero_caller'
                ? 0.14
                : personality.name === 'maniac'
                  ? 0.12
                  : personality.name === 'lag'
                    ? 0.07
                    : personality.name === 'nit'
                      ? -0.1
                      : 0;
          if (persJamDelta > 0) {
            if (effectiveShortCall < 1) {
              effectiveShortCall = Math.min(0.95, effectiveShortCall + persJamDelta * jamScale);
            }
          } else if (persJamDelta < 0 && gtoMix.call > 0 && gtoMix.call < 1) {
            effectiveShortCall = Math.max(0, effectiveShortCall + persJamDelta);
          }
        }
      }
      if (isFinalHandSurvival) {
        effectiveShortCall = Math.max(effectiveShortCall, 0.92);
      }
      return available.canCall && r < effectiveShortCall ? { type: 'call' } : { type: 'fold' };
    }

    const dev = 1 - personality.gtoDiscipline;
    let raiseFreq = gtoMix.raise;
    let callFreq = gtoMix.call;
    const key = toCanonicalHandKey(bot.holeCards);
    const limpersCount = facingRaises === 0 ? deadLimpersCount : 0;

    // Stack-relative entry cost & structural hand playability (avoids Chen gap-penalty killing playable high+low hands)
    const r1 = Number(bot.holeCards[0]?.rank ?? 2);
    const r2 = Number(bot.holeCards[1]?.rank ?? 2);
    const holeHigh = Math.max(r1, r2);
    const holeLow = Math.min(r1, r2);
    const holeSuited = bot.holeCards.length >= 2 && bot.holeCards[0].suit === bot.holeCards[1].suit;
    const holePair = holeHigh === holeLow;
    const holeGap = holeHigh - holeLow;
    const isSuitedHighLow =
      (holeSuited && holeHigh >= 11) || (holeSuited && holeHigh >= 9 && holeLow >= 5);
    const isSuitedConnector = holeSuited && holeGap <= 2 && holeHigh >= 5;
    const isOffsuitHighLow =
      !holeSuited &&
      ((holeHigh === 14 && holeLow >= 2) ||
        (holeHigh === 13 && holeLow >= 5) ||
        (holeHigh === 12 && holeLow >= 6) ||
        (holeHigh === 11 && holeLow >= 7));
    const isPlayableSpec = holePair || isSuitedHighLow || isSuitedConnector || isOffsuitHighLow;
    // Preflop steal structure: realistic loose opens/steals require real structure
    // (pair, suited high/connector, connected cards, Ax, or broadway/high-card) rather than 72o/Q4o trash.
    const hasStealStructure =
      holePair ||
      (holeSuited && (holeHigh >= 10 || holeGap <= 2)) ||
      (holeGap <= 2 && holeHigh >= 7) ||
      holeHigh === 14 ||
      (holeHigh >= 12 && holeLow >= 8);
    const stackCallPct = callAmt / Math.max(1, bot.chips);

    if (raiseFreq > 0 && raiseFreq < 1) {
      raiseFreq = Math.max(0, Math.min(1, raiseFreq + personality.aggression * (0.35 + dev)));
    }

    // Personality & stack-aware preflop flop-viewing differentiation (non-GTO live table modes only)
    if (!isPureGto && effectiveStackBB > 15) {
      const isPremium = key === 'AA' || key === 'KK' || key === 'QQ' || key === 'AKs' || key === 'AKo';
      const isDisciplinedPreflop = personality.name === 'gto_pro' || personality.name === 'tag';
      const personalityFlatScale =
        personality.name === 'calling_station'
          ? 1.35
          : personality.name === 'maniac'
            ? 1.15
            : personality.name === 'hero_caller'
              ? 1.1
              : personality.name === 'lag'
                ? 1.0
                : personality.name === 'trapper'
                  ? 0.95
                  : personality.name === 'balanced'
                    ? 0.78
                    : personality.name === 'gto_pro'
                      ? 0.62
                      : personality.name === 'tag'
                        ? 0.6
                        : 0.16; // nit stays genuinely tight

      if (facingRaises === 0) {
        // Nit tightens marginal 100% opens (e.g. weak offsuit/low suited opens in 9-max)
        if (personality.looseness <= -0.08 && raiseFreq >= 0.5 && !isPremium && preStrength < 0.48) {
          raiseFreq = Math.max(0, raiseFreq * (preStrength < 0.4 ? 0.45 : 0.72));
        }
        // LAG / Maniac widen unopened steals & opens beyond strict 0% GTO boundary
        // only with structured hands (pairs, suited connectors, Ax, broadways) — never blind 72o/Q4o trash.
        if (personality.looseness >= 0.07 && raiseFreq === 0 && hasStealStructure) {
          const minOpen = personality.looseness >= 0.13 ? 0.3 : 0.36;
          if (preStrength >= minOpen || (isPlayableSpec && (position === 'BTN' || position === 'CO' || position === 'SB'))) {
            const posBoost = position === 'BTN' || position === 'CO' || position === 'SB' ? 1.2 : 0.72;
            raiseFreq = Math.min(0.6, (personality.looseness * 2.2 + Math.max(0, personality.aggression) * 1.0) * posBoost);
          }
        }
        // Calling station limps playable speculative/medium hands instead of playing 12% nit-tight!
        if (
          personality.looseness >= 0.1 &&
          personality.aggression <= -0.05 &&
          !available.canCheck &&
          raiseFreq < 0.65 &&
          (preStrength >= 0.26 || isPlayableSpec) &&
          preStrength < 0.58
        ) {
          const limpAdd = preStrength >= 0.36 || isSuitedHighLow || holePair ? 0.42 : 0.28;
          callFreq = Math.min(Math.max(0, 1 - raiseFreq), Math.max(callFreq, limpAdd));
          if (raiseFreq > 0 && preStrength < 0.46) {
            raiseFreq *= 0.45;
          }
        } else if (
          !available.canCheck &&
          !isDisciplinedPreflop &&
          stackCallPct <= 0.025 &&
          isPlayableSpec &&
          raiseFreq < 0.45 &&
          personalityFlatScale >= 0.6
        ) {
          // Cheap-relative-to-stack speculative limp/open with playable high+low / suited / pair hands
          const allowOffsuitLimp = personality.looseness >= 0.05 || position === 'SB';
          if (holePair || isSuitedHighLow || isSuitedConnector || allowOffsuitLimp) {
            const cheapBonus = Math.max(0.35, Math.min(1.15, 1.15 - stackCallPct * 25));
            const posFactor = position === 'BTN' || position === 'CO' || position === 'SB' ? 1.18 : 0.8;
            const baseSpec = holePair || isSuitedHighLow || isSuitedConnector ? 0.28 : 0.16;
            const specEntry = baseSpec * cheapBonus * posFactor * Math.min(1.1, personalityFlatScale);
            if (personality.aggression >= 0.05 && (position === 'BTN' || position === 'CO' || position === 'SB')) {
              raiseFreq = Math.min(0.65, Math.max(raiseFreq, specEntry * 0.75));
            } else {
              callFreq = Math.min(Math.max(0, 1 - raiseFreq), Math.max(callFreq, specEntry));
            }
          }
        }
        if (psychAggDelta !== 0 && (raiseFreq > 0 || preStrength >= 0.42)) {
          raiseFreq = Math.max(0, Math.min(0.95, raiseFreq + psychAggDelta));
        }
      } else if (facingRaises === 1 && facingBetBB <= 13) {
        // Stack-relative implied-odds flop-viewing vs opens:
        // - Standard <=4.5BB: normal playable high+low / suited / pairs (no 200BB leakage of K8o/Q6o vs 7-10BB!)
        // - Heavier 5-13BB opens: smooth implied-odds Set-Mining (14-20x stack) for pocket pairs & deep suited connectors/wheel Ax
        const impliedRatio = Math.min(bot.chips, Math.max(0, effectiveStack - bot.currentBet)) / Math.max(1, callAmt);
        const isSmallOpen = facingBetBB <= 4.5;
        const canSetMine = holePair && impliedRatio >= 14 && (facingBetBB <= 10 || impliedRatio >= 18);
        const canDeepSuitedSpec =
          (isSuitedConnector || (holeSuited && holeHigh === 14 && holeLow <= 5)) &&
          impliedRatio >= 18 &&
          facingBetBB <= 10;
        const heavyOpenSmooth = isSmallOpen
          ? 1.0
          : Math.max(0.18, Math.min(1.0, 1.0 - (facingBetBB - 4.5) * 0.11));

        // Short-stack facing heavy open (poor implied odds for 22-99 AND weak offsuit non-pair hands like K8o): compress base GTO call smoothly
        if (
          facingBetBB >= 6 &&
          impliedRatio < 12 &&
          callFreq > 0 &&
          ((holePair && holeHigh <= 9) || (!holePair && !holeSuited && preStrength < 0.55))
        ) {
          callFreq *= Math.max(0.18, impliedRatio / 12);
        }

        if (!available.canCheck && (isSmallOpen || canSetMine || canDeepSuitedSpec) && raiseFreq < 0.75) {
          const disciplinedSuitedOk =
            !isDisciplinedPreflop ||
            position === 'BB' ||
            holePair ||
            isSuitedConnector ||
            (isSuitedHighLow && (holeHigh === 14 || holeLow >= 7));
          const disciplinedOffsuitOk =
            !isDisciplinedPreflop ||
            (position === 'BB' && (holeHigh === 14 || (holeHigh >= 12 && holeLow >= 9)));
          const cheapScale = Math.max(0.28, Math.min(1.25, 1.15 - stackCallPct * 14));
          const setMineScale = canSetMine
            ? Math.max(0.55, Math.min(1.25, (impliedRatio - 10) / 10))
            : 1.0;
          const posScale =
            position === 'BB'
              ? 1.28
              : position === 'BTN' || position === 'CO'
                ? 1.18
                : position === 'SB'
                  ? 0.9
                  : 0.78;
          const multiwayBonus = callersCount >= 1 ? 1 + 0.16 * Math.min(2, callersCount) : 1;
          const baseFlat = canSetMine && !isSmallOpen
            ? 0.52 * setMineScale
            : canDeepSuitedSpec && !isSmallOpen && disciplinedSuitedOk
              ? 0.36
              : isSmallOpen && (holePair || isSuitedHighLow || isSuitedConnector) && disciplinedSuitedOk
                ? 0.42
                : isSmallOpen && isOffsuitHighLow && disciplinedOffsuitOk && stackCallPct <= 0.045
                  ? 0.3
                  : 0;
          if (baseFlat > 0) {
            const flatAdd =
              baseFlat *
              (isSmallOpen ? cheapScale : 1.0) *
              heavyOpenSmooth *
              posScale *
              personalityFlatScale *
              multiwayBonus;
            callFreq = Math.min(Math.max(0, 1 - raiseFreq), callFreq + flatAdd);
          }
        }
        // LAG / Maniac add light 3-bets with playable high-card / suited hands (only vs normal opens)
        if (isSmallOpen && personality.aggression >= 0.11 && raiseFreq === 0 && (preStrength >= 0.46 || isSuitedHighLow)) {
          raiseFreq = Math.min(0.28, (personality.aggression + personality.bluffRate) * 0.58 + Math.max(0, psychAggDelta));
          callFreq = Math.min(callFreq, Math.max(0, 1 - raiseFreq));
        } else if (isSmallOpen && psychAggDelta > 0.02 && (preStrength >= 0.52 || isSuitedHighLow) && raiseFreq > 0 && raiseFreq < 0.85) {
          raiseFreq = Math.min(0.88, raiseFreq + psychAggDelta * 0.75);
          callFreq = Math.min(callFreq, Math.max(0, 1 - raiseFreq));
        }
        // Nit trims marginal non-set-mining flat calls facing an open
        if (personality.looseness <= -0.08 && !isPremium && !canSetMine && preStrength < 0.52) {
          callFreq *= 0.55;
        }
      } else if (facingRaises === 2 && !coldFacingThreeBet && stackCallPct <= 0.14) {
        // Original opener / already-invested caller defends realistically vs reasonable 3-bets (never cold-calls)
        // Super-deep stacks allow set-mining even above 16BB when implied odds >= 18x!
        const implied3b = Math.min(bot.chips, Math.max(0, effectiveStack - bot.currentBet)) / Math.max(1, callAmt);
        const setMine3b = holePair && implied3b >= 18;
        if (!available.canCheck && (personalityFlatScale >= 0.35 || setMine3b) && raiseFreq < 0.75 && (facingBetBB <= 13 || setMine3b)) {
          const cheap3bScale = Math.max(0.3, Math.min(1.1, 1.15 - stackCallPct * 6.5));
          const posBoost = position === 'BTN' || position === 'CO' || position === 'BB' ? 1.16 : 0.95;
          const handBase =
            holePair || preStrength >= 0.5
              ? (setMine3b ? 0.55 : 0.48)
              : isSuitedHighLow || isSuitedConnector
                ? 0.42
                : isOffsuitHighLow && !isDisciplinedPreflop && stackCallPct <= 0.08
                  ? 0.28
                  : 0;
          if (handBase > 0) {
            const defendAdd = handBase * cheap3bScale * posBoost * Math.min(1.2, Math.max(0.45, personalityFlatScale));
            callFreq = Math.min(Math.max(0, 1 - raiseFreq), callFreq + defendAdd);
          }
        }
      }
    }

    // 27/68 bounty overlay: only widen low-cost steals/3B when stacks are healthy (>18BB)
    // so short stacks never blindly turn 72/68 bonus steals into reckless all-in shoves.
    if (bonusPressure.active && effectiveStackBB > 18) {
      const posOpenScale =
        position === 'BTN' || position === 'CO' || position === 'SB'
          ? 1.15
          : position === 'HJ'
            ? 0.85
            : 0.55;
      if (facingRaises === 0) {
        const delta =
          bonusPressure.preflopOpenDelta * posOpenScale * (limpersCount > 0 ? 0.65 : 1.0);
        const cap = raiseFreq > 0 ? 0.85 : 0.52;
        raiseFreq = Math.min(cap, raiseFreq + delta);
        callFreq = Math.min(callFreq, Math.max(0, 1 - raiseFreq));
      } else if (
        facingRaises === 1 &&
        facingBetBB <= 4.5 &&
        stackCallPct <= 0.055 &&
        !available.canCheck
      ) {
        const priceScale = Math.max(0.45, Math.min(1.1, 1.15 - stackCallPct * 12));
        const threeBetAdd = bonusPressure.preflopThreeBetDelta * posOpenScale * priceScale;
        const callAdd = bonusPressure.preflopCallDelta * priceScale;
        raiseFreq = Math.min(0.32, raiseFreq + threeBetAdd);
        callFreq = Math.min(Math.max(0, 1 - raiseFreq), callFreq + callAdd);
      }
    }

    if (squidPressure.active) {
      const isUrgentSquid = squidPressure.regime === 'desperate_zero' || squidPressure.regime === 'sprint_tier';
      const isClassicSafeSquid =
        squidPressure.regime === 'safe_trap' &&
        state.squidGame?.config.mode === 'classic_n_minus_1';
      const isMultiSquidSafe =
        squidPressure.regime === 'safe_trap' &&
        state.squidGame?.config.mode === 'multi_n_plus_k';
      const squidIntensity = isUrgentSquid ? 1.0 : isMultiSquidSafe ? 0.65 : 0.35;
      const handSquidStakePre = Math.min(
        squidPressure.remainingSquids,
        1 +
          (state.squidGame?.config.mode === 'multi_n_plus_k'
            ? Math.max(0, Math.floor(state.squidGame.carryoverSquids ?? 0))
            : 0)
      );
      const isLastChanceDesperate =
        squidPressure.regime === 'desperate_zero' &&
        squidPressure.remainingSquids <= handSquidStakePre &&
        squidPressure.expectedPenaltyChips > 0;

      if (squidPressure.preflopRaiseDelta > 0) {
        const allowSquidRaise =
          (facingRaises === 0 && (hasStealStructure || squidPressure.bubbleRivalFolded || isLastChanceDesperate)) ||
          (facingRaises === 1 && (facingBetBB <= 5.5 || stackCallPct <= 0.06) && ((preStrength >= 0.46 && hasStealStructure) || holePair || isLastChanceDesperate));
        if (allowSquidRaise) {
          const strengthScale =
            facingRaises === 0
              ? (preStrength >= 0.48 || squidPressure.bubbleRivalFolded ? 1.15 : isPlayableSpec ? 0.9 : 0.65)
              : (preStrength >= 0.56 || isLastChanceDesperate ? 0.85 : 0.48);
          raiseFreq = Math.min(
            0.96,
            Math.max(0, raiseFreq + squidPressure.preflopRaiseDelta * strengthScale)
          );
        }
      } else if (squidPressure.preflopRaiseDelta < 0) {
        // Classic N-1 safe player tightens non-premium opens & 3-bets
        if (preStrength < 0.62 && raiseFreq > 0) {
          raiseFreq = Math.max(0, raiseFreq + squidPressure.preflopRaiseDelta * (facingRaises === 0 ? 1.2 : 1.0));
        }
      }

      if (!available.canCheck) {
        if (isClassicSafeSquid || squidPressure.preflopCallDelta < 0) {
          // Classic N-1 safe players fold marginal junk instead of colliding in zero-value pots
          if (preStrength < 0.56 && callFreq > 0) {
            callFreq = Math.max(0, callFreq + Math.min(-0.04, squidPressure.preflopCallDelta));
          }
        } else if (facingRaises === 0 && (preStrength >= 0.24 || isPlayableSpec) && stackCallPct <= 0.035) {
          // Prefer raising/stealing over passive limping; only add modest limp freq for passive personalities or multi-limp pots
          const preferRaiseBoost =
            (position === 'BTN' || position === 'CO' || position === 'SB' || squidPressure.bubbleRivalFolded) &&
            personality.aggression >= -0.05;
          if (preferRaiseBoost) {
            raiseFreq = Math.min(0.92, raiseFreq + 0.14 * squidIntensity);
            callFreq = Math.min(Math.max(0, 1 - raiseFreq), callFreq + 0.05 * squidIntensity);
          } else {
            const limpAdd = (0.07 + squidPressure.preflopCallDelta * 0.35) * squidIntensity;
            callFreq = Math.min(Math.max(0, 1 - raiseFreq), callFreq + limpAdd);
          }
        } else if (
          facingRaises === 1 &&
          (facingBetBB <= 6.5 || stackCallPct <= 0.075) &&
          (preStrength >= 0.25 || isPlayableSpec)
        ) {
          // Facing an open in Squid Game: pot bounty justifies seeing flops with Ax/Kx/Qx/suited/pairs
          const cheapFactor = Math.max(0.45, Math.min(1.25, 1.15 - stackCallPct * 9));
          const handFactor = holePair || isSuitedHighLow || isSuitedConnector || preStrength >= 0.45 ? 1.2 : 0.92;
          const denialAdd = squidPressure.denialUrgency ? 0.08 : 0;
          const squidCallBoost =
            ((0.2 + squidPressure.preflopCallDelta * 1.15) * squidIntensity + denialAdd) * cheapFactor * handFactor;
          callFreq = Math.min(Math.max(0, 1 - raiseFreq), callFreq + squidCallBoost);
        } else if (
          facingRaises === 2 &&
          !coldFacingThreeBet &&
          facingBetBB <= 13 &&
          stackCallPct <= 0.15 &&
          (preStrength >= 0.32 || isPlayableSpec) &&
          (isUrgentSquid || isMultiSquidSafe)
        ) {
          // Already-invested player facing a reasonable 3-bet in Squid Game defends to contest the squid postflop
          const squid3bBoost = (0.24 + squidPressure.preflopCallDelta * 0.85) * squidIntensity;
          callFreq = Math.min(Math.max(0, 1 - raiseFreq), callFreq + squid3bBoost);
        }
      }

      // Final-hand survival odds override: when 0-squid player faces guaranteed massive penalty if they don't win THIS hand
      if (isLastChanceDesperate) {
        if (facingRaises === 0) {
          const isLatePos =
            position === 'BTN' || position === 'CO' || position === 'SB' || isHeadsUp;
          const minDesperateOpen =
            squidPressure.bubbleRivalFolded
              ? 0.92
              : isLatePos
                ? preStrength >= 0.25 || isPlayableSpec
                  ? 0.85
                  : 0.58
                : preStrength >= 0.34 || isPlayableSpec
                  ? 0.68
                  : 0.3;
          raiseFreq = Math.max(raiseFreq, minDesperateOpen);
          callFreq = Math.min(callFreq, Math.max(0, 1 - raiseFreq));
        } else if (!available.canCheck && facingRaises <= 2) {
          const penaltyRatio = callAmt / Math.max(1, squidPressure.expectedPenaltyChips);
          if (penaltyRatio <= 0.25) {
            // Paying <=25% of guaranteed penalty to stay alive: virtually NEVER fold!
            const targetRaise =
              effectiveStackBB <= 22 || preStrength >= 0.46 || holePair
                ? Math.max(raiseFreq, 0.52)
                : Math.max(raiseFreq, 0.24);
            raiseFreq = Math.min(0.92, targetRaise);
            callFreq = Math.max(callFreq, Math.max(0, 0.96 - raiseFreq));
          } else if (penaltyRatio <= 0.45) {
            const totalContinue = Math.min(0.88, Math.max(raiseFreq + callFreq, 0.72));
            callFreq = Math.max(callFreq, Math.max(0, totalContinue - raiseFreq));
          }
        }
      }
    }

    const plannedSqueeze =
      facingRaises === 1
        ? computePreflopSqueezeOrThreeBetTarget({
            currentBet: state.currentBet,
            bigBlind: state.bigBlind,
            position,
            callersCount,
            deadLimpersCount,
            effectiveStack,
            botChips: bot.chips,
            botCurrentBet: bot.currentBet,
            minRaiseTo: available.minRaiseTo,
            maxRaiseTo: available.maxRaiseTo,
            facingAllIn,
          })
        : null;

    // Session exploitative preflop overlay:
    // - Steal wider against over-folders/nits, punish passive limpers with isolation raises,
    // - Stack-aware multiway Squeeze Engine facing open + callers,
    // - Adjust 3-bet bluff frequency vs over-folders vs calling stations.
    if (facingRaises === 0) {
      if (limpersCount > 0 && preStrength >= 0.46) {
        raiseFreq = Math.max(0, Math.min(1, raiseFreq + 0.16 + exploit.isoLimpBonus));
      } else if (raiseFreq > 0 && raiseFreq < 1 && preStrength >= 0.34) {
        raiseFreq = Math.max(0, Math.min(1, raiseFreq + exploit.preflopOpenDelta));
      }
    } else if (facingRaises === 1) {
      if (callersCount >= 0.5) {
        // Multiway squeeze spot: attack capped cold-callers + opener dead money
        const isOopSqueeze = position === 'SB' || position === 'BB';
        const wouldCommitShove = Boolean(plannedSqueeze?.isCommitShove);
        const aggScale = personality.aggression < 0 ? 0.5 : 1.0;

        if (SQUEEZE_CORE_VALUE.has(key)) {
          const coreMin =
            key === 'AA' || key === 'KK' || key === 'QQ' || key === 'AKs' || key === 'AKo'
              ? 0.98
              : 0.9;
          raiseFreq = Math.max(raiseFreq, coreMin);
          callFreq = Math.min(callFreq, 1 - raiseFreq);
        } else if (SQUEEZE_MERGED.has(key)) {
          if (!wouldCommitShove && effectiveStackBB >= 35) {
            raiseFreq = Math.min(
              0.92,
              raiseFreq +
                (0.2 + 0.06 * Math.min(2, callersCount) + (isOopSqueeze ? 0.05 : 0)) * aggScale
            );
            callFreq = Math.min(1 - raiseFreq, callFreq * 0.55);
          } else if (wouldCommitShove && effectiveStackBB > 20 && key !== 'TT' && key !== 'AQo') {
            raiseFreq = 0;
          }
        } else if (SQUEEZE_BLOCKER_BLUFF.has(key)) {
          if (!wouldCommitShove && effectiveStackBB >= 55 && personality.aggression >= 0) {
            raiseFreq = Math.min(
              0.65,
              Math.max(
                0,
                raiseFreq +
                  0.14 +
                  0.06 * Math.min(2, callersCount) +
                  personality.bluffRate * 0.5 +
                  exploit.threeBetBluffDelta
              )
            );
            callFreq = Math.min(1 - raiseFreq, callFreq * 0.55);
          } else if (wouldCommitShove && effectiveStackBB > 20) {
            // Never turn a blocker bluff into a 40-50BB+ blind preflop shove
            raiseFreq = 0;
          }
        } else {
          if (wouldCommitShove && effectiveStackBB > 20) {
            raiseFreq = 0;
          }
          callFreq *= position === 'BB' ? 1.05 : isPureGto ? 0.65 : 0.95;
        }
      } else {
        if (preStrength >= 0.45 && preStrength < 0.72) {
          raiseFreq = Math.max(0, Math.min(1, raiseFreq + exploit.threeBetBluffDelta));
        } else if (preStrength >= 0.72 && exploit.targetArchetype === 'calling_station') {
          raiseFreq = Math.min(1, raiseFreq + 0.15 * exploit.confidence);
        }
      }
    } else if (facingRaises === 2) {
      if ((key === 'AKs' || key === 'AKo' || key === 'QQ' || key === 'A5s') && callersCount > 0) {
        raiseFreq = Math.min(1, raiseFreq + 0.15);
      }
      // Anti-bully preflop 3-bet defense: when facing a known high-3B / maniac bully,
      // stand ground with playable pairs & broadways even against 14-30BB over-sized 3-bets
      // (and punish via cold-4B / cold-call behind when the maniac is relentlessly 3-betting!).
      const antiBullyDelta = !isPureGto ? (exploit.preflopDefendVsAggroDelta ?? 0) : 0;
      const isProvenManiac = exploit.targetArchetype === 'maniac_bluffer' && antiBullyDelta >= 0.09;
      const squidDenialBoost = 1 + 0.35 * (squidPressure.denialIntensity ?? 0);
      if (antiBullyDelta > 0.02 && (facingBetBB <= 30 || stackCallPct <= 0.24)) {
        const persStandScale =
          (personality.name === 'nit'
            ? 0.28
            : personality.name === 'hero_caller' || personality.name === 'calling_station'
              ? 1.25
              : personality.name === 'lag' || personality.name === 'maniac'
                ? 1.2
                : 1.0) * squidDenialBoost;
        const sizeDamp = facingBetBB <= 14 ? 1.0 : Math.max(0.48, 1 - (facingBetBB - 14) * 0.028);

        if (coldFacingThreeBet) {
          if (isProvenManiac && stackCallPct <= 0.14) {
            const isColdPremium =
              key === 'QQ' || key === 'JJ' || key === 'AKs' || key === 'AKo' || key === 'AQs';
            const isColdStrong =
              isColdPremium || key === 'TT' || key === '99' || key === 'AQo' || key === 'KQs' || key === 'AJs';
            const isColdStructCall =
              !isColdStrong &&
              stackCallPct <= 0.08 &&
              (key === '88' || key === '77' || key === 'ATs' || key === 'KJs' || key === 'QJs' || key === 'AJo' || key === 'KQo');
            if (isColdStrong || isColdStructCall) {
              const coldScale = (isColdPremium ? 1.0 : isColdStrong ? 0.72 : 0.48) * persStandScale * sizeDamp;
              if (isColdStrong && (personality.aggression >= -0.02 || isColdPremium)) {
                raiseFreq = Math.min(0.92, raiseFreq + antiBullyDelta * 1.5 * coldScale);
              }
              callFreq = Math.min(
                Math.max(0, 1 - raiseFreq),
                callFreq + antiBullyDelta * (isColdPremium ? 1.4 : 1.25) * coldScale
              );
            }
          }
        } else {
          const isCounter4BetHand =
            key === 'QQ' ||
            key === 'JJ' ||
            key === 'TT' ||
            key === '99' ||
            key === 'AKo' ||
            key === 'AQs' ||
            key === 'AJs' ||
            key === 'AQo' ||
            key === 'KQs';
          const isStandGroundHand =
            isCounter4BetHand ||
            (holePair && holeHigh >= 6) ||
            (holeSuited && holeHigh >= 12 && holeLow >= 9) ||
            key === 'AJo' ||
            key === 'KQo' ||
            key === 'ATs' ||
            key === 'JTs';
          const isStructuredOpenerDefend =
            !isStandGroundHand &&
            isProvenManiac &&
            stackCallPct <= 0.14 &&
            (holePair ||
              (holeSuited && (holeHigh === 14 || (holeHigh >= 11 && holeLow >= 8) || (holeGap <= 2 && holeHigh >= 7))) ||
              key === 'ATo' ||
              key === 'KJo' ||
              key === 'QJo');
          if (isStandGroundHand || isStructuredOpenerDefend) {
            const aggLift = isProvenManiac ? 1.3 : 0.7;
            const callLift = isStructuredOpenerDefend ? 1.45 : isProvenManiac ? 1.95 : 1.15;
            if (
              isCounter4BetHand &&
              (personality.aggression >= 0 || personality.name === 'gto_pro' || personality.name === 'tag')
            ) {
              raiseFreq = Math.min(0.88, raiseFreq + antiBullyDelta * aggLift * persStandScale * sizeDamp);
            }
            callFreq = Math.min(
              Math.max(0, 1 - raiseFreq),
              callFreq + antiBullyDelta * callLift * persStandScale * sizeDamp
            );
            if (isProvenManiac && isCounter4BetHand && personality.name !== 'nit' && stackCallPct <= 0.14) {
              const minTotal = Math.min(0.92, 0.58 + antiBullyDelta * 1.25 * sizeDamp);
              if (raiseFreq + callFreq < minTotal) {
                callFreq = Math.min(1 - raiseFreq, minTotal - raiseFreq);
              }
            }
          }
        }
      }
    } else if (facingRaises >= 3) {
      // Anti-bully preflop 4-bet defense: protect premiums (QQ/AKs never fold vs maniac 4B)
      // and widen stand-ground defense with structured 3-bet hands against chronic 4B maniacs.
      const antiBullyDelta = !isPureGto ? (exploit.preflopDefendVsAggroDelta ?? 0) : 0;
      const isProvenManiac = exploit.targetArchetype === 'maniac_bluffer' && antiBullyDelta >= 0.08;
      const squidDenialBoost = 1 + 0.35 * (squidPressure.denialIntensity ?? 0);
      if (isProvenManiac && stackCallPct <= 0.45) {
        const isEliteStand = key === 'AA' || key === 'KK' || key === 'QQ' || key === 'AKs';
        const isCoreStand = key === 'JJ' || key === 'TT' || key === 'AQs' || key === 'AKo';
        const isWideStand =
          stackCallPct <= 0.22 &&
          (key === '99' || key === '88' || key === 'AQo' || key === 'KQs' || key === 'AJs' || key === 'KQo');
        const isDeepStructStand =
          !isEliteStand &&
          !isCoreStand &&
          !isWideStand &&
          stackCallPct <= 0.12 &&
          (key === '77' || key === '66' || key === 'ATs' || key === 'KJs' || key === 'QJs' || key === 'AJo' || key === 'A5s');
        if (isEliteStand) {
          if (personality.aggression >= 0 && key !== 'QQ') {
            raiseFreq = Math.max(raiseFreq, 0.65);
          } else if (key === 'QQ' && personality.aggression >= 0.05) {
            raiseFreq = Math.max(raiseFreq, 0.45);
          }
          const minEliteTotal = 0.96;
          if (raiseFreq + callFreq < minEliteTotal) {
            callFreq = Math.min(1 - raiseFreq, minEliteTotal - raiseFreq);
          }
        } else if (isCoreStand || isWideStand || isDeepStructStand) {
          const persStandScale =
            (personality.name === 'nit'
              ? 0.25
              : personality.name === 'hero_caller' || personality.name === 'calling_station'
                ? 1.25
                : personality.name === 'lag' || personality.name === 'maniac'
                  ? 1.2
                  : 1.0) * squidDenialBoost;
          if ((isCoreStand || (isWideStand && key === '99')) && personality.aggression >= 0) {
            raiseFreq = Math.min(0.8, raiseFreq + antiBullyDelta * (isCoreStand ? 1.25 : 0.65) * persStandScale);
          }
          const callBoost = isCoreStand ? 1.95 : isWideStand ? 1.7 : 1.3;
          callFreq = Math.min(
            Math.max(0, 1 - raiseFreq),
            callFreq + antiBullyDelta * callBoost * persStandScale
          );
          if (isCoreStand && personality.name !== 'nit' && stackCallPct <= 0.22) {
            const minCoreTotal = Math.min(0.88, 0.56 + antiBullyDelta * 1.25);
            if (raiseFreq + callFreq < minCoreTotal) {
              callFreq = Math.min(1 - raiseFreq, minCoreTotal - raiseFreq);
            }
          }
        }
      }
    }

    if (callFreq > 0 && callFreq < 1) {
      callFreq = Math.max(
        0,
        Math.min(1 - raiseFreq, callFreq + personality.looseness * (0.45 + dev))
      );
    }

    if (preflopRaisesCount >= 4 && key !== 'AA' && key !== 'KK' && key !== 'QQ' && key !== 'AKs' && effectiveStackBB > 40) {
      callFreq = Math.min(1, callFreq + raiseFreq);
      raiseFreq = 0;
    }

    if (r < raiseFreq) {
      // 8-15BB unopened pots: prefer realistic 2.2BB min-raise steals/opens over 100% blind jams
      // (reserve pure jams for <=7.5BB ultra-short stacks or occasional shove mixes).
      const isShortMinRaiseSpot =
        facingRaises === 0 &&
        limpersCount === 0 &&
        effectiveStackBB > 7.5 &&
        effectiveStackBB <= 15 &&
        (((key === 'AA' || key === 'KK' || key === 'QQ') && r < raiseFreq * 0.7) ||
          (effectiveStackBB >= 10 && r < raiseFreq * 0.72) ||
          (position === 'BTN' && r < raiseFreq * 0.55));
      if (isShortMinRaiseSpot) {
        return { type: 'raise', amount: snapBet(2.2 * state.bigBlind) };
      }
      if (
        effectiveStackBB <= 7.5 ||
        facingRaises >= 4 ||
        (facingRaises >= 3 && (effectiveStackBB < 80 || facingBetBB >= effectiveStackBB * 0.42)) ||
        facingBetBB >= effectiveStackBB * 0.58
      ) {
        return { type: 'raise', amount: available.maxRaiseTo };
      }
      if (effectiveStackBB <= 15 && facingRaises === 0) {
        return { type: 'raise', amount: available.maxRaiseTo };
      }
      if (facingRaises === 3 && effectiveStackBB >= 80) {
        // Non-all-in 5-bet (~2.2x facing 4-bet) instead of blind 80-200BB jam
        return {
          type: 'raise',
          amount: Math.min(available.maxRaiseTo, snapBet(state.currentBet * 2.2)),
        };
      }
      if (facingRaises === 0) {
        const openBB = computePreflopOpenSizeBB({
          position,
          inHandCount,
          limpersCount,
          effectiveStackBB,
          targetArchetype: exploit.targetArchetype,
          personalityName: isPureGto ? undefined : personality.name,
          jitterRoll: isPureGto ? undefined : (sizingNoise + 1) * 0.5,
        });
        return { type: 'raise', amount: snapBet(openBB * state.bigBlind) };
      }
      if (facingRaises === 1 && plannedSqueeze) {
        return {
          type: 'raise',
          amount: plannedSqueeze.isCommitShove
            ? available.maxRaiseTo
            : snapBet(plannedSqueeze.target),
        };
      }
      const isOop4Bet = position === 'SB' || position === 'BB';
      const cold4BetMult = (isOop4Bet ? 2.65 : 2.3) + (callersCount > 0 ? 0.65 * callersCount : 0);
      const fourBetTarget = state.currentBet * cold4BetMult;
      const botTotalStack = bot.chips + bot.currentBet;
      return {
        type: 'raise',
        amount:
          fourBetTarget >= effectiveStack * 0.58 || fourBetTarget >= botTotalStack * 0.7
            ? available.maxRaiseTo
            : snapBet(fourBetTarget),
      };
    }

    if (available.canCheck) {
      return { type: 'check' };
    }

    if (available.canCall && r < raiseFreq + callFreq) {
      return { type: 'call' };
    }

    const potOdds = callAmt / (contestablePot + callAmt);
    if (!coldFacingThreeBet && available.canCall && potOdds <= 0.14 && preStrength >= 0.35) {
      return { type: 'call' };
    }

    return { type: 'fold' };
  }

  // --- PHASE 2: POSTFLOP GTO SOLVER HEURISTICS + MONTE CARLO EQUITY ---
  const board = state.communityCards;
  const { lastRaiserId } = countPreflopCallersAndLimpers(state, botId);
  const isPfa = lastRaiserId === botId;
  const pfa = state.players.find(p => p.id === lastRaiserId && !p.folded && !p.allIn);
  const posRatio = computePositionRatio(state, bot.seatIndex);
  const inPosition = posRatio === 1;
  const isDonkSpot = state.phase === 'flop' && available.canCheck && !!pfa &&
    posRatio < computePositionRatio(state, pfa.seatIndex);
  const checkedBeforeBet = bot.currentBet === 0 && state.currentHandActions.some(a =>
    a.street === state.phase && a.playerId === botId && a.actionType === 'check');
  const mergedTilt: import('./gtoRanges').RangeTilt | undefined = (() => {
    const baseTilt = !isPureGto ? exploit.villainRangeTilt : undefined;
    const squidTilt = squidPressure.villainRangeTilt;
    const tilts = [baseTilt, tilt, squidTilt].filter(
      (t): t is import('./gtoRanges').RangeTilt => Boolean(t)
    );
    if (tilts.length === 0) return undefined;
    if (tilts.length === 1) return tilts[0];
    const keys = new Set(
      tilts.flatMap((t) => Object.keys(t))
    ) as Set<keyof import('./gtoRanges').RangeTilt>;
    const combined: import('./gtoRanges').RangeTilt = {};
    for (const k of keys) {
      let prod = 1;
      for (const t of tilts) {
        prod *= t[k] ?? 1;
      }
      combined[k] = Math.max(0.45, Math.min(1.85, prod));
    }
    return combined;
  })();
  const priorBarrelsCount = priorBarrels(state.currentPotTimeline, state.phase, bettor);
  const playersLeftToActBehind = countPlayersLeftToActBehind(state, botId, bettor, callAmt);
  // Original bettor's wager relative to pot BEFORE intervening callers inflated contestablePot
  const rawBetFrac = (() => {
    if (callAmt <= 0 || streetRaises !== 1) return undefined;
    const betEntry = [...state.currentHandActions]
      .reverse()
      .find(
        (a) =>
          a.street === state.phase &&
          a.playerId === bettor &&
          (a.actionType === 'raise' || a.actionType === 'bet' || a.actionType === 'allin') &&
          a.amountAdded > 0
      );
    if (!betEntry) return undefined;
    const potAtBet = Math.max(1, betEntry.potAfter - betEntry.amountAdded);
    return betEntry.amountAdded / potAtBet;
  })();
  const strategy = postflopStrategy({
    tilt: mergedTilt,
    overbetFearDiscount: isPureGto ? 0 : (exploit.overbetFearDiscount ?? 0),
    holeCards: bot.holeCards, board, pot: contestablePot, toCall: callAmt, rawBetFrac,
    raises: streetRaises, heroIsPfa: isPfa, stackBehind: effectiveStack - bot.currentBet,
    canRaise: available.canRaise, checkedBeforeBet, activeOpponents, playersLeftToActBehind, inPosition, isDonkSpot,
    bigBlind: state.bigBlind,
    ...opponentLines(resolveSeatPositions(state), botId, state.currentHandActions, state.phase, state.bigBlind,
      Math.min(
        bot.chips + bot.totalContributed + (bot.anteContributed ?? 0),
        Math.max(
          state.bigBlind,
          ...state.players
            .filter(p => p.inHand && !p.folded && p.id !== botId)
            .map(p => p.chips + p.totalContributed + (p.anteContributed ?? 0))
        )
      ) / Math.max(1, state.bigBlind)),
    priorBarrels: priorBarrelsCount,
  });
  onStrategy?.(strategy);
  const isRiver = state.phase === 'river';
  const isTurn = state.phase === 'turn';
  const isFlop = state.phase === 'flop';
  const isBustedDrawRiver = isRiver && detectBustedDrawOnRiver(state, botId, bot.holeCards, board);
  const isIpFloatTurnSpot = detectIpFloatTurnSpot(state, botId, isPfa, inPosition, streetRaises, activeOpponents);
  const potBeforeBet = Math.max(1, contestablePot - callAmt);
  const squidUnitChips = state.squidGame?.roundActive ? Math.max(0, state.squidGame.unitChipValue) : 0;
  const isClassicSafeTrap =
    squidPressure.active &&
    squidPressure.regime === 'safe_trap' &&
    state.squidGame?.config.mode === 'classic_n_minus_1';
  // Scale Squid postflop aggression by bounty-to-pot ratio so bots don't spew 45BB pots chasing a 1BB early squid
  const squidBountyPotFactor =
    squidPressure.active && squidPressure.regime !== 'safe_trap'
      ? Math.max(
          0.18,
          Math.min(1, (Math.max(squidUnitChips, squidPressure.marginalSquidEvChips) * 2.2) / Math.max(1, contestablePot + callAmt))
        )
      : 1;
  const effectiveSquidBluffMult = squidPressure.active
    ? 1 + (squidPressure.bluffFreqMult - 1) * squidBountyPotFactor
    : 1;
  const bonusBountyPotFactor = bonusPressure.active
    ? Math.max(
        0.15,
        Math.min(1, (bonusPressure.bountyChips * 1.8) / Math.max(1, contestablePot + callAmt))
      )
    : 1;
  const effectiveBonusBluffMult = bonusPressure.active
    ? 1 + (bonusPressure.bluffFreqMult - 1) * bonusBountyPotFactor
    : 1;
  // Scale Squid postflop bluff-catch pressure by bounty-to-call ratio and avoid double-counting when villainRangeTilt is already active
  const squidBountyCallScale =
    squidPressure.active && callAmt > 0
      ? Math.max(
          0.12,
          Math.min(1, (Math.max(squidUnitChips * 1.6, squidPressure.marginalSquidEvChips * 0.5)) / Math.max(1, callAmt))
        )
      : 1;
  const squidTiltAlreadyApplied = Boolean(squidPressure.villainRangeTilt);
  const effectiveSquidBluffCatchDelta = squidPressure.active
    ? Math.min(
        squidTiltAlreadyApplied ? 0.09 : 0.14,
        squidPressure.bluffCatchDelta * (squidTiltAlreadyApplied ? 0.4 : 0.7) * squidBountyCallScale
      )
    : 0;
  const effectiveBluffMult = Math.max(
    0.15,
    (isRiver ? exploit.riverBluffFreqMult : exploit.bluffFreqMult) *
      effectiveSquidBluffMult *
      effectiveBonusBluffMult *
      selfImageBluffScale *
      (1 + psychAggDelta)
  );
  const effectiveValueThresholdDelta =
    exploit.valueThresholdDelta + squidPressure.valueThresholdDelta * squidBountyPotFactor + selfImageValueDelta;
  const effectiveValueSizeMult = exploit.valueSizeMult * selfImageValueSizeMult;
  const missedFlushCardBlocker =
    isRiver &&
    !strategy.texture.flushSuit &&
    bot.holeCards.some((h) => board.filter((b) => b.suit === h.suit).length === 2);
  const riverBluffCatchBlockerDelta = isRiver
    ? (strategy.blockers.hasNutFlushBlocker ||
      (strategy.blockers.hasStraightBlocker && !strategy.texture.flushSuit)
        ? 0.06
        : 0) - (missedFlushCardBlocker ? 0.05 : 0)
    : 0;

  // Hard guard for playing-the-board partial splits (never override with personality/exploit bluffs or hero-calls)
  if (strategy.isPlayingBoard && strategy.guarantee !== 'split') {
    if (available.canCheck) return { type: 'check' };
    return available.canCall && r * 100 < strategy.mix.call ? { type: 'call' } : { type: 'fold' };
  }

  if (strategy.cfr) {
    const { actions } = strategy.cfr;
    const best = Math.max(...actions.map(a => a.evChips));
    const potOdds = available.canCall ? callAmt / Math.max(1, contestablePot + callAmt) : 0;
    const dev = Math.max(0, 1 - personality.gtoDiscipline);
    const value = !isPureGto && strategy.guarantee === 'unbeatable';
    const isHighCardAir = !strategy.paired && !strategy.strongMade && !strategy.strongDraw;
    const isBluffCandidate = strategy.bluff || (!strategy.strongMade && !strategy.paired && strategy.equity < 0.42) || (strategy.weakPair && strategy.equity < 0.25);
    const isThinValueSpot =
      !strategy.strongMade &&
      !strategy.weakPair &&
      strategy.paired &&
      strategy.equity >= 0.56 + effectiveValueThresholdDelta &&
      strategy.equity < 0.72;
    const isLowBoard = isFlop && strategy.texture.highRank <= 9;
    const isOverpair =
      strategy.paired &&
      !strategy.strongMade &&
      bot.holeCards[0].rank === bot.holeCards[1].rank &&
      Number(bot.holeCards[0].rank) > strategy.texture.highRank;
    const isTwoOvercards =
      !strategy.paired &&
      !strategy.strongMade &&
      Number(bot.holeCards[0].rank) > strategy.texture.highRank &&
      Number(bot.holeCards[1].rank) > strategy.texture.highRank;
    const hasRealRiverBluffBlocker =
      strategy.blockers.hasNutFlushBlocker ||
      (strategy.blockers.hasStraightBlocker && !strategy.texture.flushSuit);
    const facingHeroCallerOrStation =
      exploit.targetArchetype === 'calling_station' || exploit.targetArchetype === 'hero_caller';
    const drawBonusCfr = !isRiver ? estimateDrawBonus(bot.holeCards, board) : 0;
    const wasFlopChecked = (isTurn || isRiver) && flopCheckedThrough(state);
    // Multi-street storytelling coherence guard: disciplined players don't fire random 125%+ river air overbets after passive flop+turn
    const isIncoherentRiverOverbet =
      isRiver &&
      available.canCheck &&
      isBluffCandidate &&
      !strategy.strongDraw &&
      (wasFlopChecked || priorBarrelsCount === 0) &&
      (personality.name === 'gto_pro' ||
        personality.name === 'tag' ||
        personality.name === 'balanced' ||
        personality.name === 'nit');

    // Personality + Bayesian exploit + Squid Game pressure + Psychology shift for bluff-catching & trapping/bluffing
    const personalityBluffScale = Math.max(
      0.18,
      Math.min(2.2, 1 + (personality.bluffRate - 0.1) * (3.2 + dev * 3) + personality.aggression * (1.2 + dev))
    );
    const bluffCatchShift =
      (isPureGto
        ? 0
        : personality.bluffCatchBias * (0.65 + dev * 1.1) +
          (isRiver ? exploit.riverCallBonus : -exploit.callRequiredEquityDelta) +
          riverBluffCatchBlockerDelta +
          psychBluffCatchDelta) + effectiveSquidBluffCatchDelta;
    const clampedBluffCatchShift = Math.max(-0.3, Math.min(0.32, bluffCatchShift));
    const multiwayTrapScale = activeOpponents > 1 ? 0.45 : 1.0;
    const trapStrength =
      facingHeroCallerOrStation
        ? 0
        : Math.max(
            0,
            Math.min(
              0.48,
              ((isPureGto ? 0 : personality.trapBias * (0.7 + dev) + exploit.trapSlowplayBonus) +
                squidPressure.trapBonus) * multiwayTrapScale
            )
          );

    const raiseActions = actions.filter((a) => a.key === 'raise');
    const bestRaiseAction = [...raiseActions].sort((a, b) => b.evChips - a.evChips)[0];
    const smallestRaiseAction = [...raiseActions].sort((a, b) => a.amount - b.amount)[0];
    const largestRaiseAction = [...raiseActions].sort((a, b) => b.amount - a.amount)[0];

    // Check whether hero is allowed to wake up a 0% CFR fold into a bluff-catch call
    const canWakeupBluffCatch = (evGap: number): boolean => {
      if (clampedBluffCatchShift <= 0.04) return false;
      // Never wake up a 0% fold with unpaired high-card air facing >= 50% pot or 2+ barrels
      if (isHighCardAir && (callAmt >= potBeforeBet * 0.45 || priorBarrelsCount >= 1)) return false;
      // Tight high-discipline GTO bots do not make -EV hero calls outside strong maniac reads
      if (personality.gtoDiscipline >= 0.92 && exploit.targetArchetype !== 'maniac_bluffer' && !squidPressure.active) {
        return false;
      }
      // Calling stations & hero callers are noticeably stickier on Flop/Turn with pairs or draws
      const isStickyFlopTurn =
        !isRiver &&
        (personality.name === 'calling_station' || personality.name === 'hero_caller') &&
        (strategy.paired || strategy.strongDraw || drawBonusCfr >= 0.04) &&
        callAmt <= potBeforeBet * 0.85;
      const isAntiManiacPairCatch =
        exploit.targetArchetype === 'maniac_bluffer' &&
        exploit.confidence >= 0.4 &&
        (strategy.paired || strategy.strongDraw) &&
        !isHighCardAir &&
        personality.name !== 'nit';
      const maxEqDeficit = isStickyFlopTurn
        ? 0.12
        : isAntiManiacPairCatch
          ? (strategy.weakPair ? (isRiver ? 0.085 : 0.115) : (isRiver ? 0.115 : 0.14))
          : strategy.weakPair && priorBarrelsCount >= 2
            ? 0.035
            : 0.075;
      if (strategy.equity < potOdds - maxEqDeficit) return false;
      const maxEvLossFrac = isStickyFlopTurn
        ? 0.14
        : isAntiManiacPairCatch
          ? (strategy.weakPair ? (isRiver ? 0.12 : 0.18) : (isRiver ? 0.17 : 0.22))
          : strategy.weakPair && priorBarrelsCount >= 2
            ? 0.045
            : Math.min(0.11, 0.045 + clampedBluffCatchShift * 0.18);
      return evGap <= maxEvLossFrac * potBeforeBet;
    };

    const weights = actions.map(a => {
      if (isPureGto && !squidPressure.active) return a.frequency;
      if (a.key === 'raise') {
        if (value && best - a.evChips <= 0.04 * potBeforeBet) {
          return Math.max(a.frequency, 140 * effectiveValueSizeMult);
        }
        // Trapper personality: boost check-raise frequency with trapped monsters ("诱敌开火后再过牌加注反杀")
        if (
          available.canCall &&
          checkedBeforeBet &&
          strategy.strongMade &&
          personality.trapBias >= 0.2 &&
          best - a.evChips <= 0.08 * potBeforeBet
        ) {
          return Math.max(a.frequency * 1.35, 68);
        }
        // Check-raise counter against C-Bet spammers with strong draws (EV-guarded)
        if (
          available.canCall &&
          checkedBeforeBet &&
          strategy.strongDraw &&
          exploit.floatCheckRaiseBonus > 0.05 &&
          best - a.evChips <= 0.1 * potBeforeBet
        ) {
          return Math.max(a.frequency, 28 * exploit.floatCheckRaiseBonus * 3) * (1 + personality.aggression);
        }
        // Prevent turning decent showdown-value Top Pair / Overpair into a river check-raise bluff vs big bet
        if (
          isRiver &&
          available.canCall &&
          !strategy.strongMade &&
          strategy.paired &&
          !strategy.weakPair &&
          strategy.equity >= 0.24 &&
          strategy.equity < 0.62 &&
          callAmt >= potBeforeBet * 0.7
        ) {
          return 0;
        }
        if (strategy.strongMade || strategy.equity >= 0.7) {
          // Trap / slowplay monster hands when trapping maniacs or trapper personality
          const trapDiscount = available.canCheck && trapStrength > 0.08 ? Math.max(0.35, 1 - trapStrength) : 1;
          // Prefer larger sizing vs calling station / hero caller or for maniac personality
          const isBigSize = a === largestRaiseAction && a.amount >= potBeforeBet * 0.65;
          const sizePref =
            (facingHeroCallerOrStation && isBigSize ? 1.28 : 1) *
            (personality.bluffRate >= 0.22 && isBigSize ? 1.25 : 1);
          // Low-board Flop range balance: mix ~25% check-back with overpairs when PFA to protect checking range
          const lowBoardOverpairDisc =
            isLowBoard && isPfa && available.canCheck && isOverpair ? 0.72 : 1;
          return Math.max(0, a.frequency * effectiveValueSizeMult * sizePref * trapDiscount * lowBoardOverpairDisc * (1 + personality.aggression * 0.5));
        }
        // Guard Turn weak-pair overbets (>= 105% pot): prefer check or small/medium size with underpairs/2nd pair
        if (isTurn && available.canCheck && strategy.paired && !strategy.strongMade && strategy.equity < 0.66 && a.amount >= potBeforeBet * 1.0) {
          return a.frequency * 0.12;
        }
        // Low-board Flop balance: wake up small c-bets (~33% pot) with two overcards so check range isn't 100% overcards
        if (
          isLowBoard &&
          isPfa &&
          available.canCheck &&
          isTwoOvercards &&
          a === smallestRaiseAction &&
          best - a.evChips <= 0.065 * potBeforeBet
        ) {
          const baseFreq = Math.max(a.frequency, 36 * effectiveBluffMult * Math.min(1.4, personalityBluffScale));
          return Math.min(62, baseFreq);
        }
        if (isThinValueSpot && facingHeroCallerOrStation && available.canCheck) {
          // Expand thin value bets against stations & hero-callers (boost only highest-EV raise size)
          const flatBoost =
            a === bestRaiseAction && best - a.evChips <= 0.08 * potBeforeBet
              ? 38 * exploit.confidence
              : 0;
          return Math.max(0, a.frequency * effectiveValueSizeMult, flatBoost);
        }
        if (isBluffCandidate) {
          // Facing a river bet: NEVER bluff-raise with pure non-blocker air, or as nit/station/hero_caller, or vs station/hero_caller
          if (isRiver && available.canCall) {
            if (
              !hasRealRiverBluffBlocker ||
              facingHeroCallerOrStation ||
              personality.bluffRate <= 0.075
            ) {
              return 0;
            }
          }
          // Hard zero pure-air river bluffs against proven calling stations/hero-callers (unified raw read check; maniacs stay slightly reckless rather than 0% or 60% bombing)
          const rawFacingStation =
            rawExploit.targetArchetype === 'calling_station' || rawExploit.targetArchetype === 'hero_caller';
          if (
            (facingHeroCallerOrStation && isRiver && exploit.confidence >= 0.3) ||
            (isRiver && isClassicSafeTrap) ||
            (isRiver && rawFacingStation && rawExploit.confidence >= 0.5 && personality.name !== 'maniac')
          ) {
            return 0;
          }
          // Fix personality inversion: Calling Station & Nit should almost never fire 100%+ pot river air overbets
          const passiveOverbetDamp =
            isRiver &&
            (personality.name === 'calling_station' || personality.name === 'nit') &&
            a.amount >= potBeforeBet * 0.95
              ? 0.05
              : isRiver && personality.name === 'calling_station'
                ? 0.25
                : 1;
          const coherenceDamp = isIncoherentRiverOverbet && a.amount >= potBeforeBet * 1.0 ? 0.12 : 1;
          // Blocker-aware river bluff scaling: penalize missed flush suit (blocks villain's folds!) & boost nut blockers
          const blockerBluffMult = isRiver
            ? (hasRealRiverBluffBlocker ? 1.3 : 0.72) * (missedFlushCardBlocker ? 0.35 : 1)
            : 1;
          // Real-poker bluff storytelling discipline: distinguish genuine draw / busted-draw / blocker bluffs
          // from pure zero-equity, zero-draw, storyless air bombing (never inflate storyless pure air!).
          const hasBluffStory = isRiver
            ? isBustedDrawRiver || hasRealRiverBluffBlocker
            : isTurn
              ? strategy.strongDraw || drawBonusCfr >= 0.04 || isIpFloatTurnSpot || strategy.blockers.bluffScore >= 0.45
              : strategy.strongDraw ||
                drawBonusCfr >= 0.04 ||
                isTwoOvercards ||
                strategy.blockers.bluffScore >= 0.45 ||
                (isPfa && strategy.texture.isDryHighBoard && a.amount <= potBeforeBet * 0.55);
          const storylessAirDamp =
            !hasBluffStory && !strategy.paired && !strategy.strongDraw
              ? bonusPressure.active &&
                available.canCheck &&
                streetRaises === 0 &&
                a.amount <= potBeforeBet * 0.75
                ? 0.58
                : isFlop
                  ? 0.3
                  : 0.22
              : 1;
          const maniacOverbetBoost =
            hasBluffStory &&
            personality.bluffRate >= 0.22 &&
            a === largestRaiseAction &&
            a.amount >= potBeforeBet * 0.9
              ? (rawFacingStation && rawExploit.confidence >= 0.5 ? 0.65 : 1.45)
              : 1;
          let w = Math.max(
            0,
            a.frequency *
              effectiveBluffMult *
              personalityBluffScale *
              blockerBluffMult *
              maniacOverbetBoost *
              storylessAirDamp *
              passiveOverbetDamp *
              coherenceDamp
          );
          if (isRiver && rawFacingStation && rawExploit.confidence >= 0.5 && personality.name === 'maniac') {
            w *= 0.42;
          }
          // Squid Game River crunch-time survival bluff: desperate 0-squid player fights for small/med pots instead of checking and dying
          if (
            available.canCheck &&
            isRiver &&
            !isClassicSafeTrap &&
            squidPressure.regime === 'desperate_zero' &&
            squidPressure.remainingSquids <= 2 &&
            state.pot <= squidPressure.marginalSquidEvChips * 2.2 &&
            a === bestRaiseAction &&
            best - a.evChips <= 0.14 * potBeforeBet
          ) {
            w = Math.max(w, 34);
          }
          // Busted-draw River bluff: pick highest-EV raise <= 1.15x pot (never silently dropped if best is 125%) & keep missedFlush blocker penalty
          const bestBustedBluffRaise = [...raiseActions]
            .filter((x) => x.amount <= potBeforeBet * 1.15)
            .sort((x, y) => y.evChips - x.evChips)[0];
          if (
            !isPureGto &&
            isBustedDrawRiver &&
            available.canCheck &&
            !facingHeroCallerOrStation &&
            !(rawFacingStation && rawExploit.confidence >= 0.5) &&
            !isClassicSafeTrap &&
            a === bestBustedBluffRaise &&
            best - a.evChips <= 0.16 * potBeforeBet &&
            personality.name !== 'nit' &&
            personality.name !== 'calling_station' &&
            personality.name !== 'hero_caller'
          ) {
            const bustWeight =
              personality.name === 'maniac'
                ? 54
                : personality.name === 'lag'
                  ? 44
                  : 32;
            const missedFlushPenalty = missedFlushCardBlocker ? 0.55 : 1.0;
            w = Math.max(
              w,
              bustWeight *
                missedFlushPenalty *
                selfImageBluffScale *
                Math.min(1.4, Math.max(0.5, exploit.riverBluffFreqMult))
            );
          }
          // IP Float -> Turn Stab: choose highest-EV small/medium raise (<= 85% pot) instead of forcing smallest 33% template size
          const bestFloatRaise = [...raiseActions]
            .filter((x) => x.amount <= potBeforeBet * 0.85)
            .sort((x, y) => y.evChips - x.evChips)[0] ?? bestRaiseAction;
          if (
            !isPureGto &&
            isIpFloatTurnSpot &&
            available.canCheck &&
            !facingHeroCallerOrStation &&
            a === bestFloatRaise &&
            best - a.evChips <= 0.11 * potBeforeBet &&
            personality.name !== 'nit' &&
            personality.name !== 'calling_station'
          ) {
            const floatW = personality.name === 'maniac' || personality.name === 'lag' ? 52 : 34;
            w = Math.max(w, floatW * selfImageBluffScale);
          }
          // Wake up Nut-Flush / Straight blocker bluffs on River even when trapped in A-high check bucket (e.g. As 5c on 3-flush board)
          if (
            a === bestRaiseAction &&
            w < 12 &&
            available.canCheck &&
            !facingHeroCallerOrStation &&
            !missedFlushCardBlocker &&
            !isClassicSafeTrap &&
            best - a.evChips <= 0.065 * potBeforeBet &&
            ((isRiver && hasRealRiverBluffBlocker && personality.bluffRate >= 0.08) ||
              (!isRiver && (strategy.blockers.bluffScore >= 0.45 || strategy.strongDraw) &&
                (effectiveBluffMult > 1.15 || personality.bluffRate >= 0.14)))
          ) {
            w = Math.max(
              w,
              Math.min(42, 16 + personality.bluffRate * 95 + Math.max(0, effectiveBluffMult - 0.9) * 18)
            );
          }
          return w;
        }
        return Math.max(0, a.frequency * (1 + personality.aggression * (0.6 + dev)));
      }

      if (a.key === 'check') {
        let w = a.frequency;
        if (strategy.strongMade && trapStrength > 0.08) {
          w += trapStrength * 75;
        }
        if (isLowBoard && isPfa && isOverpair) {
          w += 28;
        }
        if (isBluffCandidate && isRiver && ((facingHeroCallerOrStation && exploit.confidence >= 0.3) || isClassicSafeTrap)) {
          w += 90;
        }
        // Prevent CFR 0%-check buckets from forcing Nit / Calling Station / Hero Caller into 100% air bluff-overbets!
        if (isBluffCandidate && isRiver && (personality.bluffRate <= 0.075 || personality.name === 'calling_station')) {
          w += Math.max(45, (0.1 - Math.min(0.075, personality.bluffRate)) * 950);
        }
        if (isIncoherentRiverOverbet) {
          w += 45;
        }
        if (isBluffCandidate && isRiver && missedFlushCardBlocker) {
          w += 42;
        }
        return Math.max(0, w);
      }

      if (a.key === 'call') {
        let w = a.frequency;
        // Against proven 0%-bluff overfolder_nit on river, tighten marginal 1-pair bluff-catchers
        if (
          isRiver &&
          exploit.targetArchetype === 'overfolder_nit' &&
          exploit.confidence >= 0.55 &&
          !strategy.strongMade &&
          strategy.equity < 0.65 &&
          callAmt >= potBeforeBet * 0.65
        ) {
          return Math.max(0, w * Math.max(0.2, 1 - exploit.confidence * 0.68));
        }
        const evGap = best - a.evChips;
        if (clampedBluffCatchShift > 0.04) {
          const isStickyStation =
            !isRiver &&
            (personality.name === 'calling_station' || personality.name === 'hero_caller') &&
            (strategy.paired || strategy.strongDraw || drawBonusCfr >= 0.04) &&
            callAmt <= potBeforeBet * 0.85;
          const isAntiManiacFlopTurn =
            !isRiver &&
            exploit.targetArchetype === 'maniac_bluffer' &&
            exploit.confidence >= 0.45 &&
            (strategy.paired || strategy.strongDraw) &&
            !isHighCardAir &&
            personality.name !== 'nit';
          const boostEqTol = isStickyStation || isAntiManiacFlopTurn ? 0.13 : 0.08;
          const boostEvTol = isAntiManiacFlopTurn ? 0.18 : isStickyStation ? 0.14 : 0.09;
          if (w > 0 && strategy.equity >= potOdds - boostEqTol && evGap <= boostEvTol * potBeforeBet) {
            w = w * (1 + clampedBluffCatchShift * (isStickyStation || isAntiManiacFlopTurn ? 2.5 : 1.9));
          } else if (w === 0 && canWakeupBluffCatch(evGap)) {
            const wakeCap = isAntiManiacFlopTurn ? 62 : isStickyStation ? 56 : 48;
            w = Math.min(wakeCap, clampedBluffCatchShift * (isStickyStation || isAntiManiacFlopTurn ? 160 : 115));
          }
        } else if (clampedBluffCatchShift < -0.04 && strategy.equity < 0.65 && !strategy.strongMade) {
          w = w * Math.max(0.12, 1 + clampedBluffCatchShift * 2.8);
        }
        return Math.max(0, w);
      }

      if (a.key === 'fold') {
        let w = a.frequency;
        const callAct = actions.find((x) => x.key === 'call');
        const callEvGap = callAct ? best - callAct.evChips : Infinity;
        if (
          isRiver &&
          exploit.targetArchetype === 'overfolder_nit' &&
          exploit.confidence >= 0.55 &&
          !strategy.strongMade &&
          strategy.equity < 0.65 &&
          callAmt >= potBeforeBet * 0.65
        ) {
          return Math.max(w, w * (1 + exploit.confidence * 0.9) + 32 * exploit.confidence);
        }
        if (clampedBluffCatchShift > 0.04 && canWakeupBluffCatch(callEvGap)) {
          w = w * Math.max(0.22, 1 - clampedBluffCatchShift * 1.65);
        } else if (clampedBluffCatchShift < -0.04 && strategy.equity < 0.65 && !strategy.strongMade) {
          w = w > 0 ? w * (1 - clampedBluffCatchShift * 2.2) : Math.abs(clampedBluffCatchShift) * 120;
        }
        return Math.max(0, w);
      }

      return a.frequency;
    });

    const totalWeight = weights.reduce((s, w) => s + w, 0);
    // CRITICAL B1 FIX: If guardrails zeroed all risky actions (e.g. banned river bluff-raise), NEVER resurrect them via raw CFR fallback!
    if (totalWeight <= 1e-6) {
      return { type: available.canCheck ? 'check' : 'fold' };
    }
    let roll = r * totalWeight;
    let chosen = actions[actions.length - 1];
    for (let i = 0; i < actions.length; i++) {
      if (weights[i] > 0) chosen = actions[i];
      roll -= weights[i];
      if (roll < 0) {
        chosen = actions[i];
        break;
      }
    }
    if (chosen.key !== 'raise') return { type: chosen.key };
    const rawTarget = bot.currentBet + chosen.amount;
    if (!isPureGto && personality.name !== 'gto_pro' && rawTarget < available.maxRaiseTo) {
      // Break strict 4-size "barcode" betting grid for human personalities with hand-independent sizing jitter + maniac stretch
      const maniacStretch =
        personality.name === 'maniac' && chosen.amount >= potBeforeBet * 0.9 ? 1.12 : 1.0;
      const jitteredAmount = Math.round(chosen.amount * maniacStretch * (1 + sizingNoise * 0.085));
      return { type: 'raise', amount: snapBet(bot.currentBet + jitteredAmount, true) };
    }
    const clampedTarget = Math.min(available.maxRaiseTo, Math.max(available.minRaiseTo, rawTarget));
    const addedChips = clampedTarget - bot.currentBet;
    const remBehind = bot.chips - addedChips;
    const resPot = Math.max(1, state.pot + addedChips + Math.max(0, clampedTarget - state.currentBet));
    const finalTarget =
      clampedTarget < available.maxRaiseTo && (addedChips >= bot.chips * 0.68 || remBehind <= resPot * 0.2)
        ? available.maxRaiseTo
        : clampedTarget;
    return { type: 'raise', amount: finalTarget };
  }
  const { mix, texture, blockers, equity: effectiveEquity } = strategy;
  if (isPureGto && !squidPressure.active) {
    if (available.canRaise && r * 100 < mix.raise) {
      return { type: 'raise', amount: pickPotSizedBet(strategy.betPct / 100) };
    }
    if (available.canCheck) return { type: 'check' };
    return { type: available.canCall && r * 100 < mix.raise + mix.call ? 'call' : 'fold' };
  }
  const drawBonus = estimateDrawBonus(bot.holeCards, board);
  const streetsLeft = state.phase === 'flop' ? 3 : state.phase === 'turn' ? 2 : 1;
  const spr = effectiveStack / Math.max(1, state.pot);
  const geoFrac = computeGeometricBetFraction(state.pot, effectiveStack, streetsLeft);
  const { rangeAdv, nutAdv } = computeBoardRangeAdvantage({
    board,
    isPfa,
    inPosition,
    texture,
  });

  if (available.canCheck) {
    if (!available.canRaise) return { type: 'check' };
    if (isDonkSpot) {
      return r < mix.raise / 100 ? { type: 'raise', amount: pickPotSizedBet(0.33) } : { type: 'check' };
    }

    const rangeCbetSpot =
      state.phase === 'flop' &&
      isPfa &&
      activeOpponents === 1 &&
      (texture.isDryHighBoard || rangeAdv >= 0.09) &&
      streetRaises === 0;

    if (rangeCbetSpot && !strategy.weakPair) {
      const advBoost = Math.max(-0.08, Math.min(0.14, rangeAdv * 0.65));
      const rangeBetFreq =
        effectiveEquity >= 0.58
          ? Math.min(0.96, 0.88 + advBoost + (exploit.targetArchetype === 'calling_station' ? 0.06 : 0))
          : drawBonus >= 0.06
            ? Math.min(0.92, (0.76 + advBoost + personality.aggression * 0.4) * Math.min(1.35, effectiveBluffMult))
            : Math.min(0.92, (0.56 + advBoost + personality.aggression) * effectiveBluffMult);
      if (r < rangeBetFreq) {
        const cbetSize =
          effectiveEquity >= 0.65
            ? Math.min(0.75, (nutAdv >= 0.12 ? 0.45 : 0.33) * effectiveValueSizeMult)
            : 0.33;
        return { type: 'raise', amount: pickPotSizedBet(cbetSize) };
      }
      return { type: 'check' };
    }

    // Turn Scare-Card Double Barrel: PFA leverages overcard/flush scare cards with blockers or equity
    if (
      state.phase === 'turn' &&
      isPfa &&
      streetRaises === 0 &&
      activeOpponents === 1 &&
      !flopCheckedThrough(state) &&
      isTurnScareCard(board, texture)
    ) {
      if (!strategy.weakPair && effectiveEquity >= 0.62 + effectiveValueThresholdDelta) {
        const barrelMult = Math.min(1.25, Math.max(0.62, geoFrac) * effectiveValueSizeMult);
        return { type: 'raise', amount: pickPotSizedBet(barrelMult) };
      }
      if (
        (drawBonus >= 0.08 || blockers.bluffScore >= 0.5) &&
        exploit.targetArchetype !== 'calling_station' &&
        r < Math.min(0.84, (0.42 + Math.max(0, nutAdv)) * effectiveBluffMult)
      ) {
        return { type: 'raise', amount: pickPotSizedBet(0.68) };
      }
    }

    // Turn Probe / Delayed C-Bet when flop checked through OR IP Float -> Turn Stab after calling flop IP
    if (
      state.phase === 'turn' &&
      streetRaises === 0 &&
      (flopCheckedThrough(state) || isIpFloatTurnSpot) &&
      activeOpponents === 1
    ) {
      const probeThreshold = 0.56 + effectiveValueThresholdDelta;
      if (!strategy.weakPair && effectiveEquity >= probeThreshold) {
        return { type: 'raise', amount: pickPotSizedBet(Math.min(0.9, 0.58 * effectiveValueSizeMult)) };
      }
      const floatPersMult =
        isIpFloatTurnSpot && !isPureGto
          ? personality.name === 'maniac'
            ? 1.55
            : personality.name === 'lag'
              ? 1.38
              : personality.name === 'nit' || personality.name === 'calling_station'
                ? 0.42
                : 1.15
          : 1.0;
      const allowFloatAir =
        isIpFloatTurnSpot &&
        !isPureGto &&
        exploit.targetArchetype !== 'calling_station' &&
        exploit.targetArchetype !== 'hero_caller' &&
        !strategy.paired &&
        (drawBonus >= 0.04 || blockers.bluffScore >= 0.25 || personality.bluffRate >= 0.12);
      if (
        (drawBonus >= 0.08 || blockers.bluffScore >= 0.45 || allowFloatAir) &&
        r < Math.min(0.84, (isIpFloatTurnSpot ? 0.44 : 0.34) * floatPersMult * effectiveBluffMult)
      ) {
        return { type: 'raise', amount: pickPotSizedBet(isIpFloatTurnSpot ? 0.55 : 0.6) };
      }
    }

    const valueBet = strategy.strongMade || (!strategy.weakPair && !strategy.strongDraw && effectiveEquity >= 0.67 + effectiveValueThresholdDelta);
    const avoidTrapping =
      exploit.targetArchetype === 'calling_station' || exploit.targetArchetype === 'hero_caller';
    const multiwayHeurTrapScale = activeOpponents > 1 ? 0.45 : 1.0;
    const trap = !avoidTrapping && valueBet
      ? Math.max(
          0,
          Math.min(
            0.45,
            ((inPosition ? personality.trapBias * 0.5 : personality.trapBias) +
              exploit.trapSlowplayBonus +
              squidPressure.trapBonus) * multiwayHeurTrapScale
          )
        )
      : 0;
    const scale = valueBet ? 1 - effectiveValueThresholdDelta : effectiveBluffMult;
    const isStorylessHeurAir =
      !valueBet &&
      !strategy.paired &&
      !strategy.strongDraw &&
      drawBonus < 0.04 &&
      !isBustedDrawRiver &&
      blockers.bluffScore < 0.42 &&
      !(isFlop && isPfa && texture.isDryHighBoard);
    let chance =
      Math.min(0.98, mix.raise / 100 * (1 + personality.aggression) * scale - trap) *
      (isStorylessHeurAir ? 0.3 : 1);
    // Break multiway 0 * 1.85 = 0 Squid Game check-down deadlock with additive stab floor for desperate/sprinting players
    if (
      squidPressure.active &&
      (squidPressure.regime === 'desperate_zero' || squidPressure.regime === 'sprint_tier') &&
      streetRaises === 0 &&
      activeOpponents <= 3 &&
      state.pot <= squidPressure.marginalSquidEvChips * 1.8 &&
      !strategy.weakPair &&
      (strategy.strongDraw || drawBonus >= 0.05 || blockers.bluffScore >= 0.35 || (isRiver && squidPressure.remainingSquids <= 2))
    ) {
      const stabFloor =
        (squidPressure.regime === 'desperate_zero' ? 0.36 : 0.26) *
        (isRiver ? 0.85 : 1.0) *
        (activeOpponents === 1 ? 1.15 : 0.9);
      chance = Math.max(chance, stabFloor);
    }
    // Busted Draw River Bluff in Heuristic / Multiway spots (never against known stations or Classic N-1 safe trap)
    if (
      !isPureGto &&
      isBustedDrawRiver &&
      streetRaises === 0 &&
      exploit.targetArchetype !== 'calling_station' &&
      exploit.targetArchetype !== 'hero_caller' &&
      !isClassicSafeTrap
    ) {
      const baseBustFreq =
        personality.name === 'maniac'
          ? 0.62
          : personality.name === 'lag'
            ? 0.5
            : personality.name === 'gto_pro' || personality.name === 'tag' || personality.name === 'balanced' || personality.name === 'trapper'
              ? 0.36
              : personality.name === 'hero_caller'
                ? 0.22
                : 0.08;
      const multiwayDamp = activeOpponents === 1 ? 1.0 : activeOpponents === 2 ? 0.55 : 0.22;
      chance = Math.max(chance, baseBustFreq * multiwayDamp * selfImageBluffScale * Math.min(1.4, Math.max(0.5, exploit.riverBluffFreqMult)));
    }
    if (
      r >= chance ||
      (strategy.bluff &&
        (exploit.targetArchetype === 'calling_station' ||
          (isRiver && exploit.targetArchetype === 'hero_caller') ||
          (isRiver && isClassicSafeTrap)))
    ) {
      return { type: 'check' };
    }

    const overbet = state.phase === 'river' && effectiveEquity >= 0.9 && nutAdv >= 0.08 && spr >= 1.2;
    const fraction = overbet ? Math.min(1.35, Math.max(1.05, geoFrac))
      : strategy.weakPair ? 0.33 : strategy.betPct / 100;
    return { type: 'raise', amount: pickPotSizedBet(fraction * (valueBet ? effectiveValueSizeMult : 1)) };
  }

  // Sample the same conditional branches as the review. Profile adjustments are
  // limited to viable actions and cannot introduce a raise into a closed pot.
  const raiseCap = streetRaises >= 3 && effectiveEquity < 0.9;
  const isProtectionSpot = playersLeftToActBehind >= 1 && !strategy.strongMade && strategy.paired;
  const isMultiwayDrawIsoSpot = playersLeftToActBehind >= 1 && !strategy.strongMade && strategy.strongDraw;
  const raiseScale = strategy.strongMade
    ? 1
    : isProtectionSpot
      ? (personality.name === 'calling_station' ? 0.32 : personality.name === 'nit' ? 0.68 : 1.0)
      : isMultiwayDrawIsoSpot
        ? (personality.name === 'calling_station' ? 0.35 : personality.name === 'nit' ? 0.65 : 1.0) * Math.min(1.25, effectiveBluffMult)
        : effectiveBluffMult;
  const extra = checkedBeforeBet && strategy.strongDraw ? exploit.floatCheckRaiseBonus : 0;
  const raiseChance = !available.canRaise || raiseCap || !mix.raise ? 0
    : Math.min(0.98, mix.raise / 100 * raiseScale * (1 + personality.aggression) + extra);
  if (r < raiseChance) {
    if (effectiveEquity >= 0.9 && spr <= 1.8) return { type: 'raise', amount: available.maxRaiseTo };
    const facingRatio = callAmt / Math.max(1, potBeforeBet);
    const baseRaiseFrac =
      isProtectionSpot && facingRatio <= 0.39
        ? 0.62
        : isProtectionSpot && texture.wetness >= 0.35
          ? 0.74
          : texture.wetness >= 0.45
            ? 0.72
            : 0.58;
    return { type: 'raise', amount: pickPotSizedBet(baseRaiseFrac * effectiveValueSizeMult) };
  }
  const adjustment = Math.max(
    -0.24,
    Math.min(
      0.24,
      personality.looseness * 0.45 +
        personality.bluffCatchBias * 0.7 +
        (isRiver ? exploit.riverCallBonus : -exploit.callRequiredEquityDelta) +
        riverBluffCatchBlockerDelta +
        psychBluffCatchDelta +
        effectiveSquidBluffCatchDelta
    )
  );
  const continueChance = (mix.raise + mix.call) / 100;
  if (strategy.guarantee) return { type: 'call' };
  const isHeurHighCardAir = !strategy.paired && !strategy.strongMade && !strategy.strongDraw;
  const heurPotOdds = callAmt / Math.max(1, contestablePot + callAmt);
  const isHeurAntiManiacPair =
    !isPureGto &&
    exploit.targetArchetype === 'maniac_bluffer' &&
    exploit.confidence >= 0.4 &&
    (strategy.paired || strategy.strongDraw) &&
    !isHeurHighCardAir &&
    personality.name !== 'nit';
  const heurEqTolerance = isHeurAntiManiacPair ? (isRiver ? 0.09 : 0.12) : 0.055;
  const heurWakeupCap = isHeurAntiManiacPair ? (isRiver ? 0.44 : 0.64) : 0.25;
  const adjusted =
    continueChance === 0 &&
    !isHeurHighCardAir &&
    adjustment > (isHeurAntiManiacPair ? 0.05 : 0.1) &&
    effectiveEquity >= heurPotOdds - heurEqTolerance
      ? Math.min(heurWakeupCap, isHeurAntiManiacPair ? adjustment * (isRiver ? 1.5 : 2.15) : adjustment)
      : continueChance === 1 && adjustment < -0.1 && !strategy.strongMade && effectiveEquity < 0.62
        ? Math.max(0.2, 1 + adjustment)
        : continueChance === 0 || continueChance === 1
          ? continueChance
          : Math.max(0, Math.min(1, continueChance + adjustment));
  return available.canCall && r < adjusted ? { type: 'call' } : { type: 'fold' };
}
