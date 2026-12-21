import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, KeyRound, RefreshCw, Smartphone, ShieldCheck, X } from 'lucide-react';
import { encodeQrCodeMatrix } from '../utils/qrCodeSvg';

export interface HandoffTicketResponse {
  ok: boolean;
  code?: string;
  token?: string;
  expiresAt?: number;
  hasPin?: boolean;
  error?: string;
}

interface DeviceHandoffModalProps {
  open: boolean;
  roomId: string;
  playerName: string;
  hasSeatPin: boolean;
  onCreateHandoff: () => Promise<HandoffTicketResponse>;
  onSaveSeatPin: (pin: string | null) => Promise<{ ok: boolean; hasPin?: boolean; error?: string }>;
  onClose: () => void;
}

export function DeviceHandoffModal({
  open,
  roomId,
  playerName,
  hasSeatPin,
  onCreateHandoff,
  onSaveSeatPin,
  onClose,
}: DeviceHandoffModalProps) {
  const [loading, setLoading] = useState(false);
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<{
    code: string;
    token: string;
    expiresAt: number;
  } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [copiedKind, setCopiedKind] = useState<'code' | 'link' | null>(null);

  const [pinInput, setPinInput] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinNotice, setPinNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [localHasPin, setLocalHasPin] = useState(hasSeatPin);

  useEffect(() => {
    setLocalHasPin(hasSeatPin);
  }, [hasSeatPin]);

  const fetchFreshTicket = useCallback(async () => {
    setLoading(true);
    setTicketError(null);
    try {
      const res = await onCreateHandoff();
      if (!res.ok || !res.code || !res.token || !res.expiresAt) {
        setTicketError(res.error ?? '生成换机码失败，请稍后重试');
        setTicket(null);
        return;
      }
      setTicket({
        code: res.code,
        token: res.token,
        expiresAt: res.expiresAt,
      });
      if (typeof res.hasPin === 'boolean') {
        setLocalHasPin(res.hasPin);
      }
      setNow(Date.now());
    } catch {
      setTicketError('网络异常，无法生成换机码');
      setTicket(null);
    } finally {
      setLoading(false);
    }
  }, [onCreateHandoff]);

  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      setTicket(null);
      setTicketError(null);
      setPinNotice(null);
      setPinInput('');
      setCopiedKind(null);
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      void fetchFreshTicket();
    }
  }, [open, fetchFreshTicket]);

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

  useEffect(() => {
    if (!open || !ticket) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open, ticket]);

  const handoffUrl = useMemo(() => {
    if (!ticket) return '';
    const basePath = window.location.pathname || '/';
    return `${window.location.origin}${basePath}?handoff=${encodeURIComponent(ticket.token)}`;
  }, [ticket]);

  const qrData = useMemo(() => {
    if (!handoffUrl) return null;
    try {
      return encodeQrCodeMatrix(handoffUrl);
    } catch {
      return null;
    }
  }, [handoffUrl]);

  if (!open) return null;

  const remainingSec = ticket ? Math.max(0, Math.ceil((ticket.expiresAt - now) / 1000)) : 0;
  const isExpired = Boolean(ticket && remainingSec <= 0);
  const formattedRemaining = `${Math.floor(remainingSec / 60)}:${String(remainingSec % 60).padStart(2, '0')}`;
  const formattedCode = ticket ? `${ticket.code.slice(0, 3)} ${ticket.code.slice(3)}` : '--- ---';

  const copyText = async (text: string, kind: 'code' | 'link') => {
    if (!text) return;
    let ok = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        // Fall through to execCommand fallback on HTTP LAN origins
      }
    }
    if (!ok) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        textarea.style.pointerEvents = 'none';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        ok = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedKind(kind);
      window.setTimeout(() => {
        setCopiedKind((curr) => (curr === kind ? null : curr));
      }, 2000);
    }
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pinBusy) return;
    const clean = pinInput.replace(/\D/g, '').slice(0, 4);
    if (clean.length !== 4) {
      setPinNotice({ kind: 'err', text: '请输入 4 位数字口令' });
      return;
    }
    setPinBusy(true);
    setPinNotice(null);
    try {
      const res = await onSaveSeatPin(clean);
      if (!res.ok) {
        setPinNotice({ kind: 'err', text: res.error ?? '保存口令失败' });
        return;
      }
      setLocalHasPin(true);
      setPinInput('');
      setPinNotice({ kind: 'ok', text: '已保存 4 位离机接管口令' });
    } catch {
      setPinNotice({ kind: 'err', text: '网络异常，保存失败' });
    } finally {
      setPinBusy(false);
    }
  };

  const handleClearPin = async () => {
    if (pinBusy) return;
    setPinBusy(true);
    setPinNotice(null);
    try {
      const res = await onSaveSeatPin(null);
      if (!res.ok) {
        setPinNotice({ kind: 'err', text: res.error ?? '清除口令失败' });
        return;
      }
      setLocalHasPin(false);
      setPinInput('');
      setPinNotice({ kind: 'ok', text: '已清除本座位接管口令' });
    } catch {
      setPinNotice({ kind: 'err', text: '网络异常，清除失败' });
    } finally {
      setPinBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="device-handoff-title"
      data-testid="device-handoff-modal"
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/74 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[440px] max-h-[92dvh] overflow-y-auto rounded-lg border border-white/[0.1] bg-[#0C0F11] text-[#F3F1EC] shadow-[0_28px_72px_rgba(0,0,0,0.82)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-[#D4A853]" aria-hidden="true" />
              <h2
                id="device-handoff-title"
                className="font-display text-base font-bold tracking-tight text-[#F6F3EC]"
              >
                换设备无缝续玩
              </h2>
            </div>
            <p className="mt-1 text-xs text-[#8D9792]">
              将当前座位「<span className="text-[#E8CF96]">{playerName}</span> · {roomId}」转移至手机或另一台设备，原设备将自动下线
            </p>
          </div>
          <button
            type="button"
            data-testid="device-handoff-close-btn"
            onClick={onClose}
            aria-label="关闭换设备弹窗"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#86918B] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-5 px-5 py-4">
          {/* Section 1: QR Code + 6-digit single-use code */}
          <section className="rounded-md border border-white/[0.08] bg-[#101417] p-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <span className="text-xs font-semibold text-[#E8CF96]">
                方式一 · 扫码或输入 6 位换机码
              </span>
              <button
                type="button"
                data-testid="handoff-regenerate-btn"
                disabled={loading}
                onClick={() => void fetchFreshTicket()}
                className="inline-flex items-center gap-1 text-[11px] text-[#9AA5A0] hover:text-[#F0DFB3] disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>重新生成</span>
              </button>
            </div>

            {ticketError ? (
              <div className="rounded border border-[#DC2626]/35 bg-[#2A1215]/70 px-3 py-2.5 text-xs text-[#FCA5A5]">
                {ticketError}
              </div>
            ) : loading && !ticket ? (
              <div className="py-8 text-center text-xs text-[#8D9792]">正在生成一次性换机凭证…</div>
            ) : (
              <div className="flex flex-col sm:flex-row items-center gap-4">
                {/* Offline SVG QR Code */}
                <div className="relative shrink-0 rounded-md bg-white p-2.5 shadow-inner">
                  {qrData ? (
                    <svg
                      data-testid="handoff-qr-svg"
                      viewBox={`-3 -3 ${qrData.size + 6} ${qrData.size + 6}`}
                      className={`h-32 w-32 ${isExpired ? 'opacity-25' : ''}`}
                      role="img"
                      aria-label="扫码接管座位二维码"
                    >
                      <rect
                        x={-3}
                        y={-3}
                        width={qrData.size + 6}
                        height={qrData.size + 6}
                        fill="#FFFFFF"
                      />
                      <path d={qrData.svgPath} fill="#090B0C" />
                    </svg>
                  ) : (
                    <div className="flex h-32 w-32 items-center justify-center text-[11px] text-[#555]">
                      请用右侧数字码
                    </div>
                  )}
                  {isExpired && (
                    <button
                      type="button"
                      onClick={() => void fetchFreshTicket()}
                      className="absolute inset-0 flex items-center justify-center rounded-md bg-black/55 text-xs font-bold text-[#F5E4B8] cursor-pointer"
                    >
                      已过期 · 点击刷新
                    </button>
                  )}
                </div>

                {/* 6-digit code & copy actions */}
                <div className="min-w-0 flex-1 text-center sm:text-left">
                  <div className="text-[11px] text-[#8A9590]">一次性 6 位换机码</div>
                  <div
                    data-testid="handoff-6digit-code"
                    className={`mt-1 font-mono-num text-2xl font-bold tracking-[0.18em] ${
                      isExpired ? 'text-[#6B7570] line-through' : 'text-[#FCE29F]'
                    }`}
                  >
                    {formattedCode}
                  </div>
                  <div className="mt-1 text-[11px] text-[#7E8883]">
                    {isExpired
                      ? '凭证已过期，请点击重新生成'
                      : `单次有效 · 剩余 ${formattedRemaining}`}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-center sm:justify-start gap-2">
                    <button
                      type="button"
                      disabled={!ticket || isExpired}
                      onClick={() => ticket && void copyText(ticket.code, 'code')}
                      className="inline-flex h-7 items-center gap-1 rounded border border-white/[0.12] bg-white/[0.04] px-2.5 text-[11px] text-[#DEDAD2] hover:border-[#D4A853]/60 hover:text-[#FCE29F] disabled:opacity-45 cursor-pointer"
                    >
                      {copiedKind === 'code' ? (
                        <>
                          <Check className="h-3 w-3 text-[#34D399]" aria-hidden="true" />
                          <span className="text-[#34D399]">已复制码</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" aria-hidden="true" />
                          <span>复制数字码</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={!handoffUrl || isExpired}
                      onClick={() => void copyText(handoffUrl, 'link')}
                      className="inline-flex h-7 items-center gap-1 rounded border border-white/[0.12] bg-white/[0.04] px-2.5 text-[11px] text-[#DEDAD2] hover:border-[#D4A853]/60 hover:text-[#FCE29F] disabled:opacity-45 cursor-pointer"
                    >
                      {copiedKind === 'link' ? (
                        <>
                          <Check className="h-3 w-3 text-[#34D399]" aria-hidden="true" />
                          <span className="text-[#34D399]">已复制链接</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" aria-hidden="true" />
                          <span>复制直达链接</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            <p className="mt-3 border-t border-white/[0.06] pt-2.5 text-[11px] leading-relaxed text-[#7F8A85]">
              用手机扫码直接打开，或在大厅点击「换机续玩」输入 6 位换机码，立即接管手牌、筹码、鱿鱼进度与房主权限。
            </p>
          </section>

          {/* Section 2: 4-digit optional seat takeover PIN */}
          <section className="rounded-md border border-white/[0.08] bg-[#101417] p-4">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-[#D4A853]" aria-hidden="true" />
                <span className="text-xs font-semibold text-[#DEDAD2]">
                  方式二 · 4 位离机接管口令
                </span>
              </div>
              <span
                data-testid="seat-pin-status-badge"
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                  localHasPin
                    ? 'bg-[#34D399]/15 text-[#8CE7C1]'
                    : 'bg-white/[0.06] text-[#8E9893]'
                }`}
              >
                {localHasPin && <ShieldCheck className="h-3 w-3" aria-hidden="true" />}
                <span>{localHasPin ? '已设置' : '未设置'}</span>
              </span>
            </div>

            <p className="text-[11px] leading-relaxed text-[#87928C] mb-3">
              提前设好 4 位数字口令后，即使已经离开电脑，也能在手机大厅凭「房号 + 昵称 + 口令」直接接管本座位。
            </p>

            <form onSubmit={handleSavePin} className="flex items-center gap-2">
              <input
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                data-testid="seat-pin-modal-input"
                placeholder={localHasPin ? '输入新 4 位口令以修改' : '输入 4 位数字口令'}
                value={pinInput}
                onChange={(e) => {
                  setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                  if (pinNotice) setPinNotice(null);
                }}
                className="font-mono-num h-9 flex-1 rounded border border-white/[0.12] bg-[#080A0B] px-3 text-sm tracking-[0.25em] text-[#F3F1EC] placeholder:tracking-normal placeholder:text-[#555E5A] focus:border-[#D4A853] focus:outline-none"
              />
              <button
                type="submit"
                data-testid="seat-pin-save-btn"
                disabled={pinBusy || pinInput.length !== 4}
                className="h-9 rounded bg-[#D4A853] px-3.5 text-xs font-bold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-45 transition-colors whitespace-nowrap cursor-pointer"
              >
                {localHasPin ? '更新' : '保存'}
              </button>
              {localHasPin && (
                <button
                  type="button"
                  data-testid="seat-pin-clear-btn"
                  disabled={pinBusy}
                  onClick={() => void handleClearPin()}
                  className="h-9 rounded border border-white/[0.12] px-3 text-xs text-[#A9B3AE] hover:border-[#DC2626]/50 hover:text-[#FCA5A5] disabled:opacity-45 transition-colors whitespace-nowrap cursor-pointer"
                >
                  清除
                </button>
              )}
            </form>

            {pinNotice && (
              <p
                role="status"
                className={`mt-2 text-[11px] font-medium ${
                  pinNotice.kind === 'ok' ? 'text-[#8CE7C1]' : 'text-[#FCA5A5]'
                }`}
              >
                {pinNotice.text}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
