import { verdictForActionEv } from '../src/shared/gtoWorkbench';
import { preflopShowdown } from './preflopShowdown';
import { opponentLines } from './opponentLines';
import { postflopStrategy, gradePostflop } from './postflopStrategy';
import { replayHand } from '../src/shared/handReplay';
import { evaluateBestHand } from '../src/shared/handEvaluator';
import {
  SESSION_PATTERN_META,
  type SessionPatternTag,
} from '../src/shared/playerInsights';
import { resolveSeatPositions } from '../src/shared/tableOverview';
import type {
  Card,
  DecisionVerdict,
  HandReplayRecord,
  HandReviewHeroDecision,
  HandReviewHeroTableImage,
  HandReviewReport,
  HandReviewSessionContext,
  HandReviewSessionOpponentRead,
  HandReviewStreetSection,
  HandReviewTeachingPoint,
} from '../src/shared/types';
import {
  analyzeBoardTexture,
  computeMdf,
  getGtoPreflopMix,
  normalizeToGtoPosition,
  toCanonicalHandKey,
  type GtoPosition,
} from './gtoRanges';
import type { OpponentExploitArchetype, SessionOpponentProfiler } from './opponentProfiler';

const STREET_LABELS: Record<'preflop' | 'flop' | 'turn' | 'river', string> = {
  preflop: '翻牌前',
  flop: '翻牌圈',
  turn: '转牌圈',
  river: '河牌圈',
};

const VERDICT_LABELS: Record<DecisionVerdict, string> = {
  unpriced: '树外尺度，未评分',
  optimal: '精准决策',
  acceptable: '可接受',
  inaccuracy: '略有偏差',
  mistake: '关键失误',
};

const ACTION_NAME_ZH: Record<'raise' | 'call' | 'check' | 'fold', string> = {
  raise: '下注 / 加注',
  call: '跟注防守',
  check: '过牌控池',
  fold: '弃牌止损',
};

function resolveHeroPosition(record: HandReplayRecord, heroSeatIndex: number): GtoPosition {
  if (
    record.bigBlindSeatIndex !== undefined &&
    record.bigBlindSeatIndex !== null &&
    heroSeatIndex === record.bigBlindSeatIndex
  ) {
    return 'BB';
  }
  if (
    record.smallBlindSeatIndex !== undefined &&
    record.smallBlindSeatIndex !== null &&
    heroSeatIndex === record.smallBlindSeatIndex
  ) {
    return 'SB';
  }
  if (record.dealerSeatIndex !== undefined && heroSeatIndex === record.dealerSeatIndex) {
    return 'BTN';
  }
  const allSeats = record.players.map((p) => p.seatIndex).sort((a, b) => a - b);
  const nonBlinds = allSeats.filter(
    (s) => s !== record.smallBlindSeatIndex && s !== record.bigBlindSeatIndex
  );
  if (nonBlinds.length <= 1) return 'BTN';
  const anchor = record.bigBlindSeatIndex ?? record.dealerSeatIndex ?? nonBlinds[0];
  const ordered = [
    ...nonBlinds.filter((s) => s > anchor),
    ...nonBlinds.filter((s) => s <= anchor),
  ];
  const distFromBtn = ordered.length - 1 - ordered.indexOf(heroSeatIndex);
  if (distFromBtn <= 0) return 'BTN';
  if (distFromBtn === 1) return 'CO';
  if (distFromBtn === 2) return 'HJ';
  return 'UTG';
}

function describeBoardTexture(board: Card[]): string {
  if (board.length === 0) return '翻前无公共牌 · 以起手牌范围与位置优势为主';
  const tex = analyzeBoardTexture(board);
  const tags: string[] = [];
  if (tex.isMonotone) tags.push('单花面（同花威胁极高）');
  else if (tex.isTwoTone) tags.push(board.length === 5 ? '双花未完成' : '双花听牌面');
  else tags.push('彩虹面');

  if (tex.hasBoardTrips) tags.push('公牌三条');
  else if (tex.isDoublePaired) tags.push('双对牌面');
  else if (tex.isPaired) tags.push('公牌成对');

  if (tex.isDryHighBoard) tags.push('干燥高张结构（有利于翻前加注方范围）');
  else if (tex.wetness >= 0.55) tags.push(board.length === 5 ? '强成牌组合较多' : '连张密集，注意听牌');
  else if (tex.connectedness >= 0.5) tags.push('中度连张结构');
  else tags.push('偏干燥结构');

  return tags.join(' · ');
}

function normalizeHeroAction(actionType: string): 'raise' | 'call' | 'check' | 'fold' {
  if (actionType === 'raise' || actionType === 'bet' || actionType === 'allin') return 'raise';
  if (actionType === 'call') return 'call';
  if (actionType === 'check') return 'check';
  return 'fold';
}

export interface GenerateHandReviewParams {
  record: HandReplayRecord;
  heroId: string;
  startingChips?: number;
  profiler?: SessionOpponentProfiler;
}

const OPPONENT_EXPLOIT_GUIDE: Record<OpponentExploitArchetype, string> = {
  unknown: '当局样本尚少，建议先以标准 GTO 基准观察其下注尺度与摊牌范围。',
  balanced: '对手目前攻守均衡，减少无依据偏离，优先依赖位置与阻断牌微调。',
  overfolder_nit: '对手本场弃牌偏快，可扩大偷盲、轻度 3-Bet 与干燥面小额持续下注频率。',
  calling_station: '对手本场跟注偏粘，果断压缩纯诈唬，拿成牌放大价值尺度并打更薄的价值。',
  hero_caller: '对手在河牌极爱抓鸡（尤其抓大注），应果断减少河牌空气诈唬，扩张薄价值下注并直接打厚价值。',
  maniac_bluffer: '对手本场高频施压诈唬，适度放宽抓鸡范围，拿超强牌可多用过牌慢打诱敌。',
  cbet_spammer: '对手翻牌几乎无差别持续下注，可多用听牌/后门牌浮跟并在湿润面过牌加注反制。',
  limp_passive: '对手翻前偏好平跟入池，后位用较宽强牌加注隔离（3.5BB+）并拿翻后主动权。',
  fit_or_fold: '对手不击中翻牌极易弃牌，可高频用小尺度 C-Bet 偷池，遇其突然反加则果断止损。',
};

function buildSessionProfileContext(
  record: HandReplayRecord,
  heroId: string,
  allDecisions: HandReviewHeroDecision[],
  profiler?: SessionOpponentProfiler
): HandReviewSessionContext | undefined {
  if (!profiler) return undefined;

  const heroRead = profiler.getOpponentRead(heroId);
  let heroTableImage: HandReviewHeroTableImage | null = null;
  if (heroRead.handsObserved >= 2 && heroRead.archetype !== 'unknown') {
    const tag = heroRead.archetype as SessionPatternTag;
    const meta = SESSION_PATTERN_META[tag] ?? SESSION_PATTERN_META.balanced;
    heroTableImage = {
      handsObserved: heroRead.handsObserved,
      archetype: heroRead.archetype,
      archetypeLabel: heroRead.label,
      confidencePct: Math.round(heroRead.confidence * 100),
      botCounterSummary: meta.counterRisk,
      antiExploitTip: meta.adaptationTip,
    };
  }

  const opponentReads: HandReviewSessionOpponentRead[] = [];
  for (const p of record.players) {
    if (p.id === heroId) continue;
    const oppRead = profiler.getOpponentRead(p.id);
    if (oppRead.handsObserved < 2) continue;
    opponentReads.push({
      playerId: p.id,
      playerName: p.name,
      handsObserved: oppRead.handsObserved,
      archetypeLabel: oppRead.label,
      vpipPct: Math.round(oppRead.vpipRate * 100),
      pfrPct: Math.round(oppRead.pfrRate * 100),
      foldToBetPct: Math.round(oppRead.foldToBetRate * 100),
      aggressionFactor: Number(oppRead.aggressionFactor.toFixed(1)),
      exploitativeAdvice: OPPONENT_EXPLOIT_GUIDE[oppRead.archetype],
    });
  }

  const exploitativeNotes: string[] = [];
  const primaryOpp = opponentReads[0];
  if (primaryOpp) {
    const oppRead = profiler.getOpponentRead(primaryOpp.playerId);
    const heroBluffedOrBetThin = allDecisions.some(
      (d) =>
        d.actualActionType === 'raise' &&
        d.evidence.estimatedEquityPct !== null &&
        d.evidence.estimatedEquityPct < 30
    );
    const heroFoldedToBet = allDecisions.some(
      (d) => d.actualActionType === 'fold' && d.evidence.toCall > 0
    );
    const heroCalledRiver = allDecisions.some(
      (d) => d.street === 'river' && d.actualActionType === 'call'
    );

    if ((oppRead.archetype === 'calling_station' || oppRead.archetype === 'hero_caller') && heroBluffedOrBetThin) {
      exploitativeNotes.push(
        `画像联动提醒：${primaryOpp.playerName} 在本场属于「${primaryOpp.archetypeLabel}」（弃牌率 ${primaryOpp.foldToBetPct}%），低胜率纯诈唬极易被抓鸡，下一次应放弃空气偷池、专注薄/厚价值下注。`
      );
    } else if (oppRead.archetype === 'maniac_bluffer' && heroFoldedToBet) {
      exploitativeNotes.push(
        `画像联动提醒：${primaryOpp.playerName} 本场侵略性极高（AF ${primaryOpp.aggressionFactor}），面对其重注可较 GTO 基准适度放宽抓鸡区间，不必每次都被迫弃掉中等成牌。`
      );
    } else if (oppRead.archetype === 'overfolder_nit' && heroCalledRiver) {
      exploitativeNotes.push(
        `画像联动提醒：${primaryOpp.playerName} 本场风格偏紧（VPIP ${primaryOpp.vpipPct}%），此类对手很少在河牌纯诈唬，面对其河牌重注应更加谨慎止损。`
      );
    } else {
      exploitativeNotes.push(
        `本场对手读取：${primaryOpp.playerName} 呈现「${primaryOpp.archetypeLabel}」（VPIP ${primaryOpp.vpipPct}% / AF ${primaryOpp.aggressionFactor}），${primaryOpp.exploitativeAdvice}`
      );
    }
  }

  if (heroTableImage && heroTableImage.archetype !== 'balanced') {
    exploitativeNotes.push(
      `你的当局形象已被读为「${heroTableImage.archetypeLabel}」（置信度 ${heroTableImage.confidencePct}%）：${heroTableImage.botCounterSummary}。`
    );
  }

  if (!heroTableImage && opponentReads.length === 0) {
    return undefined;
  }

  return {
    heroTableImage,
    opponentReads,
    exploitativeNotes,
  };
}

/**
 * Generates an objective, evidence-backed post-hand review for a specific player.
 * Reconstructs pot, bet sizing, pot odds, MDF, preflop GTO mix, postflop Monte Carlo equity,
 * and blockers at every Hero decision point, then synthesizes strengths, lessons, and teaching.
 */
export function generateHandReview(params: GenerateHandReviewParams): HandReviewReport | null {
  const { record, heroId } = params;
  const heroSnap = record.players.find((p) => p.id === heroId);
  if (!heroSnap) return null;

  const bb = Math.max(1, record.bigBlind || 20);
  const positionMap = resolveSeatPositions({
    players: record.players,
    dealerSeatIndex: record.dealerSeatIndex,
    smallBlindSeatIndex: record.smallBlindSeatIndex,
    bigBlindSeatIndex: record.bigBlindSeatIndex,
  });
  const heroPositionLabel =
    positionMap.get(heroId) ?? resolveHeroPosition(record, heroSnap.seatIndex);
  const heroPosition: GtoPosition = normalizeToGtoPosition(heroPositionLabel);
  const isHeadsUp = record.players.length <= 2;
  const heroHoleCards = heroSnap.holeCards && heroSnap.holeCards.length === 2 ? heroSnap.holeCards : null;
  const canonicalHand = heroHoleCards ? toCanonicalHandKey(heroHoleCards) : null;
  const heroFinalEval =
    heroHoleCards && record.communityCards.length >= 3
      ? evaluateBestHand([...heroHoleCards, ...record.communityCards])
      : null;

  const winnerIds = new Set(record.winners.map((w) => w.playerId));
  const isHeroWinner = winnerIds.has(heroId);
  const outcome: 'win' | 'loss' | 'split' = isHeroWinner
    ? record.winners.length > 1
      ? 'split'
      : 'win'
    : 'loss';
  const nonFoldedCount = record.players.filter((p) => !p.folded).length;
  const wonByFold = nonFoldedCount <= 1;

  const heroNet = heroSnap.netChange;
  const streetOrder: Array<'preflop' | 'flop' | 'turn' | 'river'> = [
    'preflop',
    'flop',
    'turn',
    'river',
  ];
  const streetEventsMap = new Map<
    'preflop' | 'flop' | 'turn' | 'river',
    HandReviewStreetSection['events']
  >();
  const streetDecisionsMap = new Map<
    'preflop' | 'flop' | 'turn' | 'river',
    HandReviewHeroDecision[]
  >();
  const streetPotBounds = new Map<
    'preflop' | 'flop' | 'turn' | 'river',
    { start: number; end: number }
  >();

  for (const snapshot of replayHand(record)) {
    const { pt, context, toCall: toCallBefore, bet: streetCurrentBet, raises: streetRaises,
      heroIsPfa, effectiveStack: effStackNow, contestablePot: potBefore } = snapshot;
    if (pt.street !== 'preflop' && pt.street !== 'flop' && pt.street !== 'turn' && pt.street !== 'river') continue;
    if (!streetPotBounds.has(pt.street)) {
      streetPotBounds.set(pt.street, { start: snapshot.potBefore, end: pt.potAfter });
    }
    streetPotBounds.get(pt.street)!.end = pt.potAfter;
    if (pt.actionType === 'refund') continue;

    const actorPosition = positionMap.get(pt.actorId);
    const isBetRaise =
      pt.actionType === 'raise' || pt.actionType === 'bet' || pt.actionType === 'allin';
    const betToPotPct =
      isBetRaise && potBefore > 0 ? Math.round((pt.amountAdded / potBefore) * 100) : null;

    const eventsList = streetEventsMap.get(pt.street) ?? [];
    eventsList.push({
      step: pt.step,
      actorId: pt.actorId,
      actorName: pt.actorName,
      actorPosition,
      isHero: pt.actorId === heroId,
      actionType: pt.actionType,
      actionLabel: pt.actionLabel,
      amountAdded: pt.amountAdded,
      potAfter: pt.potAfter,
      betToPotPct,
    });
    streetEventsMap.set(pt.street, eventsList);

    // Evaluate Hero's real decision using pre-action state + GTO math (including check & fold!)
    if (pt.actorId === heroId && heroHoleCards && pt.actionType !== 'blind' && pt.actionType !== 'ante') {
      const heroStackNow = Math.max(0, effStackNow - snapshot.paid);
      const effStackBB = Number((effStackNow / bb).toFixed(1));
      const potBaseForMdf = Math.max(1, potBefore - toCallBefore);
      const potOdds = toCallBefore > 0 ? toCallBefore / Math.max(1, potBefore + toCallBefore) : 0;
      const mdf = toCallBefore > 0 ? computeMdf(potBaseForMdf, toCallBefore) : 1;
      const spr = Number((Math.max(0, heroStackNow) / Math.max(bb, potBefore)).toFixed(2));
      const actualNorm = normalizeHeroAction(pt.actionType);

      const past = record.actions?.slice(0, pt.step - 1) ?? [];
      const folded = new Set(past.filter(a => a.actionType === 'fold').map(a => a.playerId));
      const depth = Math.min(heroSnap.chipsAfter - heroSnap.netChange, Math.max(bb, ...record.players
        .filter(p => p.id !== heroId && !folded.has(p.id)).map(p => p.chipsAfter - p.netChange)));
      const lines = opponentLines(positionMap, heroId, past, pt.street, bb, depth / bb);
      let decision: HandReviewHeroDecision;

      if (pt.street === 'preflop') {
        const facingRaises = streetCurrentBet <= bb ? 0 : Math.max(1, streetRaises);
        const facingBetBB = Number((streetCurrentBet / bb).toFixed(1));
        const share = !context.canRaise && context.activeOpponents === 1 && toCallBefore > 0
          ? preflopShowdown(heroHoleCards, lines.opponentLines[0], facingBetBB) : undefined;
        const anteChips = past
          .filter((a) => a.actionType === 'ante')
          .reduce((sum, a) => sum + Math.max(0, a.amountAdded), 0);
        const mix = getGtoPreflopMix({
          ...context,
          potOddsPct: Number((potOdds * 100).toFixed(1)),
          holeCards: heroHoleCards,
          position: heroPosition,
          openerPosition: lines.heroLine?.opener,
          tableSize: record.players.length,
          deadMoneyBB: anteChips / bb,
          facingRaises,
          facingBetBB,
          effectiveStackBB: effStackBB,
          isHeadsUp,
          canCheck: toCallBefore === 0,
        });

        let recAction: 'raise' | 'call' | 'check' | 'fold' = 'fold';
        if (mix.raise >= mix.call && mix.raise >= mix.fold && mix.raise >= 0.28) {
          recAction = 'raise';
        } else if (toCallBefore === 0) {
          recAction = 'check';
        } else if (mix.call >= mix.fold && mix.call >= 0.25) {
          recAction = 'call';
        }

        const chosenFreq =
          actualNorm === 'raise'
            ? mix.raise
            : actualNorm === 'call'
              ? mix.call
              : actualNorm === 'check'
                ? Math.max(mix.call, mix.fold)
                : mix.fold;

        let verdict: DecisionVerdict = 'optimal';
        if (actualNorm === recAction || chosenFreq >= 0.45) {
          verdict = 'optimal';
        } else if (chosenFreq >= 0.18) {
          verdict = 'acceptable';
        } else if (
          actualNorm === 'call' &&
          facingRaises === 0 &&
          mix.raise >= 0.6
        ) {
          verdict = 'inaccuracy';
        } else if (
          (actualNorm === 'fold' && mix.raise + mix.call >= 0.78) ||
          (actualNorm !== 'fold' && mix.fold >= 0.8)
        ) {
          verdict = 'mistake';
        } else {
          verdict = 'inaccuracy';
        }

        if (share != null) {
          const callValue = share * (potBefore + toCallBefore) - toCallBefore;
          recAction = callValue >= 0 ? 'call' : 'fold';
          verdict = verdictForActionEv(actualNorm === 'call' ? callValue : 0, Math.max(0, callValue), potBefore, bb);
        }

        const recSizeBB =
          effStackBB <= 15
            ? effStackBB
            : facingRaises === 0
              ? heroPosition === 'SB'
                ? 3
                : 2.5
              : Math.min(effStackBB, Number((facingBetBB * 3).toFixed(1)));
        const recLabel =
          recAction === 'raise'
            ? effStackBB <= 15
              ? `全下 (${recSizeBB}BB)`
              : `加注至 ${recSizeBB}BB`
            : ACTION_NAME_ZH[recAction];

        let analysis: string;
        let suggestion: string;

        const facingContext =
          context.coldFacingThreeBet ? '尚未主动入池，面对 ' + facingBetBB + 'BB 的 3-Bet（冷接节点）'
            : facingRaises === 0 ? '翻前未遭加注' : '面对 ' + facingRaises + ' 次加注，当前为 ' + facingBetBB + 'BB';

        if (!context.canRaise && toCallBefore > 0) {
          analysis = '在 ' + heroPositionLabel + ' 位持 ' + canonicalHand + '，剩余可跟注额为 ' +
            toCallBefore + '。当前不能再加注，跟注所需胜率为 ' + (potOdds * 100).toFixed(1) + '%。';
          if (share != null) analysis += '按假设范围抽样，预计底池份额为 ' + (share * 100).toFixed(1) + '%。';
          suggestion = '结合对手全下范围与有效筹码，参考行动为「' + recLabel + '」。';
        } else if (context.coldFacingThreeBet && context.canRaise) {
          analysis = facingContext + '。原开池者仍可能再加注，当前基准不安排冷跟。';
          suggestion = '在 ' + heroPositionLabel + ' 位持 ' + canonicalHand + '，优先选择「' + recLabel + '」。';
        } else if (verdict === 'optimal') {
          analysis = `在 ${heroPositionLabel} 位持 ${canonicalHand}（${facingContext}，有效筹码 ${effStackBB}BB），翻前基准为加注 ${Math.round(mix.raise * 100)}% / ${toCallBefore === 0 ? '过牌' : '跟注'} ${Math.round(mix.call * 100)}% / 弃牌 ${Math.round(mix.fold * 100)}%。你的「${pt.actionLabel}」契合标准位置范围。`;
          suggestion = '翻前范围执行扎实，保持相同位置纪律即可。';
        } else if (actualNorm === 'call' && facingRaises === 0 && mix.raise >= 0.55) {
          analysis = `在 ${heroPositionLabel} 位持 ${canonicalHand} 选择了翻前平跟（Limp），但 GTO 建议高达 ${Math.round(mix.raise * 100)}% 主动加注。平跟既放弃了直接收盲注的弃牌率，也容易把牌拖入多人底池降低胜率实现。`;
          suggestion = `改用公开加注至 ${recSizeBB}BB 拿回主动权，隔离弱范围并简化翻后决策。`;
        } else if (actualNorm === 'fold' && mix.raise + mix.call >= 0.7) {
          analysis = `在 ${heroPositionLabel} 位持 ${canonicalHand} 过早弃牌（GTO 继续频率 ${Math.round((mix.raise + mix.call) * 100)}%），在面对 ${facingBetBB.toFixed(1)}BB 下注时弃掉了具备足够底池赔率与可玩性的起手牌。`;
          suggestion = `该手牌处于标准防守/反攻区间，建议优先采用「${recLabel}」。`;
        } else if (mix.fold >= 0.72) {
          analysis = `在 ${heroPositionLabel} 位持 ${canonicalHand}，${facingContext}仍强行入池，但该位置 GTO 弃牌率达 ${Math.round(mix.fold * 100)}%。这类边缘牌在被反压制时容易在翻后支付大底池。`;
          suggestion = '翻前果断弃牌止损，把筹码留给后位或踢脚更强的组合。';
        } else {
          analysis = `在 ${heroPositionLabel} 位持 ${canonicalHand}，你的「${pt.actionLabel}」在 GTO 中占比约 ${Math.round(chosenFreq * 100)}%，当前基准的首选行动为「${recLabel}」。`;
          suggestion = `下次在类似筹码深度（${effStackBB}BB）下，可优先选择「${recLabel}」。`;
        }

        decision = {
          step: pt.step,
          street: pt.street,
          actualActionType: pt.actionType,
          actualActionLabel: pt.actionLabel,
          recommendedAction: recAction,
          recommendedLabel: recLabel,
          verdict,
          verdictLabel: VERDICT_LABELS[verdict],
          evidence: {
            ...context,
            effectiveStackChips: effStackNow,
            potBefore,
            toCall: toCallBefore,
            potOddsPct: Number((potOdds * 100).toFixed(1)),
            mdfPct: Number((mdf * 100).toFixed(1)),
            ...lines, showdownEquity: share,
            estimatedEquityPct: share == null ? null : Number((share * 100).toFixed(1)),
            preflopMix: {
              raise: Math.round(mix.raise * 100),
              call: Math.round(mix.call * 100),
              fold: Math.round(mix.fold * 100),
            },
            betToPotPct,
            spr,
            facingRaises,
            facingBetBB,
            effectiveStackBB: effStackBB,
            isHeadsUp,
            heroIsPfa: false,
            drawLabel: null,
          },
          analysis,
          suggestion,
        };
      } else {
        const board = record.communityCards.slice(0, pt.street === 'flop' ? 3 : pt.street === 'turn' ? 4 : 5);
        const strategy = postflopStrategy({
          ...context, ...lines, bigBlind: bb, holeCards: heroHoleCards, board, pot: potBefore, toCall: toCallBefore,
          raises: streetRaises, heroIsPfa, stackBehind: heroStackNow,
        });
        const verdict = gradePostflop(strategy, actualNorm, betToPotPct, pt.amountAdded);
        const estimatedEquityPct = Number((strategy.equity * 100).toFixed(1));
        decision = {
          step: pt.step,
          street: pt.street,
          actualActionType: pt.actionType,
          actualActionLabel: pt.actionLabel,
          recommendedAction: strategy.recommendedAction,
          recommendedLabel: strategy.recommendedLabel,
          verdict,
          verdictLabel: VERDICT_LABELS[verdict],
          evidence: {
            ...context, ...lines, actionChips: pt.amountAdded, cfr: strategy.cfr, effectiveStackChips: heroStackNow, potBefore, toCall: toCallBefore,
            potOddsPct: Number((potOdds * 100).toFixed(1)),
            mdfPct: Number((mdf * 100).toFixed(1)),
            showdownEquity: strategy.equity, guaranteedSplit: strategy.guarantee === 'split',
            estimatedEquityPct, preflopMix: null, postflopMix: strategy.mix, betToPotPct, spr,
            facingRaises: streetRaises,
            facingBetBB: Number((streetCurrentBet / bb).toFixed(1)),
            effectiveStackBB: effStackBB, isHeadsUp, heroIsPfa, drawLabel: strategy.drawLabel,
          },
          analysis: '估算胜率 ' + estimatedEquityPct + '%。' + strategy.analysis +
            (verdict === 'unpriced' ? '实际下注为树外尺度，未计算该行动的 EV，不计入评分。'
              : actualNorm === 'raise' && (betToPotPct ?? 0) > 150 && !strategy.strongMade && !toCallBefore
              ? '这次下注超过底池的 1.5 倍，需要更多弃牌才能回本。' : ''),
          suggestion: strategy.suggestion,
        };
      }

      const dList = streetDecisionsMap.get(pt.street) ?? [];
      dList.push(decision);
      streetDecisionsMap.set(pt.street, dList);
    }
  }

  const streets: HandReviewStreetSection[] = [];
  for (const st of streetOrder) {
    const events = streetEventsMap.get(st);
    if (!events || events.length === 0) continue;
    const boardCount = st === 'preflop' ? 0 : st === 'flop' ? 3 : st === 'turn' ? 4 : 5;
    const boardCards = record.communityCards.slice(0, boardCount);
    const bounds = streetPotBounds.get(st) ?? { start: 0, end: record.pot };
    streets.push({
      street: st,
      streetLabel: STREET_LABELS[st],
      boardCards,
      boardSummary: describeBoardTexture(boardCards),
      potStart: bounds.start,
      potEnd: bounds.end,
      events,
      heroDecisions: streetDecisionsMap.get(st) ?? [],
    });
  }

  const allDecisions = streets.flatMap((s) => s.heroDecisions);
  const optimalDecisions = allDecisions.filter((d) => d.verdict === 'optimal');
  const mistakes = allDecisions.filter((d) => d.verdict === 'mistake');
  const inaccuracies = allDecisions.filter((d) => d.verdict === 'inaccuracy');

  // Showdown opponent evidence (only public/revealed cards!)
  const showdownOpponents = record.players
    .filter((p) => p.id !== heroId && p.revealed && p.holeCards && p.holeCards.length === 2)
    .map((p) => {
      const ev =
        record.communityCards.length >= 3
          ? evaluateBestHand([...p.holeCards!, ...record.communityCards])
          : null;
      return {
        id: p.id,
        name: p.name,
        position: positionMap.get(p.id),
        holeCards: p.holeCards!,
        handName: ev?.categoryName ?? '已亮牌',
        netChange: p.netChange,
        isWinner: winnerIds.has(p.id),
      };
    });

  const participants = [...record.players]
    .sort((a, b) => a.seatIndex - b.seatIndex)
    .map((p) => ({
      id: p.id,
      name: p.name,
      position: positionMap.get(p.id) ?? 'MP',
      isHero: p.id === heroId,
      folded: p.folded,
      netChange: p.netChange,
    }));

  // Synthesize Strengths & Lessons from BOTH wins and losses!
  const strengthsFound: string[] = [];
  const lessonsLearned: string[] = [];

  for (const d of optimalDecisions.slice(0, 2)) {
    strengthsFound.push(
      `${STREET_LABELS[d.street as keyof typeof STREET_LABELS] ?? d.street}「${d.actualActionLabel}」：${d.suggestion}`
    );
  }
  if (outcome === 'win' && wonByFold && strengthsFound.length < 2) {
    strengthsFound.push('通过持续施压迫使对手弃牌，无需摊牌直接兑现底池权益。');
  }
  if (strengthsFound.length === 0) {
    strengthsFound.push('完整保留了本局各街的下注尺度与赔率证据，可用于对比下一局同类场景。');
  }

  for (const m of mistakes.slice(0, 2)) {
    lessonsLearned.push(
      `[${STREET_LABELS[m.street as keyof typeof STREET_LABELS] ?? m.street}关键失误] ${m.analysis} → ${m.suggestion}`
    );
  }
  for (const inc of inaccuracies.slice(0, Math.max(0, 2 - lessonsLearned.length))) {
    lessonsLearned.push(
      `[${STREET_LABELS[inc.street as keyof typeof STREET_LABELS] ?? inc.street}可优化] ${inc.analysis} → ${inc.suggestion}`
    );
  }

  if (lessonsLearned.length === 0) {
    if (outcome === 'loss') {
      lessonsLearned.push(
        '过程无明显数学错误：本局亏损属于标准牌面波动（Cooler / Variance）。切勿因为单手输赢而动摇正确的赔率与位置决策。'
      );
    } else {
      lessonsLearned.push(
        '本局决策整体贴合 GTO 基准；赢局同样要复核对手是否还有更宽的支付范围，避免下次在相似牌面少收价值。'
      );
    }
  }

  // Pick the most instructive poker teaching module based on the pivotal decision
  const pivotal = mistakes[0] ?? inaccuracies[0] ?? allDecisions[allDecisions.length - 1] ?? null;
  const teaching = buildTeachingPoint(pivotal, outcome, heroPosition);

  const netBB = Number((heroNet / bb).toFixed(1));
  const headline =
    outcome === 'win'
      ? mistakes.length > 0
        ? `赢下底池（+${heroNet}），但过程中存在 ${mistakes.length} 处高风险漏损值得复盘`
        : inaccuracies.length > 0
          ? `顺利拿下底池（+${heroNet}），局部尺度仍有增值空间`
          : `赢下底池（+${heroNet}），已评分行动未见明显偏差`
      : outcome === 'split'
        ? `平分底池（${heroNet >= 0 ? '+' : ''}${heroNet}），复核关键街尺度与赔率`
        : mistakes.length > 0
          ? `本局失利（${heroNet}），核心漏损集中在 ${mistakes.length} 处负期望节点`
          : `本局失利（${heroNet}），已评分行动未见明显偏差`;

  const unpriced = allDecisions.filter(d => d.verdict === 'unpriced').length;
  const overallSummary = `你在 ${heroPositionLabel} 位持 ${canonicalHand ?? '底牌'}${heroFinalEval ? `（最终成牌：${heroFinalEval.categoryName}）` : ''}，全场共记录 ${allDecisions.length} 次关键表态：精准 ${optimalDecisions.length} 次、可接受 ${allDecisions.filter((d) => d.verdict === 'acceptable').length} 次、偏差 ${inaccuracies.length} 次、失误 ${mistakes.length} 次${unpriced ? '、未评分 ' + unpriced + ' 次' : ''}。`;

  const sessionProfileContext = buildSessionProfileContext(
    record,
    heroId,
    allDecisions,
    params.profiler
  );

  if (sessionProfileContext?.exploitativeNotes.length) {
    lessonsLearned.push(sessionProfileContext.exploitativeNotes[0]);
  }

  return {
    handNumber: record.handNumber,
    timestamp: record.timestamp,
    outcome,
    wonByFold,
    netChips: heroNet,
    netBB,
    pot: record.pot,
    smallBlind: record.smallBlind,
    bigBlind: record.bigBlind,
    heroId,
    heroName: heroSnap.name,
    heroPosition: heroPositionLabel,
    heroHoleCards,
    canonicalHand,
    heroFinalHandName: heroFinalEval?.categoryName ?? null,
    communityCards: [...record.communityCards],
    showdownOpponents,
    participants,
    headline,
    overallSummary,
    streets,
    strengthsFound,
    lessonsLearned: lessonsLearned.slice(0, 4),
    teaching,
    sessionProfileContext,
  };
}

function buildTeachingPoint(
  pivotal: HandReviewHeroDecision | null,
  outcome: 'win' | 'loss' | 'split',
  heroPosition: GtoPosition
): HandReviewTeachingPoint {
  if (!pivotal) {
    return {
      topic: '结果导向 vs 过程导向（EV 思维）',
      principle: '德州扑克短期受发牌波动支配，评判一手牌好坏的唯一标准是在信息不完备下是否做出了长期正期望（+EV）决策。',
      formulaOrRule: '长期盈利 = Σ(每次正期望决策的 EV 累积) - 波动情绪漏损',
      nextHandDrill: '下一局无论输赢，先检查自己在翻前是否符合位置范围、面对下注是否核算了底池赔率。',
    };
  }

  if (pivotal.street === 'preflop') {
    if (pivotal.evidence.coldFacingThreeBet && pivotal.evidence.canRaise) {
      return {
        topic: '冷接 3-Bet 与开池后防守',
        principle: '前面已经有人开池和再加注，身后还有玩家可以继续施压。冷跟的代价包括被再次加注后弃牌的风险。',
        formulaOrRule: '默认冷接范围以 4-Bet 或弃牌为主。原开池者面对 3-Bet 时另有跟注范围。',
        nextHandDrill: '面对 3-Bet 先分清自己是否已开池，再核对位置、尺度与有效筹码。',
      };
    }
    if (pivotal.actualActionType === 'call' && pivotal.recommendedAction === 'raise' && !pivotal.evidence.facingRaises) {
      return {
        topic: '为什么翻前应「加注或弃牌」而非平跟（Limp）',
        principle: '翻前公开平跟放弃了直接赢下盲注的弃牌率，还让后位玩家低成本看翻牌、放大多人底池的不可控性。',
        formulaOrRule: '标准公开加注尺度 = 2.5BB（BTN/CO/HJ/UTG）或 3BB（SB）+ 每多 1 位平跟者 +1BB',
        nextHandDrill: `下一次在 ${heroPosition} 位拿到可玩起手牌时，尝试用公开加注替代平跟，体会翻后握有主动权的优势。`,
      };
    }
    return {
      topic: '位置优势与翻前起手牌纪律',
      principle: '位置越靠后，你看到的对手信息越完整，可盈利的起手牌范围越宽；前位松散入池往往在翻后陷入被压制困局。',
      formulaOrRule: '开池宽度递增顺序为 UTG < HJ < CO < BTN',
      nextHandDrill: '前位只保留强对子、大高张与强同花连张；边缘投机牌集中放到 CO / BTN 位再施压。',
    };
  }

  if (pivotal.evidence.toCall > 0) {
    return {
      topic: '底池赔率与胜率实现',
      principle: '先算跟注所需的胜率，再评估对手的下注范围。若后续还可能面对下注，需结合位置、剩余筹码和人数判断能否实现胜率。',
      formulaOrRule: '跟注所需胜率 = 跟注额 ÷（当前可赢底池 + 跟注额）',
      nextHandDrill: `记住三个常用速算锚点：半池需 25% 胜率、2/3 池需 28.6%、满池需 33.3%，下次面对下注先心算再按键。`,
    };
  }

  if (pivotal.street === 'river') {
    return {
      topic: '河牌极化下注与阻断牌效应（Blockers）',
      principle: '河牌没有后续发牌，下注范围应高度极化：用领先对手跟注范围的强牌打价值，用阻断对手强牌的错失听牌平衡诈唬。',
      formulaOrRule: '河牌最优诈唬占比 α = 下注额 ÷ (底池 + 2 × 下注额)（如 75% 池对应约 30% 诈唬）',
      nextHandDrill: '河牌决定偷池前先看自己手里是否拿着同花 A/K 或关键顺子阻断牌；中等牌优先过牌抓鸡。',
    };
  }

  return {
    topic: outcome === 'win' ? '价值最大化与牌面纹理保护' : '多街底池控制与听牌赔率',
    principle: '干燥高张面适合小尺度高频持续施压；湿润连张/同花听牌面则应放大价值与半诈唬尺度，拒绝给对手廉价听牌赔率。',
    formulaOrRule: '干燥面 C-Bet ≈ 33% 底池 · 湿润听牌面价值/保护下注 ≈ 66%–75% 底池',
    nextHandDrill: '发下翻牌后先花 2 秒判断「干燥高张」还是「湿润连张」，再决定下注尺度或过牌控池。',
  };
}
