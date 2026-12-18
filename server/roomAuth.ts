import crypto from "crypto";
import {
  SESSION_REPLACED_REASON,
  WS_CLOSE_SESSION_REPLACED,
} from "../src/shared/types";

export interface RoomDeleteAuthSubject {
  isDefault: boolean;
  roomId: string;
  hostId: string | null;
  hasAnyHumanPlayer: boolean;
  creatorId: string | null;
  creatorSecret: string | null;
  seatSecrets: ReadonlyMap<string, string>;
}

export interface RoomDeleteAuthResult {
  ok: boolean;
  status?: number;
  error?: string;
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
 * - When any human player is seated in the room (including during a transient disconnect grace period),
 *   only the room host may delete it; HTTP requests MUST also present the matching X-Seat-Secret.
 * - When a room is empty and bound to a creator secret, only that creator with the matching
 *   X-Player-Id + X-Seat-Secret may delete it.
 * - Empty unbound rooms (including the default CLUB01 lobby table) may be deleted freely.
 */
export function authorizeRoomDeletion(
  subject: RoomDeleteAuthSubject,
  requesterPlayerId: string | null | undefined,
  requesterSeatSecret: string | null | undefined,
  requireSecretCheck = true,
): RoomDeleteAuthResult {
  const cleanRequesterId = requesterPlayerId?.trim() || null;
  const cleanRequesterSecret = requesterSeatSecret?.trim() || null;

  if (subject.hasAnyHumanPlayer) {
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

  // Empty custom room: enforce creator ownership if creator credentials were bound on creation
  if (subject.creatorId && subject.creatorSecret) {
    if (cleanRequesterId !== subject.creatorId) {
      return { ok: false, status: 403, error: "仅房间创建者可删除该牌桌" };
    }
    if (
      requireSecretCheck &&
      !secretsMatch(subject.creatorSecret, cleanRequesterSecret)
    ) {
      return {
        ok: false,
        status: 403,
        error: "X-Seat-Secret 校验失败，仅创建者可删除牌桌",
      };
    }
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
