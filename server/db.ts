import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import type { HandReplayRecord, HandReviewReport } from '../src/shared/types';
import type { PlaystyleHandPoint } from '../src/shared/playstyleShift';

export const MAX_STORED_HANDS_PER_ROOM = Math.max(
  2000,
  Math.min(20000, Math.floor(Number(process.env.MAX_STORED_HANDS_PER_ROOM) || 5000))
);
export const MAX_STORED_ACCOUNT_HANDS = Math.max(
  5000,
  Math.min(50000, Math.floor(Number(process.env.MAX_STORED_ACCOUNT_HANDS) || 10000))
);

export interface AccountHandArchiveRow {
  uid: string;
  roomId: string;
  handNumber: number;
  timestamp: number;
  bigBlind: number;
  smallBlind: number;
  vpip: boolean;
  pfr: boolean;
  limp: boolean;
  threeBetOpp: boolean;
  threeBet: boolean;
  cbetOpp: boolean;
  cbet: boolean;
  foldToBetOpp: boolean;
  foldToBet: boolean;
  sawFlop: boolean;
  wtsd: boolean;
  wonAtShowdown: boolean;
  won: boolean;
  allIn: boolean;
  allInWon: boolean;
  postflopBetsRaises: number;
  postflopCalls: number;
  earlyPos: boolean;
  latePos: boolean;
  netChips: number;
  netBB: number;
  optimalDecisions: number;
  acceptableDecisions: number;
  inaccuracies: number;
  mistakes: number;
  detectedPattern: string;
  squidEnabled: boolean;
  bounty27Enabled: boolean;
  bounty68Enabled: boolean;
}

export function resolveDataDir(): string {
  const envDir = process.env.DATA_DIR?.trim();
  if (envDir) {
    return path.resolve(envDir);
  }
  return path.resolve(process.cwd(), 'data');
}

export interface HoldemDatabaseOptions {
  dbPath?: string;
}

export interface PersistedRoomSnapshotRow {
  roomId: string;
  isDefault: boolean;
  updatedAt: number;
  lastActivityAt: number;
  snapshotJson: string;
}

/**
 * ACID SQLite persistence layer built on Node 22's native `node:sqlite` (WAL mode).
 * Stores accounts, leaderboard entries, and persistent hand history with clean WAL checkpointing on shutdown.
 */
export class HoldemDatabase {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;
  private closed = false;

  constructor(options: HoldemDatabaseOptions = {}) {
    this.dbPath = options.dbPath ?? path.join(resolveDataDir(), 'velvet_holdem.sqlite');
    if (this.dbPath !== ':memory:') {
      const dir = path.dirname(this.dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
    this.db = new DatabaseSync(this.dbPath);
    this.initialize();
  }

  private initialize(): void {
    if (this.dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
      this.db.exec('PRAGMA busy_timeout = 5000;');
    }
    this.db.exec('PRAGMA foreign_keys = ON;');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        uid TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        avatar TEXT NOT NULL DEFAULT 'default',
        points INTEGER NOT NULL DEFAULT 1000,
        net_chips INTEGER NOT NULL DEFAULT 0,
        hands_played INTEGER NOT NULL DEFAULT 0,
        hands_won INTEGER NOT NULL DEFAULT 0,
        best_hand_name TEXT NOT NULL DEFAULT '高牌',
        best_hand_score INTEGER NOT NULL DEFAULT 0,
        achievements_json TEXT NOT NULL DEFAULT '[]',
        achievement_dates_json TEXT NOT NULL DEFAULT '{}',
        current_win_streak INTEGER NOT NULL DEFAULT 0,
        max_win_streak INTEGER NOT NULL DEFAULT 0,
        stats_json TEXT,
        bgm_enabled INTEGER NOT NULL DEFAULT 1,
        token_version INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_accounts_email ON accounts(email);

      CREATE TABLE IF NOT EXISTS leaderboard_entries (
        entry_key TEXT PRIMARY KEY,
        uid TEXT,
        player_name TEXT NOT NULL,
        is_verified INTEGER NOT NULL DEFAULT 0,
        mode TEXT NOT NULL DEFAULT 'all',
        points INTEGER NOT NULL DEFAULT 1000,
        net_chips INTEGER NOT NULL DEFAULT 0,
        hands_played INTEGER NOT NULL DEFAULT 0,
        hands_won INTEGER NOT NULL DEFAULT 0,
        best_hand_name TEXT NOT NULL DEFAULT '高牌',
        best_hand_score INTEGER NOT NULL DEFAULT 0,
        achievements_json TEXT NOT NULL DEFAULT '[]',
        achievement_dates_json TEXT NOT NULL DEFAULT '{}',
        current_win_streak INTEGER NOT NULL DEFAULT 0,
        max_win_streak INTEGER NOT NULL DEFAULT 0,
        stats_json TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_leaderboard_rank
        ON leaderboard_entries(mode, points DESC, hands_won DESC, updated_at DESC);

      CREATE INDEX IF NOT EXISTS idx_leaderboard_name
        ON leaderboard_entries(player_name);

      CREATE TABLE IF NOT EXISTS hand_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id TEXT NOT NULL,
        hand_number INTEGER NOT NULL,
        timestamp INTEGER NOT NULL,
        pot INTEGER NOT NULL,
        small_blind INTEGER NOT NULL,
        big_blind INTEGER NOT NULL,
        summary_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_hand_history_room
        ON hand_history(room_id, id DESC);

      CREATE TABLE IF NOT EXISTS hand_archive_private (
        room_id TEXT NOT NULL,
        hand_number INTEGER NOT NULL,
        timestamp INTEGER NOT NULL,
        pot INTEGER NOT NULL,
        small_blind INTEGER NOT NULL,
        big_blind INTEGER NOT NULL,
        player_uids_json TEXT NOT NULL DEFAULT '{}',
        context_json TEXT NOT NULL DEFAULT '{}',
        full_json TEXT NOT NULL,
        PRIMARY KEY (room_id, hand_number)
      );

      CREATE INDEX IF NOT EXISTS idx_hand_archive_private_room_hand
        ON hand_archive_private(room_id, hand_number DESC);

      CREATE TABLE IF NOT EXISTS hand_review_cache (
        room_id TEXT NOT NULL,
        hand_number INTEGER NOT NULL,
        player_id TEXT NOT NULL,
        uid TEXT,
        timestamp INTEGER NOT NULL,
        review_json TEXT NOT NULL,
        PRIMARY KEY (room_id, hand_number, player_id)
      );

      CREATE INDEX IF NOT EXISTS idx_hand_review_cache_room
        ON hand_review_cache(room_id, hand_number DESC);

      CREATE TABLE IF NOT EXISTS account_hand_history (
        uid TEXT NOT NULL,
        room_id TEXT NOT NULL,
        hand_number INTEGER NOT NULL,
        timestamp INTEGER NOT NULL,
        big_blind INTEGER NOT NULL,
        small_blind INTEGER NOT NULL,
        vpip INTEGER NOT NULL DEFAULT 0,
        pfr INTEGER NOT NULL DEFAULT 0,
        limp INTEGER NOT NULL DEFAULT 0,
        three_bet_opp INTEGER NOT NULL DEFAULT 0,
        three_bet INTEGER NOT NULL DEFAULT 0,
        cbet_opp INTEGER NOT NULL DEFAULT 0,
        cbet INTEGER NOT NULL DEFAULT 0,
        fold_to_bet_opp INTEGER NOT NULL DEFAULT 0,
        fold_to_bet INTEGER NOT NULL DEFAULT 0,
        saw_flop INTEGER NOT NULL DEFAULT 0,
        wtsd INTEGER NOT NULL DEFAULT 0,
        won_at_showdown INTEGER NOT NULL DEFAULT 0,
        won INTEGER NOT NULL DEFAULT 0,
        all_in INTEGER NOT NULL DEFAULT 0,
        all_in_won INTEGER NOT NULL DEFAULT 0,
        postflop_bets_raises INTEGER NOT NULL DEFAULT 0,
        postflop_calls INTEGER NOT NULL DEFAULT 0,
        early_pos INTEGER NOT NULL DEFAULT 0,
        late_pos INTEGER NOT NULL DEFAULT 0,
        net_chips INTEGER NOT NULL DEFAULT 0,
        net_bb REAL NOT NULL DEFAULT 0,
        optimal_decisions INTEGER NOT NULL DEFAULT 0,
        acceptable_decisions INTEGER NOT NULL DEFAULT 0,
        inaccuracies INTEGER NOT NULL DEFAULT 0,
        mistakes INTEGER NOT NULL DEFAULT 0,
        detected_pattern TEXT NOT NULL DEFAULT 'balanced',
        squid_enabled INTEGER NOT NULL DEFAULT 0,
        bounty27_enabled INTEGER NOT NULL DEFAULT 0,
        bounty68_enabled INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (uid, room_id, hand_number)
      );

      CREATE INDEX IF NOT EXISTS idx_account_hand_history_uid_ts
        ON account_hand_history(uid, timestamp ASC, hand_number ASC);

      CREATE TABLE IF NOT EXISTS server_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS room_snapshots (
        room_id TEXT PRIMARY KEY,
        is_default INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        last_activity_at INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL
      );
    `);

    // Safe idempotent schema migrations for profile tier/avatar/equipped badge & behavioral insight columns
    this.ensureColumn('accounts', 'equipped_achievement', 'TEXT');
    this.ensureColumn('accounts', 'behavior_stats_json', 'TEXT');
    this.ensureColumn('accounts', 'username', 'TEXT');
    this.ensureColumn('accounts', 'password_hash', 'TEXT');
    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_username
        ON accounts(username)
        WHERE username IS NOT NULL;
    `);
    this.ensureColumn('leaderboard_entries', 'avatar', 'TEXT');
    this.ensureColumn('leaderboard_entries', 'equipped_achievement', 'TEXT');
    this.ensureColumn('leaderboard_entries', 'level', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('leaderboard_entries', 'behavior_stats_json', 'TEXT');
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  public ping(): boolean {
    if (this.closed) return false;
    try {
      const row = this.db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
      return row?.ok === 1;
    } catch {
      return false;
    }
  }

  public recordHandHistory(
    roomId: string,
    record: HandReplayRecord,
    maxPerRoom: number = MAX_STORED_HANDS_PER_ROOM
  ): void {
    if (this.closed) return;
    try {
      // Strip private unrevealed hole cards before persisting room-level public replay
      const sanitized: HandReplayRecord = {
        ...record,
        players: record.players.map((p) => ({
          ...p,
          holeCards: p.revealed ? p.holeCards : null,
        })),
      };
      const summaryJson = JSON.stringify(sanitized);
      const existing = this.db
        .prepare(
          'SELECT id FROM hand_history WHERE room_id = ? AND hand_number = ? ORDER BY id DESC LIMIT 1'
        )
        .get(roomId, record.handNumber) as { id?: number } | undefined;

      if (existing && typeof existing.id === 'number') {
        this.db
          .prepare(
            `UPDATE hand_history
             SET timestamp = ?, pot = ?, small_blind = ?, big_blind = ?, summary_json = ?
             WHERE id = ?`
          )
          .run(
            record.timestamp,
            record.pot,
            record.smallBlind,
            record.bigBlind,
            summaryJson,
            existing.id
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO hand_history (room_id, hand_number, timestamp, pot, small_blind, big_blind, summary_json)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            roomId,
            record.handNumber,
            record.timestamp,
            record.pot,
            record.smallBlind,
            record.bigBlind,
            summaryJson
          );
      }

      // Keep storage bounded per room
      this.db
        .prepare(
          `DELETE FROM hand_history
           WHERE room_id = ?
             AND id NOT IN (
               SELECT id FROM hand_history WHERE room_id = ? ORDER BY id DESC LIMIT ?
             )`
        )
        .run(roomId, roomId, Math.max(10, maxPerRoom));
    } catch (err) {
      console.error('[HoldemDatabase] Failed to record hand history:', err);
    }
  }

  public getRoomHandHistory(
    roomId: string,
    limit: number = 50,
    beforeHand?: number | null
  ): HandReplayRecord[] {
    if (this.closed) return [];
    const safeLimit = Math.max(1, Math.min(MAX_STORED_HANDS_PER_ROOM, Math.floor(limit)));
    try {
      const hasBefore = typeof beforeHand === 'number' && Number.isFinite(beforeHand) && beforeHand > 0;
      const rows = (
        hasBefore
          ? this.db
              .prepare(
                'SELECT summary_json FROM hand_history WHERE room_id = ? AND hand_number < ? ORDER BY hand_number DESC, id DESC LIMIT ?'
              )
              .all(roomId, Math.floor(beforeHand!), safeLimit)
          : this.db
              .prepare(
                'SELECT summary_json FROM hand_history WHERE room_id = ? ORDER BY hand_number DESC, id DESC LIMIT ?'
              )
              .all(roomId, safeLimit)
      ) as Array<{ summary_json?: string }>;
      const list: HandReplayRecord[] = [];
      for (const row of rows) {
        if (!row.summary_json) continue;
        try {
          list.push(JSON.parse(row.summary_json) as HandReplayRecord);
        } catch {
          // Skip malformed record
        }
      }
      return list;
    } catch {
      return [];
    }
  }

  public countRoomHandHistory(roomId: string): number {
    if (this.closed) return 0;
    try {
      const row = this.db
        .prepare('SELECT COUNT(*) AS cnt FROM hand_history WHERE room_id = ?')
        .get(roomId) as { cnt?: number } | undefined;
      return Number(row?.cnt ?? 0);
    } catch {
      return 0;
    }
  }

  public recordPrivateHandArchive(
    roomId: string,
    record: HandReplayRecord,
    playerUids: Record<string, string> = {},
    context: { squidEnabled?: boolean; bounty27Enabled?: boolean; bounty68Enabled?: boolean } = {},
    maxPerRoom: number = MAX_STORED_HANDS_PER_ROOM
  ): void {
    if (this.closed) return;
    try {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO hand_archive_private
             (room_id, hand_number, timestamp, pot, small_blind, big_blind, player_uids_json, context_json, full_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          roomId,
          record.handNumber,
          record.timestamp,
          record.pot,
          record.smallBlind,
          record.bigBlind,
          JSON.stringify(playerUids),
          JSON.stringify(context),
          JSON.stringify(record)
        );
      this.db
        .prepare(
          `DELETE FROM hand_archive_private
           WHERE room_id = ?
             AND hand_number NOT IN (
               SELECT hand_number FROM hand_archive_private WHERE room_id = ? ORDER BY hand_number DESC LIMIT ?
             )`
        )
        .run(roomId, roomId, Math.max(100, maxPerRoom));
    } catch (err) {
      console.error('[HoldemDatabase] Failed to record private hand archive:', err);
    }
  }

  public getPrivateRoomHands(
    roomId: string,
    options: { limit?: number; playerId?: string; uid?: string | null } = {}
  ): Array<{
    record: HandReplayRecord;
    matchedHeroId: string;
    context: { squidEnabled?: boolean; bounty27Enabled?: boolean; bounty68Enabled?: boolean };
  }> {
    if (this.closed) return [];
    const safeLimit = Math.max(
      1,
      Math.min(MAX_STORED_HANDS_PER_ROOM, Math.floor(options.limit ?? MAX_STORED_HANDS_PER_ROOM))
    );
    try {
      const rows = this.db
        .prepare(
          'SELECT player_uids_json, context_json, full_json FROM hand_archive_private WHERE room_id = ? ORDER BY hand_number ASC'
        )
        .all(roomId) as Array<{
        player_uids_json?: string;
        context_json?: string;
        full_json?: string;
      }>;
      const matched: Array<{
        record: HandReplayRecord;
        matchedHeroId: string;
        context: { squidEnabled?: boolean; bounty27Enabled?: boolean; bounty68Enabled?: boolean };
      }> = [];
      for (const row of rows) {
        if (!row.full_json) continue;
        try {
          const rec = JSON.parse(row.full_json) as HandReplayRecord;
          const uids = row.player_uids_json
            ? (JSON.parse(row.player_uids_json) as Record<string, string>)
            : {};
          const ctx = row.context_json
            ? (JSON.parse(row.context_json) as {
                squidEnabled?: boolean;
                bounty27Enabled?: boolean;
                bounty68Enabled?: boolean;
              })
            : {};
          let matchedHeroId = '';
          if (options.playerId && rec.players.some((p) => p.id === options.playerId)) {
            matchedHeroId = options.playerId;
          } else if (options.uid) {
            const byUid = rec.players.find((p) => uids[p.id] === options.uid);
            if (byUid) matchedHeroId = byUid.id;
          }
          if (!options.playerId && !options.uid) {
            matchedHeroId = rec.players[0]?.id ?? '';
          }
          if (matchedHeroId) {
            matched.push({ record: rec, matchedHeroId, context: ctx });
          }
        } catch {
          // skip malformed
        }
      }
      return matched.length > safeLimit ? matched.slice(matched.length - safeLimit) : matched;
    } catch {
      return [];
    }
  }

  public getPrivateRoomHand(
    roomId: string,
    handNumber: number,
    options: { playerId?: string; uid?: string | null } = {}
  ): {
    record: HandReplayRecord;
    matchedHeroId: string;
    context: { squidEnabled?: boolean; bounty27Enabled?: boolean; bounty68Enabled?: boolean };
  } | null {
    if (this.closed) return null;
    try {
      const row = this.db
        .prepare(
          'SELECT player_uids_json, context_json, full_json FROM hand_archive_private WHERE room_id = ? AND hand_number = ? LIMIT 1'
        )
        .get(roomId, Math.floor(handNumber)) as
        | { player_uids_json?: string; context_json?: string; full_json?: string }
        | undefined;
      if (!row?.full_json) return null;
      const rec = JSON.parse(row.full_json) as HandReplayRecord;
      const uids = row.player_uids_json
        ? (JSON.parse(row.player_uids_json) as Record<string, string>)
        : {};
      const ctx = row.context_json
        ? (JSON.parse(row.context_json) as {
            squidEnabled?: boolean;
            bounty27Enabled?: boolean;
            bounty68Enabled?: boolean;
          })
        : {};
      let matchedHeroId = '';
      if (options.playerId && rec.players.some((p) => p.id === options.playerId)) {
        matchedHeroId = options.playerId;
      } else if (options.uid) {
        const byUid = rec.players.find((p) => uids[p.id] === options.uid);
        if (byUid) matchedHeroId = byUid.id;
      }
      if (!options.playerId && !options.uid) {
        matchedHeroId = rec.players[0]?.id ?? '';
      }
      if (!matchedHeroId) return null;
      return { record: rec, matchedHeroId, context: ctx };
    } catch {
      return null;
    }
  }

  public saveCachedHandReview(
    roomId: string,
    handNumber: number,
    playerId: string,
    uid: string | null,
    timestamp: number,
    report: HandReviewReport,
    maxPerRoom: number = MAX_STORED_HANDS_PER_ROOM
  ): void {
    if (this.closed) return;
    try {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO hand_review_cache
             (room_id, hand_number, player_id, uid, timestamp, review_json)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(roomId, handNumber, playerId, uid, timestamp, JSON.stringify(report));
      this.db
        .prepare(
          `DELETE FROM hand_review_cache
           WHERE room_id = ?
             AND hand_number NOT IN (
               SELECT hand_number FROM (
                 SELECT DISTINCT hand_number FROM hand_review_cache WHERE room_id = ? ORDER BY hand_number DESC LIMIT ?
               )
             )`
        )
        .run(roomId, roomId, Math.max(100, maxPerRoom));
    } catch (err) {
      console.error('[HoldemDatabase] Failed to cache hand review:', err);
    }
  }

  public getCachedHandReviewsForRoom(
    roomId: string,
    playerId: string,
    uid?: string | null
  ): Map<number, HandReviewReport> {
    const out = new Map<number, HandReviewReport>();
    if (this.closed) return out;
    try {
      const rows = (
        uid
          ? this.db
              .prepare(
                'SELECT hand_number, review_json FROM hand_review_cache WHERE room_id = ? AND (player_id = ? OR uid = ?) ORDER BY hand_number ASC'
              )
              .all(roomId, playerId, uid)
          : this.db
              .prepare(
                'SELECT hand_number, review_json FROM hand_review_cache WHERE room_id = ? AND player_id = ? ORDER BY hand_number ASC'
              )
              .all(roomId, playerId)
      ) as Array<{ hand_number?: number; review_json?: string }>;
      for (const row of rows) {
        if (!row.review_json || typeof row.hand_number !== 'number') continue;
        try {
          out.set(row.hand_number, JSON.parse(row.review_json) as HandReviewReport);
        } catch {
          // skip
        }
      }
    } catch {
      // ignore
    }
    return out;
  }

  public getCachedHandReview(
    roomId: string,
    handNumber: number,
    playerId: string,
    uid?: string | null
  ): HandReviewReport | null {
    if (this.closed) return null;
    try {
      const row = (
        uid
          ? this.db
              .prepare(
                'SELECT review_json FROM hand_review_cache WHERE room_id = ? AND hand_number = ? AND (player_id = ? OR uid = ?) LIMIT 1'
              )
              .get(roomId, Math.floor(handNumber), playerId, uid)
          : this.db
              .prepare(
                'SELECT review_json FROM hand_review_cache WHERE room_id = ? AND hand_number = ? AND player_id = ? LIMIT 1'
              )
              .get(roomId, Math.floor(handNumber), playerId)
      ) as { review_json?: string } | undefined;
      if (!row?.review_json) return null;
      return JSON.parse(row.review_json) as HandReviewReport;
    } catch {
      return null;
    }
  }

  public recordAccountHandHistory(
    row: AccountHandArchiveRow,
    maxPerAccount: number = MAX_STORED_ACCOUNT_HANDS
  ): void {
    if (this.closed || !row.uid) return;
    try {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO account_hand_history (
             uid, room_id, hand_number, timestamp, big_blind, small_blind,
             vpip, pfr, limp, three_bet_opp, three_bet, cbet_opp, cbet,
             fold_to_bet_opp, fold_to_bet, saw_flop, wtsd, won_at_showdown,
             won, all_in, all_in_won, postflop_bets_raises, postflop_calls,
             early_pos, late_pos, net_chips, net_bb,
             optimal_decisions, acceptable_decisions, inaccuracies, mistakes,
             detected_pattern, squid_enabled, bounty27_enabled, bounty68_enabled
           ) VALUES (
             ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?,
             ?, ?, ?, ?,
             ?, ?, ?, ?,
             ?, ?, ?, ?
           )`
        )
        .run(
          row.uid,
          row.roomId,
          row.handNumber,
          row.timestamp,
          row.bigBlind,
          row.smallBlind,
          row.vpip ? 1 : 0,
          row.pfr ? 1 : 0,
          row.limp ? 1 : 0,
          row.threeBetOpp ? 1 : 0,
          row.threeBet ? 1 : 0,
          row.cbetOpp ? 1 : 0,
          row.cbet ? 1 : 0,
          row.foldToBetOpp ? 1 : 0,
          row.foldToBet ? 1 : 0,
          row.sawFlop ? 1 : 0,
          row.wtsd ? 1 : 0,
          row.wonAtShowdown ? 1 : 0,
          row.won ? 1 : 0,
          row.allIn ? 1 : 0,
          row.allInWon ? 1 : 0,
          row.postflopBetsRaises,
          row.postflopCalls,
          row.earlyPos ? 1 : 0,
          row.latePos ? 1 : 0,
          row.netChips,
          row.netBB,
          row.optimalDecisions,
          row.acceptableDecisions,
          row.inaccuracies,
          row.mistakes,
          row.detectedPattern,
          row.squidEnabled ? 1 : 0,
          row.bounty27Enabled ? 1 : 0,
          row.bounty68Enabled ? 1 : 0
        );

      const safeMax = Math.max(2000, maxPerAccount);
      const countRow = this.db
        .prepare('SELECT COUNT(*) AS cnt FROM account_hand_history WHERE uid = ?')
        .get(row.uid) as { cnt?: number } | undefined;
      if (Number(countRow?.cnt ?? 0) > safeMax) {
        const overflow = Number(countRow!.cnt) - safeMax;
        this.db
          .prepare(
            `DELETE FROM account_hand_history
             WHERE (uid, room_id, hand_number) IN (
               SELECT uid, room_id, hand_number FROM account_hand_history
               WHERE uid = ? ORDER BY timestamp ASC, hand_number ASC LIMIT ?
             )`
          )
          .run(row.uid, overflow);
      }
    } catch (err) {
      console.error('[HoldemDatabase] Failed to record account hand history:', err);
    }
  }

  public getAccountHandPoints(
    uid: string,
    limit: number = MAX_STORED_ACCOUNT_HANDS
  ): PlaystyleHandPoint[] {
    if (this.closed || !uid) return [];
    const safeLimit = Math.max(1, Math.min(MAX_STORED_ACCOUNT_HANDS, Math.floor(limit)));
    try {
      const rows = this.db
        .prepare(
          `SELECT * FROM (
             SELECT * FROM account_hand_history
             WHERE uid = ?
             ORDER BY timestamp DESC, hand_number DESC
             LIMIT ?
           ) sub ORDER BY timestamp ASC, hand_number ASC`
        )
        .all(uid, safeLimit) as Array<Record<string, unknown>>;
      return rows.map((r) => {
        const opt = Number(r.optimal_decisions ?? 0);
        const acc = Number(r.acceptable_decisions ?? 0);
        const ina = Number(r.inaccuracies ?? 0);
        const mis = Number(r.mistakes ?? 0);
        return {
          handNumber: Number(r.hand_number ?? 0),
          roomId: String(r.room_id ?? ''),
          timestamp: Number(r.timestamp ?? 0),
          bigBlind: Number(r.big_blind ?? 0),
          vpip: Number(r.vpip ?? 0) === 1,
          pfr: Number(r.pfr ?? 0) === 1,
          threeBetOpp: Number(r.three_bet_opp ?? 0) > 0,
          threeBet: Number(r.three_bet ?? 0) > 0,
          postflopBetsRaises: Number(r.postflop_bets_raises ?? 0),
          postflopCalls: Number(r.postflop_calls ?? 0),
          wtsd: Number(r.wtsd ?? 0) === 1,
          won: Number(r.won ?? 0) === 1,
          netBB: Number(r.net_bb ?? 0),
          optimalDecisions: opt,
          mistakeDecisions: mis,
          totalDecisions: opt + acc + ina + mis,
          squidEnabled: Number(r.squid_enabled ?? 0) === 1,
          bounty27Enabled: Number(r.bounty27_enabled ?? 0) === 1,
          bounty68Enabled: Number(r.bounty68_enabled ?? 0) === 1,
        };
      });
    } catch {
      return [];
    }
  }

  public getAccountHandArchiveSummary(uid: string): {
    totalHands: number;
    roomCount: number;
    rooms: Array<{ roomId: string; hands: number; netBB: number; lastPlayedAt: number }>;
  } {
    if (this.closed || !uid) return { totalHands: 0, roomCount: 0, rooms: [] };
    try {
      const totalRow = this.db
        .prepare('SELECT COUNT(*) AS cnt FROM account_hand_history WHERE uid = ?')
        .get(uid) as { cnt?: number } | undefined;
      const roomRows = this.db
        .prepare(
          `SELECT room_id, COUNT(*) AS hands, ROUND(SUM(net_bb), 1) AS net_bb, MAX(timestamp) AS last_ts
           FROM account_hand_history
           WHERE uid = ?
           GROUP BY room_id
           ORDER BY last_ts DESC
           LIMIT 30`
        )
        .all(uid) as Array<{
        room_id?: string;
        hands?: number;
        net_bb?: number;
        last_ts?: number;
      }>;
      return {
        totalHands: Number(totalRow?.cnt ?? 0),
        roomCount: roomRows.length,
        rooms: roomRows.map((r) => ({
          roomId: String(r.room_id ?? ''),
          hands: Number(r.hands ?? 0),
          netBB: Number(r.net_bb ?? 0),
          lastPlayedAt: Number(r.last_ts ?? 0),
        })),
      };
    } catch {
      return { totalHands: 0, roomCount: 0, rooms: [] };
    }
  }

  public getMeta(key: string): string | null {
    if (this.closed) return null;
    try {
      const row = this.db
        .prepare('SELECT value FROM server_meta WHERE key = ?')
        .get(key) as { value?: string } | undefined;
      return typeof row?.value === 'string' ? row.value : null;
    } catch {
      return null;
    }
  }

  public setMeta(key: string, value: string): void {
    if (this.closed) return;
    try {
      this.db
        .prepare(
          `INSERT INTO server_meta (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`
        )
        .run(key, value);
    } catch (err) {
      console.error('[HoldemDatabase] Failed to save server meta:', err);
    }
  }

  public saveRoomSnapshot(record: PersistedRoomSnapshotRow): void {
    if (this.closed) return;
    try {
      this.db
        .prepare(
          `INSERT INTO room_snapshots (room_id, is_default, updated_at, last_activity_at, snapshot_json)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(room_id) DO UPDATE SET
             is_default = excluded.is_default,
             updated_at = excluded.updated_at,
             last_activity_at = excluded.last_activity_at,
             snapshot_json = excluded.snapshot_json`
        )
        .run(
          record.roomId,
          record.isDefault ? 1 : 0,
          record.updatedAt,
          record.lastActivityAt,
          record.snapshotJson
        );
    } catch (err) {
      console.error(`[HoldemDatabase] Failed to save room snapshot (${record.roomId}):`, err);
    }
  }

  public deleteRoomSnapshot(roomId: string): void {
    if (this.closed) return;
    try {
      this.db.prepare('DELETE FROM room_snapshots WHERE room_id = ?').run(roomId);
    } catch (err) {
      console.error(`[HoldemDatabase] Failed to delete room snapshot (${roomId}):`, err);
    }
  }

  public listRoomSnapshots(): PersistedRoomSnapshotRow[] {
    if (this.closed) return [];
    try {
      const rows = this.db
        .prepare(
          'SELECT room_id, is_default, updated_at, last_activity_at, snapshot_json FROM room_snapshots ORDER BY updated_at DESC'
        )
        .all() as Array<{
          room_id?: string;
          is_default?: number;
          updated_at?: number;
          last_activity_at?: number;
          snapshot_json?: string;
        }>;
      const result: PersistedRoomSnapshotRow[] = [];
      for (const row of rows) {
        if (!row.room_id || !row.snapshot_json) continue;
        result.push({
          roomId: row.room_id,
          isDefault: row.is_default === 1,
          updatedAt: Number(row.updated_at) || 0,
          lastActivityAt: Number(row.last_activity_at) || 0,
          snapshotJson: row.snapshot_json,
        });
      }
      return result;
    } catch {
      return [];
    }
  }

  public runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback error if connection already closed
      }
      throw err;
    }
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.dbPath !== ':memory:') {
        this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      }
    } catch {
      // Ignore checkpoint error during forced exit
    }
    this.db.close();
  }
}

let sharedDb: HoldemDatabase | null = null;

export function getSharedDatabase(): HoldemDatabase {
  if (!sharedDb) {
    sharedDb = new HoldemDatabase();
  }
  return sharedDb;
}
