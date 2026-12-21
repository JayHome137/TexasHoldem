import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import { HANDOFF_TTL_MS } from '../shared/handoffConstants';
import { encodeQrCodeMatrix } from '../utils/qrCodeSvg';
import { PlayerAvatar } from './PlayerAvatar';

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
  playerAvatar?: string;
  playerChips?: number;
  isHost?: boolean;
  hasSeatPin: boolean;
  onCreateHandoff: () => Promise<HandoffTicketResponse>;
  onSaveSeatPin: (pin: string | null) => Promise<{ ok: boolean; hasPin?: boolean; error?: string }>;
  onClose: () => void;
}

type CopyTarget = 'code' | 'link' | 'room' | 'name';

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '[::1]' || lower === '::1';
}

export function DeviceHandoffModal({
  open,
  roomId,
  playerName,
  playerAvatar = 'default',
  playerChips,
  isHost = false,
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
    ttlMs: number;
  } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [copiedKind, setCopiedKind] = useState<CopyTarget | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const [pinInput, setPinInput] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinNotice, setPinNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [localHasPin, setLocalHasPin] = useState(hasSeatPin);

  useEffect(() => {
    setLocalHasPin(hasSeatPin);
  }, [hasSeatPin]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const fetchFreshTicket = useCallback(async () => {
    setLoading(true);
    setTicketError(null);
    setCopyError(null);
    try {
      const res = await onCreateHandoff();
      if (!res.ok || !res.code || !res.token || !res.expiresAt) {
        setTicketError(res.error ?? '生成换机码失败，请稍后重试');
        setTicket(null);
        return;
      }
      const issuedAt = Date.now();
      setTicket({
        code: res.code,
        token: res.token,
        expiresAt: res.expiresAt,
        ttlMs: Math.max(1000, res.expiresAt - issuedAt || HANDOFF_TTL_MS),
      });
      if (typeof res.hasPin === 'boolean') {
        setLocalHasPin(res.hasPin);
      }
      setNow(issuedAt);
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
      setShowPin(false);
      setCopiedKind(null);
      setCopyError(null);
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

  const loopbackWarning =
    typeof window !== 'undefined' && isLoopbackHost(window.location.hostname);

  if (!open) return null;

  const remainingMs = ticket ? Math.max(0, ticket.expiresAt - now) : 0;
  const remainingSec = Math.ceil(remainingMs / 1000);
  const progressPct = ticket ? Math.max(0, Math.min(100, (remainingMs / ticket.ttlMs) * 100)) : 0;
  const isExpired = Boolean(ticket && remainingSec <= 0);
  const isUrgent = Boolean(ticket && !isExpired && remainingSec <= 30);
  const formattedRemaining = `${Math.floor(remainingSec / 60)}:${String(remainingSec % 60).padStart(2, '0')}`;
  const formattedCode = ticket ? `${ticket.code.slice(0, 3)} ${ticket.code.slice(3)}` : '--- ---';

  const copyText = async (text: string, kind: CopyTarget) => {
    if (!text) return;
    setCopyError(null);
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
        textarea.setAttribute('readonly', 'true');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        textarea.style.pointerEvents = 'none';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        textarea.setSelectionRange(0, text.length);
        ok = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedKind(kind);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKind((curr) => (curr === kind ? null : curr));
      }, 2000);
    } else {
      setCopyError('浏览器未允许自动复制，请长按或选中上方内容手动复制');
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
      setShowPin(false);
      setPinNotice({ kind: 'ok', text: '已保存 4 位离机接管口令，离开电脑后可随时凭口令接管' });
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
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/76 backdrop-blur-sm p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="flex w-full max-w-[740px] max-h-[92dvh] flex-col overflow-hidden rounded-xl border border-white/[0.12] bg-[#0B0E11] text-[#F3F1EC] shadow-[0_32px_84px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] bg-[#090C0E] px-4 py-3.5 sm:px-6 sm:py-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 shrink-0 text-[#D4A853]" aria-hidden="true" />
              <h2
                id="device-handoff-title"
                className="font-display text-base sm:text-lg font-bold tracking-tight text-[#F7F3EA]"
              >
                换设备无缝续玩
              </h2>
            </div>
            <p className="mt-0.5 text-[11.5px] sm:text-xs text-[#8D9792]">
              无需注册账号，接管成功后自动转移手牌、筹码、鱿鱼进度与房主权限，原设备将自动下线
            </p>
          </div>
          <button
            type="button"
            data-testid="device-handoff-close-btn"
            onClick={onClose}
            aria-label="关闭换设备弹窗"
            className="touch-manipulation flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-[#9AA5A0] hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 space-y-4">
          {/* Active Seat Context Card */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#D4A853]/25 bg-gradient-to-r from-[#17130C] via-[#101417] to-[#0E1215] px-3.5 py-2.5 sm:px-4 sm:py-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <PlayerAvatar avatar={playerAvatar} name={playerName} size="sm" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-sm font-bold text-[#F6F3EC] max-w-[160px] sm:max-w-[220px]">
                    {playerName}
                  </span>
                  {isHost && (
                    <span className="rounded border border-[#D4A853]/45 bg-[#D4A853]/15 px-1.5 py-[1px] text-[10px] font-semibold text-[#F5DC9C]">
                      房主
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#949E99]">
                  <span>
                    房间 <strong className="font-mono-num text-[#E8CF96]">{roomId}</strong>
                  </span>
                  {typeof playerChips === 'number' && (
                    <>
                      <span aria-hidden="true" className="text-white/20">·</span>
                      <span>
                        当前筹码{' '}
                        <strong className="font-mono-num text-[#8CC9AA]">
                          {playerChips.toLocaleString()}
                        </strong>
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <span
              data-testid="seat-pin-status-badge"
              className={`shrink-0 inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                localHasPin
                  ? 'border-[#34D399]/35 bg-[#34D399]/12 text-[#8CE7C1]'
                  : 'border-white/[0.1] bg-white/[0.04] text-[#9AA5A0]'
              }`}
            >
              {localHasPin && <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />}
              <span>{localHasPin ? '已设离机口令' : '未设离机口令'}</span>
            </span>
          </div>

          {loopbackWarning && (
            <div
              role="note"
              className="flex items-start gap-2 rounded-lg border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-[#FDE68A]"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                当前访问地址为本地回环（<code className="font-mono-num">{window.location.hostname}</code>
                ），手机扫码无法直接连通。请改用局域网 IP 或公网域名打开后再扫码换机。
              </span>
            </div>
          )}

          {copyError && (
            <div
              role="alert"
              className="rounded-lg border border-[#EF4444]/35 bg-[#2A1215]/75 px-3 py-2 text-[11.5px] text-[#FCA5A5]"
            >
              {copyError}
            </div>
          )}

          {/* Balanced Two-Column Desktop / Clean Stacked Mobile */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
            {/* Section 1: QR Code + 6-digit single-use code */}
            <section className="flex flex-col rounded-xl border border-white/[0.09] bg-[#101418] p-4">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#D4A853]/18 font-mono-num text-[11px] font-bold text-[#FCE29F]">
                    1
                  </span>
                  <span className="text-xs font-semibold text-[#F5E4B8] truncate">
                    扫码或 6 位换机码（即时）
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="handoff-regenerate-btn"
                  disabled={loading}
                  onClick={() => void fetchFreshTicket()}
                  className="touch-manipulation inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2 text-[11px] text-[#B7C1BC] hover:border-[#D4A853]/50 hover:text-[#FCE29F] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>刷新</span>
                </button>
              </div>

              {ticketError ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-lg border border-[#DC2626]/35 bg-[#2A1215]/70 px-4 py-6 text-center text-xs text-[#FCA5A5]">
                  <span>{ticketError}</span>
                  <button
                    type="button"
                    onClick={() => void fetchFreshTicket()}
                    className="touch-manipulation h-8 rounded bg-[#D4A853] px-3.5 text-xs font-bold text-[#0F1210] hover:bg-[#E1B968] cursor-pointer"
                  >
                    重新生成
                  </button>
                </div>
              ) : loading && !ticket ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-xs text-[#8D9792]">
                  <RefreshCw className="h-5 w-5 animate-spin text-[#D4A853]" aria-hidden="true" />
                  <span>正在生成一次性换机凭证…</span>
                </div>
              ) : (
                <div className="flex flex-1 flex-col justify-between gap-3.5">
                  {/* Centered QR + Code Stack */}
                  <div className="flex flex-col items-center gap-3">
                    <div className="relative shrink-0 rounded-lg bg-white p-2.5 shadow-[0_6px_22px_rgba(0,0,0,0.45)]">
                      {qrData ? (
                        <svg
                          data-testid="handoff-qr-svg"
                          viewBox={`-3 -3 ${qrData.size + 6} ${qrData.size + 6}`}
                          className={`h-36 w-36 ${isExpired ? 'opacity-20' : ''}`}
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
                        <div className="flex h-36 w-36 items-center justify-center px-2 text-center text-[11px] leading-relaxed text-[#444]">
                          链接过长暂不生成二维码，请使用下方 6 位换机码或直达链接
                        </div>
                      )}
                      {isExpired && (
                        <button
                          type="button"
                          onClick={() => void fetchFreshTicket()}
                          className="touch-manipulation absolute inset-0 flex items-center justify-center rounded-lg bg-black/62 text-xs font-bold text-[#F5E4B8] cursor-pointer"
                        >
                          已过期 · 点击刷新
                        </button>
                      )}
                    </div>

                    {/* 6-digit code & live countdown bar */}
                    <div className="w-full rounded-lg border border-white/[0.07] bg-[#080B0D] px-3.5 py-2.5 text-center">
                      <div className="text-[10.5px] text-[#8A9590]">一次性 6 位数字换机码</div>
                      <div
                        data-testid="handoff-6digit-code"
                        className={`mt-1 font-mono-num text-[26px] leading-none font-bold tracking-[0.22em] select-all ${
                          isExpired ? 'text-[#6B7570] line-through' : 'text-[#FCE29F]'
                        }`}
                      >
                        {formattedCode}
                      </div>

                      <div className="mt-2.5 flex items-center justify-between text-[11px]">
                        <span className={isExpired ? 'text-[#FCA5A5]' : isUrgent ? 'text-[#FCD34D]' : 'text-[#8D9792]'}>
                          {isExpired ? '已过期，请点击刷新' : '单次使用有效'}
                        </span>
                        <span
                          className={`font-mono-num font-semibold ${
                            isExpired ? 'text-[#FCA5A5]' : isUrgent ? 'text-[#FCD34D]' : 'text-[#A7F3D0]'
                          }`}
                        >
                          {isExpired ? '0:00' : `剩余 ${formattedRemaining}`}
                        </span>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
                        <div
                          className={`h-full transition-[width] duration-1000 ease-linear ${
                            isExpired ? 'bg-[#EF4444]/60' : isUrgent ? 'bg-[#F59E0B]' : 'bg-[#34D399]'
                          }`}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Direct Link Preview + Full-Width Copy Actions */}
                  <div className="space-y-2">
                    {handoffUrl && (
                      <div className="flex items-center gap-1.5 rounded-md border border-white/[0.07] bg-[#080B0D] px-2.5 py-1.5 text-[10.5px] text-[#8C9691]">
                        <Link2 className="h-3 w-3 shrink-0 text-[#7D8882]" aria-hidden="true" />
                        <span className="truncate font-mono-num select-all" title={handoffUrl}>
                          {handoffUrl}
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={!ticket || isExpired}
                        onClick={() => ticket && void copyText(ticket.code, 'code')}
                        className="touch-manipulation inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-[#D4A853]/45 bg-[#D4A853]/12 px-2.5 text-xs font-medium text-[#FCE29F] hover:bg-[#D4A853]/22 disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {copiedKind === 'code' ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-[#34D399]" aria-hidden="true" />
                            <span className="text-[#34D399]">已复制</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>复制换机码</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={!handoffUrl || isExpired}
                        onClick={() => void copyText(handoffUrl, 'link')}
                        className="touch-manipulation inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-white/[0.12] bg-white/[0.04] px-2.5 text-xs font-medium text-[#E5E2D9] hover:border-[#D4A853]/50 hover:text-[#FCE29F] disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {copiedKind === 'link' ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-[#34D399]" aria-hidden="true" />
                            <span className="text-[#34D399]">已复制</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>复制直达链接</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* Section 2: 4-digit optional seat takeover PIN + Credential Card */}
            <section className="flex flex-col justify-between gap-4 rounded-xl border border-white/[0.09] bg-[#101418] p-4">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/[0.1] font-mono-num text-[11px] font-bold text-[#E5E2D9]">
                      2
                    </span>
                    <KeyRound className="h-3.5 w-3.5 shrink-0 text-[#D4A853]" aria-hidden="true" />
                    <span className="text-xs font-semibold text-[#EAE6DC] truncate">
                      4 位离机接管口令（长期）
                    </span>
                  </div>
                </div>

                <p className="text-[11.5px] leading-relaxed text-[#8F9A95]">
                  适合「人已离开电脑、无法回看二维码」的场景。提前设置后，在手机大厅打开「换机续玩 → 昵称 + 4 位口令」即可接管当前座位。
                </p>

                {/* Copyable Room ID & Nickname summary for Way 2 */}
                <div className="rounded-lg border border-white/[0.07] bg-[#080B0D] divide-y divide-white/[0.06] text-xs">
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-[#7E8984]">房间号</span>
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono-num font-bold text-[#E8CF96]">{roomId}</span>
                      <button
                        type="button"
                        onClick={() => void copyText(roomId, 'room')}
                        aria-label="复制房间号"
                        className="touch-manipulation inline-flex h-6 items-center gap-1 rounded border border-white/[0.1] px-1.5 text-[10.5px] text-[#AEB8B3] hover:border-[#D4A853]/50 hover:text-white cursor-pointer"
                      >
                        {copiedKind === 'room' ? (
                          <Check className="h-3 w-3 text-[#34D399]" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>{copiedKind === 'room' ? '已复制' : '复制'}</span>
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-[#7E8984] shrink-0">桌内昵称</span>
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="truncate font-semibold text-[#F3F1EC] max-w-[140px]">
                        {playerName}
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyText(playerName, 'name')}
                        aria-label="复制桌内昵称"
                        className="touch-manipulation inline-flex h-6 shrink-0 items-center gap-1 rounded border border-white/[0.1] px-1.5 text-[10.5px] text-[#AEB8B3] hover:border-[#D4A853]/50 hover:text-white cursor-pointer"
                      >
                        {copiedKind === 'name' ? (
                          <Check className="h-3 w-3 text-[#34D399]" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>{copiedKind === 'name' ? '已复制' : '复制'}</span>
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-[#7E8984]">口令状态</span>
                    <span className={localHasPin ? 'font-medium text-[#8CE7C1]' : 'text-[#8E9893]'}>
                      {localHasPin ? '已启用（仅哈希存储）' : '尚未设置'}
                    </span>
                  </div>
                </div>

                {/* PIN Input Form */}
                <form onSubmit={handleSavePin} className="space-y-2.5">
                  <label
                    htmlFor="device-handoff-pin-input"
                    className="block text-[11px] font-medium text-[#A9B3AE]"
                  >
                    {localHasPin ? '修改 4 位接管口令' : '设置 4 位数字口令'}
                  </label>
                  <div className="relative">
                    <input
                      id="device-handoff-pin-input"
                      type={showPin ? 'text' : 'password'}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={4}
                      data-testid="seat-pin-modal-input"
                      placeholder={localHasPin ? '输入新的 4 位数字' : '例如 2580'}
                      value={pinInput}
                      onChange={(e) => {
                        setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                        if (pinNotice) setPinNotice(null);
                      }}
                      className="font-mono-num h-10 w-full rounded-md border border-white/[0.14] bg-[#080B0D] pl-3 pr-10 text-sm tracking-[0.28em] text-[#FCE29F] placeholder:tracking-normal placeholder:text-[#58625D] focus:border-[#D4A853] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPin((prev) => !prev)}
                      aria-label={showPin ? '隐藏口令' : '显示口令'}
                      className="touch-manipulation absolute right-1.5 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded text-[#8A9590] hover:bg-white/[0.06] hover:text-white cursor-pointer"
                    >
                      {showPin ? (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      data-testid="seat-pin-save-btn"
                      disabled={pinBusy || pinInput.length !== 4}
                      className="touch-manipulation flex-1 h-9 rounded-md bg-[#D4A853] px-4 text-xs font-bold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-45 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {pinBusy ? '处理中…' : localHasPin ? '更新口令' : '保存口令'}
                    </button>
                    {localHasPin && (
                      <button
                        type="button"
                        data-testid="seat-pin-clear-btn"
                        disabled={pinBusy}
                        onClick={() => void handleClearPin()}
                        className="touch-manipulation h-9 rounded-md border border-white/[0.14] px-3.5 text-xs text-[#B5BFBA] hover:border-[#DC2626]/55 hover:text-[#FCA5A5] disabled:opacity-45 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        清除口令
                      </button>
                    )}
                  </div>

                  {pinNotice && (
                    <p
                      role="status"
                      className={`rounded-md border px-2.5 py-1.5 text-[11px] font-medium ${
                        pinNotice.kind === 'ok'
                          ? 'border-[#34D399]/30 bg-[#0D211A]/80 text-[#8CE7C1]'
                          : 'border-[#EF4444]/35 bg-[#2A1215]/75 text-[#FCA5A5]'
                      }`}
                    >
                      {pinNotice.text}
                    </p>
                  )}
                </form>
              </div>

              {/* Compact Usage Steps */}
              <div className="rounded-lg border border-white/[0.06] bg-[#080B0D]/75 px-3 py-2.5 text-[11px] leading-relaxed text-[#7E8984] space-y-1">
                <div className="font-medium text-[#A9B3AE]">换机步骤</div>
                <div>① 在手机打开本游戏大厅，点击「换机续玩」；</div>
                <div>② 选择「6 位换机码」或「昵称 + 4 位口令」提交；</div>
                <div>③ 原设备自动断开，新设备直接续打当前手牌。</div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
