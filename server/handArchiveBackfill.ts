import type { HandReplayRecord } from '../src/shared/types';
import { extractHandBehaviorDeltas } from '../src/shared/playerInsights';
import { MAX_STORED_ACCOUNT_HANDS, MAX_STORED_HANDS_PER_ROOM, type HoldemDatabase } from './db';
import { generateHandReview } from './handReview';
import type { SessionOpponentProfiler } from './opponentProfiler';

export const LEGACY_HAND_ARCHIVE_BACKFILL_META_KEY = 'legacy_hand_archive_backfill_v1';

export interface BackfillRoomInput {
  roomId: string;
  startingChips: number;
  playerUids: Record<string, string>;
  context: {
    squidEnabled?: boolean;
    bounty27Enabled?: boolean;
    bounty68Enabled?: boolean;
  };
  handHistory: readonly HandReplayRecord[];
  profiler?: SessionOpponentProfiler;
}

export interface BackfillResult {
  skipped: boolean;
  privateInserted: number;
  privateUpgraded: number;
  accountInserted: number;
  reviewsCached: number;
}

function countVisibleHoleCards(record: HandReplayRecord): number {
  let count = 0;
  for (const p of record.players) {
    if (Array.isArray(p.holeCards) && p.holeCards.length === 2) {
      count += 1;
    }
  }
  return count;
}

/**
 * One-time idempotent startup backfill for legacy rooms upgrading from v1.5.6 or earlier:
 * 1) Copies existing SQLite public `hand_history` rows into `hand_archive_private` (INSERT OR IGNORE).
 * 2) Upgrades any matching rows using active `room_snapshots` `handHistory` (which still retains Hero's unrevealed hole cards).
 * 3) Populates `account_hand_history` (STRICTLY for players with verified `playerUids` mappings — never guesses by nickname)
 *    and caches per-hand GTO reviews when Hero's hole cards are present.
 */
export function backfillLegacyHandArchives(
  db: HoldemDatabase,
  rooms: readonly BackfillRoomInput[],
  options: { force?: boolean } = {}
): BackfillResult {
  if (!options.force && db.getMeta(LEGACY_HAND_ARCHIVE_BACKFILL_META_KEY)) {
    return {
      skipped: true,
      privateInserted: 0,
      privateUpgraded: 0,
      accountInserted: 0,
      reviewsCached: 0,
    };
  }

  const roomMap = new Map<string, BackfillRoomInput>();
  for (const rm of rooms) {
    roomMap.set(rm.roomId, rm);
  }

  let privateInserted = 0;
  let privateUpgraded = 0;
  let accountInserted = 0;
  let reviewsCached = 0;

  db.runInTransaction(() => {
    const selectPrivateStmt = db.db.prepare(
      'SELECT full_json, player_uids_json FROM hand_archive_private WHERE room_id = ? AND hand_number = ? LIMIT 1'
    );
    const upsertPrivateStmt = db.db.prepare(
      `INSERT OR REPLACE INTO hand_archive_private
         (room_id, hand_number, timestamp, pot, small_blind, big_blind, player_uids_json, context_json, full_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertPrivateIgnoreStmt = db.db.prepare(
      `INSERT OR IGNORE INTO hand_archive_private
         (room_id, hand_number, timestamp, pot, small_blind, big_blind, player_uids_json, context_json, full_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    // 1) Copy legacy public `hand_history` rows (deduped by newest id per (room_id, hand_number))
    const publicRows = db.db
      .prepare(
        `SELECT room_id, hand_number, timestamp, pot, small_blind, big_blind, summary_json
         FROM hand_history
         ORDER BY room_id ASC, hand_number ASC, id DESC`
      )
      .all() as Array<{
      room_id?: string;
      hand_number?: number;
      timestamp?: number;
      pot?: number;
      small_blind?: number;
      big_blind?: number;
      summary_json?: string;
    }>;

    const seenPublic = new Set<string>();
    for (const row of publicRows) {
      if (!row.room_id || typeof row.hand_number !== 'number' || !row.summary_json) continue;
      const key = `${row.room_id}::${row.hand_number}`;
      if (seenPublic.has(key)) continue;
      seenPublic.add(key);

      const rm = roomMap.get(row.room_id);
      const res = insertPrivateIgnoreStmt.run(
        row.room_id,
        row.hand_number,
        Number(row.timestamp ?? 0),
        Number(row.pot ?? 0),
        Number(row.small_blind ?? 0),
        Number(row.big_blind ?? 0),
        JSON.stringify(rm?.playerUids ?? {}),
        JSON.stringify(rm?.context ?? {}),
        row.summary_json
      );
      if (Number(res.changes ?? 0) > 0) {
        privateInserted += 1;
      }
    }

    // 2) Upgrade/insert from active room snapshots (retains unrevealed Hero hole cards for latest <=50 hands)
    for (const rm of rooms) {
      for (const rec of rm.handHistory) {
        if (!rec || typeof rec.handNumber !== 'number') continue;
        const existing = selectPrivateStmt.get(rm.roomId, rec.handNumber) as
          | { full_json?: string; player_uids_json?: string }
          | undefined;
        const incomingVisible = countVisibleHoleCards(rec);
        let shouldWrite = !existing;
        if (existing?.full_json) {
          try {
            const parsedPrev = JSON.parse(existing.full_json) as HandReplayRecord;
            const prevVisible = countVisibleHoleCards(parsedPrev);
            if (incomingVisible > prevVisible) {
              shouldWrite = true;
            }
          } catch {
            shouldWrite = true;
          }
        }
        if (shouldWrite) {
          let mergedUids: Record<string, string> = { ...rm.playerUids };
          if (existing?.player_uids_json) {
            try {
              const prevUids = JSON.parse(existing.player_uids_json) as Record<string, string>;
              mergedUids = { ...prevUids, ...rm.playerUids };
            } catch {
              // ignore malformed previous map
            }
          }
          upsertPrivateStmt.run(
            rm.roomId,
            rec.handNumber,
            rec.timestamp,
            rec.pot,
            rec.smallBlind,
            rec.bigBlind,
            JSON.stringify(mergedUids),
            JSON.stringify(rm.context),
            JSON.stringify(rec)
          );
          if (existing) privateUpgraded += 1;
          else privateInserted += 1;
        }
      }
    }

    // 3) Populate `account_hand_history` & `hand_review_cache` for verified `playerUids` only
    const insertAccountIgnoreStmt = db.db.prepare(
      `INSERT OR IGNORE INTO account_hand_history (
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
    );
    const insertReviewIgnoreStmt = db.db.prepare(
      `INSERT OR IGNORE INTO hand_review_cache
         (room_id, hand_number, player_id, uid, timestamp, review_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    );

    const archiveRows = db.db
      .prepare(
        `SELECT room_id, hand_number, player_uids_json, context_json, full_json
         FROM hand_archive_private
         ORDER BY timestamp ASC, hand_number ASC`
      )
      .all() as Array<{
      room_id?: string;
      hand_number?: number;
      player_uids_json?: string;
      context_json?: string;
      full_json?: string;
    }>;

    const perAccountCount = new Map<string, number>();
    for (const row of archiveRows) {
      if (!row.room_id || !row.full_json) continue;
      let rec: HandReplayRecord;
      let uids: Record<string, string> = {};
      let ctx: { squidEnabled?: boolean; bounty27Enabled?: boolean; bounty68Enabled?: boolean } = {};
      try {
        rec = JSON.parse(row.full_json) as HandReplayRecord;
        if (row.player_uids_json) {
          uids = JSON.parse(row.player_uids_json) as Record<string, string>;
        }
        if (row.context_json) {
          ctx = JSON.parse(row.context_json) as typeof ctx;
        }
      } catch {
        continue;
      }

      const rm = roomMap.get(row.room_id);
      if (rm) {
        uids = { ...rm.playerUids, ...uids };
        if (ctx.squidEnabled === undefined && rm.context.squidEnabled !== undefined) {
          ctx = { ...rm.context, ...ctx };
        }
      }
      if (Object.keys(uids).length === 0) continue;

      const deltas = extractHandBehaviorDeltas(rec);
      const winnerIds = new Set(rec.winners.map((w) => w.playerId));
      const bb = Math.max(1, rec.bigBlind || 20);

      for (const p of rec.players) {
        const uid = uids[p.id];
        if (!uid) continue;
        const delta = deltas[p.id];
        if (!delta) continue;

        let optimalCount = 0;
        let acceptableCount = 0;
        let inaccuracyCount = 0;
        let mistakeCount = 0;
        if (Array.isArray(p.holeCards) && p.holeCards.length === 2) {
          try {
            const report = generateHandReview({
              record: rec,
              heroId: p.id,
              startingChips: rm?.startingChips ?? Math.max(2000, bb * 100),
              profiler: rm?.profiler,
            });
            if (report) {
              for (const st of report.streets) {
                for (const dec of st.heroDecisions) {
                  if (dec.verdict === 'optimal') optimalCount += 1;
                  else if (dec.verdict === 'acceptable') acceptableCount += 1;
                  else if (dec.verdict === 'inaccuracy') inaccuracyCount += 1;
                  else if (dec.verdict === 'mistake') mistakeCount += 1;
                }
              }
              const revRes = insertReviewIgnoreStmt.run(
                row.room_id,
                rec.handNumber,
                p.id,
                uid,
                rec.timestamp,
                JSON.stringify(report)
              );
              if (Number(revRes.changes ?? 0) > 0) reviewsCached += 1;
            }
          } catch {
            // Never let a malformed legacy hand abort startup backfill
          }
        }

        const accRes = insertAccountIgnoreStmt.run(
          uid,
          row.room_id,
          rec.handNumber,
          rec.timestamp,
          rec.bigBlind,
          rec.smallBlind,
          delta.vpipHands ? 1 : 0,
          delta.pfrHands ? 1 : 0,
          delta.limpHands ? 1 : 0,
          delta.threeBetOpps > 0 ? 1 : 0,
          delta.threeBetCount > 0 ? 1 : 0,
          delta.cbetOpps > 0 ? 1 : 0,
          delta.cbetCount > 0 ? 1 : 0,
          delta.foldToBetOpps > 0 ? 1 : 0,
          delta.foldToBetCount > 0 ? 1 : 0,
          delta.sawFlopHands ? 1 : 0,
          delta.wtsdHands ? 1 : 0,
          delta.wonAtShowdownHands ? 1 : 0,
          winnerIds.has(p.id) ? 1 : 0,
          p.allIn ? 1 : 0,
          p.allIn && winnerIds.has(p.id) ? 1 : 0,
          delta.postflopBetsRaises ?? 0,
          delta.postflopCalls ?? 0,
          delta.earlyPosHands ? 1 : 0,
          delta.latePosHands ? 1 : 0,
          p.netChange,
          Number((p.netChange / bb).toFixed(2)),
          optimalCount,
          acceptableCount,
          inaccuracyCount,
          mistakeCount,
          'balanced',
          ctx.squidEnabled ? 1 : 0,
          ctx.bounty27Enabled ? 1 : 0,
          ctx.bounty68Enabled ? 1 : 0
        );
        if (Number(accRes.changes ?? 0) > 0) {
          accountInserted += 1;
          perAccountCount.set(uid, (perAccountCount.get(uid) ?? 0) + 1);
        }
      }
    }

    // Keep storage bounded to configured retention limits
    const roomIdsRows = db.db
      .prepare('SELECT DISTINCT room_id FROM hand_archive_private')
      .all() as Array<{ room_id?: string }>;
    for (const r of roomIdsRows) {
      if (!r.room_id) continue;
      db.db
        .prepare(
          `DELETE FROM hand_archive_private
           WHERE room_id = ?
             AND hand_number NOT IN (
               SELECT hand_number FROM hand_archive_private WHERE room_id = ? ORDER BY hand_number DESC LIMIT ?
             )`
        )
        .run(r.room_id, r.room_id, Math.max(100, MAX_STORED_HANDS_PER_ROOM));
    }
    for (const uid of perAccountCount.keys()) {
      const cntRow = db.db
        .prepare('SELECT COUNT(*) AS cnt FROM account_hand_history WHERE uid = ?')
        .get(uid) as { cnt?: number } | undefined;
      const cnt = Number(cntRow?.cnt ?? 0);
      if (cnt > MAX_STORED_ACCOUNT_HANDS) {
        db.db
          .prepare(
            `DELETE FROM account_hand_history
             WHERE (uid, room_id, hand_number) IN (
               SELECT uid, room_id, hand_number FROM account_hand_history
               WHERE uid = ? ORDER BY timestamp ASC, hand_number ASC LIMIT ?
             )`
          )
          .run(uid, cnt - MAX_STORED_ACCOUNT_HANDS);
      }
    }

    db.setMeta(LEGACY_HAND_ARCHIVE_BACKFILL_META_KEY, new Date().toISOString());
  });

  return {
    skipped: false,
    privateInserted,
    privateUpgraded,
    accountInserted,
    reviewsCached,
  };
}
