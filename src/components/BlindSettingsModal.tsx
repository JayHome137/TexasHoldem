import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type {
  AnteMode,
  BlindRoleTarget,
  BlindScheduleConfig,
  BlindScheduleMode,
  BlindSchedulePreset,
  BonusGamesConfig,
  BotChatStatus,
  ClientPlayerView,
  ClientTableView,
  ManualBlindTarget,
  SquidGameConfig,
} from '../shared/types';
import { buildBlindLevelsFromPreset } from '../shared/pokerEngine';
import {
  DEFAULT_SQUID_GAME_CONFIG,
  cloneSquidConfig,
  formatSquidConfigSummary,
} from '../shared/squidGame';
import {
  DEFAULT_BONUS_GAMES_CONFIG,
  cloneBonusGamesConfig,
  formatBonusGamesSummary,
  isAnyBonusGameActive,
} from '../shared/bonusGames';
import { SquidConfigEditor } from './SquidConfigEditor';
import { BonusGamesConfigEditor } from './BonusGamesConfigEditor';

export interface BotChatConfigRequest {
  enabled: boolean;
  apiKey?: string;
  clearKey?: boolean;
  testConnection?: boolean;
}

export type SettingsTab = 'blinds' | 'squid' | 'bonus' | 'companion';

interface BlindSettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  table: ClientTableView;
  isHost: boolean;
  isReconnecting?: boolean;
  botChatStatus?: BotChatStatus;
  bgmEnabled?: boolean;
  muted?: boolean;
  onToggleBgm?: () => void;
  onToggleMute?: () => void;
  onSave: (params: {
    smallBlind?: number;
    bigBlind?: number;
    ante?: number;
    anteMode?: AnteMode;
    blindSchedule?: Partial<BlindScheduleConfig> | null;
    manualBlindTarget?: ManualBlindTarget | null;
    allowCustomRebuy?: boolean;
  }) => void;
  onUpdateSquidGameSettings?: (config: Partial<SquidGameConfig> | null) => void;
  onUpdateBonusGamesSettings?: (config: Partial<BonusGamesConfig> | null) => void;
  onToggleBotAutoReveal?: (enabled: boolean) => void;
  onConfigureBotChat?: (
    params: BotChatConfigRequest
  ) => Promise<{ ok: boolean; error?: string; status?: BotChatStatus }>;
  onClose: () => void;
}

const BLIND_PRESETS = [
  { label: '5 / 10', sb: 5, bb: 10 },
  { label: '10 / 20', sb: 10, bb: 20 },
  { label: '25 / 50', sb: 25, bb: 50 },
  { label: '50 / 100', sb: 50, bb: 100 },
  { label: '100 / 200', sb: 100, bb: 200 },
] as const;

function previewSeatsClient(
  players: ClientPlayerView[],
  currentDealerSeat: number,
  target: ManualBlindTarget | null
): {
  dealerSeatIndex: number | null;
  smallBlindSeatIndex: number | null;
  bigBlindSeatIndex: number | null;
} {
  const eligible = [...players]
    .filter((p) => p.chips > 0)
    .sort((a, b) => a.seatIndex - b.seatIndex);
  if (eligible.length < 2) {
    return {
      dealerSeatIndex: null,
      smallBlindSeatIndex: null,
      bigBlindSeatIndex: null,
    };
  }

  const nextAfter = (seat: number) =>
    eligible.find((p) => p.seatIndex > seat) ?? eligible[0];
  const prevBefore = (seat: number) =>
    [...eligible].reverse().find((p) => p.seatIndex < seat) ??
    eligible[eligible.length - 1];

  const matched = target
    ? eligible.find((p) => p.seatIndex === target.seatIndex) ?? null
    : null;

  let dealer: ClientPlayerView;
  let sb: ClientPlayerView;
  let bb: ClientPlayerView;

  if (matched && target) {
    if (target.role === 'dealer') {
      dealer = matched;
      sb = eligible.length === 2 ? dealer : nextAfter(dealer.seatIndex);
      bb = nextAfter(sb.seatIndex);
    } else if (target.role === 'sb') {
      sb = matched;
      if (eligible.length === 2) {
        dealer = sb;
        bb = nextAfter(sb.seatIndex);
      } else {
        dealer = prevBefore(sb.seatIndex);
        bb = nextAfter(sb.seatIndex);
      }
    } else {
      bb = matched;
      if (eligible.length === 2) {
        sb = nextAfter(bb.seatIndex);
        dealer = sb;
      } else {
        sb = prevBefore(bb.seatIndex);
        dealer = prevBefore(sb.seatIndex);
      }
    }
  } else {
    dealer = nextAfter(currentDealerSeat);
    sb = eligible.length === 2 ? dealer : nextAfter(dealer.seatIndex);
    bb = nextAfter(sb.seatIndex);
  }

  return {
    dealerSeatIndex: dealer.seatIndex,
    smallBlindSeatIndex: sb.seatIndex,
    bigBlindSeatIndex: bb.seatIndex,
  };
}

export function BlindSettingsModal({
  open,
  initialTab = 'blinds',
  table,
  isHost,
  isReconnecting = false,
  botChatStatus = { enabled: false, configured: false, source: 'none' },
  bgmEnabled = true,
  muted = false,
  onToggleBgm,
  onToggleMute,
  onSave,
  onUpdateSquidGameSettings,
  onUpdateBonusGamesSettings,
  onToggleBotAutoReveal,
  onConfigureBotChat,
  onClose,
}: BlindSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [squidDraft, setSquidDraft] = useState<SquidGameConfig>(() =>
    cloneSquidConfig(
      table.squidGame?.pendingConfig ?? table.squidGame?.config ?? DEFAULT_SQUID_GAME_CONFIG
    )
  );
  const [squidDirty, setSquidDirty] = useState(false);
  const [bonusDraft, setBonusDraft] = useState<BonusGamesConfig>(() =>
    cloneBonusGamesConfig(
      table.bonusGames?.pendingConfig ?? table.bonusGames?.config ?? DEFAULT_BONUS_GAMES_CONFIG
    )
  );
  const [bonusDirty, setBonusDirty] = useState(false);
  const [sbInput, setSbInput] = useState(
    String(table.pendingBlinds?.smallBlind ?? table.smallBlind)
  );
  const [bbInput, setBbInput] = useState(
    String(table.pendingBlinds?.bigBlind ?? table.bigBlind)
  );
  const [anteMode, setAnteMode] = useState<AnteMode>(table.anteMode ?? 'none');
  const [anteInput, setAnteInput] = useState(String(table.ante ?? 0));
  const [scheduleMode, setScheduleMode] = useState<BlindScheduleMode>(
    table.blindEscalation?.config.mode ?? 'off'
  );
  const [schedulePreset, setSchedulePreset] = useState<BlindSchedulePreset>(
    table.blindEscalation?.config.preset ?? 'standard'
  );
  const [intervalHands, setIntervalHands] = useState(
    String(table.blindEscalation?.config.intervalHands ?? 10)
  );
  const [intervalSecInput, setIntervalSecInput] = useState(
    String(table.blindEscalation?.config.intervalSec ?? 300)
  );
  const [autoRebuyBots, setAutoRebuyBots] = useState<boolean>(
    table.blindEscalation?.config.autoRebuyBots ?? false
  );
  const [blindsDirty, setBlindsDirty] = useState(false);
  const [anteDirty, setAnteDirty] = useState(false);
  const [scheduleDirty, setScheduleDirty] = useState(false);
  const [manualTargetDirty, setManualTargetDirty] = useState(false);
  const [allowCustomRebuyDraft, setAllowCustomRebuyDraft] = useState<boolean>(
    table.allowRebuy && table.allowCustomRebuy !== false
  );
  const [customRebuyDirty, setCustomRebuyDirty] = useState(false);
  const [manualTarget, setManualTarget] = useState<ManualBlindTarget | null>(
    table.manualBlindTarget
  );
  const [error, setError] = useState<string | null>(null);
  const lastInitKeyRef = useRef<string | null>(null);

  // Bot chat & companion settings state (moved cleanly out of TableChatPanel)
  const [botEnabledDraft, setBotEnabledDraft] = useState(botChatStatus.enabled);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [botSaving, setBotSaving] = useState(false);
  const [botFeedback, setBotFeedback] = useState<{
    tone: 'ok' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!open) {
      lastInitKeyRef.current = null;
      return;
    }
    const initKey = `${table.roomId}:${initialTab}`;
    if (lastInitKeyRef.current === initKey) return;
    lastInitKeyRef.current = initKey;
    setActiveTab(initialTab);
    setSquidDraft(
      cloneSquidConfig(
        table.squidGame?.pendingConfig ?? table.squidGame?.config ?? DEFAULT_SQUID_GAME_CONFIG
      )
    );
    setSquidDirty(false);
    setBonusDraft(
      cloneBonusGamesConfig(
        table.bonusGames?.pendingConfig ?? table.bonusGames?.config ?? DEFAULT_BONUS_GAMES_CONFIG
      )
    );
    setBonusDirty(false);
    setSbInput(String(table.pendingBlinds?.smallBlind ?? table.smallBlind));
    setBbInput(String(table.pendingBlinds?.bigBlind ?? table.bigBlind));
    setAnteMode(table.anteMode ?? 'none');
    setAnteInput(String(table.ante ?? 0));
    setScheduleMode(table.blindEscalation?.config.mode ?? 'off');
    setSchedulePreset(table.blindEscalation?.config.preset ?? 'standard');
    setIntervalHands(String(table.blindEscalation?.config.intervalHands ?? 10));
    setIntervalSecInput(String(table.blindEscalation?.config.intervalSec ?? 300));
    setAutoRebuyBots(table.blindEscalation?.config.autoRebuyBots ?? false);
    setBlindsDirty(false);
    setAnteDirty(false);
    setScheduleDirty(false);
    setManualTargetDirty(false);
    setAllowCustomRebuyDraft(table.allowRebuy && table.allowCustomRebuy !== false);
    setCustomRebuyDirty(false);
    setManualTarget(table.manualBlindTarget);
    setBotEnabledDraft(botChatStatus.enabled);
    setApiKeyDraft('');
    setError(null);
    setBotFeedback(null);
  }, [
    open,
    initialTab,
    table.roomId,
    table.smallBlind,
    table.bigBlind,
    table.ante,
    table.anteMode,
    table.blindEscalation,
    table.squidGame,
    table.pendingBlinds,
    table.manualBlindTarget,
    botChatStatus.enabled,
  ]);

  useEffect(() => {
    if (!open) return;
    if (isHost && squidDirty) return;
    setSquidDraft(
      cloneSquidConfig(
        table.squidGame?.pendingConfig ?? table.squidGame?.config ?? DEFAULT_SQUID_GAME_CONFIG
      )
    );
  }, [open, isHost, squidDirty, table.squidGame?.config, table.squidGame?.pendingConfig]);

  useEffect(() => {
    if (!open) return;
    if (isHost && bonusDirty) return;
    setBonusDraft(
      cloneBonusGamesConfig(
        table.bonusGames?.pendingConfig ?? table.bonusGames?.config ?? DEFAULT_BONUS_GAMES_CONFIG
      )
    );
  }, [open, isHost, bonusDirty, table.bonusGames?.config, table.bonusGames?.pendingConfig]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const sortedPlayers = useMemo(
    () => [...table.players].sort((a, b) => a.seatIndex - b.seatIndex),
    [table.players]
  );

  const preview = useMemo(
    () => previewSeatsClient(sortedPlayers, table.dealerSeatIndex, manualTarget),
    [sortedPlayers, table.dealerSeatIndex, manualTarget]
  );

  if (!open) return null;

  const isBetweenHands = table.phase === 'waiting' || table.phase === 'showdown';
  const eligibleCount = sortedPlayers.filter((p) => p.chips > 0).length;

  const handleToggleRole = (seatIndex: number, role: BlindRoleTarget) => {
    if (!isHost || isReconnecting) return;
    setManualTargetDirty(true);
    if (
      manualTarget &&
      manualTarget.seatIndex === seatIndex &&
      manualTarget.role === role
    ) {
      setManualTarget(null);
    } else {
      setManualTarget({ role, seatIndex });
    }
    setError(null);
  };

  const handleBlindSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isHost || isReconnecting) return;
    const sb = Math.floor(Number(sbInput));
    const bb = Math.floor(Number(bbInput));
    const needBlindsPayload = blindsDirty || scheduleDirty;
    if (needBlindsPayload) {
      if (
        !Number.isFinite(sb) ||
        !Number.isFinite(bb) ||
        sb < 1 ||
        sb > 5000 ||
        bb <= sb ||
        bb > 10000
      ) {
        setError('小盲需在 1–5000 之间，且大盲须大于小盲（上限 10000）');
        return;
      }
    }

    const payload: {
      smallBlind?: number;
      bigBlind?: number;
      ante?: number;
      anteMode?: AnteMode;
      blindSchedule?: Partial<BlindScheduleConfig> | null;
      manualBlindTarget?: ManualBlindTarget | null;
      allowCustomRebuy?: boolean;
    } = {};

    if (needBlindsPayload) {
      payload.smallBlind = sb;
      payload.bigBlind = bb;
    }

    if (scheduleDirty) {
      payload.blindSchedule =
        scheduleMode === 'off'
          ? null
          : {
              mode: scheduleMode,
              preset: schedulePreset,
              anteMode,
              intervalHands: Math.max(2, Math.min(100, Math.floor(Number(intervalHands) || 10))),
              intervalSec: Math.max(30, Math.min(3600, Math.floor(Number(intervalSecInput) || 300))),
              levels:
                schedulePreset === 'custom' && table.blindEscalation?.config.levels
                  ? table.blindEscalation.config.levels
                  : undefined,
              autoRebuyBots,
            };
    }

    if (anteDirty && scheduleMode === 'off') {
      const parsedAnte = anteMode === 'none' ? 0 : Math.floor(Number(anteInput) || 0);
      const effectiveBb = needBlindsPayload ? bb : table.bigBlind;
      if (
        anteMode !== 'none' &&
        (!Number.isFinite(parsedAnte) || parsedAnte < 0 || parsedAnte > effectiveBb)
      ) {
        setError('前注须在 0 至大盲金额之间');
        return;
      }
      payload.anteMode = anteMode;
      payload.ante = parsedAnte;
    }

    if (manualTargetDirty) {
      payload.manualBlindTarget = manualTarget;
    }

    if (customRebuyDirty && table.allowRebuy) {
      payload.allowCustomRebuy = allowCustomRebuyDraft;
    }

    if (Object.keys(payload).length > 0) {
      onSave(payload);
    }
    onClose();
  };

  const handleSaveBotChat = async (testConnection: boolean) => {
    if (!onConfigureBotChat || botSaving) return;
    setBotSaving(true);
    setBotFeedback(null);
    const trimmedKey = apiKeyDraft.trim();
    const res = await onConfigureBotChat({
      enabled: botEnabledDraft,
      apiKey: trimmedKey || undefined,
      testConnection,
    });
    setBotSaving(false);
    if (!res.ok) {
      setBotFeedback({ tone: 'err', text: res.error ?? '保存失败，请检查配置' });
      return;
    }
    if (trimmedKey) setApiKeyDraft('');
    setBotFeedback({
      tone: 'ok',
      text: res.status?.enabled
        ? testConnection
          ? '连通成功，陪练已开启牌桌互动'
          : '已启用陪练互动'
        : '已关闭陪练互动',
    });
  };

  const handleClearBotKey = async () => {
    if (!onConfigureBotChat || botSaving) return;
    setBotSaving(true);
    setBotFeedback(null);
    const res = await onConfigureBotChat({
      enabled: false,
      clearKey: true,
    });
    setBotSaving(false);
    if (!res.ok) {
      setBotFeedback({ tone: 'err', text: res.error ?? '清除失败' });
      return;
    }
    setApiKeyDraft('');
    setBotEnabledDraft(false);
    setBotFeedback({ tone: 'ok', text: '已清除本桌密钥并关闭陪练互动' });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="牌桌设置"
      data-testid="blind-settings-modal"
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/78 p-2.5 sm:p-4 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden rounded-xl border border-white/[0.11] bg-[#0C0F11] text-[#F3F1EC] shadow-[0_28px_72px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Clean Editorial Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 pt-4 sm:pt-5 pb-3 shrink-0">
          <div>
            <h2 className="font-display text-lg font-medium tracking-wide text-[#F4EFE4]">
              牌桌设置
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭牌桌设置"
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#8B9691] hover:bg-white/[0.07] hover:text-white transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Minimal Underline Tabs */}
        <div
          role="tablist"
          aria-label="牌桌设置分类"
          className="flex items-center gap-4 sm:gap-6 overflow-x-auto border-b border-white/[0.08] px-4 sm:px-6 text-xs shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'blinds'}
            data-testid="settings-tab-blinds"
            onClick={() => setActiveTab('blinds')}
            className={`relative pb-2.5 font-medium transition-colors cursor-pointer ${
              activeTab === 'blinds'
                ? 'text-[#F0DFB3]'
                : 'text-[#87928C] hover:text-[#D5DDD8]'
            }`}
          >
            盲注与盲位
            {activeTab === 'blinds' && (
              <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#D4A853]" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'squid'}
            data-testid="settings-tab-squid"
            onClick={() => setActiveTab('squid')}
            className={`relative pb-2.5 font-medium transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'squid'
                ? 'text-[#FBCFE8]'
                : 'text-[#87928C] hover:text-[#D5DDD8]'
            }`}
          >
            <span>🦑 鱿鱼游戏</span>
            {(table.squidGame?.config.enabled || table.squidGame?.roundActive) && (
              <span className="h-1.5 w-1.5 rounded-full bg-[#F472B6]" aria-hidden="true" />
            )}
            {activeTab === 'squid' && (
              <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#F472B6]" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'bonus'}
            data-testid="settings-tab-bonus"
            onClick={() => setActiveTab('bonus')}
            className={`relative pb-2.5 font-medium transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'bonus'
                ? 'text-[#F5E4B8]'
                : 'text-[#87928C] hover:text-[#D5DDD8]'
            }`}
          >
            <span>💣 27/68/炸弹</span>
            {isAnyBonusGameActive(table.bonusGames?.config) && (
              <span className="h-1.5 w-1.5 rounded-full bg-[#D4A853]" aria-hidden="true" />
            )}
            {activeTab === 'bonus' && (
              <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#D4A853]" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'companion'}
            data-testid="settings-tab-companion"
            onClick={() => setActiveTab('companion')}
            className={`relative pb-2.5 font-medium transition-colors cursor-pointer ${
              activeTab === 'companion'
                ? 'text-[#F0DFB3]'
                : 'text-[#87928C] hover:text-[#D5DDD8]'
            }`}
          >
            陪练与声音
            {activeTab === 'companion' && (
              <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#D4A853]" />
            )}
          </button>
        </div>

        {/* Tab 1: Blinds & Seat Positions */}
        {activeTab === 'blinds' && (
          <form onSubmit={handleBlindSubmit} className="flex flex-1 min-h-0 flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-5">
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#D6DDD9]">
                  盲注额度（SB / BB）
                </span>
                <span className="text-[11px] text-[#7D8882]">
                  {!isHost
                    ? '仅房主可修改盲注'
                    : isBetweenHands
                      ? '保存后立即生效'
                      : '保存后将于下一局生效'}
                </span>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                {BLIND_PRESETS.map((preset) => {
                  const active =
                    Number(sbInput) === preset.sb && Number(bbInput) === preset.bb;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={!isHost || isReconnecting}
                      onClick={() => {
                        setSbInput(String(preset.sb));
                        setBbInput(String(preset.bb));
                        setBlindsDirty(true);
                        if (anteMode !== 'none' && Number(anteInput) > preset.bb) {
                          setAnteInput(String(preset.bb));
                          setAnteDirty(true);
                        }
                        setError(null);
                      }}
                      className={`font-mono-num h-8 rounded-md border text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                        active
                          ? 'border-[#D4A853]/80 bg-[#D4A853]/14 text-[#F5E4B8]'
                          : 'border-white/[0.08] bg-[#080A0B] text-[#94A09B] hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="blind-sb-input"
                    className="mb-1 block text-[11px] text-[#8E9994]"
                  >
                    小盲 (SB)
                  </label>
                  <input
                    id="blind-sb-input"
                    data-testid="blind-sb-input"
                    type="number"
                    min={1}
                    max={5000}
                    disabled={!isHost || isReconnecting}
                    value={sbInput}
                    onChange={(e) => {
                      setSbInput(e.target.value);
                      setBlindsDirty(true);
                      setError(null);
                    }}
                    className="font-mono-num h-9 w-full rounded-md border border-white/[0.1] bg-[#07090A] px-3 text-sm text-[#F3F1EC] focus:border-[#D4A853]/70 focus:outline-none disabled:opacity-55"
                  />
                </div>
                <div>
                  <label
                    htmlFor="blind-bb-input"
                    className="mb-1 block text-[11px] text-[#8E9994]"
                  >
                    大盲 (BB)
                  </label>
                  <input
                    id="blind-bb-input"
                    data-testid="blind-bb-input"
                    type="number"
                    min={2}
                    max={10000}
                    disabled={!isHost || isReconnecting}
                    value={bbInput}
                    onChange={(e) => {
                      setBbInput(e.target.value);
                      setBlindsDirty(true);
                      setError(null);
                    }}
                    className="font-mono-num h-9 w-full rounded-md border border-white/[0.1] bg-[#07090A] px-3 text-sm text-[#E8CF96] focus:border-[#D4A853]/70 focus:outline-none disabled:opacity-55"
                  />
                </div>
              </div>

              {/* Ante Settings */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#A9B4AE]">前注模式（Ante）</span>
                  <span className="text-[10px] text-[#78837E]">大盲前注为现代主流规则</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'none', label: '无前注' },
                      { id: 'bb_ante', label: '大盲前注' },
                      { id: 'classic_ante', label: '全员前注' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={!isHost || isReconnecting}
                      data-testid={`ante-mode-${item.id}`}
                      onClick={() => {
                        setAnteMode(item.id);
                        setAnteDirty(true);
                        if (scheduleMode !== 'off') setScheduleDirty(true);
                        const bbVal = Math.max(2, Math.floor(Number(bbInput) || 20));
                        if (item.id === 'none') {
                          setAnteInput('0');
                        } else if (item.id === 'bb_ante') {
                          setAnteInput(String(bbVal));
                        } else {
                          setAnteInput(String(Math.max(1, Math.round(bbVal * 0.125))));
                        }
                        setError(null);
                      }}
                      className={`h-8 rounded-md border text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                        anteMode === item.id
                          ? 'border-[#D4A853]/80 bg-[#D4A853]/14 text-[#F5E4B8]'
                          : 'border-white/[0.08] bg-[#080A0B] text-[#94A09B] hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                {anteMode !== 'none' && scheduleMode === 'off' && (
                  <div className="flex items-center gap-2">
                    <label htmlFor="blind-ante-input" className="text-[11px] text-[#8E9994] shrink-0">
                      前注金额
                    </label>
                    <input
                      id="blind-ante-input"
                      data-testid="blind-ante-input"
                      type="number"
                      min={0}
                      max={Math.max(2, Math.floor(Number(bbInput) || 20))}
                      disabled={!isHost || isReconnecting}
                      value={anteInput}
                      onChange={(e) => {
                        setAnteInput(e.target.value);
                        setAnteDirty(true);
                        setError(null);
                      }}
                      className="font-mono-num h-8 w-28 rounded-md border border-white/[0.1] bg-[#07090A] px-2.5 text-xs text-[#E8CF96] focus:border-[#D4A853]/70 focus:outline-none disabled:opacity-55"
                    />
                    <span className="text-[10px] text-[#73807A]">上限等于大盲</span>
                  </div>
                )}
              </div>

              {/* Blind Escalation Schedule */}
              <div className="space-y-2.5 rounded-lg border border-white/[0.08] bg-[#080A0C] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#D6DDD9]">自动升盲（锦标赛 / SNG）</span>
                  {table.blindEscalation && (
                    <span className="font-mono-num text-[11px] text-[#8CC9AA]">
                      当前 Lv.{table.blindEscalation.currentLevelIndex + 1} / {table.blindEscalation.config.levels.length}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'off', label: '常规关闭' },
                      { id: 'hands', label: '按手数升盲' },
                      { id: 'time', label: '按时间升盲' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={!isHost || isReconnecting}
                      data-testid={`schedule-mode-${item.id}`}
                      onClick={() => {
                        setScheduleMode(item.id);
                        setScheduleDirty(true);
                        if (item.id !== 'off' && anteMode === 'none') {
                          setAnteMode('bb_ante');
                        }
                      }}
                      className={`h-8 rounded-md border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                        scheduleMode === item.id
                          ? 'border-[#34D399]/75 bg-[#34D399]/14 text-[#A7F3D0]'
                          : 'border-white/[0.08] bg-[#0C1012] text-[#94A09B] hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {scheduleMode !== 'off' && (
                  <div className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'standard', label: '标准 SNG', hands: '10', sec: '300' },
                          { id: 'turbo', label: '快速 Turbo', hands: '6', sec: '180' },
                          { id: 'hyper', label: '超快 Hyper', hands: '4', sec: '90' },
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          disabled={!isHost || isReconnecting}
                          onClick={() => {
                            setSchedulePreset(p.id);
                            setIntervalHands(p.hands);
                            setIntervalSecInput(p.sec);
                            setScheduleDirty(true);
                          }}
                          className={`h-7 rounded border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                            schedulePreset === p.id
                              ? 'border-[#D4A853]/75 bg-[#D4A853]/14 text-[#F5E4B8]'
                              : 'border-white/[0.08] bg-[#0B0E10] text-[#8E9A94] hover:text-white'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9AA6A0]">
                      <div className="flex items-center gap-2">
                        <label htmlFor="blind-escalation-interval">
                          {scheduleMode === 'hands' ? '每几手升一级' : '每几秒升一级'}
                        </label>
                        <input
                          id="blind-escalation-interval"
                          type="number"
                          min={scheduleMode === 'hands' ? 2 : 30}
                          max={scheduleMode === 'hands' ? 100 : 3600}
                          step={1}
                          disabled={!isHost || isReconnecting}
                          value={scheduleMode === 'hands' ? intervalHands : intervalSecInput}
                          onChange={(e) => {
                            setScheduleDirty(true);
                            if (scheduleMode === 'hands') {
                              setIntervalHands(e.target.value);
                            } else {
                              setIntervalSecInput(e.target.value);
                            }
                          }}
                          className="font-mono-num h-7 w-18 rounded border border-white/[0.12] bg-[#07090A] px-2 text-center text-xs text-[#F3F1EC] focus:border-[#D4A853] focus:outline-none disabled:opacity-50"
                        />
                        <span>{scheduleMode === 'hands' ? '手' : '秒'}</span>
                      </div>

                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          disabled={!isHost || isReconnecting}
                          checked={!autoRebuyBots}
                          onChange={(e) => {
                            setAutoRebuyBots(!e.target.checked);
                            setScheduleDirty(true);
                          }}
                          className="h-3.5 w-3.5 accent-[#D4A853]"
                        />
                        <span className="text-[11px] text-[#C8D1CC]">AI 输光即淘汰（不补码）</span>
                      </label>
                    </div>

                    {/* Preview first 5 blind levels */}
                    <div className="rounded border border-white/[0.06] bg-[#060809] px-2.5 py-2 text-[10px] text-[#8D9993]">
                      <div className="mb-1 text-[#A9B4AE]">盲注阶梯预览（前 5 级）</div>
                      <div className="flex flex-wrap gap-x-2.5 gap-y-1 font-mono-num">
                        {buildBlindLevelsFromPreset(
                          schedulePreset === 'custom' ? 'standard' : schedulePreset,
                          Math.max(1, Math.floor(Number(sbInput) || 10)),
                          Math.max(2, Math.floor(Number(bbInput) || 20)),
                          anteMode
                        )
                          .slice(0, 5)
                          .map((lv, idx) => (
                            <span key={idx} className="text-[#D4A853]/90">
                              L{idx + 1}: {lv.smallBlind}/{lv.bigBlind}
                              {lv.ante > 0 ? `(${anteMode === 'bb_ante' ? 'BBA' : 'A'}${lv.ante})` : ''}
                            </span>
                          ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {table.allowRebuy && (
              <section className="rounded-lg border border-white/[0.08] bg-[#080A0B]/70 px-3.5 py-2.5">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    data-testid="settings-allow-custom-rebuy-checkbox"
                    disabled={!isHost || isReconnecting}
                    checked={allowCustomRebuyDraft}
                    onChange={(e) => {
                      setAllowCustomRebuyDraft(e.target.checked);
                      setCustomRebuyDirty(true);
                    }}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/25 bg-[#101416] accent-[#D4A853] cursor-pointer disabled:opacity-50"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2 text-xs font-medium text-[#E8EDE9]">
                      <span>允许补码时自定义金额</span>
                      <span
                        className={`text-[10px] font-semibold ${
                          allowCustomRebuyDraft ? 'text-[#8CC9AA]' : 'text-[#7D8882]'
                        }`}
                      >
                        {allowCustomRebuyDraft ? '可自填金额' : '仅固定补满'}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-[11px] text-[#838D88]">
                      开启后玩家补码时可自行填写追加金额（与现有筹码相加，最低 1 BB，单次最高为初始筹码的 5 倍）
                    </span>
                  </span>
                </label>
              </section>
            )}

            {onToggleBotAutoReveal && (
              <section className="rounded-lg border border-white/[0.08] bg-[#080A0B]/70 px-3.5 py-2.5">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    data-testid="settings-blinds-bot-auto-reveal-checkbox"
                    disabled={!isHost || isReconnecting}
                    checked={Boolean(table.botAutoReveal)}
                    onChange={(e) => onToggleBotAutoReveal(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/25 bg-[#101416] accent-[#D4A853] cursor-pointer disabled:opacity-50"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2 text-xs font-medium text-[#E8EDE9]">
                      <span>一局结束后 AI 陪练自动亮牌</span>
                      <span
                        className={`text-[10px] font-semibold ${
                          table.botAutoReveal ? 'text-[#8CC9AA]' : 'text-[#7D8882]'
                        }`}
                      >
                        {table.botAutoReveal ? '已开启' : '已关闭'}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-[11px] text-[#838D88]">
                      开启后每手牌结束时，本手所有 AI 陪练自动展示底牌（实时生效，方便复盘）
                    </span>
                  </span>
                </label>
              </section>
            )}

            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#D6DDD9]">
                  下局盲位安排
                </span>
                {isHost && (
                  <button
                    type="button"
                    data-testid="blind-auto-rotate-btn"
                    disabled={isReconnecting}
                    onClick={() => {
                      setManualTarget(null);
                      setManualTargetDirty(true);
                    }}
                    className={`text-[11px] transition-colors ${
                      manualTarget === null
                        ? 'text-[#88C9AA]'
                        : 'text-[#8E9994] hover:text-white underline underline-offset-2'
                    }`}
                  >
                    {manualTarget === null ? '自动顺时针轮转' : '恢复自动轮转'}
                  </button>
                )}
              </div>

              {eligibleCount < 2 ? (
                <div className="rounded-md border border-white/[0.07] bg-[#080A0C] px-3.5 py-3 text-xs text-[#84908A]">
                  入座 2 名以上有筹码玩家后可预览或指定下局庄位与大小盲位。
                </div>
              ) : (
                <div className="max-h-48 space-y-1.5 overflow-y-auto pr-0.5">
                  {sortedPlayers.map((p) => {
                    const hasChips = p.chips > 0;
                    const isPreviewD = preview.dealerSeatIndex === p.seatIndex;
                    const isPreviewSb = preview.smallBlindSeatIndex === p.seatIndex;
                    const isPreviewBb = preview.bigBlindSeatIndex === p.seatIndex;
                    const isPinnedD =
                      manualTarget?.seatIndex === p.seatIndex &&
                      manualTarget.role === 'dealer';
                    const isPinnedSb =
                      manualTarget?.seatIndex === p.seatIndex &&
                      manualTarget.role === 'sb';
                    const isPinnedBb =
                      manualTarget?.seatIndex === p.seatIndex &&
                      manualTarget.role === 'bb';

                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-2 rounded-md border border-white/[0.06] bg-[#090B0D] px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium text-[#F3F1EC]">
                              {p.name}
                            </span>
                            <span className="font-mono-num text-[10px] text-[#6E7873]">
                              #{p.seatIndex + 1}
                            </span>
                            {isPreviewD && (
                              <span className="font-mono-num text-[10px] font-semibold text-[#E8CF96]">
                                庄 D
                              </span>
                            )}
                            {isPreviewSb && (
                              <span className="font-mono-num text-[10px] font-semibold text-[#88C9AA]">
                                SB
                              </span>
                            )}
                            {isPreviewBb && (
                              <span className="font-mono-num text-[10px] font-semibold text-[#E8AD80]">
                                BB
                              </span>
                            )}
                          </div>
                          <div className="font-mono-num text-[11px] text-[#7D8882]">
                            {p.chips.toLocaleString()}
                          </div>
                        </div>

                        {isHost && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={!hasChips}
                              data-testid={`assign-sb-seat-${p.seatIndex}`}
                              onClick={() => handleToggleRole(p.seatIndex, 'sb')}
                              className={`h-7 rounded border px-2 font-mono-num text-[11px] transition-colors disabled:opacity-35 ${
                                isPinnedSb
                                  ? 'border-[#5E9E82] bg-[#5E9E82]/22 text-[#B4EAD0]'
                                  : 'border-white/[0.09] bg-[#111517] text-[#98A49F] hover:text-white'
                              }`}
                            >
                              小盲
                            </button>
                            <button
                              type="button"
                              disabled={!hasChips}
                              data-testid={`assign-bb-seat-${p.seatIndex}`}
                              onClick={() => handleToggleRole(p.seatIndex, 'bb')}
                              className={`h-7 rounded border px-2 font-mono-num text-[11px] transition-colors disabled:opacity-35 ${
                                isPinnedBb
                                  ? 'border-[#D4A853] bg-[#D4A853]/22 text-[#F7E5B7]'
                                  : 'border-white/[0.09] bg-[#111517] text-[#98A49F] hover:text-white'
                              }`}
                            >
                              大盲
                            </button>
                            <button
                              type="button"
                              disabled={!hasChips}
                              data-testid={`assign-dealer-seat-${p.seatIndex}`}
                              onClick={() => handleToggleRole(p.seatIndex, 'dealer')}
                              className={`h-7 rounded border px-2 font-mono-num text-[11px] transition-colors disabled:opacity-35 ${
                                isPinnedD
                                  ? 'border-[#E8CF96] bg-[#E8CF96]/22 text-[#FFF0C2]'
                                  : 'border-white/[0.09] bg-[#111517] text-[#98A49F] hover:text-white'
                              }`}
                            >
                              庄
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            </div>

            <div className="shrink-0 space-y-2 border-t border-white/[0.08] bg-[#0C0F11] px-5 py-3.5 sm:px-6">
              {error && (
                <div role="alert" className="text-xs text-[#FCA5A5]">{error}</div>
              )}
              <div className="flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-3 text-xs text-[#9AA5A0] hover:text-white transition-colors cursor-pointer"
                >
                  {isHost ? '取消' : '关闭'}
                </button>
                {isHost && (
                  <button
                    type="submit"
                    disabled={isReconnecting}
                    data-testid="save-blind-settings-btn"
                    className="h-9 rounded-md bg-[#D4A853] px-4 text-xs font-semibold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    保存盲注
                  </button>
                )}
              </div>
            </div>
          </form>
        )}

        {/* Tab 2: Companion & Audio Settings */}
        {activeTab === 'companion' && (
          <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-6">
            {/* Bot Gameplay Behavior */}
            {onToggleBotAutoReveal && (
              <section className="space-y-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="text-xs font-medium text-[#D6DDD9]">AI 陪练规则</div>
                  <span className="text-[11px] text-[#727E78]">
                    {isHost ? '本桌全局生效' : '仅房主可修改'}
                  </span>
                </div>
                <div className="rounded-lg border border-white/[0.07] bg-[#080A0C]">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(table.botAutoReveal)}
                    disabled={!isHost || isReconnecting}
                    data-testid="settings-bot-auto-reveal-toggle"
                    onClick={() => onToggleBotAutoReveal(!table.botAutoReveal)}
                    className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs text-[#DCE2DF] hover:bg-white/[0.02] transition-colors disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <div>
                      <div>一局结束后 AI 陪练自动亮牌</div>
                      <div className="mt-0.5 text-[11px] text-[#727E78]">
                        开启后每手牌结束时，本手所有 AI 陪练自动展示底牌（含弃牌与偷池），方便复盘
                      </div>
                    </div>
                    <span
                      aria-hidden="true"
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                        table.botAutoReveal
                          ? 'border-[#D4A853]/70 bg-[#D4A853]/26'
                          : 'border-white/[0.12] bg-[#161B1D]'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                          table.botAutoReveal
                            ? 'translate-x-[17px] bg-[#F3DFAC]'
                            : 'translate-x-[2px] bg-[#78847E]'
                        }`}
                      />
                    </span>
                  </button>
                </div>
              </section>
            )}

            {/* Audio controls */}
            <section className="space-y-2.5">
              <div className="text-xs font-medium text-[#D6DDD9]">氛围与音效</div>
              <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.07] bg-[#080A0C]">
                {onToggleBgm && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={bgmEnabled}
                    data-testid="settings-bgm-toggle"
                    onClick={onToggleBgm}
                    className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs text-[#DCE2DF] hover:bg-white/[0.02] transition-colors"
                  >
                    <div>
                      <div>爵士酒吧背景乐</div>
                      <div className="mt-0.5 text-[11px] text-[#727E78]">
                        低频暖调钢琴与贝斯循环
                      </div>
                    </div>
                    <span
                      aria-hidden="true"
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                        bgmEnabled
                          ? 'border-[#D4A853]/70 bg-[#D4A853]/26'
                          : 'border-white/[0.12] bg-[#161B1D]'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                          bgmEnabled
                            ? 'translate-x-[17px] bg-[#F3DFAC]'
                            : 'translate-x-[2px] bg-[#78847E]'
                        }`}
                      />
                    </span>
                  </button>
                )}

                {onToggleMute && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!muted}
                    data-testid="settings-sfx-toggle"
                    onClick={onToggleMute}
                    className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs text-[#DCE2DF] hover:bg-white/[0.02] transition-colors"
                  >
                    <div>
                      <div>发牌与筹码音效</div>
                      <div className="mt-0.5 text-[11px] text-[#727E78]">
                        纸牌滑动、筹码落池与提醒声
                      </div>
                    </div>
                    <span
                      aria-hidden="true"
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                        !muted
                          ? 'border-[#D4A853]/70 bg-[#D4A853]/26'
                          : 'border-white/[0.12] bg-[#161B1D]'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                          !muted
                            ? 'translate-x-[17px] bg-[#F3DFAC]'
                            : 'translate-x-[2px] bg-[#78847E]'
                        }`}
                      />
                    </span>
                  </button>
                )}
              </div>
            </section>

            {/* Optional DeepSeek Companion Dialogue Config */}
            {onConfigureBotChat && (
              <section
                data-testid="bot-chat-settings-panel"
                className="space-y-3 border-t border-white/[0.07] pt-5"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <div className="text-xs font-medium text-[#D6DDD9]">
                    陪练牌桌互动（可选 · DeepSeek）
                  </div>
                  <span className="text-[11px] text-[#727E78]">
                    {botChatStatus.source === 'room'
                      ? '本桌已配置密钥'
                      : botChatStatus.source === 'server'
                        ? '使用服务端默认密钥'
                        : '仅存于本桌内存'}
                  </span>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={botEnabledDraft}
                  data-testid="bot-chat-enable-toggle"
                  onClick={() => setBotEnabledDraft((prev) => !prev)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#080A0C] px-3.5 py-2.5 text-left text-xs text-[#DCE2DF] hover:border-white/[0.14] transition-colors"
                >
                  <div>
                    <div>允许陪练参与闲聊与发表情</div>
                    <div className="mt-0.5 text-[11px] text-[#727E78]">
                      不填写密钥不影响正常牌局与陪练对弈
                    </div>
                  </div>
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                      botEnabledDraft
                        ? 'border-[#D4A853]/70 bg-[#D4A853]/26'
                        : 'border-white/[0.12] bg-[#161B1D]'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                        botEnabledDraft
                          ? 'translate-x-[17px] bg-[#F3DFAC]'
                          : 'translate-x-[2px] bg-[#78847E]'
                      }`}
                    />
                  </span>
                </button>

                <div className="space-y-1.5">
                  <label
                    htmlFor="deepseek-apikey-input"
                    className="block text-[11px] text-[#8E9994]"
                  >
                    DeepSeek API Key（可选）
                  </label>
                  <input
                    id="deepseek-apikey-input"
                    type="password"
                    autoComplete="off"
                    data-testid="deepseek-apikey-input"
                    value={apiKeyDraft}
                    onChange={(e) => setApiKeyDraft(e.target.value)}
                    placeholder={
                      botChatStatus.configured
                        ? '留空则沿用当前已配置密钥…'
                        : 'sk-...（离桌或删房自动清空）'
                    }
                    className="h-9 w-full rounded-md border border-white/[0.1] bg-[#07090A] px-3 font-mono-num text-xs text-[#F3F1EC] placeholder:text-[#5B6560] focus:border-[#D4A853]/65 focus:outline-none"
                  />
                </div>

                {botFeedback && (
                  <div
                    role="status"
                    className={`text-xs ${
                      botFeedback.tone === 'ok' ? 'text-[#6EE7B7]' : 'text-[#FCA5A5]'
                    }`}
                  >
                    {botFeedback.text}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  {botChatStatus.source === 'room' ? (
                    <button
                      type="button"
                      disabled={botSaving}
                      onClick={() => void handleClearBotKey()}
                      className="text-xs text-[#B59292] hover:text-[#FCA5A5] disabled:opacity-45 transition-colors"
                    >
                      清除密钥
                    </button>
                  ) : (
                    <span className="text-[11px] text-[#66716C]">
                      不会持久化至磁盘
                    </span>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={botSaving || (!apiKeyDraft.trim() && !botChatStatus.configured)}
                      onClick={() => void handleSaveBotChat(true)}
                      className="h-8 rounded-md border border-white/[0.12] px-3 text-xs text-[#D6DDD9] hover:border-[#D4A853]/45 hover:text-white disabled:opacity-40 transition-colors"
                    >
                      测试连通
                    </button>
                    <button
                      type="button"
                      data-testid="save-bot-chat-btn"
                      disabled={botSaving}
                      onClick={() => void handleSaveBotChat(false)}
                      className="h-8 rounded-md bg-[#D4A853] px-3.5 text-xs font-semibold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-45 transition-colors"
                    >
                      {botSaving ? '保存中…' : '保存'}
                    </button>
                  </div>
                </div>
              </section>
            )}
          </div>
        )}

        {/* Tab: 27/68 & Bomb Games */}
        {activeTab === 'bonus' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!isHost || isReconnecting || !onUpdateBonusGamesSettings) return;
              onUpdateBonusGamesSettings(bonusDraft);
              setBonusDirty(false);
              onClose();
            }}
            className="flex flex-1 min-h-0 flex-col"
          >
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4">
              {table.bonusGames?.pendingConfig && (
                <div className="rounded-md border border-[#D4A853]/35 bg-[#D4A853]/10 px-3.5 py-2 text-xs text-[#F5E4B8]">
                  已预约下局生效：
                  {formatBonusGamesSummary(table.bonusGames.pendingConfig, table.bigBlind)}
                </div>
              )}

              <BonusGamesConfigEditor
                value={bonusDraft}
                bigBlind={table.bigBlind}
                disabled={!isHost || isReconnecting}
                radioPrefix="modal-bonus"
                onChange={(next) => {
                  setBonusDirty(true);
                  setBonusDraft(next);
                }}
              />

              {!isHost && (
                <p className="text-[11px] text-[#838D88]">
                  仅房主可开启、关闭或调整本桌 27/68 与炸弹玩法规则。
                </p>
              )}
            </div>

            {isHost && onUpdateBonusGamesSettings && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.08] bg-[#090B0C] px-4 py-3 sm:px-5 sm:py-3.5 shrink-0">
                <span className="text-[11px] text-[#7D8882]">
                  {isBetweenHands ? '保存后立即生效' : '保存后将于下局生效'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-8 rounded-md border border-white/[0.12] px-3.5 text-xs text-[#C6D0CB] hover:bg-white/[0.05] hover:text-white transition-colors cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    data-testid="save-bonus-settings-btn"
                    disabled={isReconnecting}
                    className="h-8 rounded-md bg-[#D4A853] px-4 text-xs font-semibold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-45 transition-colors cursor-pointer"
                  >
                    {isBetweenHands ? '保存设置' : '预约下局生效'}
                  </button>
                </div>
              </div>
            )}
          </form>
        )}

        {/* Tab: Squid Game Settings */}
        {activeTab === 'squid' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!isHost || isReconnecting || !onUpdateSquidGameSettings) return;
              onUpdateSquidGameSettings(squidDraft);
              setSquidDirty(false);
    setBonusDraft(
      cloneBonusGamesConfig(
        table.bonusGames?.pendingConfig ?? table.bonusGames?.config ?? DEFAULT_BONUS_GAMES_CONFIG
      )
    );
    setBonusDirty(false);
              onClose();
            }}
            className="flex flex-1 min-h-0 flex-col"
          >
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4">
              {table.squidGame?.roundActive && (
                <div className="rounded-md border border-[#F472B6]/35 bg-[#F472B6]/10 px-3.5 py-2.5 text-xs text-[#FCE7F3]">
                  <div className="font-semibold">
                    第 {table.squidGame.roundNumber} 轮鱿鱼游戏进行中（剩余{' '}
                    {table.squidGame.remainingSquids}/{table.squidGame.totalSquids} 条）
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#E5B8D0]">
                    当前正在进行中的轮次保持原规则不变，任何修改将在本轮结算后于下轮自动生效。
                  </div>
                </div>
              )}

              {table.squidGame?.pendingConfig && (
                <div className="rounded-md border border-[#D4A853]/35 bg-[#D4A853]/10 px-3.5 py-2 text-xs text-[#F5E4B8]">
                  已预约下轮生效：
                  {formatSquidConfigSummary(table.squidGame.pendingConfig, table.bigBlind)}
                </div>
              )}

              <SquidConfigEditor
                value={squidDraft}
                bigBlind={table.bigBlind}
                disabled={!isHost || isReconnecting}
                onChange={(next) => {
                  setSquidDirty(true);
                  setSquidDraft(next);
                }}
              />

              {!isHost && (
                <p className="text-[11px] text-[#838D88]">
                  仅房主可开启、关闭或调整本桌鱿鱼游戏规则。
                </p>
              )}
            </div>

            {isHost && onUpdateSquidGameSettings && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.08] bg-[#090B0C] px-4 py-3 sm:px-5 sm:py-3.5 shrink-0">
                <span className="text-[11px] text-[#7D8882]">
                  {table.squidGame?.roundActive
                    ? '保存后将在下轮生效'
                    : isBetweenHands
                      ? '保存后立即生效'
                      : '保存后将于下局生效'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-8 rounded-md border border-white/[0.12] px-3.5 text-xs text-[#C6D0CB] hover:bg-white/[0.05] hover:text-white transition-colors cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    data-testid="save-squid-settings-btn"
                    disabled={isReconnecting}
                    className="h-8 rounded-md bg-[#D4A853] px-4 text-xs font-semibold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-45 transition-colors cursor-pointer"
                  >
                    {table.squidGame?.roundActive ? '预约下轮生效' : '保存设置'}
                  </button>
                </div>
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
