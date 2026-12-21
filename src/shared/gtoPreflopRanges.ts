/**
 * Shared 6-Max 100BB / Heads-Up / Short-Stack Nash 169-Hand Preflop GTO Range Blueprints.
 *
 * Used identically by:
 * - Server Bot AI (server/botAi.ts via server/gtoRanges.ts)
 * - Post-Hand Street Review (server/handReview.ts)
 * - 13x13 GTO Strategy Matrix Workbench (src/shared/gtoWorkbench.ts & server/gtoSolver.ts)
 *
 * Keeping a single source of truth guarantees 100% consistency between in-game AI,
 * preflop street evidence, and the interactive 13x13 GTO matrix.
 */

import type { Card } from './types';

export type GtoPosition = 'UTG' | 'HJ' | 'CO' | 'BTN' | 'SB' | 'BB';

export interface PreflopActionMix {
  raise: number; // open-raise / 3-bet / 4-bet / shove frequency [0..1]
  call: number; // call / defend / complete frequency [0..1]
  fold: number; // fold frequency [0..1]
}

const RANK_CHARS: Record<number, string> = {
  14: 'A',
  13: 'K',
  12: 'Q',
  11: 'J',
  10: 'T',
  9: '9',
  8: '8',
  7: '7',
  6: '6',
  5: '5',
  4: '4',
  3: '3',
  2: '2',
};

/**
 * Maps any full table position label (e.g., UTG+1, MP, LJ, BTN/SB, 庄位) into the
 * closest canonical 6-Max GTO position bucket.
 */
export function normalizeToGtoPosition(rawPos: string): GtoPosition {
  const upper = rawPos.trim().toUpperCase();
  if (upper === 'BTN/SB') return 'SB';
  if (upper === 'UTG' || upper === 'HJ' || upper === 'CO' || upper === 'BTN' || upper === 'SB' || upper === 'BB') {
    return upper;
  }
  if (upper === 'LJ' || upper === 'MP' || upper === 'MP+1') return 'HJ';
  if (upper.startsWith('UTG')) return 'UTG';
  if (upper.includes('BTN') || upper.includes('庄')) return 'BTN';
  if (upper.includes('SB') || upper.includes('小盲')) return 'SB';
  if (upper.includes('BB') || upper.includes('大盲')) return 'BB';
  if (upper.includes('CO') || upper.includes('关煞')) return 'CO';
  if (upper.includes('HJ') || upper.includes('劫位')) return 'HJ';
  return 'UTG';
}

/**
 * Converts 2 hole cards into canonical 169-hand notation: 'AA', 'AKs', 'QJo', etc.
 */
export function toCanonicalHandKey(holeCards: Card[]): string {
  if (holeCards.length < 2) return '72o';
  const r1 = Number(holeCards[0].rank);
  const r2 = Number(holeCards[1].rank);
  const high = Math.max(r1, r2);
  const low = Math.min(r1, r2);
  const cHigh = RANK_CHARS[high] ?? '7';
  const cLow = RANK_CHARS[low] ?? '2';
  if (high === low) return `${cHigh}${cLow}`;
  const suited = holeCards[0].suit === holeCards[1].suit;
  return `${cHigh}${cLow}${suited ? 's' : 'o'}`;
}

/**
 * Parses a compact range string (e.g. "AA-66,AKs-A2s:0.8,KQs-K9s,QJs-QTs,JTs,T9s,AKo-AJo,KQo")
 * into a Map<handKey, frequency>.
 */
export function parseRangeSpec(spec: string): Map<string, number> {
  const rankOrder = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'];
  const idxOf = (ch: string) => rankOrder.indexOf(ch);
  const map = new Map<string, number>();

  const setFreq = (key: string, freq: number) => {
    const clamped = Math.max(0, Math.min(1, freq));
    const prev = map.get(key) ?? 0;
    if (clamped > prev) map.set(key, clamped);
  };

  for (const rawToken of spec.split(',')) {
    const token = rawToken.trim();
    if (!token) continue;
    const [expr, freqStr] = token.split(':');
    const freq = freqStr !== undefined ? Number(freqStr) : 1.0;

    if (expr.includes('-')) {
      const [start, end] = expr.split('-');
      if (start.length === 2 && end.length === 2 && start[0] === start[1] && end[0] === end[1]) {
        const iStart = idxOf(start[0]);
        const iEnd = idxOf(end[0]);
        const lo = Math.min(iStart, iEnd);
        const hi = Math.max(iStart, iEnd);
        for (let i = lo; i <= hi; i++) {
          setFreq(`${rankOrder[i]}${rankOrder[i]}`, freq);
        }
      } else if (start.length === 3 && end.length === 3 && start[2] === end[2]) {
        const suffix = start[2];
        if (start[0] === end[0]) {
          const highCh = start[0];
          const iStart = idxOf(start[1]);
          const iEnd = idxOf(end[1]);
          const lo = Math.min(iStart, iEnd);
          const hi = Math.max(iStart, iEnd);
          for (let i = lo; i <= hi; i++) {
            if (rankOrder[i] !== highCh) {
              setFreq(`${highCh}${rankOrder[i]}${suffix}`, freq);
            }
          }
        } else {
          const gap = idxOf(start[1]) - idxOf(start[0]);
          const iStart = idxOf(start[0]);
          const iEnd = idxOf(end[0]);
          const lo = Math.min(iStart, iEnd);
          const hi = Math.max(iStart, iEnd);
          for (let i = lo; i <= hi; i++) {
            const j = i + gap;
            if (j >= 0 && j < rankOrder.length && j !== i) {
              setFreq(`${rankOrder[i]}${rankOrder[j]}${suffix}`, freq);
            }
          }
        }
      }
    } else if (expr.endsWith('+')) {
      const base = expr.slice(0, -1);
      if (base.length === 2 && base[0] === base[1]) {
        const iBase = idxOf(base[0]);
        for (let i = 0; i <= iBase; i++) {
          setFreq(`${rankOrder[i]}${rankOrder[i]}`, freq);
        }
      } else if (base.length === 3) {
        const highIdx = idxOf(base[0]);
        const lowIdx = idxOf(base[1]);
        const suffix = base[2];
        for (let i = highIdx + 1; i <= lowIdx; i++) {
          setFreq(`${base[0]}${rankOrder[i]}${suffix}`, freq);
        }
      }
    } else {
      setFreq(expr, freq);
    }
  }
  return map;
}

// --- 6-Max 100BB GTO RFI (Raise First In) Charts ---
const RFI_RANGES: Record<GtoPosition, Map<string, number>> = {
  // ~17% UTG opening range
  UTG: parseRangeSpec(
    'AA-66,55:0.55,AKs-A9s,A8s:0.45,A5s-A4s:0.85,A3s:0.45,KQs-KTs,K9s:0.5,QJs-QTs,JTs,J9s:0.45,T9s,98s:0.8,87s:0.55,76s:0.45,AKo-AJo,ATo:0.55,KQo,KJo:0.4'
  ),
  // ~22% HJ opening range
  HJ: parseRangeSpec(
    'AA-55,44:0.5,AKs-A2s,KQs-K9s,K8s:0.45,QJs-Q9s,JTs-J9s,T9s,T8s:0.45,98s,87s,76s,65s:0.65,54s:0.45,AKo-ATo,KQo-KJo,QJo:0.6'
  ),
  // ~29% CO opening range
  CO: parseRangeSpec(
    'AA-22,AKs-A2s,KQs-K6s,K5s:0.65,QJs-Q8s,JTs-J8s,T9s-T8s,98s-97s,87s-86s,76s-75s,65s,54s,AKo-A9o,A8o:0.45,KQo-KTo,QJo-QTo,JTo'
  ),
  // Multiway table BTN. Keep the weakest suited gaps out of the default open.
  BTN: parseRangeSpec(
    'AA-22,AKs-A2s,KQs-K2s,QJs-Q4s,Q3s:0.5,JTs-J6s,T9s-T7s,T6s:0.3,98s-97s,96s:0.35,87s-86s,76s,75s:0.5,65s,54s,AKo-A5o,A4o-A2o:0.6,KQo-K8o,K7o:0.4,QJo-Q9o,JTo-J9o,T9o,98o:0.55'
  ),
  // ~42% SB open / steal range
  SB: parseRangeSpec(
    'AA-22,AKs-A2s,KQs-K2s,QJs-Q5s,JTs-J7s,T9s-T7s,98s-96s,87s-86s,76s-75s,65s,54s,AKo-A7o,A6o-A2o:0.45,KQo-K9o,QJo-Q9o,JTo-J9o,T9o'
  ),
  // BB facing limp (iso-raise range)
  BB: parseRangeSpec(
    'AA-77,AKs-A8s,A5s-A4s,KQs-KTs,QJs-QTs,JTs,T9s,98s:0.6,AKo-ATo,KQo-KJo,QJo:0.6'
  ),
};

// Heads-up BTN/SB ~78% GTO open range
const HU_BTN_RFI = parseRangeSpec(
  'AA-22,AKs-A2s,KQs-K2s,QJs-Q2s,JTs-J3s,T9s-T4s,98s-95s,87s-85s,76s-74s,65s-64s,54s-53s,43s,AKo-A2o,KQo-K5o,QJo-Q7o,JTo-J7o,T9o-T7o,98o-97o,87o,76o,65o:0.6'
);

// --- vs RFI (Facing 1 Open Raise): 3-Bet & Call ranges ---
const VS_RFI_3BET_IP = parseRangeSpec(
  'AA-JJ,TT:0.55,AKs-AJs,ATs:0.45,A5s-A4s:0.75,KQs,KJs:0.55,KTs:0.35,QJs:0.5,JTs:0.4,T9s:0.3,76s:0.35,65s:0.35,AKo-AQo,AJo:0.35,KQo:0.45'
);
// Flat selectively IP (BTN/CO vs opens); BB closes action separately.
const VS_RFI_CALL_IP = parseRangeSpec(
  'JJ:0.2,TT-88:0.35,77-66:0.25,55:0.15,AQs:0.2,AJs:0.25,ATs:0.2,KQs:0.2,KJs:0.18,KTs:0.15,QJs:0.25,QTs:0.18,JTs:0.25,T9s:0.2,98s:0.15,87s:0.12,AQo:0.2,KQo:0.15'
);
const COLD_4BET = parseRangeSpec('AA-KK,QQ:0.9,AKs:0.95,AKo:0.8,JJ:0.3,A5s:0.12');
const DEEP_VS_4BET_5BET = parseRangeSpec('AA-KK,QQ:0.2,AKs:0.3');
const DEEP_VS_4BET_CALL = parseRangeSpec('QQ:0.75,AKs:0.65,AKo:0.5,JJ:0.35,AQs:0.25');
const SPECULATIVE_DEEP_HANDS = parseRangeSpec(
  '66-22,A5s-A2s,T9s,98s,87s,76s,65s,54s,J9s,T8s,97s,86s'
);
const MID_STACK_3BET_BOOST = parseRangeSpec('JJ,TT,99,AQs,AJs,ATs,KQs,AQo,AJo,KQo');
const PREMIUM_CORE = new Set(['AA', 'KK', 'QQ', 'JJ', 'AKs', 'AKo']);

// BB Defense vs Open Raise (wide call + polarized 3-bet because BB closes action with pot odds)
const BB_VS_RFI_3BET = parseRangeSpec(
  'AA-TT,99:0.4,AKs-AJs,ATs:0.45,A5s-A2s:0.55,KQs-KJs,K9s:0.35,K5s-K4s:0.3,QJs:0.55,Q9s:0.3,JTs:0.45,T8s:0.3,76s:0.4,65s:0.45,54s:0.45,AKo-AQo,AJo:0.4,KQo:0.55'
);
const BB_VS_RFI_CALL = parseRangeSpec(
  'TT:0.25,99-22,AJs:0.25,ATs-A2s,KQs:0.25,KJs-K2s,QJs-Q4s,JTs-J6s,T9s-T6s,98s-96s,87s-85s,76s-75s,65s-64s,54s-53s,43s,AQo:0.3,AJo-A7o,A6o-A2o:0.5,KQo-K9o,K8o:0.45,QJo-Q9o,JTo-J9o,T9o,98o:0.6'
);

// Additional BB calls against a wide heads-up button. Fade these as the price rises.
const HU_BB_SMALL_OPEN = parseRangeSpec(
  'A6o-A2o,K8o-K5o,Q8o-Q7o,J8o-J7o,T8o-T7o,98o-97o,87o,76o,65o:0.5,Q3s-Q2s,J5s-J3s,T5s-T4s,95s,84s,74s,63s,52s'
);

// SB vs Open Raise (3-bet or fold heavy, tight cold-call to avoid squeeze)
const SB_VS_RFI_3BET = parseRangeSpec(
  'AA-99,88:0.45,AKs-ATs,A5s-A4s:0.7,KQs-KTs,QJs-QTs,JTs,T9s:0.55,98s:0.45,76s:0.35,AKo-AJo,KQo:0.75'
);
const SB_VS_RFI_CALL = parseRangeSpec(
  '88-77:0.1,T9s:0.08,98s:0.08'
);

// --- vs 3-Bet (Facing 2 Raises): 4-Bet & Call ranges ---
const VS_3BET_4BET = parseRangeSpec(
  'AA-QQ,JJ:0.35,AKs,AQs:0.35,A5s:0.65,A4s:0.5,KQs:0.3,AKo:0.75,AQo:0.25'
);
const VS_3BET_CALL = parseRangeSpec(
  'QQ:0.25,JJ-77,66:0.55,55:0.35,AKs:0.2,AQs-ATs,A5s:0.25,KQs-KJs,KTs:0.55,QJs-QTs,JTs,T9s,98s:0.65,87s:0.5,76s:0.45,AKo:0.25,AQo:0.55,KQo:0.4'
);

// --- vs 4-Bet+ / All-in Jam (stack-tiered for realistic 20BB / 35BB / 60-100BB+ defense) ---
const VS_4BET_JAM = parseRangeSpec('AA-KK,QQ:0.85,JJ:0.35,AKs:0.9,AKo:0.55');
const VS_4BET_CALL = parseRangeSpec('QQ:0.15,JJ:0.55,TT:0.55,99:0.25,AKs:0.1,AQs:0.55,AKo:0.35,KQs:0.25');
const MID_STACK_CALL_SHOVE_25BB = parseRangeSpec(
  'AA-66,55:0.45,AKs-A8s,A5s:0.4,KQs-KJs,KTs:0.45,QJs:0.4,AKo-ATo,KQo:0.75'
);
const MID_STACK_CALL_SHOVE_40BB = parseRangeSpec(
  'AA-77,66:0.35,AKs-ATs,A9s:0.4,KQs,KJs:0.45,AKo-AJo,KQo:0.35'
);
const DEEP_OPEN_SHOVE_CALL_60PLUS = parseRangeSpec(
  'AA-QQ,JJ:0.75,TT:0.3,AKs,AKo:0.75,AQs:0.25'
);

// --- Short-Stack Nash Push Tiers ---
// Position filters marginal hands. Scaling the entire range also folds AA.
const SHORT_OPEN_CORE = parseRangeSpec('AA-77,AKs-ATs,KQs,AKo-AQo');
const NASH_PUSH_15BB = parseRangeSpec(
  'AA-22,AKs-A2s,KQs-K5s,QJs-Q8s,JTs-J8s,T9s-T8s,98s,87s,76s,65s,AKo-A5o,KQo-K9o,QJo-QTo,JTo'
);
const NASH_PUSH_9BB = parseRangeSpec(
  'AA-22,AKs-A2s,KQs-K2s,QJs-Q4s,JTs-J6s,T9s-T7s,98s-97s,87s,76s,65s,54s,AKo-A2o,KQo-K7o,QJo-Q9o,JTo-J9o,T9o'
);
const NASH_CALL_SHOVE_12BB = parseRangeSpec(
  'AA-55,44:0.5,AKs-A7s,A5s:0.6,KQs-KTs,QJs,AKo-A9o,KQo-KJo'
);

/**
 * Looks up GTO preflop mixed-strategy frequencies (raise / call / fold) for any canonical
 * 169-hand key ('AA', 'AKs', '72o', etc.).
 */
interface PreflopSpot {
  coldFacingThreeBet?: boolean;
  potOddsPct?: number;
  activeOpponents?: number;
  canRaise?: boolean;
  facingAllIn?: boolean;
  handKey: string;
  position: GtoPosition;
  openerPosition?: GtoPosition;
  tableSize?: number;
  deadMoneyBB?: number;
  facingRaises: number; // 0 = unopened (RFI), 1 = facing open, 2 = facing 3-bet, 3+ = facing 4-bet/jam
  facingBetBB: number;
  effectiveStackBB: number;
  isHeadsUp: boolean;
  canCheck: boolean;
}

/**
 * Returns the smooth stack-tiered total continuation frequency (jam + call) facing a shove/large bet.
 * Smoothly blends 40BB -> 60BB+ with zero cliffs across 40->41BB or 49->50BB or 59->60BB.
 */
function lookupShoveTierFreq(handKey: string, stackBB: number): number {
  if (stackBB <= 15) {
    return NASH_CALL_SHOVE_12BB.get(handKey) ?? 0;
  }
  if (stackBB <= 25) {
    return MID_STACK_CALL_SHOVE_25BB.get(handKey) ?? 0;
  }
  if (stackBB <= 40) {
    return MID_STACK_CALL_SHOVE_40BB.get(handKey) ?? 0;
  }
  if (stackBB < 60) {
    const t = (stackBB - 40) / 20;
    const f40 = MID_STACK_CALL_SHOVE_40BB.get(handKey) ?? 0;
    const f60 = DEEP_OPEN_SHOVE_CALL_60PLUS.get(handKey) ?? 0;
    return f40 + (f60 - f40) * t;
  }
  return DEEP_OPEN_SHOVE_CALL_60PLUS.get(handKey) ?? 0;
}

export function getGtoPreflopMixForKey(params: PreflopSpot): PreflopActionMix {
  const mix = preflopBlueprint(params);
  if (params.canRaise !== false) return mix;
  if (params.canCheck) return { raise: 0, call: 1, fold: 0 };
  // With one opponent and no betting left, only the outstanding chips are
  // at risk. A nearly covered all-in can cost less than 1/10 of the final pot.
  const oneOpponent = params.activeOpponents === 1 ||
    (params.activeOpponents === undefined && params.isHeadsUp);
  const price = params.potOddsPct;
  if (oneOpponent && price !== undefined && price > 0 && price <= 10) {
    return { raise: 0, call: 1, fold: 0 };
  }
  // Closing action against a jam: no fold equity for the bluff part of a re-raise.
  const value = VS_4BET_JAM.has(params.handKey) || params.handKey === 'AQs';
  let call = Math.min(1, mix.call + (value ? mix.raise : 0));
  if (params.isHeadsUp && params.position === 'BB' && params.facingRaises === 1 &&
      params.facingBetBB <= 3 && price !== undefined && price > 0) {
    // The BB already covers a large part of a 1–3 BB button shove. Blend
    // toward the ordinary BB defense range as the amount left to call drops.
    const defend = Math.min(1, (BB_VS_RFI_CALL.get(params.handKey) ?? 0) +
      (BB_VS_RFI_3BET.get(params.handKey) ?? 0));
    const cheap = Math.max(0, Math.min(1, (25 - price) / 15));
    call = Math.max(call, defend, cheap);
  }
  return { raise: 0, call, fold: 1 - call };
}

function preflopBlueprint(params: PreflopSpot): PreflopActionMix {
  const {
    handKey: key,
    position,
    openerPosition,
    tableSize = 6,
    deadMoneyBB = 0,
    facingRaises,
    facingBetBB,
    effectiveStackBB,
    isHeadsUp,
    canCheck,
  } = params;
  const anteBoost = Math.min(0.14, Math.max(0, deadMoneyBB) * 0.065);
  const isSpeculative = SPECULATIVE_DEEP_HANDS.has(key);
  const isPremium = PREMIUM_CORE.has(key);
  const isMidShortStack = effectiveStackBB > 15 && effectiveStackBB <= 40;
  const isDeepStack = effectiveStackBB >= 140;

  if (facingRaises === 2 && params.coldFacingThreeBet && params.canRaise !== false) {
    const raise = (facingBetBB >= 30 ? (isDeepStack ? DEEP_VS_4BET_5BET : VS_4BET_JAM) : COLD_4BET).get(key) ?? 0;
    return { raise, call: 0, fold: Math.max(0, 1 - raise) };
  }

  // 1. Short-stack Nash push/fold regime (effective stack <= 15 BB)
  if (effectiveStackBB <= 15) {
    if (facingRaises === 0) {
      const shoveRange = effectiveStackBB <= 9 ? NASH_PUSH_9BB : NASH_PUSH_15BB;
      const baseShove = shoveRange.get(key) ?? 0;
      const late = isHeadsUp || position === 'BTN' || position === 'SB';
      const inPositionRange = RFI_RANGES[position].get(key) ?? 0;
      const fringe = effectiveStackBB <= 9 ? 0.35 : 0.08;
      let raise = late || SHORT_OPEN_CORE.has(key) ? baseShove
        : baseShove * (fringe + (1 - fringe) * inPositionRange);
      // Full-ring (7-9 players): tighten early-position short-stack jams smoothly to avoid 15BB->16BB cliff
      if (!isHeadsUp && tableSize >= 7 && (position === 'UTG' || position === 'HJ') && !isPremium) {
        raise *= position === 'UTG' ? (tableSize >= 8 ? 0.65 : 0.78) : 0.85;
      }
      if (anteBoost > 0 && raise > 0 && raise < 1) {
        raise = Math.min(1, raise + anteBoost);
      } else if (anteBoost > 0 && raise === 0 && late && (NASH_PUSH_9BB.get(key) ?? 0) > 0) {
        raise = Math.min(0.45, anteBoost * 2.2);
      }
      const call = canCheck ? 1 - raise : 0;
      return { raise, call, fold: Math.max(0, 1 - raise - call) };
    }
    if (facingBetBB >= effectiveStackBB * 0.55) {
      const callFreq = NASH_CALL_SHOVE_12BB.get(key) ?? 0;
      const loosenForTinyStack = (effectiveStackBB <= 6 ? 0.18 : 0) + anteBoost * 0.7;
      const call = Math.min(1, callFreq > 0 ? callFreq + loosenForTinyStack : loosenForTinyStack * 0.35);
      return { raise: 0, call, fold: Math.max(0, 1 - call) };
    }
  }

  // 2. Unopened pot (RFI)
  if (facingRaises === 0) {
    const rfiMap = isHeadsUp && position === 'SB' ? HU_BTN_RFI : RFI_RANGES[position];
    let raise = rfiMap.get(key) ?? 0;
    // Full-ring (7-9 players): tighten marginal early-position opens
    if (!isHeadsUp && tableSize >= 7 && (position === 'UTG' || position === 'HJ') && !isPremium) {
      const fullRingFactor = position === 'UTG' ? (tableSize >= 8 ? 0.72 : 0.84) : 0.9;
      raise *= fullRingFactor;
    }
    // Deep stack boosts speculative suited connectors / small pairs; mid-short trims them OOP
    if (isDeepStack && isSpeculative && raise > 0) {
      raise = Math.min(1, raise + 0.12);
    } else if (isMidShortStack && isSpeculative && (position === 'UTG' || position === 'HJ')) {
      raise *= 0.72;
    }
    // Ante dead money widens steals from CO / BTN / SB
    if (anteBoost > 0 && (position === 'BTN' || position === 'CO' || position === 'SB')) {
      if (raise > 0 && raise < 1) {
        raise = Math.min(1, raise + anteBoost);
      } else if (raise === 0 && (RFI_RANGES.BTN.get(key) ?? 0) > 0) {
        raise = Math.min(0.35, anteBoost * 1.8);
      }
    }
    if (canCheck) {
      return { raise, call: Math.max(0, 1 - raise), fold: 0 };
    }
    const limpFreq =
      (position === 'SB' || isHeadsUp) && raise === 0 && (key.endsWith('s') || key.startsWith('A'))
        ? 0.25
        : 0;
    const fold = Math.max(0, 1 - raise - limpFreq);
    return { raise, call: limpFreq, fold };
  }

  // 3. Facing Open Raise (1 raise)
  if (facingRaises === 1) {
    const isShoveLikeOpen =
      facingBetBB >= 14 &&
      (params.facingAllIn ||
        params.canRaise === false ||
        facingBetBB >= effectiveStackBB * 0.5 ||
        facingBetBB >= 40 ||
        effectiveStackBB <= 40);
    if (isShoveLikeOpen) {
      const jamEffBB =
        params.facingAllIn || params.canRaise === false
          ? Math.min(effectiveStackBB, facingBetBB)
          : effectiveStackBB;
      const jam = VS_4BET_JAM.get(key) ?? 0;
      const total = Math.max(jam, lookupShoveTierFreq(key, jamEffBB));
      const call = Math.max(0, total - jam);
      return { raise: jam, call, fold: Math.max(0, 1 - total) };
    }
    if (facingBetBB >= 14) {
      const jam = VS_4BET_JAM.get(key) ?? 0;
      const call = Math.min(1 - jam, VS_4BET_CALL.get(key) ?? 0);
      return { raise: jam, call, fold: Math.max(0, 1 - jam - call) };
    }

    const betToStackRatio = facingBetBB / Math.max(1, effectiveStackBB);
    const baseSizeTighten =
      facingBetBB > 4.5 ? Math.max(0.18, 1 - (facingBetBB - 4.5) * 0.085) : 1.0;
    const shortHeavyPenalty =
      facingBetBB >= 6 && betToStackRatio >= 0.22
        ? Math.max(0.12, 1 - (betToStackRatio - 0.18) * 2.2)
        : 1.0;
    const sizeTighten = baseSizeTighten * shortHeavyPenalty;
    const isBB = position === 'BB';
    const isSB = position === 'SB';

    const threeBetMap = isBB ? BB_VS_RFI_3BET : isSB ? SB_VS_RFI_3BET : VS_RFI_3BET_IP;
    const callMap = isBB ? BB_VS_RFI_CALL : isSB ? SB_VS_RFI_CALL : VS_RFI_CALL_IP;

    // Opener-position awareness: defending vs UTG/HJ must be much tighter than vs BTN/SB
    const openerFactor = isHeadsUp || !openerPosition
      ? 1.0
      : openerPosition === 'UTG'
        ? (tableSize >= 7 ? 0.56 : 0.64)
        : openerPosition === 'HJ'
          ? 0.78
          : openerPosition === 'CO'
            ? 0.94
            : 1.08;

    const posTighten = position === 'UTG' || position === 'HJ' ? 0.76 : position === 'CO' ? 0.9 : 1.0;
    const premium = key === 'AA' || key === 'KK' || key === 'QQ' || key === 'AKs' || key === 'AKo';
    const raiseSizeTighten =
      !premium && facingBetBB > 5.0 ? Math.max(0.28, 1 - (facingBetBB - 5.0) * 0.085) : 1.0;

    let rawRaise =
      (threeBetMap.get(key) ?? 0) *
      (premium ? 1.0 : (isBB || isSB ? 1.0 : posTighten) * openerFactor * raiseSizeTighten);

    // Mid-short stack (16-40BB): shift high-card broadways / mid pairs from flatting into 3-betting
    if (isMidShortStack && MID_STACK_3BET_BOOST.has(key)) {
      rawRaise = Math.min(1, rawRaise + 0.16 * openerFactor);
    }

    const extra = isHeadsUp && isBB && params.canRaise !== false && effectiveStackBB > 15
      ? (HU_BB_SMALL_OPEN.get(key) ?? 0) * Math.min(1, Math.max(0, (3.5 - facingBetBB) / 1.5))
      : 0;
    const baseCall = Math.max(extra, callMap.get(key) ?? 0);
    // BB defends wider with antes; mid-short stack cuts speculative flats; deep stack rewards them
    let stackCallFactor = 1.0;
    if (isMidShortStack && isSpeculative) stackCallFactor = 0.65;
    else if (isDeepStack && isSpeculative) stackCallFactor = 1.18;

    const callOpenerFactor = premium ? 1.0 : isBB ? Math.min(1.12, 0.7 + 0.3 * openerFactor) : openerFactor;
    let rawCall = baseCall * sizeTighten * (isBB ? 1.0 : posTighten) * callOpenerFactor * stackCallFactor;
    if (isBB && anteBoost > 0 && rawCall > 0) {
      rawCall = Math.min(1, rawCall + anteBoost * 0.9);
    }

    const raise = Math.min(1, rawRaise);
    const call = Math.min(1 - raise, rawCall);
    return { raise, call, fold: Math.max(0, 1 - raise - call) };
  }

  // 4. Facing 3-Bet (2 raises)
  if (facingRaises === 2) {
    const isShoveLike3Bet =
      facingBetBB >= 30 ||
      (facingBetBB >= 14 && (params.facingAllIn || params.canRaise === false || facingBetBB >= effectiveStackBB * 0.55));
    if (isShoveLike3Bet) {
      const jamEffBB =
        params.facingAllIn || params.canRaise === false
          ? Math.min(effectiveStackBB, facingBetBB)
          : effectiveStackBB;
      const jam = VS_4BET_JAM.get(key) ?? 0;
      const total = Math.max(jam, lookupShoveTierFreq(key, jamEffBB));
      const call = Math.max(0, total - jam);
      return { raise: jam, call, fold: Math.max(0, 1 - total) };
    }
    let raise = VS_3BET_4BET.get(key) ?? 0;
    const ipBonus = position === 'BTN' || position === 'CO' ? 1.08 : 0.92;
    let call = (VS_3BET_CALL.get(key) ?? 0) * ipBonus;
    if (isMidShortStack) {
      // Mid-short stack vs 3-bet: fewer speculative calls, more 4-bet jams with premiums/AK/JJ
      if (key === 'JJ' || key === 'AQo' || key === 'AQs' || key === 'AKo') {
        raise = Math.min(1, raise + 0.22);
      }
      if (isSpeculative) call *= 0.55;
    } else if (isDeepStack && isSpeculative) {
      call = Math.min(1, call * 1.15);
    }
    call = Math.min(1 - raise, call);
    return { raise, call, fold: Math.max(0, 1 - raise - call) };
  }

  // 5. Facing 4-Bet+ or Preflop All-In Jam (stack-depth aware across 16-60BB and 140BB+ deep games)
  if (isDeepStack && facingBetBB < effectiveStackBB * 0.6) {
    const raise = DEEP_VS_4BET_5BET.get(key) ?? 0;
    const call = Math.min(1 - raise, DEEP_VS_4BET_CALL.get(key) ?? 0);
    return { raise, call, fold: Math.max(0, 1 - raise - call) };
  }
  if (effectiveStackBB <= 40 || (facingBetBB >= effectiveStackBB * 0.55 && effectiveStackBB <= 60)) {
    const jamEffBB =
      params.facingAllIn || params.canRaise === false
        ? Math.min(effectiveStackBB, facingBetBB)
        : effectiveStackBB;
    const jam = VS_4BET_JAM.get(key) ?? 0;
    const total = Math.max(jam, lookupShoveTierFreq(key, jamEffBB));
    const call = Math.max(0, total - jam);
    return { raise: jam, call, fold: Math.max(0, 1 - total) };
  }
  const raise = (isDeepStack ? DEEP_VS_4BET_5BET : VS_4BET_JAM).get(key) ?? 0;
  const call = Math.min(1 - raise, (isDeepStack ? DEEP_VS_4BET_CALL : VS_4BET_CALL).get(key) ?? 0);
  return { raise, call, fold: Math.max(0, 1 - raise - call) };
}

/**
 * Looks up GTO preflop mixed-strategy frequencies directly from 2 hole cards.
 */
export function getGtoPreflopMix(
  params: Omit<PreflopSpot, 'handKey'> & { holeCards: Card[] }
): PreflopActionMix {
  return getGtoPreflopMixForKey({ ...params, handKey: toCanonicalHandKey(params.holeCards) });
}

/**
 * Estimates the realistic preflop reach probability (0..100%) that a canonical hand
 * arrived at the flop for the given position (combining RFI and defend ranges).
 */
export function getPostflopReachPctForKey(handKey: string, rawPosition: string): number {
  const pos = normalizeToGtoPosition(rawPosition);
  if (pos === 'BB') {
    const def = (BB_VS_RFI_3BET.get(handKey) ?? 0) + (BB_VS_RFI_CALL.get(handKey) ?? 0);
    const iso = RFI_RANGES.BB.get(handKey) ?? 0;
    return Math.round(Math.max(0, Math.min(1, Math.max(def, iso))) * 100);
  }
  const rfi = RFI_RANGES[pos].get(handKey) ?? 0;
  const def =
    pos === 'SB'
      ? (SB_VS_RFI_3BET.get(handKey) ?? 0) + (SB_VS_RFI_CALL.get(handKey) ?? 0)
      : (VS_RFI_3BET_IP.get(handKey) ?? 0) + (VS_RFI_CALL_IP.get(handKey) ?? 0);
  return Math.round(Math.max(0, Math.min(1, Math.max(rfi, def))) * 100);
}
