import type { StreetPhase } from './types';

export const SLIDER_RESOLUTION = 1000;
const TAIL_CURVE_EXP = 2.2;

export interface BetSizingContext {
  min: number;
  max: number;
  pot: number;
  bigBlind: number;
  callAmount: number;
  myCurrentBet: number;
  isOpeningBet: boolean;
  phase?: StreetPhase;
}

export interface BetPreset {
  id: string;
  label: string;
  amount: number;
  kind: 'standard' | 'overbet' | 'allin';
}

export interface SliderZoneAnchor {
  pos: number; // 0..1000
  amount: number;
  label?: string;
}

interface SliderSegment {
  posStart: number;
  posEnd: number;
  amountStart: number;
  amountEnd: number;
  exp: number;
}

export interface SliderCurveModel {
  segments: SliderSegment[];
  ticks: SliderZoneAnchor[];
}

export function getPotSizingBase(ctx: BetSizingContext): {
  potBase: number;
  baseAfterCall: number;
} {
  const safeBb = Math.max(1, Math.floor(ctx.bigBlind || 20));
  const safePot = Math.max(0, Math.floor(ctx.pot || 0));
  const safeCall = Math.max(0, Math.floor(ctx.callAmount || 0));
  const safeMyBet = Math.max(0, Math.floor(ctx.myCurrentBet || 0));
  const potBase = ctx.isOpeningBet
    ? Math.max(safeBb, safePot)
    : Math.max(safeBb, safePot + safeCall);
  const baseAfterCall = ctx.isOpeningBet ? 0 : safeMyBet + safeCall;
  return { potBase, baseAfterCall };
}

export function calcPotFractionAmount(ctx: BetSizingContext, fraction: number): number {
  const { potBase, baseAfterCall } = getPotSizingBase(ctx);
  const raw = Math.round(baseAfterCall + potBase * fraction);
  return Math.max(ctx.min, Math.min(ctx.max, raw));
}

export function roundPokerSliderAmount(
  raw: number,
  min: number,
  max: number,
  bigBlind: number
): number {
  if (raw <= min) return min;
  if (raw >= max) return max;
  const bb = Math.max(1, Math.floor(bigBlind || 20));
  const ratioBb = raw / bb;
  let unit = bb;
  if (ratioBb < 4) {
    unit = Math.max(1, Math.min(bb, Math.floor(bb / 2) || 1));
  } else if (ratioBb < 25) {
    unit = bb;
  } else if (ratioBb < 100) {
    unit = bb * 2;
  } else if (ratioBb < 300) {
    unit = bb * 5;
  } else if (ratioBb < 1000) {
    unit = bb * 10;
  } else {
    unit = bb * 25;
  }
  const rounded = Math.round(raw / unit) * unit;
  return Math.max(min, Math.min(max, rounded));
}

/**
 * Builds a 3-zone piecewise slider curve anchored to 1x pot and 3x overbet:
 *  - Zone 1 (0% -> 45%): min -> 1x pot (standard bets)
 *  - Zone 2 (45% -> 80%): 1x pot -> 3x pot (overbet / isolation sweet spot!)
 *  - Zone 3 (80% -> 100%): 3x pot -> max (power curve to All-in)
 */
export function buildSliderCurve(ctx: BetSizingContext): SliderCurveModel {
  const { min, max } = ctx;
  if (max <= min) {
    return {
      segments: [{ posStart: 0, posEnd: SLIDER_RESOLUTION, amountStart: min, amountEnd: max, exp: 1 }],
      ticks: [],
    };
  }

  const pot1 = calcPotFractionAmount(ctx, 1);
  const pot3 = calcPotFractionAmount(ctx, 3);
  const hasPot1 = pot1 > min && pot1 < max;
  const hasPot3 = pot3 > (hasPot1 ? pot1 : min) && pot3 < max;

  if (hasPot1 && hasPot3) {
    return {
      segments: [
        { posStart: 0, posEnd: 450, amountStart: min, amountEnd: pot1, exp: 1 },
        { posStart: 450, posEnd: 800, amountStart: pot1, amountEnd: pot3, exp: 1 },
        { posStart: 800, posEnd: SLIDER_RESOLUTION, amountStart: pot3, amountEnd: max, exp: TAIL_CURVE_EXP },
      ],
      ticks: [
        { pos: 450, amount: pot1, label: '1×池' },
        { pos: 800, amount: pot3, label: '3×池' },
      ],
    };
  }

  if (hasPot1) {
    return {
      segments: [
        { posStart: 0, posEnd: 500, amountStart: min, amountEnd: pot1, exp: 1 },
        { posStart: 500, posEnd: SLIDER_RESOLUTION, amountStart: pot1, amountEnd: max, exp: 1.35 },
      ],
      ticks: [{ pos: 500, amount: pot1, label: '1×池' }],
    };
  }

  if (hasPot3) {
    return {
      segments: [
        { posStart: 0, posEnd: 650, amountStart: min, amountEnd: pot3, exp: 1 },
        { posStart: 650, posEnd: SLIDER_RESOLUTION, amountStart: pot3, amountEnd: max, exp: TAIL_CURVE_EXP },
      ],
      ticks: [{ pos: 650, amount: pot3, label: '3×池' }],
    };
  }

  return {
    segments: [{ posStart: 0, posEnd: SLIDER_RESOLUTION, amountStart: min, amountEnd: max, exp: 1 }],
    ticks: [],
  };
}

export function sliderPosToAmount(pos: number, ctx: BetSizingContext): number {
  const { min, max } = ctx;
  if (max <= min) return min;
  const clampedPos = Math.max(0, Math.min(SLIDER_RESOLUTION, pos));
  if (clampedPos <= 0) return min;
  if (clampedPos >= SLIDER_RESOLUTION) return max;

  const { segments } = buildSliderCurve(ctx);
  for (const seg of segments) {
    if (clampedPos <= seg.posEnd) {
      const span = Math.max(1, seg.posEnd - seg.posStart);
      const t = Math.max(0, Math.min(1, (clampedPos - seg.posStart) / span));
      const curved = seg.exp === 1 ? t : Math.pow(t, seg.exp);
      const raw = seg.amountStart + (seg.amountEnd - seg.amountStart) * curved;
      // Snap tightly when right on a tick boundary (within 4 slider units)
      if (Math.abs(clampedPos - seg.posEnd) <= 4 && seg.posEnd < SLIDER_RESOLUTION) {
        return seg.amountEnd;
      }
      if (Math.abs(clampedPos - seg.posStart) <= 4 && seg.posStart > 0) {
        return seg.amountStart;
      }
      return roundPokerSliderAmount(raw, min, max, ctx.bigBlind);
    }
  }
  return max;
}

export function amountToSliderPos(amount: number, ctx: BetSizingContext): number {
  const { min, max } = ctx;
  if (max <= min) return 0;
  const clamped = Math.max(min, Math.min(max, amount));
  if (clamped <= min) return 0;
  if (clamped >= max) return SLIDER_RESOLUTION;

  const { segments } = buildSliderCurve(ctx);
  for (const seg of segments) {
    if (clamped <= seg.amountEnd) {
      const span = Math.max(1, seg.amountEnd - seg.amountStart);
      const ratio = Math.max(0, Math.min(1, (clamped - seg.amountStart) / span));
      const inv = seg.exp === 1 ? ratio : Math.pow(ratio, 1 / seg.exp);
      return Math.round(seg.posStart + (seg.posEnd - seg.posStart) * inv);
    }
  }
  return SLIDER_RESOLUTION;
}

export function computeAdaptiveStep(currentAmount: number, ctx: BetSizingContext): number {
  const bb = Math.max(1, Math.floor(ctx.bigBlind || 20));
  const { potBase, baseAfterCall } = getPotSizingBase(ctx);
  const wager = Math.max(0, currentAmount - baseAfterCall);
  const potMult = wager / Math.max(1, potBase);

  if (potMult < 1.15) {
    return bb;
  }
  if (potMult < 3.5) {
    const quarterPot = Math.round((potBase * 0.25) / bb) * bb;
    return Math.max(bb, quarterPot);
  }
  const halfPot = Math.round((potBase * 0.5) / bb) * bb;
  return Math.max(bb * 2, halfPot);
}

export function formatBetSizingReadout(
  amount: number,
  ctx: BetSizingContext
): {
  potLabel: string;
  bbLabel: string;
  isOverbet: boolean;
  isAllIn: boolean;
} {
  const bb = Math.max(1, Math.floor(ctx.bigBlind || 20));
  const isAllIn = amount >= ctx.max;
  const bbVal = amount / bb;
  const bbLabel = `${bbVal >= 100 || Number.isInteger(bbVal) ? Math.round(bbVal) : bbVal.toFixed(1)}BB`;

  const { potBase, baseAfterCall } = getPotSizingBase(ctx);
  const wager = Math.max(0, amount - baseAfterCall);
  const ratio = wager / Math.max(1, potBase);
  const isOverbet = !isAllIn && ratio >= 1.08;

  let potLabel: string;
  if (isAllIn) {
    potLabel = 'ALL-IN';
  } else if (ratio >= 10) {
    potLabel = `${Math.round(ratio)}×超池`;
  } else if (ratio >= 1.08) {
    const formatted = ratio.toFixed(1).replace(/\.0$/, '');
    potLabel = `${formatted}×超池`;
  } else if (ratio >= 0.95) {
    potLabel = '满池';
  } else {
    potLabel = `${Math.max(1, Math.round(ratio * 100))}%池`;
  }

  return { potLabel, bbLabel, isOverbet, isAllIn };
}

/**
 * Generates concise, deduplicated poker presets covering standard + overbet/isolation sizings.
 */
export function buildBetPresets(ctx: BetSizingContext): BetPreset[] {
  if (ctx.max <= ctx.min) return [];
  const bb = Math.max(1, Math.floor(ctx.bigBlind || 20));
  const isPreflopUnraised =
    ctx.phase === 'preflop' &&
    !ctx.isOpeningBet &&
    ctx.myCurrentBet + ctx.callAmount <= bb;

  const candidates: BetPreset[] = isPreflopUnraised
    ? [
        { id: 'min', label: '最小', amount: ctx.min, kind: 'standard' },
        { id: '3bb', label: '3BB', amount: Math.max(ctx.min, Math.min(ctx.max, bb * 3)), kind: 'standard' },
        { id: 'pot', label: '满池', amount: calcPotFractionAmount(ctx, 1), kind: 'standard' },
        { id: 'over15', label: '1.5×', amount: calcPotFractionAmount(ctx, 1.5), kind: 'overbet' },
        { id: 'over20', label: '2×', amount: calcPotFractionAmount(ctx, 2), kind: 'overbet' },
        { id: 'allin', label: '全下', amount: ctx.max, kind: 'allin' },
      ]
    : [
        { id: 'min', label: '最小', amount: ctx.min, kind: 'standard' },
        { id: 'half', label: '1/2池', amount: calcPotFractionAmount(ctx, 0.5), kind: 'standard' },
        { id: 'twothirds', label: '2/3池', amount: calcPotFractionAmount(ctx, 2 / 3), kind: 'standard' },
        { id: 'pot', label: '满池', amount: calcPotFractionAmount(ctx, 1), kind: 'standard' },
        { id: 'over15', label: '1.5×', amount: calcPotFractionAmount(ctx, 1.5), kind: 'overbet' },
        { id: 'over20', label: '2×', amount: calcPotFractionAmount(ctx, 2), kind: 'overbet' },
        { id: 'allin', label: '全下', amount: ctx.max, kind: 'allin' },
      ];

  const seen = new Set<number>();
  const deduped: BetPreset[] = [];
  for (const item of candidates) {
    if (item.kind !== 'allin' && seen.has(item.amount)) continue;
    if (item.kind === 'allin' && seen.has(item.amount)) {
      const idx = deduped.findIndex((d) => d.amount === item.amount);
      if (idx >= 0) deduped.splice(idx, 1);
    }
    seen.add(item.amount);
    deduped.push(item);
  }
  return deduped;
}
