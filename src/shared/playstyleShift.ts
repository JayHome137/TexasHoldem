export interface PlaystyleHandPoint {
  handNumber: number;
  roomId?: string;
  timestamp: number;
  bigBlind: number;
  vpip: boolean;
  pfr: boolean;
  threeBetOpp?: boolean;
  threeBet?: boolean;
  postflopBetsRaises: number;
  postflopCalls: number;
  wtsd: boolean;
  won: boolean;
  netBB: number;
  optimalDecisions: number;
  mistakeDecisions: number;
  totalDecisions: number;
  squidEnabled?: boolean;
  bounty27Enabled?: boolean;
  bounty68Enabled?: boolean;
}

export interface PlaystyleWindowStats {
  handCount: number;
  startHand: number;
  endHand: number;
  vpipPct: number;
  pfrPct: number;
  threeBetPct: number | null;
  aggPct: number;
  wtsdPct: number;
  winRatePct: number;
  bbPer100: number;
  mistakeRatePct: number | null;
  styleLabel: string;
}

export interface PlaystyleShiftEvent {
  /** Hand index (1-based chronological position across the analyzed sequence) */
  sequenceIndex: number;
  /** Table hand number where the shift starts */
  handNumber: number;
  roomId?: string;
  timestamp: number;
  headline: string;
  directionLabel: string;
  before: PlaystyleWindowStats;
  after: PlaystyleWindowStats;
  deltaVpip: number;
  deltaPfr: number;
  deltaAggPct: number;
  deltaMistakeRate: number | null;
  deltaWtsd: number;
  score: number;
  triggers: string[];
}

export interface PlaystyleSegment extends PlaystyleWindowStats {
  index: number;
  startIndex: number;
  endIndex: number;
}

export interface PlaystyleShiftAnalysis {
  totalHands: number;
  enoughSample: boolean;
  minHandsRequired: number;
  windowSize: number;
  shifts: PlaystyleShiftEvent[];
  segments: PlaystyleSegment[];
  overall: PlaystyleWindowStats | null;
  recent50: PlaystyleWindowStats | null;
}

const MIN_HANDS_FOR_SHIFT = 40;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function classifyPlaystyleLabel(stats: {
  vpipPct: number;
  pfrPct: number;
  aggPct: number;
  handCount: number;
}): string {
  if (stats.handCount < 10) return '样本较少';
  const { vpipPct, pfrPct, aggPct } = stats;
  const pfrRatio = vpipPct > 0 ? pfrPct / vpipPct : 0;
  if (vpipPct >= 44) {
    return aggPct >= 52 || pfrRatio >= 0.52 ? '偏松凶' : '偏松被动';
  }
  if (vpipPct <= 24) {
    return aggPct >= 50 || pfrRatio >= 0.55 ? '偏紧凶' : '偏紧保守';
  }
  if (aggPct >= 58 || pfrRatio >= 0.62) return '均衡偏凶';
  if (aggPct <= 36 || pfrRatio <= 0.35) return '均衡偏被动';
  return '均衡稳健';
}

export function summarizePlaystyleWindow(
  slice: readonly PlaystyleHandPoint[]
): PlaystyleWindowStats {
  const n = slice.length;
  if (n === 0) {
    return {
      handCount: 0,
      startHand: 0,
      endHand: 0,
      vpipPct: 0,
      pfrPct: 0,
      threeBetPct: null,
      aggPct: 0,
      wtsdPct: 0,
      winRatePct: 0,
      bbPer100: 0,
      mistakeRatePct: null,
      styleLabel: '暂无数据',
    };
  }
  let vpip = 0;
  let pfr = 0;
  let threeBetOpp = 0;
  let threeBet = 0;
  let betsRaises = 0;
  let calls = 0;
  let wtsd = 0;
  let won = 0;
  let netBB = 0;
  let mistakes = 0;
  let decisions = 0;

  for (const h of slice) {
    if (h.vpip) vpip++;
    if (h.pfr) pfr++;
    if (h.threeBetOpp) threeBetOpp++;
    if (h.threeBet) threeBet++;
    betsRaises += h.postflopBetsRaises;
    calls += h.postflopCalls;
    if (h.wtsd) wtsd++;
    if (h.won) won++;
    netBB += h.netBB;
    mistakes += h.mistakeDecisions;
    decisions += h.totalDecisions;
  }

  const vpipPct = round1((vpip / n) * 100);
  const pfrPct = round1((pfr / n) * 100);
  const threeBetPct = threeBetOpp >= 5 ? round1((threeBet / threeBetOpp) * 100) : null;
  const aggDenom = betsRaises + calls;
  const aggPct = aggDenom > 0 ? round1((betsRaises / aggDenom) * 100) : 0;
  const wtsdPct = round1((wtsd / n) * 100);
  const winRatePct = round1((won / n) * 100);
  const bbPer100 = round1((netBB / n) * 100);
  const mistakeRatePct = decisions >= 5 ? round1((mistakes / decisions) * 100) : null;

  return {
    handCount: n,
    startHand: slice[0].handNumber,
    endHand: slice[n - 1].handNumber,
    vpipPct,
    pfrPct,
    threeBetPct,
    aggPct,
    wtsdPct,
    winRatePct,
    bbPer100,
    mistakeRatePct,
    styleLabel: classifyPlaystyleLabel({ vpipPct, pfrPct, aggPct, handCount: n }),
  };
}

function detectTriggersNearIndex(
  points: readonly PlaystyleHandPoint[],
  splitIdx: number
): string[] {
  const triggers: string[] = [];
  const winStart = Math.max(0, splitIdx - 12);
  const winEnd = Math.min(points.length, splitIdx + 5);
  const before = points[Math.max(0, splitIdx - 1)];
  const prevSlice = points.slice(winStart, splitIdx);

  // 1) Blind level change
  const bbBefore = points[Math.max(0, splitIdx - 10)]?.bigBlind ?? before.bigBlind;
  const bbAfter = points[Math.min(points.length - 1, splitIdx + 4)]?.bigBlind ?? before.bigBlind;
  if (bbBefore > 0 && bbAfter > 0 && bbAfter !== bbBefore) {
    triggers.push(`盲注变化（BB ${bbBefore.toLocaleString()} → ${bbAfter.toLocaleString()}）`);
  }

  // 2) Squid Game / 27-68 toggle
  const squidBefore = points[Math.max(0, splitIdx - 6)]?.squidEnabled;
  const squidAfter = points[Math.min(points.length - 1, splitIdx + 4)]?.squidEnabled;
  if (squidBefore !== undefined && squidAfter !== undefined && squidBefore !== squidAfter) {
    triggers.push(squidAfter ? '开启鱿鱼游戏' : '关闭鱿鱼游戏');
  }

  const b27Before = points[Math.max(0, splitIdx - 6)]?.bounty27Enabled;
  const b27After = points[Math.min(points.length - 1, splitIdx + 4)]?.bounty27Enabled;
  const b68Before = points[Math.max(0, splitIdx - 6)]?.bounty68Enabled;
  const b68After = points[Math.min(points.length - 1, splitIdx + 4)]?.bounty68Enabled;
  if (
    (b27Before !== undefined && b27After !== undefined && b27Before !== b27After) ||
    (b68Before !== undefined && b68After !== undefined && b68Before !== b68After)
  ) {
    triggers.push('27/68 赏金规则切换');
  }

  // 3) Room switch in cross-room account analysis
  const roomBefore = points[Math.max(0, splitIdx - 1)]?.roomId;
  const roomAfter = points[splitIdx]?.roomId;
  if (roomBefore && roomAfter && roomBefore !== roomAfter) {
    triggers.push(`切换牌桌（${roomBefore} → ${roomAfter}）`);
  }

  // 4) Prior 12-hand bankroll swing
  if (prevSlice.length >= 6) {
    const swingBB = round1(prevSlice.reduce((s, h) => s + h.netBB, 0));
    if (swingBB <= -25) {
      triggers.push(`此前 ${prevSlice.length} 手净亏 ${swingBB} BB（疑似波动/上头）`);
    } else if (swingBB >= 30) {
      triggers.push(`此前 ${prevSlice.length} 手净赚 +${swingBB} BB（疑似赢码放宽）`);
    }
  }

  // 5) Note if a mid-range blind jump occurred inside [winStart, winEnd]
  if (!triggers.some((t) => t.startsWith('盲注变化'))) {
    for (let j = winStart + 1; j < winEnd; j++) {
      if (points[j].bigBlind !== points[j - 1].bigBlind) {
        triggers.push(`盲注变化（BB ${points[j - 1].bigBlind.toLocaleString()} → ${points[j].bigBlind.toLocaleString()}）`);
        break;
      }
    }
  }

  return triggers.slice(0, 3);
}

/**
 * Detects statistically meaningful playstyle change points ("从第几手开始打法有变化")
 * across a player's chronological hand sequence using sliding-window comparison
 * with non-maximum suppression.
 */
export function detectPlaystyleShifts(
  points: readonly PlaystyleHandPoint[]
): PlaystyleShiftAnalysis {
  const n = points.length;
  const overall = n > 0 ? summarizePlaystyleWindow(points) : null;
  const recent50 = n > 0 ? summarizePlaystyleWindow(points.slice(Math.max(0, n - 50))) : null;

  if (n < MIN_HANDS_FOR_SHIFT) {
    return {
      totalHands: n,
      enoughSample: false,
      minHandsRequired: MIN_HANDS_FOR_SHIFT,
      windowSize: 0,
      shifts: [],
      segments: overall
        ? [{ ...overall, index: 1, startIndex: 1, endIndex: n }]
        : [],
      overall,
      recent50,
    };
  }

  const windowSize = Math.max(20, Math.min(60, Math.round(n / 6)));
  const step = Math.max(1, Math.floor(windowSize / 6));
  const candidates: Array<{
    idx: number;
    score: number;
    before: PlaystyleWindowStats;
    after: PlaystyleWindowStats;
    deltaVpip: number;
    deltaPfr: number;
    deltaAggPct: number;
    deltaMistakeRate: number | null;
    deltaWtsd: number;
  }> = [];

  for (let i = windowSize; i <= n - windowSize; i += step) {
    const before = summarizePlaystyleWindow(points.slice(i - windowSize, i));
    const after = summarizePlaystyleWindow(points.slice(i, i + windowSize));

    const deltaVpip = round1(after.vpipPct - before.vpipPct);
    const deltaPfr = round1(after.pfrPct - before.pfrPct);
    const deltaAggPct = round1(after.aggPct - before.aggPct);
    const deltaWtsd = round1(after.wtsdPct - before.wtsdPct);
    const deltaMistakeRate =
      before.mistakeRatePct !== null && after.mistakeRatePct !== null
        ? round1(after.mistakeRatePct - before.mistakeRatePct)
        : null;

    const absVpip = Math.abs(deltaVpip);
    const absPfr = Math.abs(deltaPfr);
    const absAgg = Math.abs(deltaAggPct);
    const absWtsd = Math.abs(deltaWtsd);
    const absMistake = deltaMistakeRate !== null ? Math.abs(deltaMistakeRate) : 0;

    // Require at least one concrete metric crossing a meaningful threshold
    const significant =
      absVpip >= 12 ||
      absPfr >= 10 ||
      absAgg >= 16 ||
      absMistake >= 10 ||
      absWtsd >= 14;
    if (!significant) continue;

    const score =
      absVpip / 12 +
      absPfr / 10 +
      absAgg / 16 +
      absWtsd / 14 +
      absMistake / 10;
    candidates.push({
      idx: i,
      score: round1(score),
      before,
      after,
      deltaVpip,
      deltaPfr,
      deltaAggPct,
      deltaMistakeRate,
      deltaWtsd,
    });
  }

  // Greedy non-maximum suppression (keep top 5 distinct shift points)
  const minGap = Math.max(windowSize, 30);
  const picked: typeof candidates = [];
  for (const cand of [...candidates].sort((a, b) => b.score - a.score)) {
    if (picked.length >= 5) break;
    if (picked.some((p) => Math.abs(p.idx - cand.idx) < minGap)) continue;
    picked.push(cand);
  }
  picked.sort((a, b) => a.idx - b.idx);

  const shifts: PlaystyleShiftEvent[] = picked.map((p) => {
    const pt = points[p.idx];
    const tags: string[] = [];
    if (p.deltaVpip >= 12) tags.push('明显变松');
    else if (p.deltaVpip <= -12) tags.push('明显收紧');
    if (p.deltaPfr >= 10) tags.push('翻前加注增多');
    else if (p.deltaPfr <= -10) tags.push('翻前趋于保守');
    if (p.deltaAggPct >= 16) tags.push('翻后更激进');
    else if (p.deltaAggPct <= -16) tags.push('翻后更被动');
    if (p.deltaMistakeRate !== null) {
      if (p.deltaMistakeRate >= 10) tags.push('失误率上升');
      else if (p.deltaMistakeRate <= -10) tags.push('失误率下降');
    }
    if (tags.length === 0) {
      tags.push(p.deltaWtsd >= 0 ? '摊牌率上升' : '摊牌率下降');
    }
    const directionLabel = `${p.before.styleLabel} → ${p.after.styleLabel}`;
    const headline = `第 ${pt.handNumber} 手起${tags.slice(0, 2).join(' · ')}（${directionLabel}）`;
    return {
      sequenceIndex: p.idx + 1,
      handNumber: pt.handNumber,
      roomId: pt.roomId,
      timestamp: pt.timestamp,
      headline,
      directionLabel,
      before: p.before,
      after: p.after,
      deltaVpip: p.deltaVpip,
      deltaPfr: p.deltaPfr,
      deltaAggPct: p.deltaAggPct,
      deltaMistakeRate: p.deltaMistakeRate,
      deltaWtsd: p.deltaWtsd,
      score: p.score,
      triggers: detectTriggersNearIndex(points, p.idx),
    };
  });

  // Partition full sequence into chronological segments using picked split points
  const segments: PlaystyleSegment[] = [];
  let cursor = 0;
  for (let s = 0; s < picked.length; s++) {
    const end = picked[s].idx;
    if (end > cursor) {
      segments.push({
        ...summarizePlaystyleWindow(points.slice(cursor, end)),
        index: segments.length + 1,
        startIndex: cursor + 1,
        endIndex: end,
      });
    }
    cursor = end;
  }
  if (cursor < n) {
    segments.push({
      ...summarizePlaystyleWindow(points.slice(cursor, n)),
      index: segments.length + 1,
      startIndex: cursor + 1,
      endIndex: n,
    });
  }

  return {
    totalHands: n,
    enoughSample: true,
    minHandsRequired: MIN_HANDS_FOR_SHIFT,
    windowSize,
    shifts,
    segments,
    overall,
    recent50,
  };
}
