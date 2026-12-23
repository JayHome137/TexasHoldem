import { useEffect, useState } from 'react';
import { AlertCircle, Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  DEFAULT_SQUID_TIERS_N3,
  DEFAULT_SQUID_TIERS_N4,
  SQUID_EXTRA_K_OPTIONS,
  areSquidTiersEqual,
  computeSquidUnitChipValue,
  getDefaultSquidTiersForK,
} from '../shared/squidGame';
import type { SquidGameConfig, SquidTierRule } from '../shared/types';

function NumericDraftInput({
  value,
  min,
  max,
  step,
  integer = false,
  disabled,
  ariaLabel,
  testId,
  className,
  onCommit,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  integer?: boolean;
  disabled?: boolean;
  ariaLabel: string;
  testId?: string;
  className: string;
  onCommit: (next: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setText(String(value));
    }
  }, [value, focused]);

  const clampAndCommit = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || raw.trim() === '') {
      setText(String(value));
      return;
    }
    const clamped = Math.max(min, Math.min(max, integer ? Math.floor(parsed) : parsed));
    setText(String(clamped));
    if (clamped !== value) {
      onCommit(clamped);
    }
  };

  return (
    <input
      type="number"
      data-testid={testId}
      aria-label={ariaLabel}
      disabled={disabled}
      min={min}
      max={max}
      step={step}
      value={text}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const raw = e.target.value;
        setText(raw);
        if (raw.trim() === '') return;
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
          onCommit(integer ? Math.floor(parsed) : parsed);
        }
      }}
      onBlur={() => {
        setFocused(false);
        clampAndCommit(text);
      }}
      className={className}
    />
  );
}

interface SquidConfigEditorProps {
  value: SquidGameConfig;
  bigBlind: number;
  disabled?: boolean;
  compact?: boolean;
  onChange: (next: SquidGameConfig) => void;
}

const BB_BOUNTY_PRESETS = [1, 2, 3, 5] as const;
const CHIP_BOUNTY_PRESETS = [20, 50, 100, 200] as const;
const BASE_MULT_PRESETS = [1, 2, 3, 5] as const;

interface TierDraftRow {
  minText: string;
  multText: string;
}

function tiersToDrafts(tiers: readonly SquidTierRule[]): TierDraftRow[] {
  return tiers.map((t) => ({
    minText: Number.isFinite(t.minSquids) && t.minSquids >= 2 ? String(t.minSquids) : '',
    multText: Number.isFinite(t.multiplier) && t.multiplier >= 1.5 ? String(t.multiplier) : '',
  }));
}

export function SquidConfigEditor({
  value,
  bigBlind,
  disabled = false,
  compact = false,
  onChange,
}: SquidConfigEditorProps) {
  const safeBb = Math.max(2, Math.floor(bigBlind || 20));
  const unitChips = computeSquidUnitChipValue(value, safeBb);
  const [tierDrafts, setTierDrafts] = useState<TierDraftRow[]>(() =>
    tiersToDrafts(value.tiers)
  );
  const [editingTiers, setEditingTiers] = useState(false);

  useEffect(() => {
    if (!editingTiers) {
      setTierDrafts(tiersToDrafts(value.tiers));
    }
  }, [value.tiers, editingTiers]);

  const patch = (partial: Partial<SquidGameConfig>) => {
    if (disabled) return;
    onChange({ ...value, ...partial });
  };

  const commitDraftRows = (rows: TierDraftRow[]) => {
    const validTiers: SquidTierRule[] = [];
    for (const row of rows) {
      const m = Number(row.minText.trim());
      const x = Number(row.multText.trim());
      if (row.minText.trim() !== '' && row.multText.trim() !== '' && Number.isFinite(m) && Number.isFinite(x)) {
        validTiers.push({
          minSquids: Math.max(2, Math.min(20, Math.floor(m))),
          multiplier: Math.max(1.5, Math.min(32, Math.round(x * 2) / 2)),
        });
      }
    }
    // If rows exist but all are left empty, fall back to active mode's default presets on config value
    if (rows.length > 0 && validTiers.length === 0) {
      patch({ tiers: getDefaultSquidTiersForK(value.extraSquidsK) });
    } else {
      patch({ tiers: validTiers });
    }
  };

  const handleTierDraftChange = (idx: number, field: keyof TierDraftRow, text: string) => {
    if (disabled) return;
    setEditingTiers(true);
    const nextRows = tierDrafts.map((row, i) =>
      i === idx ? { ...row, [field]: text } : row
    );
    setTierDrafts(nextRows);
    commitDraftRows(nextRows);
  };

  const canAddTier = !disabled && tierDrafts.length < 5;

  const handleAddTier = () => {
    if (!canAddTier) return;
    setEditingTiers(true);
    const nextRows = [...tierDrafts, { minText: '', multText: '' }];
    setTierDrafts(nextRows);
  };

  const handleClearForManual = () => {
    if (disabled) return;
    setEditingTiers(true);
    setTierDrafts([{ minText: '', multText: '' }]);
    patch({ tiers: getDefaultSquidTiersForK(value.extraSquidsK) });
  };

  const handleRemoveTier = (idx: number) => {
    if (disabled) return;
    setEditingTiers(true);
    const nextRows = tierDrafts.filter((_, i) => i !== idx);
    setTierDrafts(nextRows);
    commitDraftRows(nextRows);
  };

  const handleResetTiers = () => {
    if (disabled) return;
    setEditingTiers(false);
    const defaults = getDefaultSquidTiersForK(value.extraSquidsK);
    setTierDrafts(tiersToDrafts(defaults));
    patch({ tiers: defaults });
  };

  const handleSelectExtraK = (nextK: 3 | 4) => {
    if (disabled) return;
    const isUsingPreset =
      areSquidTiersEqual(value.tiers, DEFAULT_SQUID_TIERS_N3) ||
      areSquidTiersEqual(value.tiers, DEFAULT_SQUID_TIERS_N4);
    if (isUsingPreset) {
      const nextDefaults = getDefaultSquidTiersForK(nextK);
      setEditingTiers(false);
      setTierDrafts(tiersToDrafts(nextDefaults));
      patch({ extraSquidsK: nextK, tiers: nextDefaults });
    } else {
      patch({ extraSquidsK: nextK });
    }
  };

  const hasIncompleteTier = tierDrafts.some(
    (row) => row.minText.trim() === '' || row.multText.trim() === ''
  );

  return (
    <div
      data-testid="squid-config-editor"
      className={`space-y-3 rounded border border-white/[0.08] bg-[#080A0B]/75 ${
        compact ? 'p-3' : 'p-3.5'
      }`}
    >
      {/* Master Toggle */}
      <label className="flex items-start justify-between gap-3 cursor-pointer select-none">
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-xs font-semibold text-[#F0EDE6]">
            <span>🦑 鱿鱼游戏模式 (Squid Game)</span>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                value.enabled
                  ? 'border border-[#F472B6]/45 bg-[#F472B6]/14 text-[#FBCFE8]'
                  : 'border border-white/[0.1] bg-white/[0.04] text-[#838D88]'
              }`}
            >
              {value.enabled ? '已开启' : '已关闭'}
            </span>
          </span>
          <span className="mt-0.5 block text-[11px] leading-relaxed text-[#838D88]">
            赢池夺鱿鱼，轮末零鱿鱼者向有鱿鱼者赔付；平分底池/分池不发鱿鱼（多鱿鱼模式自动顺延滚存累积至下一手）
          </span>
        </span>
        <input
          type="checkbox"
          data-testid="squid-enabled-toggle"
          disabled={disabled}
          checked={value.enabled}
          onChange={(e) => patch({ enabled: e.target.checked })}
          className="mt-1 h-4 w-4 shrink-0 rounded border-white/25 bg-[#101416] accent-[#D4A853] cursor-pointer disabled:opacity-50"
        />
      </label>

      {value.enabled && (
        <div className="space-y-3 border-t border-white/[0.07] pt-3">
          {/* Mode Selector */}
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1">
              <span className="text-[11px] font-medium text-[#A1ABA6]">玩法模式</span>
              <span className="text-[10px] text-[#838D88]">
                {value.mode === 'classic_n_minus_1'
                  ? '每人上限 1 条 · 剩最后 1 人赔付'
                  : '单人可拿多条 · 发满全部才结算'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="squid-mode-classic"
                disabled={disabled}
                onClick={() => patch({ mode: 'classic_n_minus_1' })}
                className={`touch-manipulation rounded border px-2.5 py-2 text-left transition-colors cursor-pointer disabled:opacity-50 ${
                  value.mode === 'classic_n_minus_1'
                    ? 'border-[#D4A853] bg-[#D4A853]/16 text-[#F5E4B8]'
                    : 'border-white/[0.1] bg-[#0B0E10] text-[#9BA5A0] hover:text-white'
                }`}
              >
                <div className="text-xs font-semibold">经典 N-1 单鱿鱼</div>
                <div className="mt-0.5 text-[10px] opacity-80">
                  总数 N-1 · 最多 1 条/人
                </div>
              </button>
              <button
                type="button"
                data-testid="squid-mode-multi"
                disabled={disabled}
                onClick={() => patch({ mode: 'multi_n_plus_k' })}
                className={`touch-manipulation rounded border px-2.5 py-2 text-left transition-colors cursor-pointer disabled:opacity-50 ${
                  value.mode === 'multi_n_plus_k'
                    ? 'border-[#F472B6]/80 bg-[#F472B6]/14 text-[#FCE7F3]'
                    : 'border-white/[0.1] bg-[#0B0E10] text-[#9BA5A0] hover:text-white'
                }`}
              >
                <div className="text-xs font-semibold">多鱿鱼阶梯版</div>
                <div className="mt-0.5 text-[10px] opacity-80">
                  N+3 无限 / N+4 十六倍
                </div>
              </button>
            </div>
          </div>

          {/* N+3 / N+4 Selector */}
          {value.mode === 'multi_n_plus_k' && (
            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1">
                <span className="text-[11px] font-medium text-[#A1ABA6]">
                  选择版本（N = 参与人数）
                </span>
                <span className="font-mono-num text-[11px] text-[#FBCFE8]">
                  {value.extraSquidsK === 4 ? '16倍全新鱿鱼 (N+4)' : '经典无限鱿鱼 (N+3)'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {SQUID_EXTRA_K_OPTIONS.map((k) => {
                  const active = value.extraSquidsK === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      data-testid={`squid-k-${k}`}
                      disabled={disabled}
                      onClick={() => handleSelectExtraK(k)}
                      className={`touch-manipulation rounded border px-2.5 py-2 text-left transition-colors cursor-pointer disabled:opacity-50 ${
                        active
                          ? 'border-[#F472B6] bg-[#F472B6]/18 text-[#FCE7F3] shadow-[0_0_8px_rgba(244,114,182,0.22)]'
                          : 'border-white/[0.1] bg-[#0B0E10] text-[#9BA5A0] hover:border-white/[0.22] hover:text-white'
                      }`}
                    >
                      <div className="text-xs font-semibold">
                        {k === 3 ? 'N+3 · 经典无限' : 'N+4 · 16倍进阶'}
                      </div>
                      <div className="mt-0.5 text-[10px] leading-snug opacity-80">
                        {k === 3
                          ? '首局得2条 · 3/5/7翻倍 · 1/3强制亮牌'
                          : '首尾各2条 · 3/5/7/9最高16x · 1/3亮牌'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Bounty & Base Multiplier */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#A1ABA6]">单条鱿鱼价值</span>
              <span
                data-testid="squid-unit-preview"
                className="font-mono-num text-[11px] font-semibold text-[#8CC9AA]"
              >
                当前单条 = {unitChips.toLocaleString()} 筹码
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="squid-unit-bb"
                disabled={disabled}
                onClick={() =>
                  patch({
                    bountyUnit: 'bb',
                    bountyValue: value.bountyUnit === 'bb' ? value.bountyValue : 2,
                  })
                }
                className={`touch-manipulation h-7 rounded border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  value.bountyUnit === 'bb'
                    ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                    : 'border-white/[0.1] bg-[#0B0E10] text-[#949E99] hover:text-white'
                }`}
              >
                按大盲倍数 (BB)
              </button>
              <button
                type="button"
                data-testid="squid-unit-chips"
                disabled={disabled}
                onClick={() =>
                  patch({
                    bountyUnit: 'chips',
                    bountyValue:
                      value.bountyUnit === 'chips' ? value.bountyValue : Math.max(20, safeBb * 2),
                  })
                }
                className={`touch-manipulation h-7 rounded border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  value.bountyUnit === 'chips'
                    ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                    : 'border-white/[0.1] bg-[#0B0E10] text-[#949E99] hover:text-white'
                }`}
              >
                固定筹码
              </button>
            </div>

            <div className="grid grid-cols-5 gap-1.5">
              {(value.bountyUnit === 'bb' ? BB_BOUNTY_PRESETS : CHIP_BOUNTY_PRESETS).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={disabled}
                  onClick={() => patch({ bountyValue: preset })}
                  className={`touch-manipulation font-mono-num h-7 rounded border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    value.bountyValue === preset
                      ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                      : 'border-white/[0.1] bg-[#0B0E10] text-[#949E99] hover:text-white'
                  }`}
                >
                  {value.bountyUnit === 'bb' ? `${preset}BB` : preset}
                </button>
              ))}
              <NumericDraftInput
                testId="squid-bounty-input"
                ariaLabel={value.bountyUnit === 'bb' ? '自定义 BB 倍数' : '自定义固定筹码'}
                disabled={disabled}
                min={value.bountyUnit === 'bb' ? 0.5 : 1}
                max={value.bountyUnit === 'bb' ? 50 : 50000}
                step={value.bountyUnit === 'bb' ? 0.5 : 10}
                integer={value.bountyUnit === 'chips'}
                value={value.bountyValue}
                onCommit={(nextVal) => patch({ bountyValue: nextVal })}
                className="font-mono-num h-7 w-full rounded border border-white/[0.12] bg-[#0B0E10] px-1 text-center text-[11px] text-[#E8CF96] focus:border-[#D4A853] focus:outline-none disabled:opacity-50"
              />
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] text-[#8E9893] whitespace-nowrap">基础倍率</span>
              <div className="flex items-center gap-1">
                {BASE_MULT_PRESETS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    data-testid={`squid-base-mult-${m}`}
                    disabled={disabled}
                    onClick={() => patch({ baseMultiplier: m })}
                    className={`touch-manipulation font-mono-num h-6 rounded border px-2 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                      value.baseMultiplier === m
                        ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                        : 'border-white/[0.1] bg-[#0B0E10] text-[#949E99] hover:text-white'
                    }`}
                  >
                    {m}x
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Multi-Squid All-Safe Early End Toggle */}
          {value.mode === 'multi_n_plus_k' && (
            <label className="flex items-start justify-between gap-3 rounded border border-white/[0.07] bg-[#0B0E10]/80 px-2.5 py-2 cursor-pointer select-none">
              <span className="min-w-0 flex-1">
                <span className="block text-[11px] font-medium text-[#DEDAD2]">
                  全员脱险提前结束本轮
                </span>
                <span className="mt-0.5 block text-[10px] leading-relaxed text-[#7E8984]">
                  当所有参与玩家均已拿到 ≥1 条鱿鱼（本轮确定 0 赔付）时，立即结束本轮并重开新轮，避免空转僵尸局
                </span>
              </span>
              <input
                type="checkbox"
                data-testid="squid-all-safe-early-toggle"
                disabled={disabled}
                checked={value.endOnAllSafe !== false}
                onChange={(e) => patch({ endOnAllSafe: e.target.checked })}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/25 bg-[#101416] accent-[#D4A853] cursor-pointer disabled:opacity-50"
              />
            </label>
          )}

          {/* Multi-Squid Tier Doubling Rules */}
          {value.mode === 'multi_n_plus_k' && (
            <div className="space-y-2 rounded border border-white/[0.07] bg-[#0B0E10]/80 p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-[11px] font-medium text-[#CBD3CF]">
                  阶梯全量翻倍节点（可手动填写）
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {!disabled && (
                    <>
                      <button
                        type="button"
                        onClick={handleClearForManual}
                        title="清空预设改为纯手动输入"
                        className="touch-manipulation inline-flex items-center gap-1 rounded border border-white/[0.1] px-1.5 py-0.5 text-[10px] text-[#9AA5A0] hover:text-white cursor-pointer"
                      >
                        <span>手动填</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleResetTiers}
                        title={
                          value.extraSquidsK === 4
                            ? '恢复默认 3/5/7/9 → 2x/4x/8x/16x'
                            : '恢复默认 3/5/7 → 2x/4x/8x'
                        }
                        className="touch-manipulation inline-flex items-center gap-1 rounded border border-white/[0.1] px-1.5 py-0.5 text-[10px] text-[#9AA5A0] hover:text-white cursor-pointer"
                      >
                        <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>预设</span>
                      </button>
                      {canAddTier && (
                        <button
                          type="button"
                          onClick={handleAddTier}
                          className="touch-manipulation inline-flex items-center gap-0.5 rounded border border-[#D4A853]/40 bg-[#D4A853]/10 px-1.5 py-0.5 text-[10px] text-[#E8CF96] hover:bg-[#D4A853]/20 cursor-pointer"
                        >
                          <Plus className="h-2.5 w-2.5" aria-hidden="true" />
                          <span>节点</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {tierDrafts.length === 0 ? (
                <div className="text-[11px] text-[#7D8782]">
                  未配置翻倍阶梯（按 1x 线性结算；点击右上角「+ 节点」可手动添加）
                </div>
              ) : (
                <div className="space-y-1.5">
                  {tierDrafts.map((row, idx) => (
                    <div
                      key={idx}
                      className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:gap-2 text-[11px] text-[#CBD3CF]"
                    >
                      <span className="text-[#85908B]">满</span>
                      <input
                        type="number"
                        aria-label={`阶梯 ${idx + 1} 鱿鱼条数`}
                        disabled={disabled}
                        min={2}
                        max={20}
                        step={1}
                        placeholder="条数"
                        value={row.minText}
                        onChange={(e) => handleTierDraftChange(idx, 'minText', e.target.value)}
                        onBlur={() => setEditingTiers(false)}
                        className="font-mono-num h-6 w-14 rounded border border-white/[0.12] bg-[#080A0B] px-1.5 text-center text-[11px] text-[#F5E4B8] placeholder:text-[#58625D] focus:border-[#D4A853] focus:outline-none disabled:opacity-50"
                      />
                      <span className="text-[#85908B]">条 → 全量</span>
                      <input
                        type="number"
                        aria-label={`阶梯 ${idx + 1} 翻倍倍率`}
                        disabled={disabled}
                        min={1.5}
                        max={32}
                        step={0.5}
                        placeholder="倍率"
                        value={row.multText}
                        onChange={(e) => handleTierDraftChange(idx, 'multText', e.target.value)}
                        onBlur={() => setEditingTiers(false)}
                        className="font-mono-num h-6 w-14 rounded border border-white/[0.12] bg-[#080A0B] px-1.5 text-center text-[11px] text-[#FBCFE8] placeholder:text-[#58625D] focus:border-[#F472B6] focus:outline-none disabled:opacity-50"
                      />
                      <span className="text-[#85908B]">x</span>
                      {!disabled && (
                        <button
                          type="button"
                          aria-label={`删除阶梯 ${idx + 1}`}
                          onClick={() => handleRemoveTier(idx)}
                          className="ml-auto flex h-6 w-6 items-center justify-center rounded text-[#7D8782] hover:bg-white/[0.06] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {hasIncompleteTier && (
                <div
                  role="status"
                  data-testid="squid-tier-incomplete-warning"
                  className="flex items-start gap-1.5 rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2 py-1.5 text-[10.5px] leading-relaxed text-[#FCD34D]"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    存在未填写的阶梯节点：请手动输入条数与倍率；若留空保存，将自动按默认阶梯（
                    {value.extraSquidsK === 4
                      ? '3条→2x / 5条→4x / 7条→8x / 9条→16x'
                      : '3条→2x / 5条→4x / 7条→8x'}
                    ）执行。
                  </span>
                </div>
              )}

              <p className="text-[10px] leading-relaxed text-[#7E8984]">
                {value.extraSquidsK === 4
                  ? '数量口径：每轮首局独赢主池得 2 条，尾局固定保留完整 2 条（平分顺延不拆尾包，总条数严格为 N+4）；徽章显示即实得条数，按条数×阶梯倍率×单价结算（例如 3 条触发 2x = 6 倍单价）；拿到第 1 条与第 3 条鱿鱼须强制亮牌。'
                  : '全量翻倍口径：例如满 3 条时，手上全部 3 条均按 2x 结算；每轮首局独赢主池得 2 条（若此前平分顺延则叠加），拿到第 1 条与第 3 条鱿鱼须强制亮牌。'}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
