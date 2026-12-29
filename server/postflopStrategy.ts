import { solveFlop, solveRiver, solveTurn } from './riverCfr';
import { evaluateBestHand } from '../src/shared/handEvaluator';
import type { Card, DecisionContext, DecisionVerdict, Suit } from '../src/shared/types';
import { verdictForActionEv, type GtoActionKey, type RangeMatrixMix } from '../src/shared/gtoWorkbench';
import { canonicalizeSuitIsomorphism } from './gtoIsomorphism';
import { analyzeBoardTexture, encodeCardInt, estimatePostflopEquity, evaluateBlockers, evaluateCardsFast } from './gtoRanges';

function createDeterministicRng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface PostflopDrawProfile {
  hasFlushDraw: boolean;
  hasNutFlushDraw: boolean;
  hasOesd: boolean;
  hasGutshot: boolean;
  hasComboDraw: boolean;
  hasTwoOvercards: boolean;
  drawOuts: number;
  drawLabel: string | null;
}

function hasFiveCardStraightRankSet(ranks: Set<number>): boolean {
  if (ranks.has(14) && ranks.has(2) && ranks.has(3) && ranks.has(4) && ranks.has(5)) {
    return true;
  }
  for (let high = 14; high >= 6; high -= 1) {
    if (
      ranks.has(high) &&
      ranks.has(high - 1) &&
      ranks.has(high - 2) &&
      ranks.has(high - 3) &&
      ranks.has(high - 4)
    ) {
      return true;
    }
  }
  return false;
}

export function evaluatePostflopDraws(holeCards: Card[], board: Card[]): PostflopDrawProfile {
  const empty: PostflopDrawProfile = {
    hasFlushDraw: false,
    hasNutFlushDraw: false,
    hasOesd: false,
    hasGutshot: false,
    hasComboDraw: false,
    hasTwoOvercards: false,
    drawOuts: 0,
    drawLabel: null,
  };
  if (holeCards.length < 2 || board.length < 3 || board.length >= 5) {
    return empty;
  }

  const all = [...holeCards, ...board];
  const suitCounts = new Map<Suit, number>();
  for (const c of all) {
    suitCounts.set(c.suit, (suitCounts.get(c.suit) ?? 0) + 1);
  }

  let hasFlushDraw = false;
  let hasNutFlushDraw = false;
  for (const [suit, cnt] of suitCounts.entries()) {
    if (cnt === 4 && holeCards.some((h) => h.suit === suit)) {
      hasFlushDraw = true;
      const boardHasAce = board.some((b) => b.suit === suit && Number(b.rank) === 14);
      const heroHasAce = holeCards.some((h) => h.suit === suit && Number(h.rank) === 14);
      const heroHasKing = holeCards.some((h) => h.suit === suit && Number(h.rank) === 13);
      if (heroHasAce || (boardHasAce && heroHasKing)) {
        hasNutFlushDraw = true;
      }
    }
  }

  const currentRankSet = new Set<number>(all.map((c) => Number(c.rank)));
  const alreadyStraight = hasFiveCardStraightRankSet(currentRankSet);
  let straightOutRanks = 0;
  if (!alreadyStraight) {
    const holeRankSet = new Set<number>(holeCards.map((c) => Number(c.rank)));
    const boardRankSet = new Set<number>(board.map((c) => Number(c.rank)));
    for (let r = 2; r <= 14; r += 1) {
      if (currentRankSet.has(r)) continue;
      const candidateAll = new Set(currentRankSet);
      candidateAll.add(r);
      const candidateBoard = new Set(boardRankSet);
      candidateBoard.add(r);
      if (
        hasFiveCardStraightRankSet(candidateAll) &&
        !hasFiveCardStraightRankSet(candidateBoard) &&
        holeRankSet.size > 0
      ) {
        straightOutRanks += 1;
      }
    }
  }

  const hasOesd = straightOutRanks >= 2;
  const hasGutshot = straightOutRanks === 1;
  const hasComboDraw = hasFlushDraw && (hasOesd || hasGutshot);

  const maxBoardRank = Math.max(...board.map((c) => Number(c.rank)));
  const heroPairedBoard = holeCards.some((h) => board.some((b) => Number(b.rank) === Number(h.rank)));
  const hasTwoOvercards =
    holeCards[0].rank !== holeCards[1].rank && !heroPairedBoard &&
    Number(holeCards[0].rank) > maxBoardRank &&
    Number(holeCards[1].rank) > maxBoardRank;

  const drawOuts =
    (hasFlushDraw ? 9 : 0) +
    (hasOesd ? (hasFlushDraw ? 6 : 8) : hasGutshot ? (hasFlushDraw ? 3 : 4) : 0);

  let drawLabel: string | null = null;
  if (hasComboDraw) {
    drawLabel = `${hasNutFlushDraw ? '坚果' : ''}花顺双抽 (${drawOuts} outs)`;
  } else if (hasFlushDraw) {
    drawLabel = hasNutFlushDraw ? '坚果同花听牌 (9 outs)' : '同花听牌 (9 outs)';
  } else if (hasOesd) {
    drawLabel = '两头顺听牌 (8 outs)';
  } else if (hasGutshot) {
    drawLabel = '卡顺听牌 (4 outs)';
  } else if (hasTwoOvercards) {
    drawLabel = '双高张补牌 (6 outs)';
  }

  return {
    hasFlushDraw,
    hasNutFlushDraw,
    hasOesd,
    hasGutshot,
    hasComboDraw,
    hasTwoOvercards,
    drawOuts,
    drawLabel,
  };
}

/** Certify using every legal opponent pair, never a rounded or sampled equity. */
export function showdownGuarantee(holeCards: Card[], board: Card[]): 'split' | 'unbeatable' | null {
  if (holeCards.length !== 2 || board.length < 3) return null;
  const cards = [...holeCards, ...board].map(encodeCardInt);
  const hero = evaluateCardsFast(cards, cards.length);
  if (board.length < 5) return (hero >> 20) === 9 ? 'unbeatable' : null;
  const dead = new Set(cards);
  let canWin = false;
  for (let i = 0; i < 51; i++) {
    if (dead.has(i)) continue;
    cards[0] = i;
    for (let j = i + 1; j < 52; j++) {
      if (dead.has(j)) continue;
      cards[1] = j;
      const score = evaluateCardsFast(cards, 7);
      if (score > hero) return null;
      if (score < hero) canWin = true;
    }
  }
  return canWin ? 'unbeatable' : 'split';
}

export interface PostflopSpot extends DecisionContext {
  tilt?: import('./gtoRanges').RangeTilt;
  bigBlind?: number;
  rawBetFrac?: number; // Original bettor's wager relative to pot before callers inflated pot-to-call
  overbetFearDiscount?: number; // [0..0.55] Discount on overbet/re-raise caution against proven maniac bluffers
  holeCards: Card[];
  board: Card[];
  pot: number;
  toCall: number;
  raises: number;
  heroIsPfa: boolean;
  stackBehind: number;
}

/** Only public information and Hero's private cards enter the strategy. */
export function postflopStrategy(spot: PostflopSpot) {
  const { holeCards, board, pot, toCall, raises, heroIsPfa, inPosition, checkedBeforeBet } = spot;
  const opponents = spot.activeOpponents ?? 1;
  const multiway = opponents > 1;
  const barrels = spot.priorBarrels ?? 0;
  const river = board.length === 5;
  const flop = board.length === 3;
  const facing = toCall > 0;
  const potOdds = toCall / Math.max(1, pot + toCall);
  const size = toCall / Math.max(1, pot - toCall);
  const canRaise = spot.canRaise !== false && spot.stackBehind > toCall;
  const texture = analyzeBoardTexture(board);
  const blockers = evaluateBlockers(holeCards, board, texture);
  const draws = evaluatePostflopDraws(holeCards, board);
  const evalBest = evaluateBestHand([...holeCards, ...board]);
  const category = evalBest.category;
  const isPlayingBoard =
    river && evalBest.score <= evaluateBestHand(board).score;
  const strongMade = !isPlayingBoard && (category >= 3 || (category === 2 && !texture.isPaired));
  const strongDraw = !strongMade && (draws.hasFlushDraw || draws.hasOesd);
  const paired = !isPlayingBoard && (holeCards[0].rank === holeCards[1].rank || holeCards.some(h => board.some(c => c.rank === h.rank)));
  const weakPair = paired && !strongMade && !holeCards.some(h => h.rank === texture.highRank) &&
    !(holeCards[0].rank === holeCards[1].rank && holeCards[0].rank > texture.highRank);
  const iso = canonicalizeSuitIsomorphism(board, holeCards);
  const seed = [...iso.canonicalBoard, ...iso.canonicalHoleCards]
    .reduce((n, c) => Math.imul(n, 53) + encodeCardInt(c), 1);
  const guarantee = showdownGuarantee(holeCards, board);
  // Scale re-raise tightness & tilt continuously by actual raise size so tiny 20% Min-Clicks
  // never falsely trigger massive range contraction and cause 6:1 pot-odds folds with pairs.
  const raiseSizeScale = raises > 1 ? Math.min(1, Math.max(0.18, size / 0.65)) : 1;
  const fearDiscount = Math.max(0, Math.min(0.55, spot.overbetFearDiscount ?? 0));
  const effectiveSizeTightWeight = 0.29 * (1 - fearDiscount * 0.55);
  const effectiveRaiseTightWeight = 0.16 * (1 - fearDiscount * 0.45);
  const tightness = facing
    ? Math.min(
        0.85,
        0.29 + size * effectiveSizeTightWeight + Math.max(0, raises - 1) * effectiveRaiseTightWeight * raiseSizeScale + barrels * 0.14 * (1 - fearDiscount * 0.35)
      )
    : 0.24;
  // After a substantial re-raise, downweight unpaired hands on the current street.
  // Multiply with any incoming opponent/squid tilt instead of letting `??` overwrite re-raise polarization!
  const reRaiseTilt: import('./gtoRanges').RangeTilt | undefined =
    facing && raises > 1
      ? (() => {
          const mwScale = multiway ? 0.55 : 1.0;
          const s = raiseSizeScale * mwScale;
          return {
            air: Number((1 - 0.72 * s).toFixed(2)),
            pair: Number((1 - 0.55 * s).toFixed(2)),
            topPair: Number((1 - 0.15 * s).toFixed(2)),
            strong: Number((1 + 0.5 * s).toFixed(2)),
            draws: river ? Number((1 - 0.65 * s).toFixed(2)) : 1,
          };
        })()
      : undefined;
  const tilt: import('./gtoRanges').RangeTilt | undefined = (() => {
    if (!spot.tilt && !reRaiseTilt) return undefined;
    if (!spot.tilt) return reRaiseTilt;
    if (!reRaiseTilt) return spot.tilt;
    const keys = new Set([
      ...Object.keys(spot.tilt),
      ...Object.keys(reRaiseTilt),
    ]) as Set<keyof import('./gtoRanges').RangeTilt>;
    const merged: import('./gtoRanges').RangeTilt = {};
    for (const k of keys) {
      const prod = (spot.tilt[k] ?? 1) * (reRaiseTilt[k] ?? 1);
      merged[k] = Number(Math.max(0.18, Math.min(2.2, prod)).toFixed(3));
    }
    return merged;
  })();
  const checkToRaiser = flop && spot.isDonkSpot && !facing;
  const cfr = !checkToRaiser && !multiway && canRaise && raises <= 1 && guarantee !== 'split'
    ? (river ? solveRiver : flop ? solveFlop : solveTurn)({ ...spot, board: iso.canonicalBoard, holeCards: iso.canonicalHoleCards,
        bigBlind: spot.bigBlind ?? 1, tightness }) : undefined;
  const equity = guarantee === 'split' ? 1 / (opponents + 1) : cfr?.equity ?? estimatePostflopEquity({
    holeCards: iso.canonicalHoleCards, board: iso.canonicalBoard, opponentCount: opponents,
    villainTightness: tightness, tilt,
    opponentLines: spot.opponentLines, iterations: 220, rng: createDeterministicRng(seed),
  });

  const nutBlocker = blockers.hasNutFlushBlocker || (blockers.hasStraightBlocker && !texture.flushSuit);
  const missedSuit = holeCards.some(h => board.filter(b => b.suit === h.suit).length === 2);
  const bluff = river && opponents <= 2 && !strongMade && !isPlayingBoard && !texture.isDoublePaired &&
    (!paired || (weakPair && equity < 0.28)) && equity < 0.45 &&
    (nutBlocker || blockers.hasSecondNutFlushBlocker);
  const mix: RangeMatrixMix = { raise: 0, check: 0, call: 0, fold: 0 };
  let preferredAction: GtoActionKey | undefined;
  let analysis: string;
  let suggestion: string;
  let betPct = flop && texture.isDryHighBoard ? 33 : 66;
  const value = strongMade && equity >= (river ? 0.79 : 0.7);
  if (guarantee === 'split') {
    if (facing) mix.call = 100;
    analysis = '所有可能的对手底牌都与当前手牌平分底池。';
    suggestion = facing ? '跟注保留已投入底池的份额，弃牌会丢掉这部分筹码。' : '过牌直接摊牌。';
  } else if (isPlayingBoard) {
    // Playing a beatable board (0% chance to win outright; only chop or lose):
    // Never bluff-raise or snap-call huge overbets/shoves for a chop-or-lose spot.
    if (!facing) {
      mix.check = 100;
    } else {
      const potBefore = Math.max(1, pot - toCall);
      const overbetRatio = toCall / potBefore;
      if (overbetRatio >= 1.15 || equity < potOdds + 0.05) {
        mix.fold = 100;
      } else {
        const safeCall = Math.max(0, Math.min(100, Math.round((equity - potOdds) * 600)));
        mix.call = safeCall;
        mix.fold = 100 - safeCall;
      }
    }
    analysis = '当前完全依赖公共牌面，只能平分或输给更强牌型，避免用零胜率诈唬或硬跟超池全下。';
    suggestion = facing ? '面对重注或超池优先弃牌止损，避免仅为了平分冒大额筹码风险。' : '过牌直接摊牌，避免无意义下注被更强牌反加。';
  } else if (cfr) {
    // When the sampled flop payoffs barely distinguish two sizes, avoid
    // building a large pot on the strength of a noisy terminal estimate.
    if (flop && !facing) {
      const [small, large] = cfr.actions.filter(a => a.key === 'raise');
      if (large && large.evChips - small.evChips <= .025 * pot) {
        const shift = Math.round(large.frequency * (texture.isDryHighBoard ? .85 : .55));
        small.frequency += shift;
        large.frequency -= shift;
      }
    }
    // The depth correction cannot model traps or delayed value. Keep
    // some deep-stack check-calls if both continuations have positive EV.
    if (flop && checkedBeforeBet && facing && spot.stackBehind > 2 * pot) {
      const call = cfr.actions.find(a => a.key === 'call');
      const raise = cfr.actions.find(a => a.key === 'raise');
      if (call && raise && call.evChips > 0 && raise.evChips > 0) {
        const total = call.frequency + raise.frequency;
        if (strongMade) raise.frequency = Math.min(raise.frequency, Math.round(total * .85));
        else if (strongDraw) {
          const semi = (draws.hasNutFlushDraw || draws.hasComboDraw) && raise.evChips >= call.evChips - .08 * pot;
          raise.frequency = Math.min(Math.round(total * .45),
            Math.round(.75 * raise.frequency + (semi ? .08 * total : 0)));
        } else if (paired && raise.evChips <= call.evChips + .05 * pot) {
          raise.frequency = Math.min(raise.frequency, Math.round(total * .10));
        }
        call.frequency = total - raise.frequency;
      }
    }
    for (const a of cfr.actions) mix[a.key] += a.frequency;
    const preferred = cfr.actions.reduce((a,b) => a.frequency >= b.frequency ? a : b);
    preferredAction = preferred.key;
    const bet = cfr.actions.filter(a => a.key === 'raise').sort((a, b) => b.frequency - a.frequency)[0];
    betPct = Math.round((bet.amount - toCall) / (pot + toCall) * 100);
    analysis = (river ? '河牌单挑采用局部 CFR+。' : flop
      ? '翻牌局部 CFR+ 按转河牌抽样估算摊牌收益，未计后续街下注。'
      : '转牌局部 CFR+ 枚举全部合法河牌，按牌面分组估算后续下注收益。') +
      (flop && checkedBeforeBet ? '比较过牌加注、跟注与弃牌的收益。' : '') +
      (strongDraw && !river ? '强听牌可结合弃牌率评估半诈唬。' : '') +
      (bluff ? '手牌阻断了部分强牌，需权衡对手的弃牌和跟注范围。' : '') +
      '双方范围会随公开行动更新。';
    suggestion = preferred.key === 'raise'
      ? (facing ? '可追加投入 ' + bet.amount + ' 筹码加注。' : '参考下注尺度为底池的 ' + betPct + '%。')
      : preferred.key === 'check' ? '过牌保留摊牌价值，避免对手只用强范围继续。'
      : preferred.key === 'call' ? (river ? '跟注直接摊牌，比较可赢底池与跟注成本。' : '跟注保留权益，下一街根据牌面变化重新评估。') : '当前范围下优先弃牌，避免继续投入。';
  } else if (facing) {
    // Realization adjustment only when more bets are possible. Range uncertainty
    // for one-pair hands grows against large sizes, re-raises and multiple players.
    // Strong draws receive implied-odds credit in multiway pots instead of double-penalties.
    const future = !river && canRaise;
    const drawImpliedOdds =
      !river && strongDraw
        ? (draws.hasComboDraw || draws.hasNutFlushDraw ? 0.085 : 0.055) * (flop ? 1 : 0.65)
        : 0;
    const realization = future
      ? (inPosition ? 0.02 : 0.055) + (multiway && !strongDraw ? 0.02 : 0)
      : 0;
    const holeHigh = Math.max(Number(holeCards[0].rank), Number(holeCards[1].rank));
    const holeLow = Math.min(Number(holeCards[0].rank), Number(holeCards[1].rank));
    const isOverpair = !strongMade && holeCards[0].rank === holeCards[1].rank && holeHigh > texture.highRank;
    const isTptk =
      paired &&
      !strongMade &&
      ((holeHigh === texture.highRank && holeLow >= 11) ||
        (holeLow === texture.highRank && holeHigh >= 11));
    const rawPressure = Math.min(
      0.21,
      Math.max(0, size - 0.5) * 0.11 + Math.max(0, raises - 1) * 0.075 * raiseSizeScale
    );
    // Against proven chronic maniac bluffers, paired hands & strong draws discount overbet fear
    // (never discount pure unpaired air so bots still fold trash cleanly).
    const pairFearMult = paired || strongDraw ? 1 - fearDiscount : 1;
    const pressure = rawPressure * pairFearMult;
    const isTinyMinRaise = raises > 1 && size <= 0.42 && potOdds <= 0.22;
    const isFlopVsManiac = flop && barrels === 0 && fearDiscount >= 0.3;
    const pressureScale = strongDraw
      ? 0.2
      : isOverpair
        ? 0.25
        : isTptk
          ? 0.5
          : paired && !weakPair
            ? 0.7
            : paired && isFlopVsManiac
              ? 0.62
              : 1;
    let caution = strongMade
      ? 0
      : (weakPair && !strongDraw
          ? (isTinyMinRaise
              ? 0.02
              : ((isFlopVsManiac ? 0.028 : 0.055) + 0.035 * barrels) * pairFearMult)
          : 0) +
        (multiway && !strongDraw ? 0.02 : 0) +
        pressure * pressureScale;
    if (isTinyMinRaise && (paired || strongDraw)) {
      caution = Math.min(caution, 0.035);
    }
    const margin = equity + drawImpliedOdds - potOdds - realization - caution;
    const semi = strongDraw && (draws.hasComboDraw || draws.hasNutFlushDraw || draws.hasTwoOvercards);
    const playersBehind = spot.playersLeftToActBehind ?? 0;
    const isWetOrDrawy = texture.wetness >= 0.35 || texture.isTwoTone || texture.connectedness >= 0.45;
    const effectiveBetFrac = spot.rawBetFrac ?? size;
    const isTinyBlockingBet = raises === 1 && effectiveBetFrac <= 0.38 && size <= 0.38;
    const safeProtectionBoard = !texture.hasBoardTrips && !texture.isDoublePaired && !texture.flushSuit;
    const canProtectionIsoRaise =
      canRaise &&
      !river &&
      raises <= 1 &&
      size <= 0.72 &&
      effectiveBetFrac <= 0.85 &&
      toCall < spot.stackBehind * 0.28 &&
      playersBehind >= 1 &&
      safeProtectionBoard;
    const protectionEqScale = Math.max(0, Math.min(1, (equity - 0.44) / 0.12));

    if (canRaise && value) {
      mix.raise = equity > 0.88 ? 80 : checkedBeforeBet ? 65 : 52;
    } else if (canProtectionIsoRaise && (isTptk || isOverpair) && protectionEqScale > 0) {
      // Smooth multiway protection / isolation raise: deny equity and fold out players still left to act behind
      const rawProt = (isWetOrDrawy ? 30 : 18) + (playersBehind >= 2 ? 12 : 0) + (isTinyBlockingBet ? 10 : 0);
      mix.raise = Math.min(54, Math.round(rawProt * protectionEqScale));
    } else if (canRaise && raises <= 1 && size <= 0.85 && toCall < spot.stackBehind * 0.32) {
      if (semi && margin >= -0.08) {
        if (multiway && playersBehind >= 1) {
          // Semi-bluff isolation raise to push out players behind and win fold equity
          mix.raise = Math.min(
            42,
            (draws.hasComboDraw || draws.hasNutFlushDraw ? 32 : 22) + (isTinyBlockingBet ? 10 : 0)
          );
        } else {
          mix.raise = multiway ? 10 : checkedBeforeBet ? 32 : 20;
        }
      } else if (
        isTinyBlockingBet &&
        !river &&
        safeProtectionBoard &&
        equity >= 0.48 &&
        (isTptk || isOverpair || (paired && !weakPair && draws.hasGutshot))
      ) {
        // Punish tiny weak blocking bets to seize initiative (strictly guarded on safe boards & equity)
        mix.raise = multiway ? 24 : 30;
      } else if (bluff && nutBlocker && !missedSuit) {
        mix.raise = 15;
      }
    }
    const overbetAllInCaution = !canRaise && river && size >= 1.5 && !strongMade ? 0.05 : 0;
    const allInMargin = equity - potOdds - overbetAllInCaution;
    const continuePct = !canRaise && !multiway
      ? (guarantee || allInMargin >= 0.05 ? 100 : allInMargin <= -0.05 ? 0 : Math.round(50 + allInMargin * 1000))
      : guarantee || margin >= 0.07 ? 100 : margin <= -0.07 ? 0 : Math.round(50 + margin * 700);
    mix.call = Math.max(0, continuePct - mix.raise);
    mix.fold = 100 - mix.raise - mix.call;
    const price = '跟注需要 ' + (potOdds * 100).toFixed(1) + '% 胜率。';
    if (!canRaise) {
      analysis = price + '本次行动只能跟注或弃牌，无法通过加注获得弃牌率。';
      suggestion = mix.fold > mix.call ? '对照对手全下范围和可赢底池，优先弃牌。' : '按可赢底池计算赔率，优先跟注。';
    } else if (mix.raise > 0) {
      const line = checkedBeforeBet ? '过牌加注' : '加注';
      analysis = price + (value ? '强成牌可用' + line + '向较弱成牌取值，也可平跟保留对手诈唬。'
        : bluff ? '阻断对手强牌，可以低频' + line + '诈唬。'
          : '持有' + draws.drawLabel + '，可用' + line + '半诈唬，兼顾弃牌率与成牌机会。');
      suggestion = value ? '加注前先列出愿意继续的较弱成牌。' : '对手不易弃牌或底池有多人时，减少诈唬加注。';
    } else {
      analysis = price + (multiway ? '多人底池需要同时对抗多个范围。' : '') +
        (future ? (inPosition ? '有位置，后续可以根据对手行动控制底池。' : '位置不利，后续下注可能让你无法实现全部胜率。')
          : '河牌只需比较对手的价值组合和诈唬组合。') +
        (barrels ? '同一对手已连续多街下注，应重新评估其价值范围。' : '') +
        (pressure > 0 ? '大尺度或再次加注会使对手范围偏强。' : '');
      suggestion = mix.fold >= mix.call ? '优先弃牌，结合对手在这个尺度下的诈唬比例再调整。'
        : '优先跟注，保留对手的诈唬组合。';
    }
  } else if (flop && spot.isDonkSpot) {
    const lowConnected = texture.highRank <= 10 && (texture.connectedness >= 0.45 || texture.isPaired);
    mix.raise = lowConnected
      ? (strongMade || strongDraw ? (multiway ? 22 : 30) : paired ? (multiway ? 10 : 14) : 4)
      : 0;
    betPct = 33;
    analysis = '翻前加注者还在后面行动。' + (mix.raise ? '低张连牌或公对面允许少量领打。'
      : '优先过牌，用强成牌和高权益听牌保护过牌范围。');
    suggestion = '面对持续下注再按尺度选择跟注、弃牌，或用强成牌和部分强听牌过牌加注。';
  } else if (bluff) {
    mix.raise = Math.round(
      (nutBlocker ? 64 : 40) *
      (multiway ? 0.48 : 1) *
      (missedSuit ? 0.55 : 1) *
      (inPosition || heroIsPfa ? 1 : 0.8)
    );
    betPct = 75;
    analysis = '阻断了对手的' + (texture.flushSuit ? '强同花' : '高顺子') + '组合，摊牌价值有限，可以极化诈唬。' +
      (missedSuit ? '同时挡住了部分错失同花的弃牌，降低下注频率。' : '对手错失听牌的弃牌组合仍有保留。');
    suggestion = '先确认能代表哪些价值牌，以及哪些更好的牌会弃牌。对手跟注过宽时减少诈唬。';
  } else if (value || (equity >= (multiway ? 0.51 : river ? 0.6 : 0.63) && paired && !weakPair)) {
    mix.raise = value ? 84 : river ? 58 : multiway ? 58 : 64;
    betPct = multiway && !value ? 50 : river && !value ? 50 : betPct;
    analysis = river ? '河牌价值取决于更弱的牌是否愿意跟注。对手全部范围的胜率不能直接当成被跟注后的胜率。'
      : '目前领先较多，可下注向较弱成牌和听牌收取价值。';
    suggestion = river ? '先列出能跟注的更弱牌。跟注范围太强时可过牌摊牌。' : '根据对手愿意继续的组合选择价值下注尺度。';
  } else if (strongDraw) {
    mix.raise = multiway ? (draws.hasComboDraw || draws.hasNutFlushDraw ? 38 : 22) : draws.hasNutFlushDraw || draws.hasComboDraw ? 64 : 46;
    analysis = '持有' + draws.drawLabel + '，半诈唬可以赢得弃牌率，也保留后续成牌机会。';
    suggestion = '对手跟注过宽时可过牌实现权益，避免仅凭听牌打光筹码。';
  } else if (flop && heroIsPfa && texture.isDryHighBoard && !multiway) {
    mix.raise = 65;
    analysis = '翻前加注者在干燥高张翻牌面可以用小尺度持续下注。';
    suggestion = '小注施压并保留部分过牌，转牌再评估。';
  } else {
    mix.raise = multiway ? (draws.hasGutshot ? 8 : 0) : draws.hasGutshot || draws.hasTwoOvercards ? 25 : 12;
    analysis = river ? '当前组合缺乏明确的极化下注理由，过牌可以保留摊牌价值。'
      : '当前牌力更适合控制底池，避免在后续街承受过大压力。';
    suggestion = river ? '考虑哪些更弱牌愿意跟注，或哪些更强牌愿意弃牌。' : '先过牌，再结合对手行动和公共牌变化调整。';
  }
  if (!facing) {
    if (!canRaise) mix.raise = 0;
    mix.check = 100 - mix.raise;
    betPct = Math.min(betPct, Math.round(100 * spot.stackBehind / Math.max(1, pot)));
  }
  const recommendedAction = preferredAction ?? (Object.keys(mix) as GtoActionKey[]).reduce((a, b) => mix[b] > mix[a] ? b : a);
  const recommendedLabel = recommendedAction === 'raise'
    ? facing ? (checkedBeforeBet ? '过牌加注' : '加注') : '下注约 ' + betPct + '% 底池'
    : recommendedAction === 'call' ? '跟注' : recommendedAction === 'fold' ? '弃牌' : '过牌';
  return { mix, equity, guarantee, cfr, pot, bigBlind: spot.bigBlind ?? 1, drawLabel: draws.drawLabel, recommendedAction, recommendedLabel, analysis, suggestion,
    betPct, bluff, strongMade, strongDraw, paired, isPlayingBoard, weakPair, blockers, texture };
}

export function gradePostflop(strategy: ReturnType<typeof postflopStrategy>, action: GtoActionKey, pct?: number | null, amount?: number): DecisionVerdict {
  if (strategy.cfr) {
    const { actions } = strategy.cfr;
    const chosen = actions.find(a => a.key === action && (action !== 'raise' || a.amount === amount));
    if (!chosen) return 'unpriced';
    return verdictForActionEv(chosen.evChips, Math.max(...actions.map(a => a.evChips)), strategy.pot, strategy.bigBlind);
  }
  const freq = strategy.mix[action];
  if (action === 'raise' && strategy.mix.check > 0 && pct && pct > 150 && !strategy.strongMade) return 'inaccuracy';
  if (action === strategy.recommendedAction || freq >= 45) return 'optimal';
  if (freq >= 15 || (freq >= 10 && strategy.bluff)) return 'acceptable';
  return freq > 0 || action === 'check' ? 'inaccuracy' : 'mistake';
}
