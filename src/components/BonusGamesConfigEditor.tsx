import { useEffect, useState } from 'react';
import { computeBonusChipValue } from '../shared/bonusGames';
import type { BonusBountyUnit, BonusGamesConfig } from '../shared/types';

function UnitSegmentedToggle({
  value,
  disabled,
  onChange,
  testIdPrefix,
}: {
  value: BonusBountyUnit;
  disabled?: boolean;
  onChange: (next: BonusBountyUnit) => void;
  testIdPrefix: string;
}) {
  return (
    <div role="radiogroup" aria-label="计价单位" className="grid grid-cols-2 gap-1.5">
      <button
        type="button"
        role="radio"
        aria-checked={value === 'bb'}
        disabled={disabled}
        data-testid={`${testIdPrefix}-unit-bb`}
        onClick={() => onChange('bb')}
        className={`touch-manipulation h-7 rounded border text-[11px] font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
          value === 'bb'
            ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
            : 'border-white/[0.1] bg-[#0B0E10] text-[#949E99] hover:text-white'
        }`}
      >
        按大盲倍数 (BB)
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={value === 'chips'}
        disabled={disabled}
        data-testid={`${testIdPrefix}-unit-chips`}
        onClick={() => onChange('chips')}
        className={`touch-manipulation h-7 rounded border text-[11px] font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
          value === 'chips'
            ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
            : 'border-white/[0.1] bg-[#0B0E10] text-[#949E99] hover:text-white'
        }`}
      >
        固定筹码
      </button>
    </div>
  );
}

function BonusNumInput({
  value,
  min,
  max,
  step,
  integer = false,
  disabled,
  ariaLabel,
  testId,
  className = 'w-28',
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
  className?: string;
  onCommit: (next: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);

  const commit = (raw: string) => {
    const num = Number(raw);
    if (!Number.isFinite(num) || raw.trim() === '') {
      setText(String(value));
      return;
    }
    const clamped = Math.max(min, Math.min(max, integer ? Math.floor(num) : num));
    setText(String(clamped));
    if (clamped !== value) onCommit(clamped);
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
        const num = Number(raw);
        if (Number.isFinite(num) && num >= min && num <= max) {
          onCommit(integer ? Math.floor(num) : num);
        }
      }}
      onBlur={() => {
        setFocused(false);
        commit(text);
      }}
      className={`font-mono-num h-8 rounded border border-white/[0.14] bg-[#060809] px-2.5 text-right text-xs text-[#F3F1EC] outline-none focus:border-[#D4A853] disabled:cursor-not-allowed disabled:opacity-45 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${className}`}
    />
  );
}

interface BonusGamesConfigEditorProps {
  value: BonusGamesConfig;
  bigBlind: number;
  disabled?: boolean;
  compact?: boolean;
  radioPrefix?: string;
  onChange: (next: BonusGamesConfig) => void;
}

export function BonusGamesConfigEditor({
  value,
  bigBlind,
  disabled = false,
  compact = false,
  onChange,
}: BonusGamesConfigEditorProps) {
  const safeBb = Math.max(2, Math.floor(bigBlind || 20));
  const formatChips = (unit: BonusBountyUnit, val: number) =>
    `${computeBonusChipValue(unit, val, safeBb).toLocaleString()} 筹码`;
  const formatAmountWithChips = (unit: BonusBountyUnit, val: number) =>
    unit === 'bb'
      ? `${val} BB（${formatChips(unit, val)}）`
      : `${Math.round(val).toLocaleString()} 筹码`;

  const anyEnabled = value.enable27 || value.enable68 || value.bombHandEnabled;

  return (
    <div
      data-testid="bonus-games-config-editor"
      className={`rounded border border-white/[0.08] bg-[#080A0B]/70 ${
        compact ? 'p-3 space-y-3' : 'p-4 space-y-4'
      }`}
    >
      {/* Header matching SquidConfigEditor */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[#F5E4B8]">
            🎯 27 / 68 赏金与 💣 炸弹（四条/同花顺/皇同）
          </div>
          <div className="mt-0.5 text-[10.5px] leading-relaxed text-[#838D88]">
            杂色与同色均算；仅独赢主池触发，筹码不足时按剩余可用筹码截断确保全桌守恒
          </div>
        </div>
        <span
          className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap ${
            anyEnabled
              ? 'border-[#D4A853]/45 bg-[#D4A853]/15 text-[#F5E4B8]'
              : 'border-white/[0.09] bg-white/[0.03] text-[#7D8882]'
          }`}
        >
          {anyEnabled ? '已开启' : '未开启'}
        </span>
      </div>

      {/* Section 1: 27 / 68 Bounties */}
      <div className="space-y-2.5 rounded border border-white/[0.07] bg-[#0C0F11]/85 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-[#E8EDE9]">
            27 / 68 赏金
          </span>
          <span className="text-[10px] text-[#7E8984]">
            独赢主池（含逼弃）· 强制亮牌
          </span>
        </div>

        <UnitSegmentedToggle
          value={value.bountyUnit}
          disabled={disabled}
          testIdPrefix="bonus-bounty"
          onChange={(nextUnit) => {
            const conv = (v: number, defBb: number) =>
              nextUnit === 'chips'
                ? Math.max(10, Math.round(v * safeBb))
                : Math.max(0.5, Math.min(200, Math.round((v / safeBb) * 2) / 2 || defBb));
            onChange({
              ...value,
              bountyUnit: nextUnit,
              bounty27Value: conv(value.bounty27Value, 5),
              bounty68Value: conv(value.bounty68Value, 5),
            });
          }}
        />

        <div className="space-y-2">
          {[
            {
              key: 'enable27' as const,
              valKey: 'bounty27Value' as const,
              label: '27 赏金（杂色/同色）',
              checked: value.enable27,
              val: value.bounty27Value,
              checkTestId: 'bonus-enable-27-checkbox',
              inputTestId: 'bonus-27-value-input',
              ariaLabel: '27 赏金金额',
            },
            {
              key: 'enable68' as const,
              valKey: 'bounty68Value' as const,
              label: '68 赏金（杂色/同色）',
              checked: value.enable68,
              val: value.bounty68Value,
              checkTestId: 'bonus-enable-68-checkbox',
              inputTestId: 'bonus-68-value-input',
              ariaLabel: '68 赏金金额',
            },
          ].map((row) => (
            <div
              key={row.key}
              className="flex flex-wrap items-center justify-between gap-2 rounded border border-white/[0.06] bg-[#080A0B] px-3 py-2"
            >
              <label className="flex items-center gap-2 text-xs text-[#DCE2DF] cursor-pointer select-none whitespace-nowrap">
                <input
                  type="checkbox"
                  data-testid={row.checkTestId}
                  disabled={disabled}
                  checked={row.checked}
                  onChange={(e) => onChange({ ...value, [row.key]: e.target.checked })}
                  className="h-3.5 w-3.5 shrink-0 accent-[#D4A853]"
                />
                <span>{row.label}</span>
              </label>

              <div className="flex items-center gap-1.5 ml-auto">
                <BonusNumInput
                  testId={row.inputTestId}
                  ariaLabel={row.ariaLabel}
                  disabled={disabled || !row.checked}
                  value={row.val}
                  min={value.bountyUnit === 'bb' ? 0.5 : 1}
                  max={value.bountyUnit === 'bb' ? 200 : 1_000_000}
                  step={value.bountyUnit === 'bb' ? 0.5 : 1}
                  integer={value.bountyUnit === 'chips'}
                  className="w-28"
                  onCommit={(next) => onChange({ ...value, [row.valKey]: next })}
                />
                <span className="w-8 shrink-0 text-[11px] text-[#8D9792] whitespace-nowrap">
                  {value.bountyUnit === 'bb' ? 'BB' : '筹码'}
                </span>
              </div>
            </div>
          ))}
        </div>

        {(value.enable27 || value.enable68) && (
          <p className="rounded border border-[#8CC9AA]/20 bg-[#0A1611]/70 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-[#9FD5B9]">
            赔付说明：本手每位参与者（含已弃牌）各向独赢主池的赢家赔付：
            {value.enable27 ? `「27」${formatAmountWithChips(value.bountyUnit, value.bounty27Value)}` : ''}
            {value.enable27 && value.enable68 ? '、' : ''}
            {value.enable68 ? `「68」${formatAmountWithChips(value.bountyUnit, value.bounty68Value)}` : ''}
            。赢家须强制亮牌；平分主池不赔付，筹码不足按剩余可用筹码截断。
          </p>
        )}
      </div>

      {/* Section 2: Special-Hand Bomb Bonuses (Quads / Straight Flush / Royal Flush) */}
      <div className="space-y-2.5 rounded border border-white/[0.07] bg-[#0C0F11]/85 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-[11px] font-semibold text-[#E8EDE9] cursor-pointer select-none">
            <input
              type="checkbox"
              data-testid="bonus-bomb-hand-checkbox"
              disabled={disabled}
              checked={value.bombHandEnabled}
              onChange={(e) => onChange({ ...value, bombHandEnabled: e.target.checked })}
              className="h-3.5 w-3.5 shrink-0 accent-[#D4A853]"
            />
            <span>💣 炸弹（四条）/ 同花顺 / 皇家同花顺奖励</span>
          </label>
          <span className="text-[10px] text-[#7E8984]">摊牌独赢主池触发</span>
        </div>

        {value.bombHandEnabled && (
          <>
            <UnitSegmentedToggle
              value={value.bombHandUnit}
              disabled={disabled}
              testIdPrefix="bonus-bomb-hand"
              onChange={(nextUnit) => {
                const conv = (v: number, defBb: number) =>
                  nextUnit === 'chips'
                    ? Math.max(10, Math.round(v * safeBb))
                    : Math.max(0.5, Math.min(200, Math.round((v / safeBb) * 2) / 2 || defBb));
                onChange({
                  ...value,
                  bombHandUnit: nextUnit,
                  quadsValue: conv(value.quadsValue, 5),
                  straightFlushValue: conv(value.straightFlushValue, 10),
                  royalFlushValue: conv(value.royalFlushValue, 20),
                });
              }}
            />

            <div className={compact ? 'space-y-2' : 'grid grid-cols-1 gap-2 sm:grid-cols-3'}>
              {[
                {
                  key: 'quadsValue' as const,
                  label: '炸弹（四条）',
                  testId: 'bonus-quads-value-input',
                  val: value.quadsValue,
                },
                {
                  key: 'straightFlushValue' as const,
                  label: '同花顺',
                  testId: 'bonus-sf-value-input',
                  val: value.straightFlushValue,
                },
                {
                  key: 'royalFlushValue' as const,
                  label: '皇家同花顺',
                  testId: 'bonus-rf-value-input',
                  val: value.royalFlushValue,
                },
              ].map((item) =>
                compact ? (
                  <div
                    key={item.key}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-white/[0.06] bg-[#080A0B] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#DCE2DF]">{item.label}</div>
                      {value.bombHandUnit === 'bb' && (
                        <div className="text-[10px] font-mono-num text-[#8CC9AA]">
                          = {formatChips(value.bombHandUnit, item.val)}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 ml-auto">
                      <BonusNumInput
                        testId={item.testId}
                        ariaLabel={`${item.label}奖励`}
                        disabled={disabled}
                        value={item.val}
                        min={value.bombHandUnit === 'bb' ? 0.5 : 1}
                        max={value.bombHandUnit === 'bb' ? 200 : 1_000_000}
                        step={value.bombHandUnit === 'bb' ? 0.5 : 1}
                        integer={value.bombHandUnit === 'chips'}
                        className="w-28"
                        onCommit={(next) => onChange({ ...value, [item.key]: next })}
                      />
                      <span className="w-8 shrink-0 text-[11px] text-[#8D9792] whitespace-nowrap">
                        {value.bombHandUnit === 'bb' ? 'BB' : '筹码'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div
                    key={item.key}
                    className="flex flex-col gap-1.5 rounded border border-white/[0.06] bg-[#080A0B] px-3 py-2"
                  >
                    <div className="flex items-center justify-between text-xs text-[#DCE2DF]">
                      <span className="font-medium">{item.label}</span>
                      <span className="text-[10px] text-[#838D88]">
                        {value.bombHandUnit === 'bb' ? 'BB' : '筹码'}
                      </span>
                    </div>
                    <BonusNumInput
                      testId={item.testId}
                      ariaLabel={`${item.label}奖励`}
                      disabled={disabled}
                      value={item.val}
                      min={value.bombHandUnit === 'bb' ? 0.5 : 1}
                      max={value.bombHandUnit === 'bb' ? 200 : 1_000_000}
                      step={value.bombHandUnit === 'bb' ? 0.5 : 1}
                      integer={value.bombHandUnit === 'chips'}
                      className="w-full"
                      onCommit={(next) => onChange({ ...value, [item.key]: next })}
                    />
                    <span className="text-[10px] font-mono-num text-[#8CC9AA]">
                      {value.bombHandUnit === 'bb'
                        ? `每人 ${formatChips(value.bombHandUnit, item.val)}`
                        : `每人 ${Math.round(item.val).toLocaleString()} 筹码`}
                    </span>
                  </div>
                )
              )}
            </div>

            <p
              data-testid="bonus-bomb-payout-note"
              className="rounded border border-[#8CC9AA]/20 bg-[#0A1611]/70 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-[#9FD5B9]"
            >
              赔付说明：
              {value.bombHandUnit === 'chips' ? '按固定筹码设定，' : '按当前大盲倍数换算，'}
              本手每位参与者（含已弃牌）各向赢家额外赔付：四条（炸弹）{' '}
              {formatAmountWithChips(value.bombHandUnit, value.quadsValue)} / 同花顺{' '}
              {formatAmountWithChips(value.bombHandUnit, value.straightFlushValue)} / 皇家同花顺{' '}
              {formatAmountWithChips(value.bombHandUnit, value.royalFlushValue)}
              。赢家须强制亮牌；皇家同花顺仅按最高档赔付（不与同花顺叠加），排除公牌自带四条靠踢脚赢池；筹码不足时按剩余可用筹码截断，确保全桌守恒。
            </p>
          </>
        )}
      </div>
    </div>
  );
}
