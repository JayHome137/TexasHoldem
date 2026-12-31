import crypto from 'node:crypto';
import type {
  AchievementDatesMap,
  AchievementId,
  PlayerAchievementStats,
} from '../src/shared/achievements';
import type { ChatMessage, TableState } from '../src/shared/types';
import type { HoldemDatabase } from './db';
import type { PersistedSeatPinRecord } from './deviceHandoff';
import type { PersistedOpponentProfilerSnapshot } from './opponentProfiler';

export const DISCONNECT_GRACE_MS = 10 * 60 * 1000; // 10 minutes standard disconnect grace for seats without a PIN

const HANDOFF_SECRET_META_KEY = 'handoff_hmac_secret';

export interface PersistedDepartedContributor {
  playerId: string;
  playerName: string;
  uid: string | null;
  totalContributed: number;
  handNumber: number;
}

export interface PersistedBotStatsEntry {
  stats: PlayerAchievementStats;
  achievements: AchievementId[];
  achievementDates: AchievementDatesMap;
}

/**
 * Full restart-recoverable room snapshot stored in SQLite `room_snapshots`.
 * Deliberately excludes ephemeral runtime handles (timers, abort controllers) and sensitive DeepSeek API keys.
 */
export interface PersistedRoomSnapshot {
  version: 1;
  roomId: string;
  tableName: string;
  createdAt: number;
  lastActivityAt: number;
  isDefault: boolean;
  creatorId: string | null;
  creatorSecret: string | null;
  creatorUid?: string | null;
  state: TableState;
  chatHistory: ChatMessage[];
  seatSecrets: Record<string, string>;
  playerUids: Record<string, string>;
  departedChips: Record<string, number>;
  departedContributors: PersistedDepartedContributor[];
  consecutiveTimeouts: Record<string, number>;
  botStats: Record<string, PersistedBotStatsEntry>;
  handRecordedForHandNumber: number;
  seatPins: Record<string, PersistedSeatPinRecord>;
  opponentProfiler?: PersistedOpponentProfilerSnapshot;
}

/**
 * Returns disconnect grace duration in ms, or `null` for permanent seat retention.
 * Seats protected by a 4-digit takeover PIN are kept permanently until the player manually leaves or the room is deleted.
 */
export function getDisconnectGraceMs(hasSeatPin: boolean): number | null {
  return hasSeatPin ? null : DISCONNECT_GRACE_MS;
}

/**
 * Resolves a stable HMAC secret for seat-PIN hashing:
 * uses explicit env var when configured, otherwise loads/generates one persisted in SQLite `server_meta`
 * so 4-digit seat PIN hashes survive server restarts and online updates without extra configuration.
 */
export function resolveOrPersistHandoffSecret(
  db: HoldemDatabase,
  envSecret?: string | null
): string {
  const explicit = typeof envSecret === 'string' ? envSecret.trim() : '';
  if (explicit) return explicit;
  const existing = db.getMeta(HANDOFF_SECRET_META_KEY)?.trim();
  if (existing) return existing;
  const generated = crypto.randomBytes(32).toString('hex');
  db.setMeta(HANDOFF_SECRET_META_KEY, generated);
  return generated;
}

export function serializeRoomSnapshot(snapshot: PersistedRoomSnapshot): string {
  return JSON.stringify(snapshot);
}

export function parseRoomSnapshot(rawJson: string): PersistedRoomSnapshot | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as Partial<PersistedRoomSnapshot>;
    if (
      !parsed ||
      typeof parsed.roomId !== 'string' ||
      !parsed.roomId.trim() ||
      !parsed.state ||
      typeof parsed.state !== 'object' ||
      !Array.isArray(parsed.state.players)
    ) {
      return null;
    }
    return {
      version: 1,
      roomId: parsed.roomId.trim().toUpperCase(),
      tableName: typeof parsed.tableName === 'string' && parsed.tableName.trim() ? parsed.tableName : `牌桌 ${parsed.roomId}`,
      createdAt: typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt) ? parsed.createdAt : Date.now(),
      lastActivityAt: typeof parsed.lastActivityAt === 'number' && Number.isFinite(parsed.lastActivityAt) ? parsed.lastActivityAt : Date.now(),
      isDefault: Boolean(parsed.isDefault),
      creatorId: typeof parsed.creatorId === 'string' ? parsed.creatorId : null,
      creatorSecret: typeof parsed.creatorSecret === 'string' ? parsed.creatorSecret : null,
      creatorUid: typeof parsed.creatorUid === 'string' && parsed.creatorUid.trim() ? parsed.creatorUid.trim() : null,
      state: parsed.state,
      chatHistory: Array.isArray(parsed.chatHistory) ? parsed.chatHistory : [],
      seatSecrets: parsed.seatSecrets && typeof parsed.seatSecrets === 'object' ? parsed.seatSecrets : {},
      playerUids: parsed.playerUids && typeof parsed.playerUids === 'object' ? parsed.playerUids : {},
      departedChips: parsed.departedChips && typeof parsed.departedChips === 'object' ? parsed.departedChips : {},
      departedContributors: Array.isArray(parsed.departedContributors) ? parsed.departedContributors : [],
      consecutiveTimeouts: parsed.consecutiveTimeouts && typeof parsed.consecutiveTimeouts === 'object' ? parsed.consecutiveTimeouts : {},
      botStats: parsed.botStats && typeof parsed.botStats === 'object' ? parsed.botStats : {},
      handRecordedForHandNumber: typeof parsed.handRecordedForHandNumber === 'number' ? parsed.handRecordedForHandNumber : 0,
      seatPins: parsed.seatPins && typeof parsed.seatPins === 'object' ? parsed.seatPins : {},
      opponentProfiler:
        parsed.opponentProfiler && typeof parsed.opponentProfiler === 'object'
          ? parsed.opponentProfiler
          : undefined,
    };
  } catch {
    return null;
  }
}

export function saveRoomSnapshotToDb(
  db: HoldemDatabase,
  snapshot: PersistedRoomSnapshot,
  now = Date.now()
): void {
  db.saveRoomSnapshot({
    roomId: snapshot.roomId,
    isDefault: snapshot.isDefault,
    updatedAt: now,
    lastActivityAt: snapshot.lastActivityAt,
    snapshotJson: serializeRoomSnapshot(snapshot),
  });
}

/**
 * All valid saved room snapshots are retained and restored permanently until explicitly deleted.
 */
export function isRestorableRoomSnapshot(
  _snapshot: PersistedRoomSnapshot,
  _now = Date.now()
): boolean {
  return true;
}

/**
 * Prepares a restored TableState safely after a server restart:
 * marks human players disconnected so they can cleanly reclaim/reconnect, and refreshes
 * active turn deadline so nobody gets insta-timed-out after downtime.
 */
export function prepareRestoredTableState(state: TableState, now = Date.now()): TableState {
  for (const player of state.players) {
    if (!player.isBot) {
      player.connected = false;
    }
  }
  if (
    state.phase !== 'waiting' &&
    state.phase !== 'showdown' &&
    !state.isPaused &&
    state.currentTurnPlayerId &&
    state.turnTimeoutSec > 0
  ) {
    state.turnDeadline = now + state.turnTimeoutSec * 1000;
  }
  return state;
}
