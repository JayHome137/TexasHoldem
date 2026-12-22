import crypto from 'node:crypto';
import { HANDOFF_TTL_MS } from '../src/shared/handoffConstants';

export { HANDOFF_TTL_MS };
const PIN_REGEX = /^\d{4}$/;
const PIN_MAX_FAILURES = 5;
const PIN_LOCKOUT_MS = 10 * 60 * 1000;

export interface DeviceHandoffTicket {
  code: string;
  token: string;
  roomId: string;
  playerId: string;
  playerName: string;
  avatar: string;
  createdAt: number;
  expiresAt: number;
}

export interface PersistedSeatPinRecord {
  hash: string;
  salt: string;
  updatedAt: number;
}

interface SeatPinRecord extends PersistedSeatPinRecord {}

interface PinLockState {
  failures: number;
  lockedUntil: number;
}

export function isValidSeatPin(raw: unknown): raw is string {
  return typeof raw === 'string' && PIN_REGEX.test(raw.trim());
}

/**
 * Manages passwordless, registration-free cross-device seat continuity:
 * 1) Plan 1: Single-use 6-digit handoff codes & QR URL tokens (3-min TTL, consumed on first claim).
 * 2) Plan 2: Optional 4-digit per-seat takeover PINs (salted HMAC-SHA256 hashed, brute-force locked).
 */
export class DeviceHandoffManager {
  private readonly hmacSecret: string;
  private readonly ticketsByCode = new Map<string, DeviceHandoffTicket>();
  private readonly ticketsByToken = new Map<string, DeviceHandoffTicket>();
  /** Key: `${roomId}:${playerId}` */
  private readonly seatPins = new Map<string, SeatPinRecord>();
  /** Key: `${roomId}:${playerId}` */
  private readonly pinLocks = new Map<string, PinLockState>();

  constructor(hmacSecret?: string) {
    this.hmacSecret =
      hmacSecret && hmacSecret.trim()
        ? hmacSecret.trim()
        : crypto.randomBytes(32).toString('hex');
  }

  private hashPin(pin: string, salt: string): string {
    return crypto
      .createHmac('sha256', this.hmacSecret)
      .update(`${salt}:${pin}`)
      .digest('hex');
  }

  private pinKey(roomId: string, playerId: string): string {
    return `${roomId.toUpperCase()}:${playerId}`;
  }

  public pruneExpired(now = Date.now()): void {
    for (const [code, ticket] of this.ticketsByCode.entries()) {
      if (ticket.expiresAt <= now) {
        this.ticketsByCode.delete(code);
        this.ticketsByToken.delete(ticket.token);
      }
    }
    for (const [k, lock] of this.pinLocks.entries()) {
      if (lock.lockedUntil > 0 && lock.lockedUntil <= now) {
        this.pinLocks.delete(k);
      }
    }
  }

  /**
   * Issues a fresh single-use 6-digit code & URL token for a seated player.
   * Replaces any previous active ticket for the same seat.
   */
  public createTicket(
    params: {
      roomId: string;
      playerId: string;
      playerName: string;
      avatar: string;
    },
    now = Date.now()
  ): DeviceHandoffTicket {
    this.pruneExpired(now);

    const upperRoom = params.roomId.trim().toUpperCase();
    // Invalidate any previous active ticket for this exact seat
    for (const [oldCode, t] of this.ticketsByCode.entries()) {
      if (t.roomId === upperRoom && t.playerId === params.playerId) {
        this.ticketsByCode.delete(oldCode);
        this.ticketsByToken.delete(t.token);
      }
    }

    let code = '';
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
      if (!this.ticketsByCode.has(candidate)) {
        code = candidate;
        break;
      }
    }
    if (!code) {
      code = String(Date.now() % 1_000_000).padStart(6, '0');
    }
    const token = crypto.randomBytes(16).toString('hex');
    const ticket: DeviceHandoffTicket = {
      code,
      token,
      roomId: upperRoom,
      playerId: params.playerId,
      playerName: params.playerName,
      avatar: params.avatar,
      createdAt: now,
      expiresAt: now + HANDOFF_TTL_MS,
    };
    this.ticketsByCode.set(code, ticket);
    this.ticketsByToken.set(token, ticket);
    return ticket;
  }

  /**
   * Atomically validates and consumes a one-time handoff ticket by 6-digit code or URL token.
   */
  public claimTicket(
    params: { code?: string | null; token?: string | null },
    now = Date.now()
  ): { ok: true; ticket: DeviceHandoffTicket } | { ok: false; error: string } {
    this.pruneExpired(now);

    let matched: DeviceHandoffTicket | undefined;
    const rawToken = typeof params.token === 'string' ? params.token.trim() : '';
    const rawCode =
      typeof params.code === 'string' ? params.code.replace(/\s+/g, '').trim() : '';

    if (rawToken) {
      matched = this.ticketsByToken.get(rawToken);
    } else if (rawCode) {
      matched = this.ticketsByCode.get(rawCode);
    }

    if (!matched || matched.expiresAt <= now) {
      if (matched) {
        this.ticketsByCode.delete(matched.code);
        this.ticketsByToken.delete(matched.token);
      }
      return { ok: false, error: '换机码或二维码已失效，请在原设备重新生成' };
    }

    // Single-use: consume immediately
    this.ticketsByCode.delete(matched.code);
    this.ticketsByToken.delete(matched.token);
    return { ok: true, ticket: matched };
  }

  /** Sets or clears a 4-digit numeric takeover PIN for a seated player. */
  public setSeatPin(
    roomId: string,
    playerId: string,
    pin: string | null,
    now = Date.now()
  ): { ok: boolean; hasPin: boolean; error?: string } {
    const key = this.pinKey(roomId, playerId);
    if (pin === null || pin.trim() === '') {
      this.seatPins.delete(key);
      this.pinLocks.delete(key);
      return { ok: true, hasPin: false };
    }
    const clean = pin.trim();
    if (!isValidSeatPin(clean)) {
      return { ok: false, hasPin: this.seatPins.has(key), error: '接管口令需为 4 位数字' };
    }
    const salt = crypto.randomBytes(12).toString('hex');
    this.seatPins.set(key, {
      salt,
      hash: this.hashPin(clean, salt),
      updatedAt: now,
    });
    this.pinLocks.delete(key);
    return { ok: true, hasPin: true };
  }

  public hasSeatPin(roomId: string, playerId: string): boolean {
    return this.seatPins.has(this.pinKey(roomId, playerId));
  }

  public verifySeatPin(
    roomId: string,
    playerId: string,
    candidatePin: string,
    now = Date.now()
  ): { ok: boolean; error?: string; locked?: boolean } {
    const key = this.pinKey(roomId, playerId);
    const lock = this.pinLocks.get(key);
    if (lock && lock.lockedUntil > now) {
      const waitMin = Math.max(1, Math.ceil((lock.lockedUntil - now) / 60_000));
      return {
        ok: false,
        locked: true,
        error: `口令错误次数过多，请 ${waitMin} 分钟后再试或使用原设备扫码接管`,
      };
    }

    const record = this.seatPins.get(key);
    if (!record) {
      return { ok: false, error: '该座位未设置 4 位接管口令，请在原设备扫码或输入换机码' };
    }
    const clean = candidatePin.trim();
    if (!isValidSeatPin(clean)) {
      return { ok: false, error: '请输入 4 位数字接管口令' };
    }

    const expected = Buffer.from(record.hash, 'hex');
    const actual = Buffer.from(this.hashPin(clean, record.salt), 'hex');
    const matched =
      expected.length === actual.length && crypto.timingSafeEqual(expected, actual);

    if (matched) {
      this.pinLocks.delete(key);
      return { ok: true };
    }

    const nextFailures = (lock?.failures ?? 0) + 1;
    if (nextFailures >= PIN_MAX_FAILURES) {
      this.pinLocks.set(key, {
        failures: nextFailures,
        lockedUntil: now + PIN_LOCKOUT_MS,
      });
      return {
        ok: false,
        locked: true,
        error: '接管口令错误次数过多，已暂时锁定 10 分钟',
      };
    }
    this.pinLocks.set(key, { failures: nextFailures, lockedUntil: 0 });
    return {
      ok: false,
      error: `接管口令不正确（剩余 ${PIN_MAX_FAILURES - nextFailures} 次机会）`,
    };
  }

  public migrateSeatPin(roomId: string, oldPlayerId: string, newPlayerId: string): void {
    const oldKey = this.pinKey(roomId, oldPlayerId);
    const rec = this.seatPins.get(oldKey);
    if (rec) {
      this.seatPins.delete(oldKey);
      this.seatPins.set(this.pinKey(roomId, newPlayerId), rec);
    }
    const lock = this.pinLocks.get(oldKey);
    if (lock) {
      this.pinLocks.delete(oldKey);
      this.pinLocks.set(this.pinKey(roomId, newPlayerId), lock);
    }
  }

  public clearSeat(roomId: string, playerId: string): void {
    const upperRoom = roomId.toUpperCase();
    const key = this.pinKey(upperRoom, playerId);
    this.seatPins.delete(key);
    this.pinLocks.delete(key);
    for (const [code, t] of this.ticketsByCode.entries()) {
      if (t.roomId === upperRoom && t.playerId === playerId) {
        this.ticketsByCode.delete(code);
        this.ticketsByToken.delete(t.token);
      }
    }
  }

  public exportRoomPins(roomId: string): Record<string, PersistedSeatPinRecord> {
    const upperRoom = roomId.toUpperCase();
    const prefix = `${upperRoom}:`;
    const exported: Record<string, PersistedSeatPinRecord> = {};
    for (const [key, rec] of this.seatPins.entries()) {
      if (!key.startsWith(prefix)) continue;
      const playerId = key.slice(prefix.length);
      if (playerId) {
        exported[playerId] = {
          hash: rec.hash,
          salt: rec.salt,
          updatedAt: rec.updatedAt,
        };
      }
    }
    return exported;
  }

  public importRoomPins(
    roomId: string,
    pins: Record<string, PersistedSeatPinRecord> | null | undefined
  ): void {
    if (!pins || typeof pins !== 'object') return;
    const upperRoom = roomId.toUpperCase();
    for (const [playerId, rec] of Object.entries(pins)) {
      if (
        !playerId ||
        !rec ||
        typeof rec.hash !== 'string' ||
        typeof rec.salt !== 'string' ||
        !rec.hash ||
        !rec.salt
      ) {
        continue;
      }
      this.seatPins.set(this.pinKey(upperRoom, playerId), {
        hash: rec.hash,
        salt: rec.salt,
        updatedAt: typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : Date.now(),
      });
    }
  }

  public clearRoom(roomId: string): void {
    const upperRoom = roomId.toUpperCase();
    const prefix = `${upperRoom}:`;
    for (const k of Array.from(this.seatPins.keys())) {
      if (k.startsWith(prefix)) this.seatPins.delete(k);
    }
    for (const k of Array.from(this.pinLocks.keys())) {
      if (k.startsWith(prefix)) this.pinLocks.delete(k);
    }
    for (const [code, t] of this.ticketsByCode.entries()) {
      if (t.roomId === upperRoom) {
        this.ticketsByCode.delete(code);
        this.ticketsByToken.delete(t.token);
      }
    }
  }
}
