import { useEffect, useMemo, useState } from 'react';
import {
  buildGtoSpotWorkbench,
  buildSpotAnalysisRequestPayload,
  collectReportHeroDecisions,
  createFallbackPreflopDecision,
  inferRecommendedNodeLockPreset,
  NODE_LOCK_PRESETS,
  type GtoEvGrade,
  type GtoNodeLockRequest,
  type GtoNodeLockResponse,
  type GtoSpotWorkbenchData,
  type NodeLockExploitResult,
  type NodeLockPresetId,
} from '../shared/gtoWorkbench';
import type { HandReviewReport, HandReviewSessionContext } from '../shared/types';
import { RangeStrategyMatrix } from './RangeStrategyMatrix';

const SERVER_BASE_URL = (
  (import.meta.env.VITE_SERVER_URL as string | undefined) ?? ''
)
  .trim()
  .replace(/\/+$/, '');

function getGtoApiUrl(path: string): string {
  return SERVER_BASE_URL ? `${SERVER_BASE_URL}${path}` : path;
}

interface GtoSpotInspectorProps {
  report: HandReviewReport;
  roomId?: string;
  sessionProfileContext?: HandReviewSessionContext;
  viewMode: 'gto' | 'nodelock';
  selectedStep: number | null;
  onSelectStep: (step: number) => void;
  /**
   * Optional hook for backend `/api/gto/node-lock` integration.
   * When omitted, automatically calls POST /api/gto/node-lock with instant local fallback.
   */
  onRequestBackendNodeLock?: (req: GtoNodeLockRequest) => Promise<GtoNodeLockResponse>;
}

const EV_GRADE_COLOR: Record<GtoEvGrade, string> = {
  unavailable: 'text-[#98A49F]',
  best: 'text-[#8CC9AA]',
  good: 'text-[#8CC9AA]',
  inaccuracy: 'text-[#E8CF96]',
  mistake: 'text-[#D4A853]',
  blunder: 'text-[#E07A7A]',
};

const PRESET_ORDER: NodeLockPresetId[] = [
  'over_fold',
  'calling_station',
  'over_bluff',
  'passive_limper',
];

export function GtoSpotInspector({
  report,
  roomId,
  sessionProfileContext,
  viewMode,
  selectedStep,
  onSelectStep,
  onRequestBackendNodeLock,
}: GtoSpotInspectorProps) {
  const allDecisions = useMemo(() => {
    const recorded = collectReportHeroDecisions(report);
    // A blind can consume the entire stack. Do not invent a raise for a player who never acted.
    if (recorded.length || report.streets.some(street => street.events.length > 0)) return recorded;
    return [createFallbackPreflopDecision(report)];
  }, [report]);

  const activeEntry = useMemo(() => {
    if (allDecisions.length === 0) return null;
    if (selectedStep !== null) {
      const found = allDecisions.find((item) => item.decision.step === selectedStep);
      if (found) return found;
    }
    // Prefer the highest-impact mistake/inaccuracy decision by default
    const prioritized = [...allDecisions].sort((a, b) => {
      const rank = (v: string) =>
        v === 'mistake' ? 4 : v === 'inaccuracy' ? 3 : v === 'acceptable' ? 2 : 1;
      return rank(b.decision.verdict) - rank(a.decision.verdict);
    });
    return prioritized[0];
  }, [allDecisions, selectedStep]);

  const inferred = useMemo(
    () => inferRecommendedNodeLockPreset(sessionProfileContext),
    [sessionProfileContext]
  );

  const [presetId, setPresetId] = useState<NodeLockPresetId>(inferred.presetId);
  const [deviationPct, setDeviationPct] = useState<number>(inferred.observedDeviationPct);
  const [sampleHands, setSampleHands] = useState<number>(inferred.sampleHands);
  const [selectedOpponentId, setSelectedOpponentId] = useState<string>(
    inferred.targetOpponent?.playerId ?? 'custom'
  );
  const [matrixCompareMode, setMatrixCompareMode] = useState<'exploit' | 'gto'>('exploit');

  // Re-sync defaults when switching to a different hand or session context updates
  useEffect(() => {
    setPresetId(inferred.presetId);
    setDeviationPct(inferred.observedDeviationPct);
    setSampleHands(inferred.sampleHands);
    setSelectedOpponentId(inferred.targetOpponent?.playerId ?? 'custom');
  }, [report.handNumber, inferred.presetId, inferred.observedDeviationPct, inferred.sampleHands, inferred.targetOpponent?.playerId]);

  const selectedOpponent = useMemo(() => {
    if (selectedOpponentId === 'custom') return null;
    return (
      sessionProfileContext?.opponentReads.find((o) => o.playerId === selectedOpponentId) ?? null
    );
  }, [selectedOpponentId, sessionProfileContext]);

  const localWorkbench: GtoSpotWorkbenchData | null = useMemo(() => {
    if (!activeEntry) return null;
    return buildGtoSpotWorkbench({
      report,
      decision: activeEntry.decision,
      sessionProfileContext,
      nodeLockPreset: presetId,
      observedDeviationPct: deviationPct,
      sampleHands,
      targetPlayerName: selectedOpponent?.playerName ?? '自定义对手模型',
    });
  }, [
    report,
    activeEntry,
    sessionProfileContext,
    presetId,
    deviationPct,
    sampleHands,
    selectedOpponent,
  ]);

  const [serverSpotData, setServerSpotData] = useState<GtoSpotWorkbenchData | null>(null);
  const [serverExploit, setServerExploit] = useState<NodeLockExploitResult | null>(null);

  // Hydrate live server 3-tier GTO solver (POST /api/gto/spot-analysis)
  useEffect(() => {
    setServerSpotData(null);
    if (!activeEntry) {
      return;
    }
    let cancelled = false;
    const payload = buildSpotAnalysisRequestPayload(report, activeEntry.decision, roomId);
    fetch(getGtoApiUrl('/api/gto/spot-analysis'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { ok?: boolean; data?: GtoSpotWorkbenchData } | null) => {
        if (!cancelled && json?.ok && json.data) {
          setServerSpotData(json.data);
        }
      })
      .catch(() => {
        // Silent graceful fallback to deterministic local engine
      });
    return () => {
      cancelled = true;
    };
  }, [report, activeEntry, roomId]);

  // Hydrate live server Bayesian RNR Node-Lock solver (POST /api/gto/node-lock)
  useEffect(() => {
    setServerExploit(null);
    if (!activeEntry || viewMode !== 'nodelock' || activeEntry.decision.evidence.canRaise === false) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const spotRequest = buildSpotAnalysisRequestPayload(report, activeEntry.decision, roomId);
      const nodeLockReq: GtoNodeLockRequest = {
        spotRequest,
        presetId,
        targetPlayerId: selectedOpponent?.playerId,
        targetPlayerName: selectedOpponent?.playerName ?? '自定义对手模型',
        observedDeviationPct: deviationPct,
        sampleHands,
        priorStrengthKappa: 16,
      };
      const requester = onRequestBackendNodeLock
        ? onRequestBackendNodeLock(nodeLockReq)
        : fetch(getGtoApiUrl('/api/gto/node-lock'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(nodeLockReq),
          }).then(
            (res): Promise<GtoNodeLockResponse> =>
              res.ok ? (res.json() as Promise<GtoNodeLockResponse>) : Promise.resolve({ ok: false })
          );

      void requester
        .then((json) => {
          if (!cancelled && json?.ok && json.exploit) {
            setServerExploit(json.exploit);
          }
        })
        .catch(() => {
          // Silent graceful fallback to deterministic local Node-Lock
        });
    }, 140);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    report,
    activeEntry,
    roomId,
    viewMode,
    presetId,
    deviationPct,
    sampleHands,
    selectedOpponent,
    onRequestBackendNodeLock,
  ]);

  const workbench: GtoSpotWorkbenchData | null = useMemo(() => {
    if (!localWorkbench) return null;
    const matchesServerSpot =
      serverSpotData &&
      serverSpotData.handNumber === localWorkbench.handNumber &&
      serverSpotData.decisionStep === localWorkbench.decisionStep;
    const mergedBase = matchesServerSpot
      ? {
          ...localWorkbench,
          source: serverSpotData.source,
          solverMeta: serverSpotData.solverMeta,
          evBasis: serverSpotData.evBasis,
          bestActionEvBB: serverSpotData.bestActionEvBB,
          heroActionEvBB: serverSpotData.heroActionEvBB,
          evLossBB: serverSpotData.evLossBB,
          evLossPctPot: serverSpotData.evLossPctPot,
          evGrade: serverSpotData.evGrade,
          evGradeLabel: serverSpotData.evGradeLabel,
          actionOptions: serverSpotData.actionOptions,
          gtoMatrix: serverSpotData.gtoMatrix,
        }
      : localWorkbench;
    return serverExploit && activeEntry?.decision.evidence.canRaise !== false
      ? {
          ...mergedBase,
          exploit: serverExploit,
        }
      : mergedBase;
  }, [localWorkbench, serverSpotData, serverExploit, activeEntry]);

  if (!activeEntry || !workbench) {
    return (
      <div className="border-y border-white/[0.08] py-8 text-center text-xs text-[#7E8883]">
        本局暂无可供 GTO 求解的 Hero 主动决策节点（例如翻前自动盲注结束）。
      </div>
    );
  }

  const mostFrequent = workbench.actionOptions.find(o => o.isRecommended);
  const handleSelectOpponentRead = (opponentId: string) => {
    setSelectedOpponentId(opponentId);
    if (opponentId === 'custom') return;
    const opp = sessionProfileContext?.opponentReads.find((o) => o.playerId === opponentId);
    if (!opp) return;
    const mapped = inferRecommendedNodeLockPreset({
      heroTableImage: null,
      exploitativeNotes: [],
      opponentReads: [opp],
    });
    setPresetId(mapped.presetId);
    setDeviationPct(mapped.observedDeviationPct);
    setSampleHands(mapped.sampleHands);
  };

  const handleSelectPreset = (nextPreset: NodeLockPresetId) => {
    setPresetId(nextPreset);
    setDeviationPct(NODE_LOCK_PRESETS[nextPreset].defaultDeviationPct);
  };

  return (
    <div data-testid={`gto-workbench-${viewMode}`} className="space-y-5">
      {/* Decision Node Switcher Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] text-[#7E8883]">决策节点</span>
          {allDecisions.map(({ streetLabel, decision }) => {
            const isActive = decision.step === activeEntry.decision.step;
            const dotTone =
              decision.verdict === 'optimal'
                ? 'bg-[#8CC9AA]'
                : decision.verdict === 'acceptable'
                  ? 'bg-[#E8CF96]'
                  : decision.verdict === 'inaccuracy'
                    ? 'bg-[#D4A853]'
                    : decision.verdict === 'unpriced' ? 'bg-[#98A49F]' : 'bg-[#E07A7A]';

            return (
              <button
                key={`node-${decision.step}`}
                type="button"
                data-testid={`gto-node-btn-${decision.step}`}
                onClick={() => onSelectStep(decision.step)}
                className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-[11px] transition-colors cursor-pointer ${
                  isActive
                    ? 'border-[#D4A853]/65 bg-[#D4A853]/[0.1] font-semibold text-[#E8CF96]'
                    : 'border-white/[0.08] bg-transparent text-[#9AA5A0] hover:border-white/[0.18] hover:text-white'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${dotTone}`} aria-hidden="true" />
                <span>{streetLabel}</span>
                <span className="font-mono-num text-[10px] text-[#7E8883]">#{decision.step}</span>
                <span>{decision.actualActionLabel}</span>
              </button>
            );
          })}
        </div>

        <span className="font-mono-num text-[10px] text-[#7D8782]">
          {workbench.displayBoard} · {workbench.heroPosition}
          {workbench.heroCanonicalHand ? ` · ${workbench.heroCanonicalHand}` : ''}
        </span>
      </div>

      {/* ================================================================== */}
      {/* VIEW MODE 1: GTO EQUILIBRIUM MATRIX & EV/BLOCKER WORKBENCH         */}
      {/* ================================================================== */}
      {viewMode === 'gto' && (
        <div className="space-y-5">
          {/* Unboxed 5-Column Hairline EV & Range Geometry Ledger */}
          <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08] border-y border-white/[0.08] py-3">
            <div className="pb-2.5 sm:pb-0 sm:pr-3">
              <div className="text-[10px] text-[#7E8883]">{workbench.evBasis === 'cfr' ? '局部 CFR+ EV 损失' : workbench.evBasis === 'split' ? '平分底池 EV 损失' : '估算 EV 损失'}</div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span
                  className={`font-mono-num text-sm font-bold leading-none ${EV_GRADE_COLOR[workbench.evGrade]}`}
                >
                  {workbench.evLossBB == null ? '—' : workbench.evLossBB > 0 ? `-${workbench.evLossBB.toFixed(2)} BB` : '0.00 BB'}
                </span>
                <span className={`text-[11px] font-semibold ${EV_GRADE_COLOR[workbench.evGrade]}`}>
                  {workbench.evGradeLabel}
                </span>
              </div>
              <div className="mt-1 font-mono-num text-[10px] text-[#7D8782]">
                {workbench.evLossPctPot == null ? '部分行动价值未知' : '占底池 ' + workbench.evLossPctPot + '%'}
              </div>
            </div>

            <div className="pb-2.5 pl-3 sm:pb-0 sm:px-3">
              <div className="text-[10px] text-[#7E8883]">范围 / 坚果优势</div>
              <div className="mt-1 font-mono-num text-sm font-bold leading-none text-[#F3F1EC]">
                <span
                  className={
                    workbench.geometry.rangeAdvantagePct >= 0 ? 'text-[#8CC9AA]' : 'text-[#E07A7A]'
                  }
                >
                  {workbench.geometry.rangeAdvantagePct >= 0 ? '+' : ''}
                  {workbench.geometry.rangeAdvantagePct}%
                </span>
                <span className="mx-1 text-white/20">/</span>
                <span
                  className={
                    workbench.geometry.nutAdvantagePct >= 0 ? 'text-[#E8CF96]' : 'text-[#E07A7A]'
                  }
                >
                  {workbench.geometry.nutAdvantagePct >= 0 ? '+' : ''}
                  {workbench.geometry.nutAdvantagePct}%
                </span>
              </div>
              <div className="mt-1 truncate text-[10px] text-[#7D8782]">
                {workbench.geometry.boardTextureLabel}
              </div>
            </div>

            <div className="pt-2.5 sm:pt-0 sm:px-3">
              {workbench.evBasis === 'cfr' && mostFrequent ? (
                <>
                  <div className="text-[10px] text-[#7E8883]">局部策略最高频行动</div>
                  <div className="mt-1 text-sm font-semibold text-[#E8CF96]">{mostFrequent.label}</div>
                  <div className="mt-1 font-mono-num text-[10px] text-[#7D8782]">
                    频率 {mostFrequent.gtoFreqPct}%
                  </div>
                </>
              ) : activeEntry.decision.evidence.canRaise === false ? (
                <>
                  <div className="text-[10px] text-[#7E8883]">可选行动</div>
                  <div className="mt-1 text-sm font-semibold text-[#E8CF96]">
                    {activeEntry.decision.evidence.toCall ? '跟注或弃牌' : '过牌'}
                  </div>
                </>
              ) : (
                <>
                  <div className="text-[10px] text-[#7E8883]">几何下注尺度</div>
                  <div className="mt-1 font-mono-num text-sm font-bold leading-none text-[#E8CF96]">
                    {workbench.geometry.geometricSizing.betPotPct}% 池
                  </div>
                  <div className="mt-1 font-mono-num text-[10px] text-[#7D8782]">
                    剩余 {workbench.geometry.geometricSizing.streetsRemaining} 街等比打光
                  </div>
                </>
              )}
            </div>

            <div className="pt-2.5 pl-3 sm:pt-0 sm:px-3">
              <div className="text-[10px] text-[#7E8883]">跟注所需胜率</div>
              <div className="mt-1 font-mono-num text-sm font-bold leading-none text-[#F3F1EC]">
                {activeEntry.decision.evidence.toCall ? activeEntry.decision.evidence.potOddsPct + '%' : '无需跟注'}
              </div>
              <div className="mt-1 text-[10px] text-[#7D8782]">
                {activeEntry.decision.evidence.activeOpponents != null &&
                  '对手 ' + activeEntry.decision.evidence.activeOpponents + ' 人'}
              </div>
            </div>

            <div className="col-span-2 sm:col-span-1 pt-2.5 sm:pt-0 sm:pl-3">
              <div className="text-[10px] text-[#7E8883]">有效 SPR 区间</div>
              <div className="mt-1 font-mono-num text-sm font-bold leading-none text-[#F3F1EC]">
                {workbench.geometry.spr}
              </div>
              <div className="mt-1 text-[10px] text-[#7D8782]">
                {workbench.geometry.sprZoneLabel}
              </div>
            </div>
          </div>

          {/* 2-Column Workbench: 13x13 Matrix Left + Action EV & Blockers Right */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)]">
            <RangeStrategyMatrix
              cells={workbench.gtoMatrix}
              title={`${workbench.streetLabel} 策略参考矩阵 (13×13)`}
              subtitle={`${workbench.heroPosition} 视角`}
              mode="gto"
              heroCanonicalHand={workbench.heroCanonicalHand}
              testId="gto-equilibrium-matrix"
            />

            <div className="space-y-5">
              {/* Action EV & Frequency Breakdown Table */}
              <div className="space-y-2.5">
                <div className="flex items-baseline justify-between">
                  <h4 className="text-xs font-semibold text-[#EAE6DC]">
                    {workbench.evBasis === 'cfr' ? workbench.solverMeta.engineLabel + ' · 行动 EV' : '行动频率与估算 EV'}
                  </h4>
                  <span className="font-mono-num text-[10px] text-[#7E8883]">
                    {workbench.bestActionEvBB == null
                      ? '— 表示未求解'
                      : '最优 +' + workbench.bestActionEvBB.toFixed(2) + ' BB'}
                  </span>
                </div>

                {workbench.evBasis === 'range' && workbench.street === 'preflop' && (
                  <div className="text-[11px] leading-relaxed text-[#98A49F]" data-testid="preflop-call-ev-info">
                    按对手全下范围抽样估算跟注 EV{workbench.solverMeta.iterations ? '（' + workbench.solverMeta.iterations + ' 次）' : ''}。行动建议依据底池赔率和估算份额，频率来自翻前参考表。
                  </div>
                )}
                {workbench.evBasis === 'cfr' && (
                  <div className="text-[11px] leading-relaxed text-[#98A49F]" data-testid={workbench.street + '-cfr-info'}>
                    单挑 · {workbench.solverMeta.iterations} 轮
                    {workbench.solverMeta.buckets ? ' · ' + workbench.solverMeta.buckets + ' 个牌力组' : ''}
                    {workbench.street === 'flop' ? ' · 最多两次加注' : ' · 最多一次加注'}
                    {workbench.solverMeta.runouts && (
                      <div className="text-[#D9BF8B]">
                        {workbench.street === 'flop'
                          ? '抽取 ' + workbench.solverMeta.runouts + ' 组转河牌，排除持牌冲突。跟注 EV 考虑位置和剩余筹码，未展开后两街下注。'
                          : workbench.solverMeta.runouts === 48
                            ? '枚举全部合法河牌，按 8 类牌面求解河牌过牌或约 75% 池下注。'
                            : '按 ' + workbench.solverMeta.runouts + ' 张代表性河牌估算行动 EV。'}
                      </div>
                    )}
                    <div title="仅衡量当前下注树和分组内的收敛情况">
                      树内双方最优回应增益合计 {workbench.solverMeta.localGapPctPot?.toFixed(2)}% 池
                    </div>
                    <div>建议行动取策略中频率最高的一项。评分按这手牌的估算 EV 差计算，两者可能不同。矩阵其余格为参考频率。</div>
                  </div>
                )}
                <div className="divide-y divide-white/[0.06] border-y border-white/[0.08]">
                  {workbench.actionOptions.map((opt) => {
                    const barColor =
                      opt.key === 'raise'
                        ? '#C25959'
                        : opt.key === 'call'
                          ? '#579D7E'
                          : opt.key === 'check'
                            ? '#52708B'
                            : '#485258';

                    return (
                      <div
                        key={opt.id ?? `${opt.key}-${opt.sizePctPot ?? 'base'}`}
                        className={`py-2.5 px-2 space-y-1.5 ${
                          opt.isHeroAction ? 'bg-[#D4A853]/[0.06]' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2 w-2 shrink-0 rounded-[2px]"
                              style={{ backgroundColor: barColor }}
                              aria-hidden="true"
                            />
                            <span className="font-medium text-[#F3F1EC] truncate">{opt.label}</span>
                            {opt.isRecommended && (
                              <span className="text-[10px] font-semibold text-[#8CC9AA]">
                                建议行动
                              </span>
                            )}
                            {opt.isHeroAction && (
                              <span className="text-[10px] font-semibold text-[#D4A853]">
                                · 你选择
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-3 font-mono-num text-[11px] shrink-0">
                            <span className="text-[#C6D0CB]">{opt.id === 'off-tree' ? '—' : opt.gtoFreqPct + '%'}</span>
                            <span
                              className={`w-16 text-right font-semibold ${
                                opt.evBB == null ? 'text-[#98A49F]' : opt.evBB >= 0 ? 'text-[#8CC9AA]' : 'text-[#E07A7A]'
                              }`}
                            >
                              {opt.evBB == null ? '—' : (opt.evBB >= 0 ? '+' : '') + opt.evBB.toFixed(2) + ' BB'}
                            </span>
                          </div>
                        </div>

                        <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${opt.gtoFreqPct}%`,
                              backgroundColor: barColor,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Blocker / Unblocker Card Removal Ledger */}
              <div className="space-y-2.5">
                <div className="flex items-baseline justify-between">
                  <h4 className="text-xs font-semibold text-[#EAE6DC]">
                    阻断牌与非阻断效应 (Blocker / Unblocker)
                  </h4>
                  <span className="text-[10px] text-[#7E8883]">组合移除评估</span>
                </div>

                <div className="divide-y divide-white/[0.06] border-y border-white/[0.08]">
                  {workbench.blockers.map((blk) => {
                    const tone =
                      blk.impact === 'positive'
                        ? 'text-[#8CC9AA]'
                        : blk.impact === 'negative'
                          ? 'text-[#E07A7A]'
                          : 'text-[#9AA5A0]';
                    const dot =
                      blk.impact === 'positive'
                        ? 'bg-[#8CC9AA]'
                        : blk.impact === 'negative'
                          ? 'bg-[#E07A7A]'
                          : 'bg-[#7E8883]';

                    return (
                      <div key={blk.id} className="py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${dot}`} />
                            <span className={`font-semibold truncate ${tone}`}>{blk.title}</span>
                          </div>
                          {blk.cardRemovalPct > 0 && (
                            <span className="font-mono-num text-[11px] text-[#D4A853] shrink-0">
                              移除约 {blk.cardRemovalPct}%
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] leading-relaxed text-[#9DA7A2]">{blk.detail}</p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Range Structure Note */}
              <div className="border-t border-white/[0.08] pt-3 space-y-1">
                <div className="text-[11px] font-semibold text-[#E8CF96]">范围结构与尺度建议</div>
                <p className="text-xs leading-relaxed text-[#C6D0CB]">
                  {workbench.geometry.recommendedStructure}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* VIEW MODE 2: BAYESIAN NODE-LOCK EXPLOITATIVE LAB                   */}
      {/* ================================================================== */}
      {viewMode === 'nodelock' && workbench.exploit && (
        <div className="space-y-5">
          {/* Controls Strip: Opponent Selector + Node-Lock Leak Preset + Sliders */}
          <div className="space-y-3.5 border-b border-white/[0.08] pb-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11px] text-[#7E8883]">对手漏损锁定</span>
                {PRESET_ORDER.map((id) => {
                  const def = NODE_LOCK_PRESETS[id];
                  const active = presetId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={`nodelock-preset-${id}`}
                      onClick={() => handleSelectPreset(id)}
                      className={`rounded border px-2.5 py-1 text-[11px] transition-colors cursor-pointer ${
                        active
                          ? 'border-[#D4A853]/70 bg-[#D4A853]/[0.12] font-semibold text-[#E8CF96]'
                          : 'border-white/[0.08] bg-transparent text-[#9AA5A0] hover:border-white/[0.18] hover:text-white'
                      }`}
                    >
                      {def.shortLabel}
                    </button>
                  );
                })}
              </div>

              {/* Optional live session opponent quick-bind */}
              {sessionProfileContext && sessionProfileContext.opponentReads.length > 0 && (
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="text-[#7E8883]">同步本场对手</span>
                  <select
                    aria-label="选择本场对手画像"
                    value={selectedOpponentId}
                    onChange={(e) => handleSelectOpponentRead(e.target.value)}
                    className="rounded border border-white/[0.12] bg-[#090B0C] px-2 py-1 text-[11px] text-[#E8CF96] focus:border-[#D4A853] focus:outline-none"
                  >
                    {sessionProfileContext.opponentReads.map((opp) => (
                      <option key={opp.playerId} value={opp.playerId}>
                        {opp.playerName}（{opp.archetypeLabel} · {opp.handsObserved}局）
                      </option>
                    ))}
                    <option value="custom">自定义对手参数</option>
                  </select>
                </div>
              )}
            </div>

            {/* Sliders for Deviation Magnitude & Sample Size (Dirichlet Shrinkage) */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#9AA5A0]">
                    对手偏离幅度（{workbench.exploit.bayesianRead.metricLabel}）
                  </span>
                  <span className="font-mono-num text-[#E8CF96]">
                    GTO {workbench.exploit.bayesianRead.gtoBaselinePct}% → 观测{' '}
                    {workbench.exploit.bayesianRead.observedPct}% (+{deviationPct}%)
                  </span>
                </div>
                <input
                  type="range"
                  min={6}
                  max={40}
                  step={2}
                  value={deviationPct}
                  data-testid="nodelock-deviation-slider"
                  onChange={(e) => setDeviationPct(Number(e.target.value))}
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/[0.1] accent-[#D4A853]"
                />
              </label>

              <label className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#9AA5A0]">观测样本量 n（贝叶斯先验 κ=16 收缩）</span>
                  <span className="font-mono-num text-[#8CC9AA]">
                    {sampleHands} 手 · 剥削权重{' '}
                    {Math.round(workbench.exploit.bayesianRead.confidenceWeight * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={60}
                  step={2}
                  value={sampleHands}
                  data-testid="nodelock-sample-slider"
                  onChange={(e) => setSampleHands(Number(e.target.value))}
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/[0.1] accent-[#8CC9AA]"
                />
              </label>
            </div>
          </div>

          {/* 4-Column Unboxed Bayesian Dirichlet & EV Gain Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08] border-b border-white/[0.08] pb-3.5">
            <div className="pb-2.5 sm:pb-0 sm:pr-3">
              <div className="text-[10px] text-[#7E8883]">对手原始观测</div>
              <div className="mt-1 font-mono-num text-sm font-bold text-[#F3F1EC]">
                {workbench.exploit.bayesianRead.observedPct}%
              </div>
              <div className="mt-1 font-mono-num text-[10px] text-[#7D8782]">
                GTO 基准 {workbench.exploit.bayesianRead.gtoBaselinePct}%
              </div>
            </div>

            <div className="pb-2.5 pl-3 sm:pb-0 sm:px-3">
              <div className="text-[10px] text-[#7E8883]">贝叶斯后验修正</div>
              <div className="mt-1 font-mono-num text-sm font-bold text-[#E8CF96]">
                {workbench.exploit.bayesianRead.posteriorPct}%
              </div>
              <div className="mt-1 font-mono-num text-[10px] text-[#7D8782]">
                先验强度 κ={workbench.exploit.bayesianRead.priorKappa}
              </div>
            </div>

            <div className="pt-2.5 sm:pt-0 sm:px-3">
              <div className="text-[10px] text-[#7E8883]">安全剥削权重 w</div>
              <div className="mt-1 font-mono-num text-sm font-bold text-[#F3F1EC]">
                {Math.round(workbench.exploit.bayesianRead.confidenceWeight * 100)}%
              </div>
              <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className="h-full rounded-full bg-[#D4A853]"
                  style={{
                    width: `${Math.round(workbench.exploit.bayesianRead.confidenceWeight * 100)}%`,
                  }}
                />
              </div>
            </div>

            <div className="pt-2.5 pl-3 sm:pt-0 sm:pl-3">
              <div className="text-[10px] text-[#7E8883]">Node-Lock 启发式估算</div>
              <div
                data-testid="nodelock-ev-gain"
                className="mt-1 font-mono-num text-sm font-bold text-[#8CC9AA]"
              >
                +{workbench.exploit.evGainBB.toFixed(2)} BB
              </div>
              <div className="mt-1 font-mono-num text-[10px] text-[#7D8782]">
                频率偏移模型，未求解收益
              </div>
            </div>
          </div>

          {/* 2-Column Exploit Matrix vs GTO/Exploit Diff Table */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)]">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2 text-[11px]">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    data-testid="nodelock-matrix-mode-exploit"
                    onClick={() => setMatrixCompareMode('exploit')}
                    className={`cursor-pointer transition-colors ${
                      matrixCompareMode === 'exploit'
                        ? 'font-semibold text-[#E8CF96]'
                        : 'text-[#7E8883] hover:text-white'
                    }`}
                  >
                    剥削反制矩阵
                  </button>
                  <span aria-hidden="true" className="text-white/15">|</span>
                  <button
                    type="button"
                    data-testid="nodelock-matrix-mode-gto"
                    onClick={() => setMatrixCompareMode('gto')}
                    className={`cursor-pointer transition-colors ${
                      matrixCompareMode === 'gto'
                        ? 'font-semibold text-[#E8CF96]'
                        : 'text-[#7E8883] hover:text-white'
                    }`}
                  >
                    对照 GTO 基准
                  </button>
                </div>
                <span className="text-[10px] text-[#7E8883]">
                  {matrixCompareMode === 'exploit' ? '顶部金线标示显著调频手牌' : '未锁定均衡对照组'}
                </span>
              </div>

              <RangeStrategyMatrix
                cells={
                  matrixCompareMode === 'exploit'
                    ? workbench.exploit.exploitMatrix
                    : workbench.gtoMatrix
                }
                title={
                  matrixCompareMode === 'exploit'
                    ? `Node-Lock 剥削矩阵 · ${NODE_LOCK_PRESETS[presetId].shortLabel}`
                    : 'GTO 均衡基准矩阵'
                }
                mode={matrixCompareMode}
                heroCanonicalHand={workbench.heroCanonicalHand}
                testId="nodelock-range-matrix"
              />
            </div>

            <div className="space-y-5">
              {/* GTO vs Node-Lock Action Frequency Shift Table */}
              <div className="space-y-2.5">
                <div className="flex items-baseline justify-between">
                  <h4 className="text-xs font-semibold text-[#EAE6DC]">
                    GTO 均衡 vs 剥削反制频率对照
                  </h4>
                  <span className="font-mono-num text-[10px] text-[#7E8883]">
                    {workbench.heroCanonicalHand ?? '全范围均值'}
                  </span>
                </div>

                <div className="divide-y divide-white/[0.06] border-y border-white/[0.08]">
                  {workbench.exploit.actionDiffs.map((diff) => {
                    const deltaTone =
                      diff.deltaPct > 0
                        ? 'text-[#8CC9AA]'
                        : diff.deltaPct < 0
                          ? 'text-[#E07A7A]'
                          : 'text-[#7E8883]';
                    return (
                      <div
                        key={diff.key}
                        data-testid={`nodelock-diff-${diff.key}`}
                        className="flex items-center justify-between gap-2 py-2.5 text-xs"
                      >
                        <span className="font-medium text-[#F3F1EC]">{diff.label}</span>
                        <div className="flex items-center gap-3 font-mono-num text-[11px]">
                          <span className="text-[#8B9590]">GTO {diff.gtoFreqPct}%</span>
                          <span aria-hidden="true" className="text-white/25">→</span>
                          <span className="font-semibold text-[#E8CF96]">
                            剥削 {diff.exploitFreqPct}%
                          </span>
                          <span className={`w-12 text-right font-semibold ${deltaTone}`}>
                            {diff.deltaPct > 0
                              ? `+${diff.deltaPct}%`
                              : diff.deltaPct < 0
                                ? `${diff.deltaPct}%`
                                : '0%'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Counter-Strategy Explanation */}
              <div className="space-y-2 border-b border-white/[0.08] pb-4">
                <h4 className="text-xs font-semibold text-[#8CC9AA]">Node-Lock 剥削逻辑</h4>
                <p className="text-xs leading-relaxed text-[#C6D0CB]">
                  {workbench.exploit.counterStrategySummary}
                </p>
              </div>

              {/* Margin of Safety & Anti-Overfitting Guidance */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-[#E8CF96]">
                  安全边际与防反剥削 (Margin of Safety)
                </h4>
                <p className="text-xs leading-relaxed text-[#9DA7A2]">
                  {workbench.exploit.marginOfSafetyWarning}
                </p>
                <div className="font-mono-num text-[10px] text-[#7D8782] pt-1">
                  {workbench.exploit.bayesianRead.shrinkageNote}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
