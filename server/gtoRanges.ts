/**
 * GTO Texas Hold'em Strategy Tables, Board Texture Analyzer, Blocker Evaluator,
 * and Zero-Allocation 7-Card Monte Carlo Equity Simulator.
 *
 * Inspired by high-star open-source GTO frameworks on GitHub:
 * - bupticybee/TexasSolver & b-inary/desktop-postflop (MDF, polarized/range c-betting, blockers, geometric sizing)
 * - Tyloo/poker-range-analyzer & sol5000/gto (6-max 100BB 169-hand preflop RFI / 3-bet / 4-bet matrices)
 * - noambrown/poker_solver & Pluribus-style mixed-strategy sampling + fast rollouts
 */

import type { Card, OpponentLine, Suit } from '../src/shared/types';
import {
  getGtoPreflopMix,
  getGtoPreflopMixForKey,
  getPostflopReachPctForKey,
  normalizeToGtoPosition,
  toCanonicalHandKey,
  type GtoPosition,
  type PreflopActionMix,
} from '../src/shared/gtoPreflopRanges';

export {
  getGtoPreflopMix,
  getGtoPreflopMixForKey,
  getPostflopReachPctForKey,
  normalizeToGtoPosition,
  toCanonicalHandKey,
  type GtoPosition,
  type PreflopActionMix,
};

export interface BoardTexture {
  highRank: number;
  isPaired: boolean;
  isDoublePaired: boolean;
  hasBoardTrips: boolean;
  isMonotone: boolean;
  isTwoTone: boolean;
  isRainbow: boolean;
  flushSuit: Suit | null;
  maxSuitCount: number;
  connectedness: number; // 0 (dry/disconnected) .. 1 (very connected/wet)
  wetness: number;       // 0 (dry) .. 1 (ultra wet)
  isDryHighBoard: boolean;
}

export interface BlockerProfile {
  hasNutFlushBlocker: boolean;
  hasSecondNutFlushBlocker: boolean;
  hasStraightBlocker: boolean;
  hasTopCardBlocker: boolean;
  bluffScore: number; // [0..1] how suitable this hand is as a GTO bluff candidate
}

const SUIT_INDEX: Record<Suit, number> = {
  spades: 0,
  hearts: 1,
  diamonds: 2,
  clubs: 3,
};

// ============================================================================
// GTO Mathematical Helpers: MDF, Optimal Bluff Ratio, Geometric Bet Sizing
// ============================================================================

/**
 * Minimum Defense Frequency (MDF) = Pot / (Pot + BetToCall).
 * Defending below MDF makes opponent's pure bluffs automatically +EV.
 */
export function computeMdf(potBeforeBet: number, betAmount: number): number {
  if (betAmount <= 0) return 1;
  const safePot = Math.max(1, potBeforeBet);
  return safePot / (safePot + betAmount);
}

/**
 * GTO River Polarized Bluff-to-Total-Betting Ratio: alpha = Bet / (Pot + 2 * Bet).
 * Ensures villain's bluff-catchers are indifferent between calling and folding.
 */
export function computeOptimalBluffRatio(betAmount: number, potBeforeBet: number): number {
  if (betAmount <= 0) return 0;
  const safePot = Math.max(1, potBeforeBet);
  return betAmount / (safePot + 2 * betAmount);
}

/**
 * GTO Geometric Bet Sizing fraction across remaining streets so effective stack
 * goes in evenly by the river: ((Pot + 2*Stack)/Pot)^(1/streets) - 1) / 2.
 */
export function computeGeometricBetFraction(
  pot: number,
  effectiveStack: number,
  streetsRemaining: number
): number {
  const safePot = Math.max(1, pot);
  const safeStack = Math.max(0, effectiveStack);
  const streets = Math.max(1, Math.min(3, Math.floor(streetsRemaining)));
  if (safeStack <= 0) return 0;
  const growth = Math.pow((safePot + 2 * safeStack) / safePot, 1 / streets);
  const fraction = (growth - 1) / 2;
  return Math.max(0.25, Math.min(2.0, fraction));
}

// ============================================================================
// Board Texture & Blocker Analyzer
// ============================================================================

export function analyzeBoardTexture(board: Card[]): BoardTexture {
  if (board.length === 0) {
    return {
      highRank: 2,
      isPaired: false,
      isDoublePaired: false,
      hasBoardTrips: false,
      isMonotone: false,
      isTwoTone: false,
      isRainbow: true,
      flushSuit: null,
      maxSuitCount: 0,
      connectedness: 0,
      wetness: 0,
      isDryHighBoard: false,
    };
  }

  const ranks = board.map((c) => Number(c.rank));
  const highRank = Math.max(...ranks);

  const rankCounts = new Map<number, number>();
  const suitCounts = new Map<Suit, number>();
  for (const c of board) {
    const r = Number(c.rank);
    rankCounts.set(r, (rankCounts.get(r) ?? 0) + 1);
    suitCounts.set(c.suit, (suitCounts.get(c.suit) ?? 0) + 1);
  }

  let pairCount = 0;
  let hasBoardTrips = false;
  for (const cnt of rankCounts.values()) {
    if (cnt >= 3) hasBoardTrips = true;
    if (cnt >= 2) pairCount++;
  }
  const isPaired = pairCount >= 1;
  const isDoublePaired = pairCount >= 2;

  let maxSuitCount = 0;
  let flushSuit: Suit | null = null;
  for (const [suit, cnt] of suitCounts.entries()) {
    if (cnt > maxSuitCount) {
      maxSuitCount = cnt;
      flushSuit = suit;
    }
  }
  const isMonotone = maxSuitCount >= 3;
  const isTwoTone = maxSuitCount === 2;
  const isRainbow = maxSuitCount <= 1;

  // Connectedness: count pairs of distinct board ranks within distance <= 3
  const uniqRanks = Array.from(new Set(ranks)).sort((a, b) => a - b);
  let closePairs = 0;
  let totalPairs = 0;
  for (let i = 0; i < uniqRanks.length; i++) {
    for (let j = i + 1; j < uniqRanks.length; j++) {
      totalPairs++;
      const diff = uniqRanks[j] - uniqRanks[i];
      if (diff <= 2) closePairs += 1;
      else if (diff === 3) closePairs += 0.5;
    }
  }
  // Account for A-low wheel connectivity
  if (uniqRanks.includes(14) && uniqRanks.some((r) => r <= 5)) {
    closePairs += 0.6;
  }
  const connectedness = totalPairs > 0 ? Math.min(1, closePairs / Math.max(2, totalPairs)) : 0;

  const flushWetness = maxSuitCount >= 4 ? 0.55 : isMonotone ? 0.42 : isTwoTone ? 0.2 : 0;
  const straightWetness = connectedness * 0.48;
  const pairDryness = isPaired ? -0.14 : 0;
  const wetness = Math.max(0, Math.min(1, flushWetness + straightWetness + pairDryness));
  const isDryHighBoard = highRank >= 13 && wetness <= 0.32 && !isMonotone;

  return {
    highRank,
    isPaired,
    isDoublePaired,
    hasBoardTrips,
    isMonotone,
    isTwoTone,
    isRainbow,
    flushSuit: maxSuitCount >= 3 ? flushSuit : null,
    maxSuitCount,
    connectedness,
    wetness,
    isDryHighBoard,
  };
}

/**
 * Evaluates GTO blocker relevance for bluffing / hero-calling spots.
 */
export function evaluateBlockers(
  holeCards: Card[],
  board: Card[],
  texture: BoardTexture
): BlockerProfile {
  let hasNutFlushBlocker = false;
  let hasSecondNutFlushBlocker = false;
  let hasStraightBlocker = false;

  if (texture.flushSuit) {
    const onBoard = new Set(board.filter(c => c.suit === texture.flushSuit).map(c => Number(c.rank)));
    const missing = Array.from({ length: 13 }, (_, i) => 14 - i).filter(rank => !onBoard.has(rank));
    hasNutFlushBlocker = holeCards.some(h => h.suit === texture.flushSuit && h.rank === missing[0]);
    hasSecondNutFlushBlocker = holeCards.some(h => h.suit === texture.flushSuit && h.rank === missing[1]);
  }
  const hasTopCardBlocker = holeCards.some(h => h.rank === texture.highRank || h.rank === 14);
  // Only missing ranks of a straight an opponent could actually make count.
  const ranks = new Set<number>(board.map(c => c.rank));
  for (let high = 14; high >= 5; high--) {
    const missing = Array.from({ length: 5 }, (_, i) => high - i === 1 ? 14 : high - i)
      .filter(r => !ranks.has(r));
    if (missing.length > 2) continue;
    hasStraightBlocker = missing.some(r => holeCards.some(h => h.rank === r));
    break;
  }

  let bluffScore = 0.1;
  if (hasNutFlushBlocker) bluffScore += 0.55;
  else if (hasSecondNutFlushBlocker) bluffScore += 0.25;
  if (hasStraightBlocker) bluffScore += 0.22;
  if (hasTopCardBlocker) bluffScore += 0.15;

  return {
    hasNutFlushBlocker,
    hasSecondNutFlushBlocker,
    hasStraightBlocker,
    hasTopCardBlocker,
    bluffScore: Math.min(1, bluffScore),
  };
}

// ============================================================================
// Ultra-Fast Zero-Allocation 7-Card Integer Evaluator + Monte Carlo Equity
// ============================================================================

const WHEEL_MASK = (1 << 12) | (1 << 3) | (1 << 2) | (1 << 1) | 1; // A-5-4-3-2

function highestStraightBit(mask: number): number {
  // Returns high rank index 4..12 (representing 6..A) or 3 (representing 5-high wheel), or -1
  for (let top = 12; top >= 4; top--) {
    const pattern = 0x1f << (top - 4);
    if ((mask & pattern) === pattern) {
      return top;
    }
  }
  if ((mask & WHEEL_MASK) === WHEEL_MASK) {
    return 3; // 5-high wheel (rank 5 -> index 3)
  }
  return -1;
}

function topKFromMask(mask: number, k: number): number {
  let packed = 0;
  let picked = 0;
  for (let r = 12; r >= 0 && picked < k; r--) {
    if (mask & (1 << r)) {
      packed = (packed << 4) | (r + 2);
      picked++;
    }
  }
  while (picked < k) {
    packed = packed << 4;
    picked++;
  }
  return packed;
}

/**
 * Encodes a Card into integer 0..51: suit * 13 + (rank - 2).
 */
export function encodeCardInt(card: Card): number {
  return SUIT_INDEX[card.suit] * 13 + (Number(card.rank) - 2);
}

// 13-bit rank masks, built once. 32 KiB for kickers, 8 KiB for straights.
const topFive = new Uint32Array(8192);
const runs = new Int8Array(8192);
for (let i = 0; i < 8192; i++) {
  topFive[i] = topKFromMask(i, 5);
  runs[i] = highestStraightBit(i);
}
const suits = new Int32Array(4);
const high = (bits: number) => 31 - Math.clz32(bits);

// Each suit is a bit set. Intersections recover pairs, trips and quads
// without rebuilding rank histograms for each 5-, 6- or 7-card evaluation.
export function evaluateCardsFast(cardInts: Int32Array | number[], count: number): number {
  suits[0] = suits[1] = suits[2] = suits[3] = 0;
  for (let i = 0; i < count; i++) {
    const id = cardInts[i], s = (id / 13) | 0;
    suits[s] |= 1 << (id - 13 * s);
  }
  const a = suits[0], b = suits[1], c = suits[2], d = suits[3];
  const x = a | b, y = c | d, l = a & b, r = c & d, m = x | y;
  const flush = topFive[a] & 15 ? a : topFive[b] & 15 ? b : topFive[c] & 15 ? c : topFive[d] & 15 ? d : 0;
  if (flush) {
    const sf = runs[flush];
    if (sf >= 0) return ((sf === 12 ? 9 : 8) << 20) | ((sf + 2) << 16);
    return (5 << 20) | topFive[flush];
  }
  if (l & r) {
    const q = high(l & r);
    return (7 << 20) | ((q + 2) << 16) | (topFive[m ^ (1 << q)] >>> 16 << 12);
  }
  const pairs = l | r | (x & y), trips = (l & y) | (r & x);
  const t = high(trips);
  if (trips && (pairs ^ (1 << t))) {
    return (6 << 20) | ((t + 2) << 16) | ((high(pairs ^ (1 << t)) + 2) << 12);
  }
  const st = runs[m];
  if (st >= 0) return (4 << 20) | ((st + 2) << 16);
  if (trips) return (3 << 20) | ((t + 2) << 16) | (topFive[m ^ (1 << t)] >>> 12 << 8);
  if (pairs) {
    const p = high(pairs), rest = pairs ^ (1 << p), other = m ^ (1 << p);
    if (rest) {
      const q = high(rest);
      return (2 << 20) | ((p + 2) << 16) | ((q + 2) << 12) | (topFive[other ^ (1 << q)] >>> 16 << 8);
    }
    return (1 << 20) | ((p + 2) << 16) | (topFive[other] >>> 8 << 4);
  }
  return topFive[m];
}

// The preflop prior is shared by combos of the same 169 hand class.
// After blockers, evaluate each remaining suit-specific pair against the
// public board on each completed street. No player IDs or shown cards enter.
const priorCache = new Map<string, Float64Array>();
function comboIndex(a: number, b: number): number {
  const high = Math.max(a % 13, b % 13);
  const low = Math.min(a % 13, b % 13);
  return Math.floor(a / 13) === Math.floor(b / 13) ? low * 13 + high : high * 13 + low;
}

function preflopWeights(line: OpponentLine): Float64Array {
  const key = [line.position, line.headsUp, line.opener, line.depthBB, ...line.preflop,
    ...(line.facingBB ?? [])].join('/');
  const cached = priorCache.get(key);
  if (cached) return cached;
  const weights = new Float64Array(169).fill(1);
  const ranks = '23456789TJQKA';
  for (let index = 0; index < weights.length; index++) {
    const a = Math.floor(index / 13), b = index % 13;
    const handKey = ranks[Math.max(a, b)] + ranks[Math.min(a, b)] + (a === b ? '' : a < b ? 's' : 'o');
    for (let i = 0; i < line.preflop.length; i++) {
      const action = line.preflop[i];
      const facingRaises = action === 'open' ? 0 : action === 'threeBet' || action === 'flat' ? 1
        : action === 'call4' ? 3 : 2;
      const mix = getGtoPreflopMixForKey({
        handKey, position: line.position, openerPosition: line.opener, isHeadsUp: !!line.headsUp, canCheck: false,
        effectiveStackBB: line.depthBB || 100, facingRaises,
        facingBetBB: line.facingBB?.[i] ?? [1, 2.5, 9, 22][facingRaises],
        coldFacingThreeBet: facingRaises === 2 && i === 0,
      });
      const frequency = action === 'flat' || action === 'call3' || action === 'call4' ? mix.call : mix.raise;
      // Allow off-chart play without hallucinating huge trash air ranges in narrow 3-bet / 4-bet pots.
      const early = line.opener === 'UTG' || line.opener === 'HJ';
      const marginal = a !== b && (Math.max(a, b) < 11 || Math.min(a, b) < 8);
      const adjust = early && marginal && facingRaises > 0 ? 0.72 : 1;
      const offChartFloor = facingRaises >= 2 ? 0.025 : facingRaises === 1 ? 0.05 : 0.12;
      weights[index] *= (offChartFloor + (1 - offChartFloor) * frequency) * adjust;
    }
  }
  if (priorCache.size >= 128) priorCache.delete(priorCache.keys().next().value!);
  priorCache.set(key, weights);
  return weights;
}

function lineWeight(line: OpponentLine, board: Card[]) {
  const prior = preflopWeights(line);
  const cards = new Int32Array(6);
  cards.set(board.slice(0, 4).map(encodeCardInt), 2);
  // Use just the exposed prefix for historical decisions. A missed flush
  // on the river was still a live draw when the player called on the flop.
  const update = (street: 'flop' | 'turn', count: number) => {
    const action = line[street];
    const category = evaluateCardsFast(cards, count + 2) >> 20;
    const size = (street === 'flop' ? line.flopSize : line.turnSize) ?? 0.5;
    const raised = street === 'flop' ? line.flopRaised : line.turnRaised;
    const checkRaised = street === 'flop' ? line.flopCheckRaised : line.turnCheckRaised;
    const checkedFirst = street === 'flop' ? line.flopCheckedFirst : line.turnCheckedFirst;
    let draw = false;
    for (let h = 0; h < 2 && category < 4; h++) {
      const suit = Math.floor(cards[h] / 13);
      let suited = 0;
      for (let j = 0; j < count + 2; j++) if (Math.floor(cards[j] / 13) === suit) suited++;
      if (suited === 4) draw = true;
    }
    const strong = category >= 2;
    const pressure = Math.min(1.75, size + (raised ? 0.65 : 0) + (checkRaised ? 0.35 : 0));
    if (action === 'check') return strong ? 0.8 : 1;
    if (checkRaised) {
      // Polarized check-raise range: heavy on sets/two-pair/straights + semi-bluff draws, light on medium one-pair
      return strong ? 1.8 + pressure : draw ? 1.55 : category === 1 ? 0.7 : 0.68 - pressure * 0.18;
    }
    if (action === 'bet') return strong ? 1.4 + pressure
      : draw ? 1.2 : category === 1 ? 1.25 - pressure * 0.2 : 0.85 - pressure * 0.34;
    // Check-call slightly caps top-end value compared to leading/raising
    if (checkedFirst && action === 'call') {
      return strong ? 0.95 + pressure * 0.2 : draw ? 1.38 : category === 1
        ? 1.45 - pressure * 0.32 : 0.65 - pressure * 0.28;
    }
    return strong ? 1.1 + pressure * 0.3 : draw ? 1.35 : category === 1
      ? 1.4 - pressure * 0.35 : 0.72 - pressure * 0.3;
  };
  return (c1: number, c2: number) => {
    cards[0] = c1;
    cards[1] = c2;
    let weight = prior[comboIndex(c1, c2)];
    if (line.flop && board.length >= 4) weight *= update('flop', 3);
    if (line.turn && board.length >= 5) weight *= update('turn', 4);
    return weight;
  };
}

export type RangeTilt = Partial<Record<'sets' | 'twoPair' | 'strong' | 'topPair' | 'pair' | 'draws' | 'air', number>>;

export function comboWeight(board: Card[], line: OpponentLine | undefined, villainTightness: number, tilt?: RangeTilt) {
  const suitCounts = [0, 0, 0, 0];
  if (tilt) for (const card of board) suitCounts[SUIT_INDEX[card.suit]]++;
  const topRank = Math.max(...board.map(c => Number(c.rank))) - 2;
  // When villain is a proven maniac bluffer (tilt.air > 1.15), soften strict GTO preflop
  // off-chart lock-in so their 3B/4B/overbet range retains realistic junk & off-chart bluffs.
  const maniacLoose =
    tilt && (tilt.air ?? 1) > 1.15 ? Math.min(0.42, ((tilt.air ?? 1) - 1.15) * 0.55) : 0;
  // Approximate the betting range using only cards visible on this street.
  const history = line && lineWeight(line, board);
  return (c1: number, c2: number, cat: number) => {
    let prior = history?.(c1, c2) ?? 1;
    if (maniacLoose > 0) {
      prior = prior * (1 - maniacLoose) + maniacLoose * 0.55;
    }
    const r1 = c1 % 13;
    const r2 = c2 % 13;
    const topPair = r1 === topRank || r2 === topRank || (r1 === r2 && r1 > topRank);
    const suited = Math.floor(c1 / 13) === Math.floor(c2 / 13);
    if (tilt) {
      const flushDraw = cat < 2 && suitCounts.some((n, i) =>
        n + Number(i === Math.floor(c1 / 13)) + Number(i === Math.floor(c2 / 13)) === 4 && n < 4);
      const factor = cat >= 4 ? tilt.strong : cat === 3 ? tilt.sets ?? tilt.strong
        : cat === 2 ? tilt.twoPair ?? tilt.strong : topPair && cat === 1 ? tilt.topPair
        : flushDraw ? tilt.draws : cat === 1 ? tilt.pair : tilt.air;
      prior *= factor ?? 1;
    }
    const t = villainTightness;
    if (cat >= 2) return prior * (1 + 4.4 * t * t);
    if (topPair) return prior * (1 + t * (t >= 0.65 ? 0.85 : 1));
    if (cat === 1) return prior * Math.max(0.18, 1 - t * (t >= 0.65 ? 0.72 : 0.6));
    const airFloor = 0.05 + maniacLoose * 0.45;
    return prior * Math.max(airFloor, 1 - t * (suited || Math.max(r1, r2) >= 11 ? 0.92 : 1.08));
  };
}

/**
 * Enumerate heads-up turns and rivers. Sample flops and multiway boards.
 * Supports optional range bias (stronger villain range when facing aggressive bets).
 */
export function estimatePostflopEquity(params: {
  holeCards: Card[];
  board: Card[];
  opponentCount: number;
  opponentLines?: OpponentLine[];
  tilt?: RangeTilt;
  villainTightness?: number; // 0 = random hand, 0.35 = reasonable defending range, 0.65 = strong value/betting range
  iterations?: number;
  rng?: () => number;
}): number {
  const { holeCards, board } = params;
  if (holeCards.length < 2 || board.length < 3) return 0.5;

  const opponents = Math.max(1, Math.min(5, params.opponentCount));
  const iterations = Math.max(40, Math.min(400, params.iterations ?? 160));
  const villainTightness = Math.max(0, Math.min(0.85, params.villainTightness ?? 0.25));
  const rng = params.rng ?? Math.random;

  const dead = new Uint8Array(52);
  const heroHand = new Int32Array(7);
  const oppHand = new Int32Array(7);

  heroHand[0] = encodeCardInt(holeCards[0]);
  heroHand[1] = encodeCardInt(holeCards[1]);
  dead[heroHand[0]] = 1;
  dead[heroHand[1]] = 1;

  for (let i = 0; i < board.length; i++) {
    const cInt = encodeCardInt(board[i]);
    heroHand[2 + i] = cInt;
    dead[cInt] = 1;
  }

  const remainingDeck = new Int32Array(52 - 2 - board.length);
  let remLen = 0;
  for (let id = 0; id < 52; id++) {
    if (!dead[id]) {
      remainingDeck[remLen++] = id;
    }
  }

  const runoutNeeded = 5 - board.length;
  const neededCards = runoutNeeded + opponents * 2;
  if (remLen < neededCards) return 0.5;

  const histories = params.opponentLines;
  // In multiway pots, only the actual current-street bettor/raiser warrants full bet tightness
  // and primary-villain range tilt; passive checkers / unacted players keep a normal baseline
  // range so bots never hallucinate 3 simultaneous top-15% monsters and fold AA on the flop!
  const hasKnownStreetBettor =
    opponents > 1 && Boolean(histories?.some((h) => h?.currentStreetAction === 'bet'));
  const weights = Array.from({ length: opponents }, (_, o) => {
    if (opponents === 1) {
      return comboWeight(board, histories?.[0], villainTightness, params.tilt);
    }
    const streetAct = histories?.[o]?.currentStreetAction;
    if (streetAct === 'bet') {
      return comboWeight(board, histories?.[o], villainTightness, params.tilt);
    }
    if (streetAct === 'call') {
      return comboWeight(board, histories?.[o], Math.min(villainTightness, 0.38), undefined);
    }
    if (hasKnownStreetBettor) {
      return comboWeight(board, histories?.[o], Math.min(villainTightness, 0.14), undefined);
    }
    return comboWeight(board, histories?.[o], villainTightness, undefined);
  });
  const rangeWeight = weights[0];
  let equitySum = 0;
  let totalWeight = 0;

  // 1,035 possible opponent hands, each with 44 legal rivers. Weight the
  // current six-card hand once, before the river. Cache our 46 final scores.
  if (runoutNeeded === 1 && opponents === 1) {
    const heroScores = new Int32Array(remLen);
    for (let r = 0; r < remLen; r++) {
      heroHand[6] = remainingDeck[r];
      heroScores[r] = evaluateCardsFast(heroHand, 7);
    }
    oppHand.set(heroHand);
    const weights = new Float64Array(remLen * remLen);
    for (let i = 0; i < remLen - 1; i++) {
      oppHand[0] = remainingDeck[i];
      for (let j = i + 1; j < remLen; j++) {
        oppHand[1] = remainingDeck[j];
        const weight = rangeWeight(oppHand[0], oppHand[1], evaluateCardsFast(oppHand, 6) >> 20);
        weights[i * remLen + j] = weight;
        totalWeight += (remLen - 2) * weight;
      }
    }
    // For each unseen triple, villain's final seven cards are identical for
    // all three choices of river. Only our score and the pair weight change.
    const share = (hero: number, villain: number) => hero > villain ? 1 : hero === villain ? 0.5 : 0;
    for (let i = 0; i < remLen - 2; i++) {
      oppHand[0] = remainingDeck[i];
      for (let j = i + 1; j < remLen - 1; j++) {
        oppHand[1] = remainingDeck[j];
        for (let k = j + 1; k < remLen; k++) {
          oppHand[6] = remainingDeck[k];
          const score = evaluateCardsFast(oppHand, 7);
          equitySum += share(heroScores[k], score) * weights[i * remLen + j]
            + share(heroScores[j], score) * weights[i * remLen + k]
            + share(heroScores[i], score) * weights[j * remLen + k];
        }
      }
    }
    return equitySum / totalWeight;
  }

  // With only 45 unseen cards, enumerate all 990 heads-up river combos.
  if (!runoutNeeded && opponents === 1) {
    const heroScore = evaluateCardsFast(heroHand, 7);
    oppHand.set(heroHand);
    for (let i = 0; i < remLen - 1; i++) {
      oppHand[0] = remainingDeck[i];
      for (let j = i + 1; j < remLen; j++) {
        oppHand[1] = remainingDeck[j];
        const score = evaluateCardsFast(oppHand, 7);
        const weight = rangeWeight(oppHand[0], oppHand[1], score >> 20);
        totalWeight += weight;
        if (heroScore >= score) equitySum += heroScore === score ? weight / 2 : weight;
      }
    }
    return equitySum / totalWeight;
  }

  // Multiway weighted importance sampling: draw each opponent's hole cards directly from
  // their range CDF on the current board instead of uniform draws multiplied by tiny weights
  // (prevents effective-sample-size collapse in 3-way 3-Bet/4-Bet pots).
  if (opponents >= 2 && (villainTightness > 0 || histories?.some(Boolean))) {
    const pairCount = (remLen * (remLen - 1)) / 2;
    const pairA = new Int32Array(pairCount);
    const pairB = new Int32Array(pairCount);
    const pairCat = new Int32Array(pairCount);
    const curHand = new Int32Array(2 + board.length);
    for (let b = 0; b < board.length; b++) curHand[2 + b] = heroHand[2 + b];

    let idx = 0;
    for (let i = 0; i < remLen - 1; i++) {
      curHand[0] = remainingDeck[i];
      for (let j = i + 1; j < remLen; j++) {
        curHand[1] = remainingDeck[j];
        pairA[idx] = remainingDeck[i];
        pairB[idx] = remainingDeck[j];
        pairCat[idx] = evaluateCardsFast(curHand, 2 + board.length) >> 20;
        idx++;
      }
    }

    const cdfs: Float64Array[] = [];
    const cdfTotals: number[] = [];
    for (let o = 0; o < opponents; o++) {
      const cdf = new Float64Array(pairCount);
      let acc = 0;
      const wFn = weights[o];
      for (let p = 0; p < pairCount; p++) {
        acc += Math.max(1e-6, wFn(pairA[p], pairB[p], pairCat[p]));
        cdf[p] = acc;
      }
      cdfs.push(cdf);
      cdfTotals.push(acc);
    }

    const pickPairIdx = (o: number): number => {
      const target = rng() * cdfTotals[o];
      const cdf = cdfs[o];
      let lo = 0;
      let hi = pairCount - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (cdf[mid] < target) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };

    const usedMask = new Uint8Array(52);
    const oppCardsA = new Int32Array(opponents);
    const oppCardsB = new Int32Array(opponents);
    const availableRunout = new Int32Array(remLen);

    for (let iter = 0; iter < iterations; iter++) {
      usedMask.fill(0);
      let valid = true;
      for (let o = 0; o < opponents; o++) {
        let picked = false;
        for (let attempt = 0; attempt < 12; attempt++) {
          const pIdx = pickPairIdx(o);
          const a = pairA[pIdx];
          const b = pairB[pIdx];
          if (!usedMask[a] && !usedMask[b]) {
            usedMask[a] = 1;
            usedMask[b] = 1;
            oppCardsA[o] = a;
            oppCardsB[o] = b;
            picked = true;
            break;
          }
        }
        if (!picked) {
          valid = false;
          break;
        }
      }
      if (!valid) continue;

      if (runoutNeeded > 0) {
        let availLen = 0;
        for (let k = 0; k < remLen; k++) {
          const cardInt = remainingDeck[k];
          if (!usedMask[cardInt]) availableRunout[availLen++] = cardInt;
        }
        for (let r = 0; r < runoutNeeded; r++) {
          const j = r + Math.floor(rng() * (availLen - r));
          const tmp = availableRunout[r];
          availableRunout[r] = availableRunout[j];
          availableRunout[j] = tmp;
          heroHand[2 + board.length + r] = availableRunout[r];
        }
      }

      const heroScore = evaluateCardsFast(heroHand, 7);
      for (let b = 0; b < 5; b++) oppHand[2 + b] = heroHand[2 + b];

      let bestOppScore = -1;
      let ties = 1;
      for (let o = 0; o < opponents; o++) {
        oppHand[0] = oppCardsA[o];
        oppHand[1] = oppCardsB[o];
        const oScore = evaluateCardsFast(oppHand, 7);
        if (oScore === heroScore) ties++;
        if (oScore > bestOppScore) bestOppScore = oScore;
      }

      totalWeight += 1;
      if (heroScore > bestOppScore) equitySum += 1;
      else if (heroScore === bestOppScore) equitySum += 1 / ties;
    }

    return totalWeight > 0 ? equitySum / totalWeight : 0.5;
  }

  for (let iter = 0; iter < iterations; iter++) {
    // Partial Fisher-Yates shuffle for only the cards needed in this rollout
    for (let k = 0; k < neededCards; k++) {
      const j = k + Math.floor(rng() * (remLen - k));
      const tmp = remainingDeck[k];
      remainingDeck[k] = remainingDeck[j];
      remainingDeck[j] = tmp;
    }

    for (let r = 0; r < runoutNeeded; r++) {
      heroHand[2 + board.length + r] = remainingDeck[r];
    }
    const heroScore = evaluateCardsFast(heroHand, 7);

    // Copy board into oppHand[2..6]
    for (let b = 0; b < 5; b++) {
      oppHand[2 + b] = heroHand[2 + b];
    }

    let bestOppScore = -1;
    let ties = 1;
    let oppQualityWeight = 1;

    for (let o = 0; o < opponents; o++) {
      const c1 = remainingDeck[runoutNeeded + o * 2];
      const c2 = remainingDeck[runoutNeeded + o * 2 + 1];
      oppHand[0] = c1;
      oppHand[1] = c2;
      const oScore = evaluateCardsFast(oppHand, 7);
      if (oScore === heroScore) ties++;
      if (oScore > bestOppScore) {
        bestOppScore = oScore;
      }

      // Weight only what the opponent could hold now, never a future runout.
      if (villainTightness > 0 || histories?.[o]) {
        const cat = (runoutNeeded ? evaluateCardsFast(oppHand, board.length + 2) : oScore) >> 20;
        oppQualityWeight *= weights[o](c1, c2, cat);
      }
    }

    totalWeight += oppQualityWeight;
    if (heroScore > bestOppScore) {
      equitySum += oppQualityWeight;
    } else if (heroScore === bestOppScore) {
      equitySum += oppQualityWeight / ties;
    }
  }

  return totalWeight > 0 ? equitySum / totalWeight : 0.5;
}
