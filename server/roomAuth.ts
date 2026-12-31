import crypto from "crypto";
import {
  SESSION_REPLACED_REASON,
  WS_CLOSE_SESSION_REPLACED,
} from "../src/shared/types";

export interface RoomDeleteAuthSubject {
  isDefault: boolean;
  roomId: string;
  hostId: string | null;
  hostUid?: string | null;
  hasAnyHumanPlayer: boolean;
  creatorId: string | null;
  creatorSecret: string | null;
  creatorUid?: string | null;
  seatSecrets: ReadonlyMap<string, string>;
}

export interface RoomDeleteAuthResult {
  ok: boolean;
  status?: number;
  error?: string;
}

export interface RoomDeleteRequester {
  playerId?: string | null;
  seatSecret?: string | null;
  ownerSecret?: string | null;
  uid?: string | null;
}

/**
 * Constant-time secret string comparison to prevent timing side-channels.
 */
export function secretsMatch(
  expected: string | null | undefined,
  provided: string | null | undefined,
): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Verifies whether a requester is authorized to delete a room.
 * Precedence:
 * 1) Verified account ownership (`hostUid` when seated, `creatorUid` when empty)
 *    survives cache clears, device switches, and seat-secret rotations.
 * 2) When any human player is seated (including disconnect grace / sit-out),
 *    only the room host with matching `seatSecret` may delete it.
 * 3) When empty and bound to a creator credential, matching `creatorId` plus
 *    either `ownerSecret` (device-level, never rotated by handoff) or `seatSecret`
 *    (legacy/synced room creator secret) may delete it.
 * 4) Empty unbound rooms (including default CLUB01) may be deleted freely.
 */
export function authorizeRoomDeletion(
  subject: RoomDeleteAuthSubject,
  requesterPlayerId: string | null | undefined,
  requesterSeatSecret: string | null | undefined,
  requireSecretCheck = true,
  requesterExtra?: Pick<RoomDeleteRequester, "ownerSecret" | "uid">,
): RoomDeleteAuthResult {
  const cleanRequesterId = requesterPlayerId?.trim() || null;
  const cleanRequesterSecret = requesterSeatSecret?.trim() || null;
  const cleanOwnerSecret = requesterExtra?.ownerSecret?.trim() || null;
  const cleanRequesterUid = requesterExtra?.uid?.trim() || null;

  if (subject.hasAnyHumanPlayer) {
    if (subject.hostUid && cleanRequesterUid && cleanRequesterUid === subject.hostUid) {
      return { ok: true };
    }
    if (!subject.hostId || cleanRequesterId !== subject.hostId) {
      return { ok: false, status: 403, error: "仅房主本人可删除当前牌桌" };
    }
    if (requireSecretCheck) {
      const hostSecret = subject.seatSecrets.get(subject.hostId) ?? null;
      if (!hostSecret || !secretsMatch(hostSecret, cleanRequesterSecret)) {
        return {
          ok: false,
          status: 403,
          error: "X-Seat-Secret 校验失败，仅房主本人可删除牌桌",
        };
      }
    }
    return { ok: true };
  }

  // Empty room with verified account creator ownership
  if (subject.creatorUid && cleanRequesterUid && cleanRequesterUid === subject.creatorUid) {
    return { ok: true };
  }

  // Empty custom room: enforce creator ownership if creator credentials were bound on creation
  if (subject.creatorId && subject.creatorSecret) {
    if (cleanRequesterId !== subject.creatorId) {
      return { ok: false, status: 403, error: "仅房间创建者可删除该牌桌" };
    }
    if (requireSecretCheck) {
      const matched =
        secretsMatch(subject.creatorSecret, cleanOwnerSecret) ||
        secretsMatch(subject.creatorSecret, cleanRequesterSecret);
      if (!matched) {
        return {
          ok: false,
          status: 403,
          error: "X-Seat-Secret 校验失败，仅创建者可删除牌桌",
        };
      }
    }
  } else if (subject.creatorUid) {
    return { ok: false, status: 403, error: "仅房间创建者可删除该牌桌" };
  }

  return { ok: true };
}

export interface EvictableSocket {
  readyState: number;
  send(data: string): void;
  close(code?: number, data?: string): void;
  terminate(): void;
}

export interface EvictableSession {
  ws: EvictableSocket;
  roomId: string | null;
  playerId: string | null;
}

/**
 * Gracefully evicts a superseded room session when the same player/account joins
 * the same table from another tab or device.
 *
 * Clears the old session's room binding immediately, sends an explicit
 * `removed_from_room` frame, and closes the socket with custom close code 4001
 * so the superseded tab does not enter a reconnect-and-rejoin tug-of-war loop.
 */
export function evictReplacedSession(
  session: EvictableSession,
  roomId: string,
  options?: {
    openReadyState?: number;
    closedReadyState?: number;
    fallbackTerminateMs?: number;
  },
): void {
  const openState = options?.openReadyState ?? 1;
  const closedState = options?.closedReadyState ?? 3;
  const fallbackMs = options?.fallbackTerminateMs ?? 1500;

  session.roomId = null;
  session.playerId = null;

  if (session.ws.readyState === openState) {
    try {
      session.ws.send(
        JSON.stringify({
          type: "removed_from_room",
          roomId,
          code: "session_replaced",
          reason: SESSION_REPLACED_REASON,
        }),
      );
    } catch {
      // Ignore send errors on broken sockets
    }
  }

  try {
    session.ws.close(WS_CLOSE_SESSION_REPLACED, "SESSION_REPLACED");
  } catch {
    try {
      session.ws.terminate();
    } catch {
      // Ignore already-closed zombie socket
    }
    return;
  }

  if (fallbackMs > 0) {
    const fallbackTimer = setTimeout(() => {
      if (session.ws.readyState !== closedState) {
        try {
          session.ws.terminate();
        } catch {
          // Ignore already-closed zombie socket
        }
      }
    }, fallbackMs);
    if (typeof fallbackTimer.unref === "function") {
      fallbackTimer.unref();
    }
  }
}
