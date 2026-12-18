import test from "node:test";
import assert from "node:assert/strict";
import {
  authorizeRoomDeletion,
  evictReplacedSession,
  secretsMatch,
  type EvictableSession,
  type RoomDeleteAuthSubject,
} from "./roomAuth.ts";
import {
  SESSION_REPLACED_REASON,
  WS_CLOSE_SESSION_REPLACED,
} from "../src/shared/types.ts";

function makeSubject(
  overrides: Partial<RoomDeleteAuthSubject> = {},
): RoomDeleteAuthSubject {
  return {
    isDefault: false,
    roomId: "ROOM99",
    hostId: "host-1",
    hasAnyHumanPlayer: true,
    creatorId: "host-1",
    creatorSecret: "secret-host-1",
    seatSecrets: new Map([["host-1", "secret-host-1"]]),
    ...overrides,
  };
}

test("secretsMatch performs exact constant-time equality and rejects empty values", () => {
  assert.equal(secretsMatch("abc123", "abc123"), true);
  assert.equal(secretsMatch("abc123", "abc124"), false);
  assert.equal(secretsMatch("abc123", "abc12"), false);
  assert.equal(secretsMatch("", ""), false);
  assert.equal(secretsMatch("abc", null), false);
});

test("authorizeRoomDeletion allows deleting CLUB01 when empty or by its authenticated host", () => {
  const emptyClub = makeSubject({
    isDefault: true,
    roomId: "CLUB01",
    hostId: null,
    hasAnyHumanPlayer: false,
    creatorId: null,
    creatorSecret: null,
    seatSecrets: new Map(),
  });
  assert.equal(
    authorizeRoomDeletion(emptyClub, "any-user", null, true).ok,
    true,
  );

  const hostedClub = makeSubject({ isDefault: true, roomId: "CLUB01" });
  assert.equal(
    authorizeRoomDeletion(hostedClub, "host-1", "secret-host-1", true).ok,
    true,
  );
  assert.equal(
    authorizeRoomDeletion(hostedClub, "guest-2", "secret-host-1", true).ok,
    false,
  );
});

test("authorizeRoomDeletion rejects spoofed X-Player-Id without valid X-Seat-Secret", () => {
  const subject = makeSubject();

  const missingSecret = authorizeRoomDeletion(subject, "host-1", null, true);
  assert.equal(missingSecret.ok, false);
  assert.equal(missingSecret.status, 403);

  const wrongSecret = authorizeRoomDeletion(
    subject,
    "host-1",
    "forged-secret",
    true,
  );
  assert.equal(wrongSecret.ok, false);
  assert.equal(wrongSecret.status, 403);

  const nonHost = authorizeRoomDeletion(
    subject,
    "guest-2",
    "secret-host-1",
    true,
  );
  assert.equal(nonHost.ok, false);
  assert.equal(nonHost.status, 403);
});

test("authorizeRoomDeletion requires stored host secret when requireSecretCheck is true", () => {
  const subject = makeSubject({ seatSecrets: new Map() });
  const res = authorizeRoomDeletion(subject, "host-1", "any-secret", true);
  assert.equal(res.ok, false);
  assert.equal(res.status, 403);
});

test("authorizeRoomDeletion allows authenticated host with matching X-Player-Id and X-Seat-Secret", () => {
  const subject = makeSubject();
  const res = authorizeRoomDeletion(subject, "host-1", "secret-host-1", true);
  assert.equal(res.ok, true);
});

test("authorizeRoomDeletion protects empty custom room bound to creator credentials", () => {
  const emptyBound = makeSubject({
    hostId: null,
    hasAnyHumanPlayer: false,
    creatorId: "creator-A",
    creatorSecret: "creator-secret-A",
    seatSecrets: new Map(),
  });

  assert.equal(
    authorizeRoomDeletion(emptyBound, "attacker-B", "creator-secret-A", true)
      .ok,
    false,
  );
  assert.equal(
    authorizeRoomDeletion(emptyBound, "creator-A", "wrong-secret", true).ok,
    false,
  );
  assert.equal(
    authorizeRoomDeletion(emptyBound, "creator-A", "creator-secret-A", true).ok,
    true,
  );
});

test("evictReplacedSession clears binding, sends removed_from_room, and closes with 4001", async () => {
  const sent: string[] = [];
  let closeArgs: [number | undefined, string | undefined] | null = null;
  let terminated = false;

  const session: EvictableSession = {
    roomId: "CLUB01",
    playerId: "player-1",
    ws: {
      readyState: 1,
      send(data: string) {
        sent.push(data);
      },
      close(code?: number, reason?: string) {
        closeArgs = [code, reason];
      },
      terminate() {
        terminated = true;
      },
    },
  };

  evictReplacedSession(session, "CLUB01", { fallbackTerminateMs: 25 });

  assert.equal(session.roomId, null);
  assert.equal(session.playerId, null);
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(sent[0]), {
    type: "removed_from_room",
    roomId: "CLUB01",
    code: "session_replaced",
    reason: SESSION_REPLACED_REASON,
  });
  assert.deepEqual(closeArgs, [WS_CLOSE_SESSION_REPLACED, "SESSION_REPLACED"]);
  assert.equal(terminated, false);

  // Fallback terminates socket if peer never completes close handshake
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(terminated, true);
});

test("evictReplacedSession falls back to terminate immediately if close throws", () => {
  let terminated = false;
  const session: EvictableSession = {
    roomId: "ROOM77",
    playerId: "player-9",
    ws: {
      readyState: 1,
      send() {
        throw new Error("socket broken");
      },
      close() {
        throw new Error("cannot close");
      },
      terminate() {
        terminated = true;
      },
    },
  };

  evictReplacedSession(session, "ROOM77", { fallbackTerminateMs: 0 });
  assert.equal(session.roomId, null);
  assert.equal(session.playerId, null);
  assert.equal(terminated, true);
});
