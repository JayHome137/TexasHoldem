import type { PlaystyleShiftAnalysis, PlaystyleWindowStats } from '../shared/playstyleShift';

interface PlaystyleShiftPanelProps {
  analysis: PlaystyleShiftAnalysis;
  title?: string;
  subtitle?: string;
  compact?: boolean;
  testId?: string;
}

function formatDelta(val: number | null, suffix = '%'): string {
  if (val === null || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val}${suffix}`;
}

function deltaTone(val: number | null, inverse = false): string {
  if (val === null || val === 0) return 'text-[#9AA5A0]';
  const positive = inverse ? val < 0 : val > 0;
  return positive ? 'text-[#8CC9AA]' : 'text-[#E07A7A]';
}

function formatBbPer100(val: number): string {
  return `${val > 0 ? '+' : ''}${val}`;
}

function StatMini({
  label,
  overall,
  recent,
}: {
  label: string;
  overall: PlaystyleWindowStats;
  recent: PlaystyleWindowStats;
}) {
  return (
    <div className="space-y-0.5 py-2 sm:px-2.5 sm:first:pl-0 sm:last:pr-0">
      <div className="text-[10px] text-[#7E8883] whitespace-nowrap">{label}</div>
      <div className="font-mono-num text-xs font-semibold text-[#F3F1EC]">
        {label === 'VPIP'
          ? `${overall.vpipPct}%`
          : label === 'PFR'
            ? `${overall.pfrPct}%`
            : label === 'Agg%'
              ? `${overall.aggPct}%`
              : label === 'WTSD'
                ? `${overall.wtsdPct}%`
                : label === '失误率'
                  ? overall.mistakeRatePct !== null
                    ? `${overall.mistakeRatePct}%`
                    : '—'
                  : formatBbPer100(overall.bbPer100)}
      </div>
      <div className="font-mono-num text-[10px] text-[#8A948F]">
        近{recent.handCount}{' '}
        {label === 'VPIP'
          ? `${recent.vpipPct}%`
          : label === 'PFR'
            ? `${recent.pfrPct}%`
            : label === 'Agg%'
              ? `${recent.aggPct}%`
              : label === 'WTSD'
                ? `${recent.wtsdPct}%`
                : label === '失误率'
                  ? recent.mistakeRatePct !== null
                    ? `${recent.mistakeRatePct}%`
                    : '—'
                  : formatBbPer100(recent.bbPer100)}
      </div>
    </div>
  );
}

export function PlaystyleShiftPanel({
  analysis,
  title = '打法变化拐点分析',
  subtitle,
  compact = false,
  testId = 'playstyle-shift-panel',
}: PlaystyleShiftPanelProps) {
  const remaining = Math.max(0, analysis.minHandsRequired - analysis.totalHands);

  return (
    <section
      data-testid={testId}
      aria-label={title}
      className="border-y border-white/[0.08] py-4 space-y-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="space-y-0.5">
          <h3 className="text-xs font-semibold text-[#E8CF96]">{title}</h3>
          {subtitle && <p className="text-[11px] text-[#7E8883]">{subtitle}</p>}
        </div>
        <span className="font-mono-num text-[11px] text-[#8A948F]">
          {analysis.enoughSample
            ? `共 ${analysis.totalHands} 手 · 对比窗口 ${analysis.windowSize} 手`
            : `已记录 ${analysis.totalHands} / ${analysis.minHandsRequired} 手`}
        </span>
      </div>

      {!analysis.enoughSample ? (
        <div className="rounded border border-white/[0.07] bg-white/[0.02] px-3.5 py-3 text-xs leading-relaxed text-[#9AA5A0]">
          样本满 {analysis.minHandsRequired} 手后自动识别「从第几手开始打法出现明显变化」与可能诱因
          （还需 <span className="font-mono-num font-semibold text-[#E8CF96]">{remaining}</span> 手）。
        </div>
      ) : (
        <div className="space-y-4">
          {analysis.overall && analysis.recent50 && (
            <div className="grid grid-cols-3 sm:grid-cols-6 sm:divide-x divide-white/[0.08] border-y border-white/[0.06]">
              {(['VPIP', 'PFR', 'Agg%', 'WTSD', '失误率', 'BB/100'] as const).map((lbl) => (
                <StatMini
                  key={lbl}
                  label={lbl}
                  overall={analysis.overall!}
                  recent={analysis.recent50!}
                />
              ))}
            </div>
          )}

          {analysis.shifts.length === 0 ? (
            <div className="rounded border border-white/[0.07] bg-white/[0.02] px-3.5 py-3 text-xs leading-relaxed text-[#9AA5A0]">
              当前样本内打法节奏较稳定，未检测到显著风格拐点（检测阈值：ΔVPIP≥12% / ΔPFR≥10% / ΔAgg≥16% / Δ失误率≥10% / ΔWTSD≥14%）。
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-baseline justify-between text-[11px] text-[#7E8883]">
                <span>检测到的风格变化拐点（{analysis.shifts.length} 处）</span>
                <span>前窗 vs 后窗</span>
              </div>
              <div className="divide-y divide-white/[0.07] border-y border-white/[0.07]">
                {analysis.shifts.map((shift, idx) => (
                  <div
                    key={`${shift.roomId ?? 'room'}-${shift.handNumber}-${shift.sequenceIndex}-${idx}`}
                    data-testid={`playstyle-shift-event-${shift.handNumber}`}
                    className="py-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="text-xs font-semibold text-[#F3F1EC]">
                        <span className="font-mono-num text-[#D4A853] mr-1.5">
                          #{shift.sequenceIndex}
                        </span>
                        {shift.headline}
                      </div>
                      {shift.roomId && (
                        <span className="font-mono-num text-[10px] text-[#7D8782]">
                          房间 {shift.roomId}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-num text-[11px]">
                      <span className="text-[#9AA5A0]">
                        VPIP {shift.before.vpipPct}%→{shift.after.vpipPct}%{' '}
                        <span className={deltaTone(shift.deltaVpip)}>
                          ({formatDelta(shift.deltaVpip)})
                        </span>
                      </span>
                      <span className="text-[#9AA5A0]">
                        PFR {shift.before.pfrPct}%→{shift.after.pfrPct}%{' '}
                        <span className={deltaTone(shift.deltaPfr)}>
                          ({formatDelta(shift.deltaPfr)})
                        </span>
                      </span>
                      <span className="text-[#9AA5A0]">
                        Agg {shift.before.aggPct}%→{shift.after.aggPct}%{' '}
                        <span className={deltaTone(shift.deltaAggPct)}>
                          ({formatDelta(shift.deltaAggPct)})
                        </span>
                      </span>
                      {shift.deltaMistakeRate !== null &&
                        shift.before.mistakeRatePct !== null &&
                        shift.after.mistakeRatePct !== null && (
                          <span className="text-[#9AA5A0]">
                            失误 {shift.before.mistakeRatePct}%→{shift.after.mistakeRatePct}%{' '}
                            <span className={deltaTone(shift.deltaMistakeRate, true)}>
                              ({formatDelta(shift.deltaMistakeRate)})
                            </span>
                          </span>
                        )}
                      {Math.abs(shift.deltaWtsd) >= 8 && (
                        <span className="text-[#9AA5A0]">
                          WTSD {shift.before.wtsdPct}%→{shift.after.wtsdPct}%{' '}
                          <span className="text-[#C6D0CB]">
                            ({formatDelta(shift.deltaWtsd)})
                          </span>
                        </span>
                      )}
                    </div>

                    {shift.triggers.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {shift.triggers.map((tr, tIdx) => (
                          <span
                            key={tIdx}
                            className="rounded border border-[#D4A853]/30 bg-[#D4A853]/[0.07] px-2 py-0.5 text-[10.5px] text-[#E8CF96]"
                          >
                            {tr}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {analysis.segments.length > 1 && (
            <div className="space-y-2">
              <div className="text-[11px] text-[#7E8883]">
                阶段拆解（按拐点自动分段）
              </div>
              <div className="overflow-x-auto">
                <table className={`w-full text-left font-mono-num ${compact ? 'text-[10.5px]' : 'text-[11px]'}`}>
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[#7E8883]">
                      <th className="py-1.5 pr-3 font-medium">阶段</th>
                      <th className="py-1.5 px-2 font-medium">手数</th>
                      <th className="py-1.5 px-2 font-medium">风格</th>
                      <th className="py-1.5 px-2 font-medium text-right">VPIP</th>
                      <th className="py-1.5 px-2 font-medium text-right">PFR</th>
                      <th className="py-1.5 px-2 font-medium text-right">Agg%</th>
                      <th className="py-1.5 pl-2 font-medium text-right">BB/100</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {analysis.segments.map((seg) => (
                      <tr key={seg.index} className="text-[#C6D0CB]">
                        <td className="py-1.5 pr-3 whitespace-nowrap text-[#F3F1EC]">
                          阶段 {seg.index}{' '}
                          <span className="text-[#7E8883]">
                            (第 {seg.startHand}–{seg.endHand} 手)
                          </span>
                        </td>
                        <td className="py-1.5 px-2 whitespace-nowrap">{seg.handCount}</td>
                        <td className="py-1.5 px-2 whitespace-nowrap text-[#E8CF96]">
                          {seg.styleLabel}
                        </td>
                        <td className="py-1.5 px-2 text-right">{seg.vpipPct}%</td>
                        <td className="py-1.5 px-2 text-right">{seg.pfrPct}%</td>
                        <td className="py-1.5 px-2 text-right">{seg.aggPct}%</td>
                        <td
                          className={`py-1.5 pl-2 text-right font-semibold ${
                            seg.bbPer100 >= 0 ? 'text-[#8CC9AA]' : 'text-[#E07A7A]'
                          }`}
                        >
                          {formatBbPer100(seg.bbPer100)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
