import { useEffect } from 'react';
import { AlertTriangle, ShieldCheck, Trophy, X } from 'lucide-react';
import type { SquidSettlementReport } from '../shared/types';

interface SquidSettlementModalProps {
  open: boolean;
  report: SquidSettlementReport | null;
  myPlayerId: string;
  nextRoundEnabled?: boolean;
  onClose: () => void;
}

export function SquidSettlementModal({
  open,
  report,
  myPlayerId,
  nextRoundEnabled = true,
  onClose,
}: SquidSettlementModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !report) return null;

  const modeLabel =
    report.mode === 'classic_n_minus_1'
      ? '经典 N-1 单鱿鱼'
      : report.extraSquidsK === 4
        ? '16倍全新鱿鱼 (N+4)'
        : '经典无限鱿鱼 (N+3)';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`第 ${report.roundNumber} 轮鱿鱼结算战报`}
      data-testid="squid-settlement-modal"
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/74 backdrop-blur-sm p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88dvh] w-full max-w-[540px] flex-col overflow-hidden rounded-lg border border-[#D4A853]/35 bg-[#0B0D0F] text-[#F3F1EC] shadow-[0_24px_64px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] bg-gradient-to-r from-[#171115] via-[#0E1113] to-[#0B0D0F] px-4 py-3 sm:px-5 sm:py-3.5 shrink-0">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base sm:text-lg font-bold tracking-tight text-[#F6E9C8]">
                🦑 第 {report.roundNumber} 轮鱿鱼结算战报
              </h2>
              <span className="rounded border border-[#F472B6]/40 bg-[#F472B6]/12 px-1.5 py-0.5 text-[10px] font-semibold text-[#FBCFE8]">
                {modeLabel}
              </span>
            </div>
            <p className="mt-1 font-mono-num text-[11px] text-[#949E99]">
              第 {report.settledAtHandNumber} 局触发 · 总发 {report.totalSquids} 条 · 单条{' '}
              {report.unitChipValue.toLocaleString()} 筹码
            </p>
          </div>
          <button
            type="button"
            data-testid="close-squid-settlement-btn"
            aria-label="关闭鱿鱼结算战报"
            onClick={onClose}
            className="touch-manipulation flex h-8 w-8 shrink-0 items-center justify-center rounded border border-white/[0.08] text-[#9AA5A0] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Summary Banner */}
        <div className="border-b border-white/[0.07] bg-[#0D1013] px-4 py-2.5 sm:px-5 sm:py-3 shrink-0">
          {report.allSafe ? (
            <div className="flex items-center gap-2.5 text-xs text-[#A7F3D0]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#34D399]" aria-hidden="true" />
              <span>
                全员脱险！本轮发满全部 {report.totalSquids} 条鱿鱼后无人 0 鱿鱼，无需赔付。
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-[#E5E2D9]">
                <Trophy className="h-4 w-4 shrink-0 text-[#D4A853]" aria-hidden="true" />
                <span>
                  <strong className="text-[#F87171]">{report.loserCount} 名</strong> 零鱿鱼玩家向{' '}
                  <strong className="text-[#8CC9AA]">{report.winnerCount} 名</strong> 赢家赔付
                </span>
              </div>
              <span className="font-mono-num text-sm font-bold text-[#ECCF8E]">
                总流转 {report.totalTransferred.toLocaleString()}
              </span>
            </div>
          )}

          {report.anyTruncated && (
            <div className="mt-2 flex items-center gap-1.5 rounded border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-2.5 py-1.5 text-[11px] text-[#FCD34D]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                部分零鱿鱼玩家筹码不足，已按应收占比截断分配，严格保证全桌筹码守恒。
              </span>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 sm:px-5 sm:py-4 space-y-4">
          {/* Player Standings */}
          <div>
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#85908B]">
              本轮席位账单
            </h3>
            <div className="divide-y divide-white/[0.06] rounded border border-white/[0.08] bg-[#090B0C]">
              {report.players.map((p) => {
                const isSelf = p.playerId === myPlayerId;
                return (
                  <div
                    key={p.playerId}
                    className={`flex items-center justify-between gap-3 px-3 py-2.5 text-xs ${
                      isSelf ? 'bg-[#D4A853]/[0.06]' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-semibold text-[#F3F1EC]">
                          {p.playerName}
                        </span>
                        {isSelf && (
                          <span className="rounded bg-[#D4A853]/20 px-1 py-0.5 text-[9.5px] font-semibold text-[#F0DFB3]">
                            我
                          </span>
                        )}
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono-num text-[10px] font-semibold ${
                            p.squidCount === 0
                              ? 'border border-[#EF4444]/40 bg-[#EF4444]/12 text-[#FCA5A5]'
                              : p.tierMultiplier > 1
                                ? 'border border-[#D4A853]/60 bg-[#D4A853]/18 text-[#F5E4B8]'
                                : 'border border-[#34D399]/40 bg-[#34D399]/12 text-[#A7F3D0]'
                          }`}
                        >
                          🦑 ×{p.squidCount}
                          {(p.bonusUnits ?? 0) > 0 ? `+${p.bonusUnits}奖` : ''}
                          {p.tierMultiplier > 1 ? ` · ${p.tierMultiplier}x` : ''}
                        </span>
                        {p.isFirstSquidHolder && (
                          <span className="rounded border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-1 py-0.5 text-[9.5px] font-semibold text-[#FDE68A]">
                            首局2条
                          </span>
                        )}
                        {p.isLastSquidHolder && (
                          <span className="rounded border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-1 py-0.5 text-[9.5px] font-semibold text-[#FDE68A]">
                            尾局2条
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 font-mono-num text-[10.5px] text-[#7F8A85]">
                        筹码 {p.chipsBefore.toLocaleString()} → {p.chipsAfter.toLocaleString()}
                        {p.shortfall > 0 && (
                          <span className="ml-1.5 text-[#FBBF24]">
                            (差额 {p.shortfall.toLocaleString()})
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div
                        className={`font-mono-num text-sm font-bold ${
                          p.actualNet > 0
                            ? 'text-[#6EE7B7]'
                            : p.actualNet < 0
                              ? 'text-[#F87171]'
                              : 'text-[#9AA5A0]'
                        }`}
                      >
                        {p.actualNet > 0
                          ? `+${p.actualNet.toLocaleString()}`
                          : p.actualNet.toLocaleString()}
                      </div>
                      <div className="text-[10px] text-[#7D8782]">
                        {p.role === 'loser'
                          ? '零鱿鱼赔付'
                          : p.role === 'safe'
                            ? '全员脱险'
                            : '鱿鱼收益'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Itemized Transfers */}
          {report.transfers.length > 0 && (
            <div>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#85908B]">
                逐笔赔付明细
              </h3>
              <div className="space-y-1.5">
                {report.transfers.map((t, idx) => (
                  <div
                    key={`${t.fromPlayerId}-${t.toPlayerId}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded border border-white/[0.06] bg-[#0D1012] px-3 py-2 text-[11px]"
                  >
                    <div className="min-w-0 truncate text-[#C9D2CD]">
                      <span className="font-medium text-[#FCA5A5]">{t.fromPlayerName}</span>
                      <span className="mx-1.5 text-[#6D7772]">→</span>
                      <span className="font-medium text-[#A7F3D0]">{t.toPlayerName}</span>
                      <span className="ml-1.5 font-mono-num text-[10px] text-[#838D88]">
                        ({t.squidCount}条{(t.bonusUnits ?? 0) > 0 ? `+${t.bonusUnits}奖` : ''}{t.tierMultiplier > 1 ? `×${t.tierMultiplier}x` : ''})
                      </span>
                    </div>
                    <div className="font-mono-num shrink-0 text-right">
                      <span className="font-semibold text-[#F0DFB3]">
                        {t.paidAmount.toLocaleString()}
                      </span>
                      {t.truncated && (
                        <span className="ml-1 text-[10px] text-[#FBBF24]">
                          / 应{t.owedAmount.toLocaleString()}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 border-t border-white/[0.08] bg-[#090B0C] px-4 py-3 sm:px-5 shrink-0">
          <span className="text-[11px] leading-snug text-[#7D8782]">
            {nextRoundEnabled
              ? '下局将自动开启新一轮鱿鱼游戏（可随时在顶部栏回看战报）'
              : '鱿鱼游戏已关闭，下局恢复常规德州扑克（可随时在顶部栏回看战报）'}
          </span>
          <button
            type="button"
            data-testid="confirm-squid-settlement-btn"
            onClick={onClose}
            className="touch-manipulation h-9 sm:h-8 w-full sm:w-auto rounded bg-[#D4A853] px-4 text-xs font-bold text-[#0F1210] hover:bg-[#E1B968] transition-colors shrink-0 cursor-pointer"
          >
            知道了
          </button>
        </div>
      </div>
    </div>
  );
}
