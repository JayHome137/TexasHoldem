import "dotenv/config";
import crypto from "crypto";
import express from "express";
import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { WebSocket, WebSocketServer } from "ws";
import { EmailAuthStore } from "./server/authStore";
import { chooseBotActionWithAiEnhancement, emergencyAction, legalAction } from "./server/botAiAdvisor";
import { forgetRead, scheduleProfile, playMode } from "./server/botReads";
import { modelConfig } from "./server/botModel";
import {
  buildBotChatMessages,
  requestDeepSeekReply,
  selectRespondingBot,
  type BotChatTrigger,
} from "./server/botChat";
import {
  getSharedDatabase,
  MAX_STORED_ACCOUNT_HANDS,
  MAX_STORED_HANDS_PER_ROOM,
} from "./server/db";
import { sharedGtoSpotCache } from "./server/gtoSolver";
import {
  persistCompletedHandRecord,
  resolveCompletedHandRecord,
} from "./server/handPersistence";
import { backfillLegacyHandArchives } from "./server/handArchiveBackfill";
import { generateHandReview } from "./server/handReview";
import { registerAuthRoutes } from "./server/http/authRoutes";
import { registerGtoAndPersonaRoutes } from "./server/http/gtoRoutes";
import { LeaderboardStore, type LeaderboardMode } from "./server/leaderboard";
import { SessionOpponentProfiler } from "./server/opponentProfiler";
import {
  computeHumanThinkDelayMs,
  SessionBotPsychology,
} from "./server/botPsychology";
import { SlidingWindowRateLimiter } from "./server/rateLimiter";
import {
  authorizeRoomDeletion,
  evictReplacedSession,
  secretsMatch,
} from "./server/roomAuth";
import {
  getDisconnectGraceMs,
  isRestorableRoomSnapshot,
  parseRoomSnapshot,
  prepareRestoredTableState,
  resolveOrPersistHandoffSecret,
  saveRoomSnapshotToDb,
  type PersistedRoomSnapshot,
} from "./server/roomPersistence";
import {
  buildSessionReviewSummary,
  type SessionReviewScope,
} from "./src/shared/sessionReview";
import {
  detectPlaystyleShifts,
  type PlaystyleHandPoint,
} from "./src/shared/playstyleShift";
import {
  addPlayerToTable,
  advanceAllInRunoutStep,
  applyPlayerAction,
  AUTO_NEXT_HAND_DELAY_MS,
  canPauseSoloBotTable,
  canStartHand,
  createTableState,
  DEFAULT_BIG_BLIND,
  DEFAULT_SMALL_BLIND,
  getAvailableActions,
  MAX_HAND_HISTORY,
  STARTING_CHIPS,
  rebuyPlayerChips,
  rebuyPlayerChipsDetailed,
  rebindPlayerIdInTable,
  removePlayerFromTable,
  resolveNextHandSeats,
  resolveNextHandStarter,
  revealAllBotCardsInShowdown,
  revealPlayerCards,
  sanitizeBlindScheduleConfig,
  sanitizeHandReplayRecord,
  sanitizeTableForPlayer,
  setTablePaused,
  startNewHand,
  updateTableBlindSettings,
} from "./src/shared/pokerEngine";
import { evaluateBestHand } from "./src/shared/handEvaluator";
import { sanitizeAvatar } from "./src/shared/avatarUtils";
import {
  appendChatHistory,
  MAX_CHAT_HISTORY,
  NUDGE_PHRASES,
  sanitizeChatText,
} from "./src/shared/chatUtils";
import {
  clientSupportsHandHistorySync,
  type HandHistorySyncCursor,
  planHandHistorySync,
} from "./src/shared/handHistorySync";
import {
  applyHandToAchievementStats,
  mergeAchievementDates,
  sanitizeAchievementDates,
  sanitizeAchievementIds,
  sanitizeEquippedAchievement,
  type AchievementDatesMap,
  type AchievementId,
  type PlayerAchievementStats,
} from "./src/shared/achievements";
import {
  buildBotInitialStats,
  computePlayerLevel,
  getBotClubPreset,
} from "./src/shared/playerProfile";
import {
  createEmptyPatternCounts,
  extractHandBehaviorDeltas,
  sanitizeBehaviorStats,
  type PlayerBehaviorStats,
  type SessionPatternTag,
} from "./src/shared/playerInsights";
import {
  BOT_PERSONALITY_PROFILES,
  MIXED_TABLE_LINEUP,
  NAMED_BOT_PERSONALITIES,
  getBotPersonalityProfile,
  isBotPersonalityName,
  isBotStrategyMode,
} from "./src/shared/botPersonalities";
import { updateSquidGameSettings } from "./src/shared/squidGame";
import { updateBonusGamesSettings } from "./src/shared/bonusGames";
import { UpdateManager, loadServerBuildInfo } from "./server/updateManager";
import { DeviceHandoffManager, isValidSeatPin } from "./server/deviceHandoff";
import type {
  AnteMode,
  BlindScheduleConfig,
  BonusGamesConfig,
  BotChatStatus,
  BotFillMode,
  BotPersonalityName,
  BotStrategyMode,
  ChatMessage,
  ClientTableView,
  ClientWsMessage,
  HandCategory,
  PlayerNudgeEvent,
  RoomSummary,
  ServerWsMessage,
  SquidGameConfig,
  TableState,
} from "./src/shared/types";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const TRUST_PROXY =
  process.env.TRUST_PROXY === "1" ||
  process.env.TRUST_PROXY?.toLowerCase() === "true";
const RAW_CORS_ORIGIN = (process.env.CORS_ORIGIN ?? "*").trim();
const ALLOWED_CORS_ORIGINS =
  RAW_CORS_ORIGIN === "*"
    ? null
    : new Set(
        RAW_CORS_ORIGIN.split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      );

const MAX_CUSTOM_ROOMS = 60;
const AFK_MAX_CONSECUTIVE_TIMEOUTS = 3;
const SERVER_STARTED_AT = Date.now();

const BOT_NAMES = [
  "陈默",
  "林澈",
  "周屿",
  "苏砚",
  "陆沉",
  "沈舟",
  "顾言",
  "许嘉",
  "江野",
  "韩叙",
  "季风",
  "秦岳",
];

interface DepartedHandContributor {
  playerId: string;
  playerName: string;
  uid: string | null;
  totalContributed: number;
  handNumber: number;
}

interface PendingSeatSecret {
  secret: string;
  expiresAt: number;
}

interface RoomViewerIdentity {
  uid: string | null;
  playerId: string | null;
  ownerSecret: string | null;
  seatSecret: string | null;
  roomSeats: ReadonlyMap<string, { playerId: string; seatSecret: string }>;
}

const PENDING_SEAT_SECRET_TTL_MS = 60 * 1000;

interface RoomContext {
  tableName: string;
  createdAt: number;
  lastActivityAt: number;
  isDefault: boolean;
  creatorId: string | null;
  creatorSecret: string | null;
  creatorUid: string | null;
  state: TableState;
  chatHistory: ChatMessage[];
  seatSecrets: Map<string, string>;
  pendingSeatSecrets: Map<string, PendingSeatSecret>;
  playerUids: Map<string, string>;
  departedChips: Map<string, number>;
  departedContributors: DepartedHandContributor[];
  consecutiveTimeouts: Map<string, number>;
  botStats: Map<
    string,
    {
      stats: PlayerAchievementStats;
      achievements: AchievementId[];
      achievementDates: AchievementDatesMap;
    }
  >;
  botTimer: NodeJS.Timeout | null;
  botJob?: { key: string; abort: AbortController };
  allInTimer: NodeJS.Timeout | null;
  autoNextTimer: NodeJS.Timeout | null;
  botChatTimer: NodeJS.Timeout | null;
  botChatEnabled: boolean;
  deepseekApiKey: string | null;
  lastBotChatAt: number;
  lastBotChatSpeakerId: string | null;
  botChatInFlight: boolean;
  handRecordedForHandNumber: number;
  opponentProfiler: SessionOpponentProfiler;
  botPsychology: SessionBotPsychology;
  instanceId: number;
}

interface ClientSession {
  ws: WebSocket;
  isAlive: boolean;
  roomId: string | null;
  playerId: string | null;
  clientPlayerId: string | null;
  ownerSecret: string | null;
  roomSeats: Map<string, { playerId: string; seatSecret: string }>;
  verifiedUid: string | null;
  lastChatAt: number;
  nudgeCooldowns: Map<string, number>;
  supportsHandHistorySync: boolean;
  handHistorySync: HandHistorySyncCursor | null;
}

let nextRoomInstanceId = 0;

// Bound per-connection zlib memory while compressing large JSON frames (e.g. initial table_state).
const WS_PER_MESSAGE_DEFLATE = {
  zlibDeflateOptions: {
    level: 3,
  },
  zlibInflateOptions: {
    chunkSize: 10 * 1024,
  },
  clientNoContextTakeover: true,
  serverNoContextTakeover: true,
  serverMaxWindowBits: 12,
  concurrencyLimit: 10,
  threshold: 1024,
} as const;

const runtimeMetrics = {
  handsCompleted: 0,
  wsMessagesHandled: 0,
  rateLimitRejections: 0,
  botDecisionsCount: 0,
  botMaxDecisionMs: 0,
  botOverBudget: 0,
  botEmergency: 0,
  botRepriced: 0,
  botAi: { accepted: 0, guarded: 0, timeout: 0, invalid: 0, error: 0 },
  botDecisionTotalMs: 0,
};

const sharedDb = getSharedDatabase();
const leaderboard = new LeaderboardStore({ database: sharedDb });
const authStore = new EmailAuthStore({ database: sharedDb });

const otpSendLimiter = new SlidingWindowRateLimiter({
  maxRequests: 6,
  windowMs: 10 * 60 * 1000,
});
const otpVerifyLimiter = new SlidingWindowRateLimiter({
  maxRequests: 15,
  windowMs: 10 * 60 * 1000,
});
const passwordAuthLimiter = new SlidingWindowRateLimiter({
  maxRequests: 25,
  windowMs: 10 * 60 * 1000,
});
const roomCreateLimiter = new SlidingWindowRateLimiter({
  maxRequests: 10,
  windowMs: 10 * 60 * 1000,
});
const gtoEvalLimiter = new SlidingWindowRateLimiter({
  maxRequests: 30,
  windowMs: 60 * 1000,
});
const personaAiLimiter = new SlidingWindowRateLimiter({
  maxRequests: 12,
  windowMs: 60 * 1000,
});
const wsMessageLimiter = new SlidingWindowRateLimiter({
  maxRequests: 45,
  windowMs: 10 * 1000,
});
const systemUpdateLimiter = new SlidingWindowRateLimiter({
  maxRequests: 5,
  windowMs: 10 * 60 * 1000,
});
const handoffLimiter = new SlidingWindowRateLimiter({
  maxRequests: 20,
  windowMs: 5 * 60 * 1000,
});
const pinTakeoverLimiter = new SlidingWindowRateLimiter({
  maxRequests: 12,
  windowMs: 5 * 60 * 1000,
});
const deviceHandoff = new DeviceHandoffManager(
  resolveOrPersistHandoffSecret(
    sharedDb,
    process.env.HANDOFF_HMAC_SECRET || process.env.SESSION_SECRET,
  ),
);

const serverBuildInfo = loadServerBuildInfo([
  __dirname,
  path.resolve(process.cwd(), "dist"),
]);
const updateManager = new UpdateManager({
  buildInfo: serverBuildInfo,
  dataDir: process.env.DATA_DIR?.trim() || path.resolve(process.cwd(), "data"),
  triggerFilePath: process.env.UPDATE_TRIGGER_FILE,
  statusFilePath: process.env.UPDATE_STATUS_FILE,
  updateCommand: process.env.UPDATE_COMMAND,
});

const rooms = new Map<string, RoomContext>();
const sessions = new Map<WebSocket, ClientSession>();
const disconnectTimers = new Map<string, NodeJS.Timeout>();
const roomSnapshotTimers = new Map<string, NodeJS.Timeout>();
const dirtySnapshotRooms = new Set<string>();

function buildRoomSnapshot(ctx: RoomContext): PersistedRoomSnapshot {
  const roomId = ctx.state.roomId;
  return {
    version: 1,
    roomId,
    tableName: ctx.tableName,
    createdAt: ctx.createdAt,
    lastActivityAt: ctx.lastActivityAt,
    isDefault: ctx.isDefault,
    creatorId: ctx.creatorId,
    creatorSecret: ctx.creatorSecret,
    creatorUid: ctx.creatorUid,
    state: ctx.state,
    chatHistory: ctx.chatHistory,
    seatSecrets: Object.fromEntries(ctx.seatSecrets.entries()),
    playerUids: Object.fromEntries(ctx.playerUids.entries()),
    departedChips: Object.fromEntries(ctx.departedChips.entries()),
    departedContributors: ctx.departedContributors,
    consecutiveTimeouts: Object.fromEntries(ctx.consecutiveTimeouts.entries()),
    botStats: Object.fromEntries(ctx.botStats.entries()),
    handRecordedForHandNumber: ctx.handRecordedForHandNumber,
    seatPins: deviceHandoff.exportRoomPins(roomId),
    opponentProfiler: ctx.opponentProfiler.exportSnapshot(),
  };
}

function flushRoomSnapshotNow(ctx: RoomContext): void {
  const roomId = ctx.state.roomId;
  const pending = roomSnapshotTimers.get(roomId);
  if (pending) {
    clearTimeout(pending);
    roomSnapshotTimers.delete(roomId);
  }
  dirtySnapshotRooms.delete(roomId);
  saveRoomSnapshotToDb(sharedDb, buildRoomSnapshot(ctx));
}

function scheduleRoomSnapshot(ctx: RoomContext): void {
  const roomId = ctx.state.roomId;
  dirtySnapshotRooms.add(roomId);
  if (roomSnapshotTimers.has(roomId)) return;
  const timer = setTimeout(() => {
    roomSnapshotTimers.delete(roomId);
    const live = rooms.get(roomId);
    if (!live) {
      dirtySnapshotRooms.delete(roomId);
      return;
    }
    dirtySnapshotRooms.delete(roomId);
    saveRoomSnapshotToDb(sharedDb, buildRoomSnapshot(live));
  }, 250);
  timer.unref?.();
  roomSnapshotTimers.set(roomId, timer);
}

function flushAllDirtySnapshots(): void {
  for (const roomId of Array.from(dirtySnapshotRooms)) {
    const live = rooms.get(roomId);
    if (live) {
      flushRoomSnapshotNow(live);
    } else {
      dirtySnapshotRooms.delete(roomId);
    }
  }
}

function scheduleDisconnectedSeatRemoval(
  ctx: RoomContext,
  playerId: string,
): void {
  const roomId = ctx.state.roomId;
  const key = `${roomId}:${playerId}`;
  const existingTimer = disconnectTimers.get(key);
  if (existingTimer) clearTimeout(existingTimer);

  const graceMs = getDisconnectGraceMs(deviceHandoff.hasSeatPin(roomId, playerId));
  if (graceMs === null) {
    // PIN-protected seats are retained permanently until manual leave or room deletion
    return;
  }
  disconnectTimers.set(
    key,
    setTimeout(() => {
      disconnectTimers.delete(key);
      const live = rooms.get(roomId);
      if (!live) return;
      const stillDisconnected = live.state.players.find(
        (p) => p.id === playerId && !p.connected,
      );
      if (stillDisconnected) {
        recordMidHandDeparture(live, playerId);
        rememberDepartedPlayerChips(live, playerId);
        removePlayerFromTable(live.state, playerId);
        live.seatSecrets.delete(playerId);
        live.playerUids.delete(playerId);
        live.consecutiveTimeouts.delete(playerId);
        deviceHandoff.clearSeat(roomId, playerId);
        forgetRead(live.opponentProfiler, playerId);
        live.opponentProfiler.resetPlayer(playerId);
        live.botPsychology.resetBot(playerId);
        syncPauseEligibility(live);
        broadcastRoomState(live);
        broadcastRoomsList();
      }
    }, graceMs),
  );
}

function restoreRoomsFromDatabase(): void {
  const now = Date.now();
  const rows = sharedDb.listRoomSnapshots();
  let restoredCount = 0;
  for (const row of rows) {
    const snapshot = parseRoomSnapshot(row.snapshotJson);
    if (!snapshot) {
      sharedDb.deleteRoomSnapshot(row.roomId);
      continue;
    }
    if (!isRestorableRoomSnapshot(snapshot, now)) {
      sharedDb.deleteRoomSnapshot(snapshot.roomId);
      continue;
    }

    const hasServerKey = Boolean(process.env.DEEPSEEK_API_KEY?.trim());
    const state = prepareRestoredTableState(snapshot.state, now);
    const restoredProfiler = new SessionOpponentProfiler();
    restoredProfiler.importSnapshot(snapshot.opponentProfiler);
    const ctx: RoomContext = {
      tableName: snapshot.tableName,
      createdAt: snapshot.createdAt,
      lastActivityAt: snapshot.lastActivityAt,
      isDefault: snapshot.isDefault || snapshot.roomId === "CLUB01",
      creatorId: snapshot.creatorId,
      creatorSecret: snapshot.creatorSecret,
      creatorUid: snapshot.creatorUid ?? null,
      state,
      chatHistory: snapshot.chatHistory,
      seatSecrets: new Map(Object.entries(snapshot.seatSecrets)),
      pendingSeatSecrets: new Map(),
      playerUids: new Map(Object.entries(snapshot.playerUids)),
      departedChips: new Map(Object.entries(snapshot.departedChips)),
      departedContributors: snapshot.departedContributors,
      consecutiveTimeouts: new Map(Object.entries(snapshot.consecutiveTimeouts)),
      botStats: new Map(Object.entries(snapshot.botStats)),
      botTimer: null,
      allInTimer: null,
      autoNextTimer: null,
      botChatTimer: null,
      botChatEnabled: hasServerKey,
      deepseekApiKey: null,
      lastBotChatAt: 0,
      lastBotChatSpeakerId: null,
      botChatInFlight: false,
      handRecordedForHandNumber: snapshot.handRecordedForHandNumber,
      opponentProfiler: restoredProfiler,
      botPsychology: new SessionBotPsychology(),
      instanceId: ++nextRoomInstanceId,
    };

    rooms.set(snapshot.roomId, ctx);
    deviceHandoff.importRoomPins(snapshot.roomId, snapshot.seatPins);

    // Give every restored human seat a fresh disconnect grace window after server restart
    for (const p of ctx.state.players) {
      if (!p.isBot && !p.connected) {
        scheduleDisconnectedSeatRemoval(ctx, p.id);
      }
    }
    if (ctx.state.allInRunout && !ctx.state.isPaused) {
      scheduleAllInStepIfNeeded(ctx);
    }
    restoredCount += 1;
  }

  if (restoredCount > 0) {
    console.log(
      `[Velvet Hold'em] Restored ${restoredCount} room snapshot(s) from SQLite.`,
    );
  }
}

function getClientIp(req: express.Request): string {
  if (TRUST_PROXY) {
    const xff = req.headers["x-forwarded-for"];
    if (typeof xff === "string" && xff.trim()) {
      return xff.split(",")[0].trim().slice(0, 64);
    }
  }
  return (req.socket?.remoteAddress ?? req.ip ?? "unknown").slice(0, 64);
}

function resolveDistDir(): string {
  // Only treat __dirname as the built dist directory when running from a compiled
  // bundle alongside Vite's built assets/ folder (not the repo root's source index.html).
  if (
    fs.existsSync(path.resolve(__dirname, "index.html")) &&
    fs.existsSync(path.resolve(__dirname, "assets"))
  ) {
    return __dirname;
  }
  return path.resolve(process.cwd(), "dist");
}

function normalizeRoomId(raw?: string): string {
  const cleaned = (raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "");
  return cleaned.slice(0, 12);
}

function cryptoRng(): number {
  return crypto.randomInt(0, 0x100000000) / 0x100000000;
}

function cryptoIntRng(maxExclusive: number): number {
  return maxExclusive <= 1 ? 0 : crypto.randomInt(0, maxExclusive);
}

function canBotsAutoRebuy(state: TableState): boolean {
  if (!state.allowRebuy) return false;
  if (state.blindEscalation && !state.blindEscalation.config.autoRebuyBots) {
    return false;
  }
  return true;
}

function generateRoomId(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return rooms.has(code) ? generateRoomId() : code;
}

function autoRebuyBustedBots(state: TableState): boolean {
  if (!canBotsAutoRebuy(state)) return false;
  let rebought = false;
  for (const p of state.players) {
    if (p.isBot && p.chips < state.bigBlind) {
      if (rebuyPlayerChips(state, p.id)) {
        rebought = true;
      }
    }
  }
  return rebought;
}

function ensureDefaultClubRoom(): RoomContext {
  let ctx = rooms.get("CLUB01");
  if (!ctx) {
    const now = Date.now();
    const hasServerKey = Boolean(process.env.DEEPSEEK_API_KEY?.trim());
    ctx = {
      tableName: "俱乐部大厅桌",
      createdAt: now,
      lastActivityAt: now,
      isDefault: true,
      creatorId: null,
      creatorSecret: null,
      creatorUid: null,
      state: createTableState(
        "CLUB01",
        DEFAULT_SMALL_BLIND,
        DEFAULT_BIG_BLIND,
        STARTING_CHIPS,
      ),
      chatHistory: [],
      seatSecrets: new Map(),
      pendingSeatSecrets: new Map(),
      playerUids: new Map(),
      departedChips: new Map(),
      departedContributors: [],
      consecutiveTimeouts: new Map(),
      botStats: new Map(),
      botTimer: null,
      allInTimer: null,
      autoNextTimer: null,
      botChatTimer: null,
      botChatEnabled: hasServerKey,
      deepseekApiKey: null,
      lastBotChatAt: 0,
      lastBotChatSpeakerId: null,
      botChatInFlight: false,
      handRecordedForHandNumber: 0,
      opponentProfiler: new SessionOpponentProfiler(),
      botPsychology: new SessionBotPsychology(),
      instanceId: ++nextRoomInstanceId,
    };
    rooms.set("CLUB01", ctx);
  }
  return ctx;
}

ensureDefaultClubRoom();

function createCustomRoom(params: {
  roomId?: string;
  tableName?: string;
  smallBlind?: number;
  bigBlind?: number;
  ante?: number;
  anteMode?: AnteMode;
  blindSchedule?: Partial<BlindScheduleConfig> | null;
  squidGame?: Partial<SquidGameConfig> | null;
  bonusGames?: Partial<BonusGamesConfig> | null;
  startingChips?: number;
  turnTimeoutSec?: number;
  allowRebuy?: boolean;
  allowCustomRebuy?: boolean;
  botAutoReveal?: boolean;
  hideBotPersonality?: boolean;
  defaultBotStrategyMode?: BotStrategyMode;
  creatorId?: string | null;
  creatorSecret?: string | null;
  creatorUid?: string | null;
}): { ok: true; ctx: RoomContext } | { ok: false; error: string } {
  const id = normalizeRoomId(params.roomId) || generateRoomId();
  const existing = rooms.get(id);
  if (existing) {
    existing.lastActivityAt = Date.now();
    return { ok: true, ctx: existing };
  }

  if (rooms.size >= MAX_CUSTOM_ROOMS + 1) {
    let oldestEmptyId: string | null = null;
    let oldestTs = Infinity;
    for (const [rid, rctx] of rooms.entries()) {
      if (rctx.isDefault || rid === "CLUB01") continue;
      // Only reclaim completely empty rooms (zero humans and zero bots) when hitting the hard room cap
      if (rctx.state.players.length === 0 && rctx.lastActivityAt < oldestTs) {
        oldestTs = rctx.lastActivityAt;
        oldestEmptyId = rid;
      }
    }
    if (oldestEmptyId) {
      deleteRoomById(oldestEmptyId);
    } else {
      return { ok: false, error: "当前在线牌桌数量已达上限，请稍后再试" };
    }
  }

  const sb = Math.max(
    1,
    Math.min(
      5000,
      Math.floor(Number(params.smallBlind) || DEFAULT_SMALL_BLIND),
    ),
  );
  const rawBb = Math.floor(Number(params.bigBlind) || sb * 2);
  const bb = Math.max(sb + 1, Math.min(10000, rawBb));
  const previewSchedule = sanitizeBlindScheduleConfig(params.blindSchedule, sb, bb);
  const effectiveInitBb = previewSchedule?.levels[0]?.bigBlind ?? bb;
  const startingChips = Math.max(
    effectiveInitBb * 10,
    Math.min(
      200_000,
      Math.floor(Number(params.startingChips) || STARTING_CHIPS),
    ),
  );
  const cleanName =
    (params.tableName ?? "").trim().slice(0, 24) || `牌桌 ${id}`;
  const hasServerKey = Boolean(process.env.DEEPSEEK_API_KEY?.trim());
  const cleanCreatorId = params.creatorId?.trim().slice(0, 48) || null;
  const cleanCreatorSecret = params.creatorSecret?.trim().slice(0, 64) || null;
  const cleanCreatorUid = params.creatorUid?.trim().slice(0, 64) || null;
  const now = Date.now();

  const ctx: RoomContext = {
    tableName: cleanName,
    createdAt: now,
    lastActivityAt: now,
    isDefault: id === "CLUB01",
    creatorId: cleanCreatorId && cleanCreatorSecret ? cleanCreatorId : null,
    creatorSecret:
      cleanCreatorId && cleanCreatorSecret ? cleanCreatorSecret : null,
    creatorUid: cleanCreatorUid,
    state: createTableState(
      id,
      sb,
      bb,
      startingChips,
      typeof params.turnTimeoutSec === "number"
        ? params.turnTimeoutSec
        : undefined,
      params.allowRebuy !== false,
      Boolean(params.botAutoReveal),
      {
        ante: typeof params.ante === "number" ? params.ante : undefined,
        anteMode: params.anteMode,
        blindSchedule: params.blindSchedule,
        squidGame: params.squidGame,
        bonusGames: params.bonusGames,
        allowCustomRebuy: params.allowCustomRebuy,
        hideBotPersonality: Boolean(params.hideBotPersonality),
        defaultBotStrategyMode: isBotStrategyMode(params.defaultBotStrategyMode)
          ? params.defaultBotStrategyMode
          : undefined,
        now,
      },
    ),
    chatHistory: [],
    seatSecrets: new Map(),
    pendingSeatSecrets: new Map(),
    playerUids: new Map(),
    departedChips: new Map(),
    departedContributors: [],
    consecutiveTimeouts: new Map(),
    botStats: new Map(),
    botTimer: null,
    allInTimer: null,
    autoNextTimer: null,
    botChatTimer: null,
    botChatEnabled: hasServerKey,
    deepseekApiKey: null,
    lastBotChatAt: 0,
    lastBotChatSpeakerId: null,
    botChatInFlight: false,
    handRecordedForHandNumber: 0,
    opponentProfiler: new SessionOpponentProfiler(),
    botPsychology: new SessionBotPsychology(),
    instanceId: ++nextRoomInstanceId,
  };
  rooms.set(id, ctx);
  flushRoomSnapshotNow(ctx);
  return { ok: true, ctx };
}

function getOrCreateRoom(roomId: string): RoomContext | null {
  const id = normalizeRoomId(roomId) || "CLUB01";
  const existing = rooms.get(id);
  if (existing) {
    existing.lastActivityAt = Date.now();
    return existing;
  }
  const created = createCustomRoom({ roomId: id });
  return created.ok ? created.ctx : null;
}

function canRequesterDeleteRoom(
  ctx: RoomContext,
  requesterPlayerId: string | null | undefined,
  requesterSeatSecret?: string | null,
  requireSecretCheck = false,
  requesterExtra?: { ownerSecret?: string | null; uid?: string | null },
): { ok: boolean; status?: number; error?: string } {
  const hostUid = ctx.state.hostId
    ? (ctx.playerUids.get(ctx.state.hostId) ?? null)
    : null;
  return authorizeRoomDeletion(
    {
      isDefault: ctx.isDefault,
      roomId: ctx.state.roomId,
      hostId: ctx.state.hostId,
      hostUid,
      hasAnyHumanPlayer: ctx.state.players.some((p) => !p.isBot),
      creatorId: ctx.creatorId,
      creatorSecret: ctx.creatorSecret,
      creatorUid: ctx.creatorUid,
      seatSecrets: ctx.seatSecrets,
    },
    requesterPlayerId,
    requesterSeatSecret,
    requireSecretCheck,
    requesterExtra,
  );
}

function pruneExpiredPendingSeatSecrets(ctx: RoomContext, now = Date.now()): void {
  for (const [playerId, pending] of ctx.pendingSeatSecrets.entries()) {
    if (pending.expiresAt <= now) {
      ctx.pendingSeatSecrets.delete(playerId);
    }
  }
}

function findViewerSeatInRoom(
  ctx: RoomContext,
  viewer: RoomViewerIdentity,
): { playerId: string; name: string; chips: number; seatSecret: string | null } | null {
  const roomId = ctx.state.roomId;
  if (viewer.uid) {
    for (const p of ctx.state.players) {
      if (!p.isBot && ctx.playerUids.get(p.id) === viewer.uid) {
        return {
          playerId: p.id,
          name: p.name,
          chips: p.chips,
          seatSecret: ctx.seatSecrets.get(p.id) ?? null,
        };
      }
    }
  }
  const roomCred = viewer.roomSeats.get(roomId);
  if (roomCred) {
    const p = ctx.state.players.find((pl) => !pl.isBot && pl.id === roomCred.playerId);
    const stored = p ? (ctx.seatSecrets.get(p.id) ?? null) : null;
    if (p && stored && secretsMatch(stored, roomCred.seatSecret)) {
      return { playerId: p.id, name: p.name, chips: p.chips, seatSecret: stored };
    }
  }
  if (viewer.playerId) {
    const p = ctx.state.players.find((pl) => !pl.isBot && pl.id === viewer.playerId);
    const stored = p ? (ctx.seatSecrets.get(p.id) ?? null) : null;
    if (
      p &&
      stored &&
      (secretsMatch(stored, viewer.seatSecret) ||
        secretsMatch(stored, viewer.ownerSecret))
    ) {
      return { playerId: p.id, name: p.name, chips: p.chips, seatSecret: stored };
    }
  }
  return null;
}

function sessionToRoomViewer(session: ClientSession): RoomViewerIdentity {
  return {
    uid: session.verifiedUid,
    playerId: session.playerId ?? session.clientPlayerId,
    ownerSecret: session.ownerSecret,
    seatSecret: null,
    roomSeats: session.roomSeats,
  };
}

function clearRoomTimers(ctx: RoomContext): void {
  cancelBotTurn(ctx);
  if (ctx.allInTimer) {
    clearTimeout(ctx.allInTimer);
    ctx.allInTimer = null;
  }
  if (ctx.autoNextTimer) {
    clearTimeout(ctx.autoNextTimer);
    ctx.autoNextTimer = null;
  }
  if (ctx.botChatTimer) {
    clearTimeout(ctx.botChatTimer);
    ctx.botChatTimer = null;
  }
}

function syncPauseEligibility(ctx: RoomContext, reason?: string): void {
  if (!ctx.state.isPaused) return;
  if (canPauseSoloBotTable(ctx.state)) return;
  const res = setTablePaused(ctx.state, false, Date.now(), { force: true });
  if (res.changed && reason) {
    ctx.state.actionLog.unshift(reason);
    if (ctx.state.actionLog.length > 24) {
      ctx.state.actionLog.length = 24;
    }
  }
}

function deleteRoomById(roomId: string): { ok: boolean; error?: string } {
  const id = normalizeRoomId(roomId);
  const ctx = rooms.get(id);
  if (!ctx) {
    return { ok: false, error: "牌桌不存在或已被删除" };
  }

  clearRoomTimers(ctx);
  ctx.deepseekApiKey = null;
  ctx.botPsychology.clearAll();

  for (const [key, timer] of disconnectTimers.entries()) {
    if (key.startsWith(`${id}:`)) {
      clearTimeout(timer);
      disconnectTimers.delete(key);
    }
  }

  for (const session of sessions.values()) {
    session.roomSeats.delete(id);
    if (session.roomId === id) {
      session.roomId = null;
      session.playerId = null;
      session.handHistorySync = null;
      sendJson(session.ws, {
        type: "room_deleted",
        roomId: id,
        reason: `牌桌「${ctx.tableName}」已被删除`,
      });
    }
  }

  const pendingSnapTimer = roomSnapshotTimers.get(id);
  if (pendingSnapTimer) {
    clearTimeout(pendingSnapTimer);
    roomSnapshotTimers.delete(id);
  }
  dirtySnapshotRooms.delete(id);
  rooms.delete(id);
  deviceHandoff.clearRoom(id);
  sharedDb.deleteRoomSnapshot(id);
  broadcastRoomsList();
  return { ok: true };
}

function sendJson(ws: WebSocket, payload: ServerWsMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function toRoomSummary(
  ctx: RoomContext,
  viewer?: RoomViewerIdentity | null,
): RoomSummary {
  const humanCount = ctx.state.players.filter((p) => !p.isBot).length;
  const summary: RoomSummary = {
    roomId: ctx.state.roomId,
    tableName: ctx.tableName,
    playerCount: ctx.state.players.length,
    humanCount,
    phase: ctx.state.phase,
    smallBlind: ctx.state.smallBlind,
    bigBlind: ctx.state.bigBlind,
    ante: ctx.state.ante ?? 0,
    anteMode: ctx.state.anteMode ?? "none",
    blindEscalationMode: ctx.state.blindEscalation?.config.mode ?? "off",
    squidGameEnabled: Boolean(
      ctx.state.squidGame?.config.enabled || ctx.state.squidGame?.roundActive,
    ),
    squidGameMode: ctx.state.squidGame?.config.mode,
    squidGameExtraK: ctx.state.squidGame?.config.extraSquidsK,
    bonusGamesEnabled: Boolean(
      ctx.state.bonusGames?.config.enable27 ||
        ctx.state.bonusGames?.config.enable68,
    ),
    bounty27Enabled: Boolean(ctx.state.bonusGames?.config.enable27),
    bounty68Enabled: Boolean(ctx.state.bonusGames?.config.enable68),
    startingChips: ctx.state.startingChips,
    turnTimeoutSec: ctx.state.turnTimeoutSec,
    allowRebuy: ctx.state.allowRebuy,
    allowCustomRebuy: ctx.state.allowRebuy && ctx.state.allowCustomRebuy !== false,
    botAutoReveal: Boolean(ctx.state.botAutoReveal),
    hideBotPersonality: Boolean(ctx.state.hideBotPersonality),
    createdAt: ctx.createdAt,
  };
  if (viewer) {
    const viewerSeat = findViewerSeatInRoom(ctx, viewer);
    const roomCred = viewer.roomSeats.get(ctx.state.roomId);
    const reqId =
      viewerSeat?.playerId ??
      (humanCount > 0 ? (roomCred?.playerId ?? viewer.playerId) : viewer.playerId) ??
      roomCred?.playerId ??
      null;
    const reqSeatSecret =
      viewerSeat?.seatSecret ?? roomCred?.seatSecret ?? viewer.seatSecret ?? null;
    summary.canDelete = canRequesterDeleteRoom(
      ctx,
      reqId,
      reqSeatSecret,
      true,
      { ownerSecret: viewer.ownerSecret, uid: viewer.uid },
    ).ok;
    if (viewerSeat) {
      summary.hasMySeat = true;
      summary.mySeatName = viewerSeat.name;
      summary.mySeatChips = viewerSeat.chips;
    } else {
      summary.hasMySeat = false;
    }
  }
  return summary;
}

function pickRandomBotPersonality(): BotPersonalityName {
  return BOT_PERSONALITY_PROFILES[
    crypto.randomInt(0, BOT_PERSONALITY_PROFILES.length)
  ].name;
}

function addSingleBotToRoom(
  ctx: RoomContext,
  options?: {
    personality?: BotPersonalityName | "random";
    strategyMode?: BotStrategyMode;
    customName?: string;
  },
): { ok: boolean; error?: string } {
  const usedNames = new Set(ctx.state.players.map((p) => p.name));
  const usedPersonalities = new Set(
    ctx.state.players
      .filter((p) => p.isBot && p.botPersonality)
      .map((p) => p.botPersonality!),
  );

  let resolvedPersonality: BotPersonalityName;
  if (options?.personality === "random") {
    resolvedPersonality = pickRandomBotPersonality();
  } else if (options?.personality && isBotPersonalityName(options.personality)) {
    resolvedPersonality = options.personality;
  } else {
    // Default smart lineup: pick an unused personality from MIXED_TABLE_LINEUP or random
    resolvedPersonality =
      MIXED_TABLE_LINEUP.find((p) => !usedPersonalities.has(p)) ??
      pickRandomBotPersonality();
  }

  const cleanCustomName = (options?.customName ?? "").trim().slice(0, 18);
  const matchingPresetName = BOT_NAMES.find(
    (n) => !usedNames.has(n) && NAMED_BOT_PERSONALITIES[n] === resolvedPersonality,
  );
  const nextName =
    (cleanCustomName && !usedNames.has(cleanCustomName) ? cleanCustomName : null) ??
    matchingPresetName ??
    BOT_NAMES.find((n) => !usedNames.has(n)) ??
    (ctx.state.hideBotPersonality
      ? `陪练 #${ctx.state.players.length + 1}`
      : `陪练 ${getBotPersonalityProfile(resolvedPersonality).shortLabel} #${ctx.state.players.length + 1}`);
  const botId = `bot_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const botAvatarPool = ["spade", "owl", "fox", "lion", "crown", "phoenix"];
  const fallbackAvatar =
    botAvatarPool[ctx.state.players.length % botAvatarPool.length];
  const botPreset = getBotClubPreset(nextName);
  const lbBotProfile = leaderboard.getPlayerProfile(nextName);
  const botInit = botPreset ? buildBotInitialStats(botPreset) : null;
  const botAchievements = sanitizeAchievementIds([
    ...(lbBotProfile.achievements ?? []),
    ...(botInit?.achievements ?? []),
  ]);
  const botDates: AchievementDatesMap = {
    ...(botInit?.achievementDates ?? {}),
    ...(lbBotProfile.achievementDates ?? {}),
  };
  const botAvatar =
    (lbBotProfile.avatar &&
    sanitizeAvatar(lbBotProfile.avatar) !== "default"
      ? sanitizeAvatar(lbBotProfile.avatar)
      : botPreset?.avatar) ?? fallbackAvatar;
  const botLevel = computePlayerLevel({
    achievements: botAchievements,
    handsPlayed: Math.max(
      lbBotProfile.handsPlayed,
      botPreset?.handsPlayed ?? 0,
    ),
    handsWon: Math.max(lbBotProfile.handsWon, botPreset?.handsWon ?? 0),
    points:
      lbBotProfile.handsPlayed > 0
        ? lbBotProfile.points
        : (botPreset?.points ?? 1000),
    explicitLevel: Math.max(lbBotProfile.level, botInit?.level ?? 1),
  }).level;
  const botWinStreak = Math.max(
    lbBotProfile.currentWinStreak,
    botPreset?.currentWinStreak ?? 0,
  );
  if (botInit) {
    ctx.botStats.set(botId, {
      stats: botInit.stats,
      achievements: botAchievements,
      achievementDates: botDates,
    });
  }
  const resolvedStrategyMode = isBotStrategyMode(options?.strategyMode)
    ? options.strategyMode
    : (ctx.state.defaultBotStrategyMode ?? "balanced");
  return addPlayerToTable(ctx.state, {
    id: botId,
    name: nextName,
    avatar: botAvatar,
    achievements: botAchievements,
    achievementDates: botDates,
    winStreak: botWinStreak,
    level: botLevel,
    isBot: true,
    botPersonality: resolvedPersonality,
    botStrategyMode: resolvedStrategyMode,
  });
}

function getRoomSummaries(viewer?: RoomViewerIdentity | null): RoomSummary[] {
  const list: RoomSummary[] = [];
  for (const ctx of rooms.values()) {
    list.push(toRoomSummary(ctx, viewer));
  }
  return list.sort((a, b) => {
    if (a.roomId === "CLUB01") return -1;
    if (b.roomId === "CLUB01") return 1;
    return b.createdAt - a.createdAt;
  });
}

function broadcastRoomsList(): void {
  for (const session of sessions.values()) {
    sendJson(session.ws, {
      type: "rooms_update",
      rooms: getRoomSummaries(sessionToRoomViewer(session)),
    });
  }
}

function broadcastLeaderboard(): void {
  const entries = leaderboard.getRankedList(30);
  for (const session of sessions.values()) {
    sendJson(session.ws, { type: "leaderboard_update", entries });
  }
}

function broadcastRoomChat(ctx: RoomContext, message: ChatMessage): void {
  for (const session of sessions.values()) {
    if (session.roomId === ctx.state.roomId && session.playerId) {
      sendJson(session.ws, { type: "chat_message", message });
    }
  }
}

function getEffectiveDeepSeekKey(ctx: RoomContext): string | null {
  const roomKey = ctx.deepseekApiKey?.trim();
  if (roomKey) return roomKey;
  const envKey = process.env.DEEPSEEK_API_KEY?.trim();
  return envKey || null;
}

function getBotChatStatus(ctx: RoomContext): BotChatStatus {
  const hasRoomKey = Boolean(ctx.deepseekApiKey?.trim());
  const hasServerKey = Boolean(process.env.DEEPSEEK_API_KEY?.trim());
  const source: BotChatStatus["source"] = hasRoomKey
    ? "room"
    : hasServerKey
      ? "server"
      : "none";
  const configured = source !== "none";
  return {
    enabled: ctx.botChatEnabled && configured,
    configured,
    source,
  };
}

function broadcastBotChatStatus(ctx: RoomContext): void {
  const status = getBotChatStatus(ctx);
  for (const session of sessions.values()) {
    if (session.roomId === ctx.state.roomId && session.playerId) {
      sendJson(session.ws, {
        type: "bot_chat_status",
        roomId: ctx.state.roomId,
        status,
      });
    }
  }
}

function scheduleBotChatReaction(
  ctx: RoomContext,
  trigger: BotChatTrigger,
): void {
  if (ctx.state.isPaused) return;
  if (!ctx.botChatEnabled) return;
  const apiKey = getEffectiveDeepSeekKey(ctx);
  if (!apiKey) return;
  if (ctx.botChatInFlight) return;
  if (!ctx.state.players.some((p) => p.isBot)) return;

  const now = Date.now();
  const minCooldownMs = trigger.kind === "nudge" ? 2800 : 4500;
  if (now - ctx.lastBotChatAt < minCooldownMs) return;

  const bot = selectRespondingBot(
    ctx.state.players,
    trigger,
    ctx.lastBotChatSpeakerId,
    cryptoRng,
  );
  if (!bot) return;

  if (ctx.botChatTimer) {
    clearTimeout(ctx.botChatTimer);
    ctx.botChatTimer = null;
  }

  const delayMs =
    trigger.kind === "nudge"
      ? 750 + crypto.randomInt(0, 750)
      : trigger.kind === "showdown"
        ? 1100 + crypto.randomInt(0, 900)
        : 900 + crypto.randomInt(0, 1100);

  ctx.botChatTimer = setTimeout(() => {
    ctx.botChatTimer = null;
    if (ctx.state.isPaused) return;
    const activeKey = getEffectiveDeepSeekKey(ctx);
    if (!ctx.botChatEnabled || !activeKey || ctx.botChatInFlight) return;
    if (!rooms.has(ctx.state.roomId)) return;
    const stillSeated = ctx.state.players.find(
      (p) => p.id === bot.id && p.isBot,
    );
    if (!stillSeated) return;

    ctx.botChatInFlight = true;
    const messages = buildBotChatMessages({
      bot: stillSeated,
      table: ctx.state,
      recentChat: ctx.chatHistory,
      recentEvents: ctx.botPsychology.getRecentEvents(),
      trigger,
    });

    void requestDeepSeekReply({
      apiKey: activeKey,
      messages,
      botName: stillSeated.name,
      timeoutMs: 9000,
    })
      .then((reply) => {
        if (!rooms.has(ctx.state.roomId) || ctx.state.isPaused) return;
        const sentAt = Date.now();
        ctx.lastBotChatAt = sentAt;
        ctx.lastBotChatSpeakerId = stillSeated.id;
        const chatMsg: ChatMessage = {
          id: `chat_${sentAt.toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
          roomId: ctx.state.roomId,
          playerId: stillSeated.id,
          playerName: stillSeated.name,
          text: reply,
          createdAt: sentAt,
          isBot: true,
        };
        ctx.chatHistory = appendChatHistory(
          ctx.chatHistory,
          chatMsg,
          MAX_CHAT_HISTORY,
        );
        broadcastRoomChat(ctx, chatMsg);
      })
      .catch(() => {
        // Silent graceful degradation if DeepSeek fails or times out
      })
      .finally(() => {
        ctx.botChatInFlight = false;
      });
  }, delayMs);
}

function broadcastRoomNudge(ctx: RoomContext, nudge: PlayerNudgeEvent): void {
  for (const session of sessions.values()) {
    if (session.roomId === ctx.state.roomId && session.playerId) {
      sendJson(session.ws, { type: "player_nudged", nudge });
    }
  }
}

function buildHandArchiveMeta(ctx: RoomContext): {
  playerUids: Record<string, string>;
  context: {
    squidEnabled: boolean;
    bounty27Enabled: boolean;
    bounty68Enabled: boolean;
  };
} {
  return {
    playerUids: Object.fromEntries(ctx.playerUids.entries()),
    context: {
      squidEnabled: Boolean(
        ctx.state.squidGame?.config.enabled || ctx.state.squidGame?.roundActive,
      ),
      bounty27Enabled: Boolean(ctx.state.bonusGames?.config.enable27),
      bounty68Enabled: Boolean(ctx.state.bonusGames?.config.enable68),
    },
  };
}

function recordShowdownIfNeeded(ctx: RoomContext): void {
  const { state } = ctx;
  if (state.phase !== "showdown") return;
  if (ctx.handRecordedForHandNumber === state.handNumber) return;
  ctx.handRecordedForHandNumber = state.handNumber;
  runtimeMetrics.handsCompleted += 1;

  const winnerMap = new Map(state.winners.map((w) => [w.playerId, w]));
  const nonFoldedCount = state.players.filter(
    (p) => p.inHand && !p.folded,
  ).length;
  const wonByFoldOnly = nonFoldedCount <= 1;
  const isPracticeWithBots = state.players.some((p) => p.isBot && p.inHand);
  const newlyUnlockedToNotify: Array<{
    playerId: string;
    ids: AchievementId[];
  }> = [];

  // Update strictly session-scoped opponent profiler & bot psychology with showdown reveals & hand completion
  ctx.opponentProfiler.observeHandEnd(state);
  ctx.botPsychology.observeHandEnd(state);
  if (isPracticeWithBots) {
    for (const p of state.players) {
      if (!p.isBot && p.inHand) scheduleProfile(ctx.opponentProfiler, p.id);
    }
  }

  const matchedHandRecord = resolveCompletedHandRecord(
    state.handHistory,
    state.handNumber,
  );
  const rawBehaviorDeltas = matchedHandRecord
    ? extractHandBehaviorDeltas(matchedHandRecord)
    : {};

  const archiveMeta = buildHandArchiveMeta(ctx);

  leaderboard.runBatch(() => {
    persistCompletedHandRecord(
      sharedDb,
      state.roomId,
      state.handHistory,
      state.handNumber,
      MAX_STORED_HANDS_PER_ROOM,
      archiveMeta,
    );

    const handDeparted = ctx.departedContributors.filter(
      (d) => d.handNumber === state.handNumber && d.totalContributed > 0,
    );
    ctx.departedContributors = [];
    for (const dep of handDeparted) {
      const depOutcome = leaderboard.recordHandOutcome({
        playerName: dep.playerName,
        uid: dep.uid,
        isPracticeWithBots,
        netChips: -dep.totalContributed,
        won: false,
        potWon: 0,
        wasAllIn: false,
        wonByFold: false,
        currentChips: 0,
        startingChips: state.startingChips,
        bigBlind: state.bigBlind,
      });
      if (dep.uid) {
        authStore.recordAuthoritativeHandOutcome(dep.uid, {
          netChips: -dep.totalContributed,
          normalizedPointsDelta: depOutcome.pointsDelta,
          won: false,
          potWon: 0,
          wasAllIn: false,
          wonByFold: false,
          currentChips: 0,
          startingChips: state.startingChips,
          bigBlind: state.bigBlind,
        });
      }
    }

    for (const p of state.players) {
      if (!p.inHand) continue;
      const winInfo = winnerMap.get(p.id);
      const won = Boolean(winInfo);
      const potWon = winInfo?.amount ?? 0;
      const totalInvested = p.totalContributed + (p.anteContributed ?? 0);
      const netChips = won ? winInfo!.netChange : -totalInvested;

      let handName: string | undefined;
      let handScore: number | undefined;
      let handCategory: HandCategory | undefined;
      if (
        !p.folded &&
        p.holeCards.length === 2 &&
        state.communityCards.length === 5
      ) {
        const ev = evaluateBestHand([...p.holeCards, ...state.communityCards]);
        handName = ev.categoryName;
        handScore = ev.score;
        handCategory = ev.category;
      }

      const reachedShowdown =
        !p.folded && !wonByFoldOnly && state.communityCards.length === 5;
      const wasSplitPot = state.winners.length > 1;
      const isBigBlind = p.seatIndex === state.bigBlindSeatIndex;
      const settledThisHand =
        state.squidGame?.lastSettlement?.settledAtHandNumber === state.handNumber
          ? state.squidGame.lastSettlement
          : null;
      const squidDelta = settledThisHand
        ? (settledThisHand.players.find((sp) => sp.playerId === p.id)?.actualNet ?? 0)
        : 0;
      const startingHandChips = Math.max(
        0,
        p.chips - squidDelta + p.totalContributed + (p.anteContributed ?? 0) - potWon,
      );

      if (p.isBot) {
        const prevBot = ctx.botStats.get(p.id);
        const botRes = applyHandToAchievementStats(
          prevBot?.stats,
          prevBot?.achievements,
          {
            won,
            potWon,
            netChips,
            wasAllIn: p.allIn,
            wonByFold: won && wonByFoldOnly,
            handCategory: handCategory ?? null,
            currentChips: p.chips,
            startingChips: state.startingChips,
            bigBlind: state.bigBlind,
            holeCards: p.holeCards,
            communityCardsCount: state.communityCards.length,
            wasSplitPot,
            isBigBlind,
            startingHandChips,
            reachedShowdown,
          },
        );
        const botDates = mergeAchievementDates(
          prevBot?.achievementDates,
          botRes.unlocked,
          botRes.newlyUnlocked,
        );
        ctx.botStats.set(p.id, {
          stats: botRes.nextStats,
          achievements: botRes.unlocked,
          achievementDates: botDates,
        });
        p.achievements = botRes.unlocked;
        p.achievementDates = botDates;
        p.winStreak = botRes.nextStats.currentWinStreak;
        p.level = computePlayerLevel({
          achievements: botRes.unlocked,
          handsPlayed: botRes.nextStats.handsPlayed,
          handsWon: botRes.nextStats.handsWon,
          points:
            1000 + botRes.nextStats.netChips + botRes.nextStats.handsWon * 20,
          explicitLevel: p.level,
        }).level;
        continue;
      }

      const verifiedUid = ctx.playerUids.get(p.id) ?? null;

      // Link per-hand evidence review verdicts & session profiler table-image reads into cumulative behaviorStats
      let behaviorDelta: Partial<PlayerBehaviorStats> | undefined =
        rawBehaviorDeltas[p.id] ? { ...rawBehaviorDeltas[p.id] } : undefined;
      if (matchedHandRecord && behaviorDelta) {
        const handReview = generateHandReview({
          record: matchedHandRecord,
          heroId: p.id,
          startingChips: state.startingChips,
          profiler: ctx.opponentProfiler,
        });
        let optimalCount = 0;
        let acceptableCount = 0;
        let inaccuracyCount = 0;
        let mistakeCount = 0;
        if (handReview) {
          for (const st of handReview.streets) {
            for (const dec of st.heroDecisions) {
              if (dec.verdict === "optimal") optimalCount += 1;
              else if (dec.verdict === "acceptable") acceptableCount += 1;
              else if (dec.verdict === "inaccuracy") inaccuracyCount += 1;
              else if (dec.verdict === "mistake") mistakeCount += 1;
            }
          }
          sharedDb.saveCachedHandReview(
            state.roomId,
            matchedHandRecord.handNumber,
            p.id,
            verifiedUid,
            matchedHandRecord.timestamp,
            handReview,
            MAX_STORED_HANDS_PER_ROOM,
          );
        }
        const sessionRead = ctx.opponentProfiler.getOpponentRead(p.id);
        const detectedPattern: SessionPatternTag =
          sessionRead.archetype !== "unknown"
            ? sessionRead.archetype
            : "balanced";
        const patternCounts = createEmptyPatternCounts();
        if (
          sessionRead.handsObserved >= 2 &&
          sessionRead.archetype !== "unknown"
        ) {
          patternCounts[detectedPattern] = 1;
        }
        const netBB =
          state.bigBlind > 0
            ? Number((netChips / state.bigBlind).toFixed(2))
            : 0;
        const totalNetChipsForArchive = netChips + squidDelta;
        const totalNetBBForArchive =
          state.bigBlind > 0
            ? Number((totalNetChipsForArchive / state.bigBlind).toFixed(2))
            : 0;
        if (verifiedUid) {
          sharedDb.recordAccountHandHistory(
            {
              uid: verifiedUid,
              roomId: state.roomId,
              handNumber: matchedHandRecord.handNumber,
              timestamp: matchedHandRecord.timestamp,
              bigBlind: state.bigBlind,
              smallBlind: state.smallBlind,
              vpip: Boolean(behaviorDelta.vpipHands),
              pfr: Boolean(behaviorDelta.pfrHands),
              limp: Boolean(behaviorDelta.limpHands),
              threeBetOpp: (behaviorDelta.threeBetOpps ?? 0) > 0,
              threeBet: (behaviorDelta.threeBetCount ?? 0) > 0,
              cbetOpp: (behaviorDelta.cbetOpps ?? 0) > 0,
              cbet: (behaviorDelta.cbetCount ?? 0) > 0,
              foldToBetOpp: (behaviorDelta.foldToBetOpps ?? 0) > 0,
              foldToBet: (behaviorDelta.foldToBetCount ?? 0) > 0,
              sawFlop: Boolean(behaviorDelta.sawFlopHands),
              wtsd: Boolean(behaviorDelta.wtsdHands),
              wonAtShowdown: Boolean(behaviorDelta.wonAtShowdownHands),
              won,
              allIn: p.allIn,
              allInWon: p.allIn && won,
              postflopBetsRaises: behaviorDelta.postflopBetsRaises ?? 0,
              postflopCalls: behaviorDelta.postflopCalls ?? 0,
              earlyPos: Boolean(behaviorDelta.earlyPosHands),
              latePos: Boolean(behaviorDelta.latePosHands),
              netChips: totalNetChipsForArchive,
              netBB: totalNetBBForArchive,
              optimalDecisions: optimalCount,
              acceptableDecisions: acceptableCount,
              inaccuracies: inaccuracyCount,
              mistakes: mistakeCount,
              detectedPattern,
              squidEnabled: archiveMeta.context.squidEnabled,
              bounty27Enabled: archiveMeta.context.bounty27Enabled,
              bounty68Enabled: archiveMeta.context.bounty68Enabled,
            },
            MAX_STORED_ACCOUNT_HANDS,
          );
        }
        behaviorDelta = {
          ...behaviorDelta,
          reviewOptimalDecisions: optimalCount,
          reviewAcceptableDecisions: acceptableCount,
          reviewInaccuracies: inaccuracyCount,
          reviewMistakes: mistakeCount,
          patternExposureCounts: patternCounts,
          recentSnapshots: [
            {
              handNumber: matchedHandRecord.handNumber,
              timestamp: matchedHandRecord.timestamp,
              netBB,
              detectedPattern,
              optimalCount,
              mistakeCount,
            },
          ],
        };
      }

      const outcome = leaderboard.recordHandOutcome({
        playerName: p.name,
        avatar: p.avatar,
        uid: verifiedUid,
        isPracticeWithBots,
        netChips: netChips + squidDelta,
        won,
        potWon,
        wasAllIn: p.allIn,
        wonByFold: won && wonByFoldOnly,
        handName,
        handScore,
        handCategory,
        currentChips: p.chips,
        startingChips: state.startingChips,
        bigBlind: state.bigBlind,
        holeCards: p.holeCards,
        communityCardsCount: state.communityCards.length,
        wasSplitPot,
        isBigBlind,
        startingHandChips,
        reachedShowdown,
        behaviorDelta,
      });

      let authoritativeAch = outcome.entry.achievements ?? [];
      let authoritativeDates = outcome.entry.achievementDates ?? {};
      let authoritativeStreak = outcome.entry.currentWinStreak ?? 0;
      let newlyUnlocked = outcome.newlyUnlocked;

      if (verifiedUid) {
        const authRes = authStore.recordAuthoritativeHandOutcome(verifiedUid, {
          netChips: netChips + squidDelta,
          normalizedPointsDelta: outcome.pointsDelta,
          won,
          potWon,
          wasAllIn: p.allIn,
          wonByFold: won && wonByFoldOnly,
          handName,
          handScore,
          handCategory,
          currentChips: p.chips,
          startingChips: state.startingChips,
          bigBlind: state.bigBlind,
          holeCards: p.holeCards,
          communityCardsCount: state.communityCards.length,
          wasSplitPot,
          isBigBlind,
          startingHandChips,
          reachedShowdown,
          behaviorDelta,
        });
        if (authRes) {
          authoritativeAch = authRes.profile.achievements;
          authoritativeDates = authRes.profile.achievementDates;
          authoritativeStreak = authRes.profile.currentWinStreak;
          newlyUnlocked = sanitizeAchievementIds([
            ...newlyUnlocked,
            ...authRes.newlyUnlocked,
          ]);
        }
      }

      const mergedPlayerAch = sanitizeAchievementIds([
        ...(p.achievements ?? []),
        ...authoritativeAch,
      ]);
      const mergedPlayerDates = mergeAchievementDates(
        { ...(p.achievementDates ?? {}), ...authoritativeDates },
        mergedPlayerAch,
        newlyUnlocked,
      );
      p.achievements = mergedPlayerAch;
      p.achievementDates = mergedPlayerDates;
      p.winStreak = authoritativeStreak;
      p.level = computePlayerLevel({
        achievements: mergedPlayerAch,
        handsPlayed: outcome.entry.handsPlayed,
        handsWon: outcome.entry.handsWon,
        points: outcome.entry.points,
        explicitLevel: outcome.entry.level,
      }).level;

      if (newlyUnlocked.length > 0) {
        newlyUnlockedToNotify.push({ playerId: p.id, ids: newlyUnlocked });
      }
    }
  });

  for (const item of newlyUnlockedToNotify) {
    for (const session of sessions.values()) {
      if (
        session.roomId === state.roomId &&
        session.playerId === item.playerId
      ) {
        sendJson(session.ws, {
          type: "achievement_unlocked",
          achievementIds: item.ids,
        });
      }
    }
  }

  broadcastLeaderboard();

  if (ctx.botChatEnabled && state.players.some((p) => p.isBot)) {
    const isBigPot = state.pot >= state.bigBlind * 8;
    const chance = isBigPot ? 0.78 : 0.45;
    if (cryptoRng() < chance) {
      scheduleBotChatReaction(ctx, {
        kind: "showdown",
        winnerNames: state.winners.map((w) => w.playerName),
        pot: state.pot,
      });
    }
  }
}

function buildPlayerTableView(
  ctx: RoomContext,
  playerId: string,
  options?: { includeHandHistory?: boolean },
): ClientTableView {
  const view = sanitizeTableForPlayer(ctx.state, playerId, options);
  view.myHasSeatPin = deviceHandoff.hasSeatPin(ctx.state.roomId, playerId);
  return view;
}

function broadcastRoomState(ctx: RoomContext): void {
  ctx.lastActivityAt = Date.now();
  recordShowdownIfNeeded(ctx);

  const { state } = ctx;
  if (state.phase === "showdown" && !state.isPaused) {
    const hasFundedHuman = state.players.some(
      (p) => !p.isBot && p.connected && p.chips > 0,
    );
    const botsCanRebuy = canBotsAutoRebuy(state);
    const canScheduleAutoNext =
      state.autoNextHandEnabled &&
      hasFundedHuman &&
      state.players.filter((p) => p.chips > 0 || (botsCanRebuy && p.isBot)).length >= 2;
    if (!canScheduleAutoNext) {
      state.nextHandAt = null;
    } else if (!state.nextHandAt) {
      state.nextHandAt = Date.now() + AUTO_NEXT_HAND_DELAY_MS;
    }
  }
  scheduleRoomSnapshot(ctx);

  for (const session of sessions.values()) {
    const playerId = session.playerId;
    if (
      session.roomId !== ctx.state.roomId ||
      !playerId ||
      session.ws.readyState !== WebSocket.OPEN
    ) {
      continue;
    }

    if (!session.supportsHandHistorySync) {
      sendJson(session.ws, {
        type: "table_state",
        state: buildPlayerTableView(ctx, playerId),
      });
      continue;
    }

    const plan = planHandHistorySync(
      session.handHistorySync,
      ctx.instanceId,
      playerId,
      ctx.state.handHistory,
      MAX_HAND_HISTORY,
    );

    if (plan.kind === "full") {
      sendJson(session.ws, {
        type: "table_state",
        state: buildPlayerTableView(ctx, playerId),
      });
    } else if (plan.kind === "patch") {
      sendJson(session.ws, {
        type: "table_state",
        state: buildPlayerTableView(ctx, playerId, {
          includeHandHistory: false,
        }),
        handHistorySync: {
          mode: "patch",
          records: plan.changedRecords.map((rec) =>
            sanitizeHandReplayRecord(rec, playerId),
          ),
          maxRecords: plan.maxRecords,
        },
      });
    } else {
      sendJson(session.ws, {
        type: "table_state",
        state: buildPlayerTableView(ctx, playerId, {
          includeHandHistory: false,
        }),
        handHistorySync: { mode: "unchanged" },
      });
    }
    session.handHistorySync = plan.nextCursor;
  }

  if (state.isPaused) {
    clearRoomTimers(ctx);
    return;
  }

  scheduleAllInStepIfNeeded(ctx);
  scheduleAutoNextHandIfNeeded(ctx);
  scheduleBotTurnIfNeeded(ctx);
}

function scheduleAllInStepIfNeeded(ctx: RoomContext): void {
  if (ctx.allInTimer) {
    clearTimeout(ctx.allInTimer);
    ctx.allInTimer = null;
  }
  const { state } = ctx;
  if (
    state.isPaused ||
    !state.allInRunout ||
    state.phase === "waiting" ||
    state.phase === "showdown"
  ) {
    return;
  }

  ctx.allInTimer = setTimeout(() => {
    ctx.allInTimer = null;
    if (
      state.isPaused ||
      !state.allInRunout ||
      state.phase === "showdown" ||
      state.phase === "waiting"
    )
      return;
    const step = advanceAllInRunoutStep(state);
    if (step.ok) {
      broadcastRoomState(ctx);
    }
  }, 1150);
}

function scheduleAutoNextHandIfNeeded(ctx: RoomContext): void {
  if (ctx.autoNextTimer) {
    clearTimeout(ctx.autoNextTimer);
    ctx.autoNextTimer = null;
  }
  const { state } = ctx;
  if (
    state.isPaused ||
    state.phase !== "showdown" ||
    !state.autoNextHandEnabled
  ) {
    return;
  }
  const hasHuman = state.players.some(
    (p) => !p.isBot && p.connected && p.chips > 0,
  );
  if (!hasHuman) return;

  const botsCanRebuy = canBotsAutoRebuy(state);
  const potentialNextHandPlayers = state.players.filter(
    (p) => p.chips > 0 || (botsCanRebuy && p.isBot),
  ).length;
  if (potentialNextHandPlayers < 2) {
    return;
  }

  if (!state.nextHandAt) {
    state.nextHandAt = Date.now() + AUTO_NEXT_HAND_DELAY_MS;
  }

  const delay = Math.max(400, state.nextHandAt - Date.now());
  ctx.autoNextTimer = setTimeout(() => {
    ctx.autoNextTimer = null;
    if (
      state.isPaused ||
      state.phase !== "showdown" ||
      !state.autoNextHandEnabled
    )
      return;
    autoRebuyBustedBots(state);
    if (!canStartHand(state)) return;
    ctx.departedContributors = [];
    const started = startNewHand(state, cryptoRng, Date.now(), {
      stepAllIn: true,
      intRng: cryptoIntRng,
    });
    if (started.ok) {
      broadcastRoomState(ctx);
      broadcastRoomsList();
    }
  }, delay);
}

function cancelBotTurn(ctx: RoomContext) {
  if (ctx.botTimer) clearTimeout(ctx.botTimer);
  ctx.botTimer = null;
  ctx.botJob?.abort.abort();
  ctx.botJob = undefined;
}

function scheduleBotTurnIfNeeded(ctx: RoomContext): void {
  const { state } = ctx;
  const actor = state.players.find(p => p.id === state.currentTurnPlayerId && p.isBot);
  if (!actor || state.isPaused || state.allInRunout || state.phase === "waiting" ||
      state.phase === "showdown" || !state.players.some(p => !p.isBot && p.connected)) {
    cancelBotTurn(ctx);
    return;
  }
  const id = actor.id;
  const key = [state.handNumber, state.phase, id, state.currentHandActions.length, state.pot,
    state.currentBet, ...state.players.map(p => p.folded ? '-' : p.id)].join('|');
  if (ctx.botJob?.key === key) return; // A broadcast cannot restart the clock.
  cancelBotTurn(ctx);
  const job = ctx.botJob = { key, abort: new AbortController() };
  const started = performance.now();
  const budget = Math.max(0, Math.min(4450, (state.turnDeadline ?? Infinity) - Date.now() - 200));
  let best = emergencyAction(state, id);
  let hasLocal = false;
  const commit = () => {
    if (ctx.botJob !== job || state.isPaused || state.currentTurnPlayerId !== id) return;
    cancelBotTurn(ctx);
    const elapsed = performance.now() - started;
    runtimeMetrics.botDecisionsCount++;
    runtimeMetrics.botDecisionTotalMs += elapsed;
    runtimeMetrics.botMaxDecisionMs = Math.max(runtimeMetrics.botMaxDecisionMs, elapsed);
    if (elapsed > 5000) runtimeMetrics.botOverBudget++;
    if (!hasLocal || !legalAction(state, id, best)) {
      runtimeMetrics.botEmergency++;
      best = emergencyAction(state, id);
    }
    ctx.opponentProfiler.observeAction(state, id, best);
    const result = applyPlayerAction(state, id, best, Date.now(), { stepAllIn: true });
    if (result.ok) broadcastRoomState(ctx);
  };
  // The timer includes the animation delay, queue, network and any re-solve.
  ctx.botTimer = setTimeout(commit, budget);
  void chooseBotActionWithAiEnhancement({
    state, botId: id, rng: cryptoRng, profiler: ctx.opponentProfiler,
    psychology: ctx.botPsychology,
    worker: state.phase !== 'preflop',
    deadline: started + budget - 70, signal: job.abort.signal,
    onLocal: action => { best = action; hasLocal = true; },
  }).then(result => {
    if (ctx.botJob !== job) return;
    if (!result.emergency) {
      best = result.action;
      hasLocal = true;
    }
    if (result.adviceStatus) runtimeMetrics.botAi[result.adviceStatus]++;
    if (result.rangeUpdated) runtimeMetrics.botRepriced++;
    if (ctx.botTimer) clearTimeout(ctx.botTimer);
    const thinkMs = computeHumanThinkDelayMs({
      state,
      botId: id,
      action: best,
      budgetMs: budget,
      rng: cryptoRng,
    });
    const elapsed = performance.now() - started;
    if (elapsed >= thinkMs) commit();
    else ctx.botTimer = setTimeout(commit, thinkMs - elapsed);
  }).catch(() => { if (ctx.botJob === job) commit(); });
}

function recordMidHandDeparture(ctx: RoomContext, playerId: string): void {
  const { state } = ctx;
  if (state.phase === "waiting" || state.phase === "showdown") return;
  const p = state.players.find((pl) => pl.id === playerId);
  const invested = p ? p.totalContributed + (p.anteContributed ?? 0) : 0;
  if (!p || p.isBot || !p.inHand || invested <= 0) return;
  ctx.departedContributors.push({
    playerId: p.id,
    playerName: p.name,
    uid: ctx.playerUids.get(p.id) ?? null,
    totalContributed: invested,
    handNumber: state.handNumber,
  });
}

function rememberDepartedPlayerChips(ctx: RoomContext, playerId: string): void {
  if (ctx.state.allowRebuy) return;
  const player = ctx.state.players.find((p) => p.id === playerId);
  if (!player || player.isBot) return;
  const remaining = Math.max(0, Math.floor(player.chips));
  ctx.departedChips.set(playerId, remaining);
  const uid = ctx.playerUids.get(playerId);
  if (uid) {
    ctx.departedChips.set(`uid:${uid}`, remaining);
  }
}

function cleanupPlayerFromCurrentRoom(
  session: ClientSession,
  immediate: boolean,
): void {
  if (!session.roomId || !session.playerId) return;
  const ctx = rooms.get(session.roomId);
  const { roomId, playerId } = session;

  session.roomId = null;
  session.playerId = null;
  session.handHistorySync = null;

  if (!ctx) return;
  const player = ctx.state.players.find((p) => p.id === playerId);
  if (!player) return;

  if (immediate) {
    recordMidHandDeparture(ctx, playerId);
    rememberDepartedPlayerChips(ctx, playerId);
    removePlayerFromTable(ctx.state, playerId);
    ctx.seatSecrets.delete(playerId);
    ctx.pendingSeatSecrets.delete(playerId);
    ctx.playerUids.delete(playerId);
    ctx.consecutiveTimeouts.delete(playerId);
    deviceHandoff.clearSeat(roomId, playerId);
    forgetRead(ctx.opponentProfiler, playerId);
    ctx.opponentProfiler.resetPlayer(playerId);
    ctx.botPsychology.resetBot(playerId);
    if (ctx.state.players.every((p) => p.isBot)) {
      cancelBotTurn(ctx);
    }
    syncPauseEligibility(ctx);
    broadcastRoomState(ctx);
    broadcastRoomsList();
    return;
  }

  player.connected = false;
  if (
    canPauseSoloBotTable(ctx.state) &&
    ctx.state.phase !== "waiting" &&
    ctx.state.phase !== "showdown" &&
    !ctx.state.isPaused
  ) {
    const paused = setTablePaused(ctx.state, true, Date.now());
    if (paused.changed) {
      cancelBotTurn(ctx);
      ctx.state.actionLog.unshift(`${player.name} 暂离，牌局已自动暂停并保留座位`);
      if (ctx.state.actionLog.length > 24) {
        ctx.state.actionLog.length = 24;
      }
    }
  }
  broadcastRoomState(ctx);
  broadcastRoomsList();
  scheduleDisconnectedSeatRemoval(ctx, playerId);
}

async function startServer() {
  const app = express();
  app.disable("x-powered-by");
  if (TRUST_PROXY) {
    app.set("trust proxy", 1);
  }
  app.use(express.json({ limit: "128kb" }));

  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=()",
    );

    const reqOrigin = req.headers.origin;
    if (!ALLOWED_CORS_ORIGINS) {
      res.header("Access-Control-Allow-Origin", "*");
    } else if (reqOrigin && ALLOWED_CORS_ORIGINS.has(reqOrigin)) {
      res.header("Access-Control-Allow-Origin", reqOrigin);
      res.header("Vary", "Origin");
    }
    res.header("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
    res.header(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-Player-Id, X-Seat-Secret, X-Owner-Secret",
    );
    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.get("/api/health", (_req, res) => {
    const dbOk = sharedDb.ping();
    let humans = 0;
    let bots = 0;
    for (const ctx of rooms.values()) {
      for (const p of ctx.state.players) {
        if (p.isBot) bots++;
        else if (p.connected) humans++;
      }
    }
    res.status(dbOk ? 200 : 503).json({
      ok: dbOk,
      version: serverBuildInfo.version,
      commitSha: serverBuildInfo.shortSha,
      uptimeSec: Math.floor((Date.now() - SERVER_STARTED_AT) / 1000),
      rooms: rooms.size,
      humans,
      bots,
      activeSessions: sessions.size,
      memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      persistence: "sqlite",
      botEngine: "turn-river-cfr+",
      botStrategyMode: playMode(),
      gtoSolverCacheSize: sharedGtoSpotCache.size,
      aiProviders: {
        deepseek: Boolean(process.env.DEEPSEEK_API_KEY?.trim()),
        gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
        texasSolver: Boolean(process.env.TEXASSOLVER_BIN?.trim()),
        botAiEnhancement:
          process.env.AI_BOT_ENHANCEMENT?.trim().toLowerCase() === "true" && !!modelConfig() && playMode() !== "gto",
      },
    });
  });

  app.get("/api/metrics", (_req, res) => {
    const avgBotDecisionMs =
      runtimeMetrics.botDecisionsCount > 0
        ? Number(
            (
              runtimeMetrics.botDecisionTotalMs /
              runtimeMetrics.botDecisionsCount
            ).toFixed(2),
          )
        : 0;
    res.json({
      uptimeSec: Math.floor((Date.now() - SERVER_STARTED_AT) / 1000),
      rooms: rooms.size,
      activeSessions: sessions.size,
      handsCompleted: runtimeMetrics.handsCompleted,
      wsMessagesHandled: runtimeMetrics.wsMessagesHandled,
      rateLimitRejections: runtimeMetrics.rateLimitRejections,
      botDecisionsCount: runtimeMetrics.botDecisionsCount,
      avgBotDecisionMs,
      botMaxDecisionMs: Math.ceil(runtimeMetrics.botMaxDecisionMs),
      botOverBudget: runtimeMetrics.botOverBudget,
      botEmergency: runtimeMetrics.botEmergency,
      botRepriced: runtimeMetrics.botRepriced,
      botAi: runtimeMetrics.botAi,
      gtoSolverCache: {
        size: sharedGtoSpotCache.size,
        hits: sharedGtoSpotCache.hits,
        misses: sharedGtoSpotCache.misses,
      },
    });
  });

  app.get("/api/version", async (req, res) => {
    const refresh =
      req.query.refresh === "1" || req.query.refresh === "true";
    const activeTablesCount = Array.from(rooms.values()).filter(
      (ctx) =>
        ctx.state.phase !== "waiting" &&
        ctx.state.players.some((p) => !p.isBot && p.connected),
    ).length;
    const payload = await updateManager.getVersionPayload({
      refresh,
      activeTablesCount,
    });
    res.json(payload);
  });

  app.post("/api/system/update", (req, res) => {
    const ip = getClientIp(req);
    const rate = systemUpdateLimiter.consume(ip);
    if (!rate.allowed) {
      runtimeMetrics.rateLimitRejections += 1;
      res.status(429).json({
        ok: false,
        error: `操作过于频繁，请 ${rate.retryAfterSec} 秒后再试`,
      });
      return;
    }

    const expectedToken = process.env.UPDATE_ADMIN_TOKEN?.trim();
    if (expectedToken) {
      const provided =
        typeof req.headers["x-update-token"] === "string"
          ? req.headers["x-update-token"].trim()
          : typeof req.body?.token === "string"
            ? req.body.token.trim()
            : "";
      if (!provided || provided !== expectedToken) {
        res.status(403).json({ ok: false, error: "更新口令无效" });
        return;
      }
    }

    const activeTablesCount = Array.from(rooms.values()).filter(
      (ctx) =>
        ctx.state.phase !== "waiting" &&
        ctx.state.players.some((p) => !p.isBot && p.connected),
    ).length;
    const force = Boolean(req.body?.force);
    if (activeTablesCount > 0 && !force) {
      res.status(409).json({
        ok: false,
        needsForce: true,
        activeTablesCount,
        error: `当前有 ${activeTablesCount} 张牌桌正在对局中，确认后可强制更新`,
      });
      return;
    }

    const requestedBy =
      typeof req.headers["x-player-id"] === "string"
        ? req.headers["x-player-id"].trim().slice(0, 48)
        : ip;
    const targetSha =
      typeof req.body?.targetSha === "string"
        ? req.body.targetSha.trim().slice(0, 40)
        : null;
    const rawTargetTag =
      typeof req.body?.targetTag === "string"
        ? req.body.targetTag.trim().slice(0, 40)
        : null;
    const targetTag =
      rawTargetTag && /^[a-zA-Z0-9._-]+$/.test(rawTargetTag)
        ? rawTargetTag
        : null;
    const result = updateManager.triggerManualUpdate({
      requestedBy,
      targetSha,
      targetTag,
    });
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error, job: result.job });
      return;
    }
    res.status(202).json({ ok: true, job: result.job });
  });

  const extractBearerToken = (req: express.Request): string | null => {
    const raw = req.headers.authorization;
    if (!raw || !raw.startsWith("Bearer ")) return null;
    return raw.slice(7).trim() || null;
  };

  const getVerifiedUidFromReq = (req: express.Request): string | null => {
    const token = extractBearerToken(req);
    if (!token) return null;
    return authStore.verifySessionToken(token)?.uid ?? null;
  };

  const buildHttpRoomViewer = (req: express.Request): RoomViewerIdentity => {
    const playerId =
      typeof req.headers["x-player-id"] === "string"
        ? req.headers["x-player-id"].trim().slice(0, 48) || null
        : null;
    const ownerSecret =
      typeof req.headers["x-owner-secret"] === "string"
        ? req.headers["x-owner-secret"].trim().slice(0, 64) || null
        : null;
    const seatSecret =
      typeof req.headers["x-seat-secret"] === "string"
        ? req.headers["x-seat-secret"].trim().slice(0, 64) || null
        : null;
    return {
      uid: getVerifiedUidFromReq(req),
      playerId,
      ownerSecret,
      seatSecret,
      roomSeats: new Map(),
    };
  };

  registerGtoAndPersonaRoutes({
    app,
    getClientIp,
    extractBearerToken,
    normalizeRoomId,
    getRoom: (roomId) => rooms.get(roomId),
    gtoEvalLimiter,
    personaAiLimiter,
    authStore,
    leaderboard,
    onRateLimitRejected: () => {
      runtimeMetrics.rateLimitRejections += 1;
    },
  });

  registerAuthRoutes({
    app,
    getClientIp,
    extractBearerToken,
    otpSendLimiter,
    otpVerifyLimiter,
    passwordAuthLimiter,
    authStore,
    leaderboard,
    onRateLimitRejected: () => {
      runtimeMetrics.rateLimitRejections += 1;
    },
  });

  app.get("/api/leaderboard", (req, res) => {
    const rawMode = typeof req.query.mode === "string" ? req.query.mode : "all";
    const mode: LeaderboardMode =
      rawMode === "ranked" || rawMode === "practice" ? rawMode : "all";
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    res.json({ entries: leaderboard.getRankedList(limit, mode), mode });
  });

  app.get("/api/rooms", (req, res) => {
    const viewer = buildHttpRoomViewer(req);
    res.json({ rooms: getRoomSummaries(viewer) });
  });

  app.get("/api/rooms/:roomId", (req, res) => {
    const id = normalizeRoomId(req.params.roomId);
    const ctx = rooms.get(id);
    if (!ctx) {
      res.status(404).json({ error: "牌桌不存在或已被删除" });
      return;
    }
    const viewer = buildHttpRoomViewer(req);
    res.json({ room: toRoomSummary(ctx, viewer) });
  });

  app.get("/api/auth/me/insights", (req, res) => {
    const uid = getVerifiedUidFromReq(req);
    if (!uid) {
      res.status(401).json({ ok: false, error: "请先登录账号" });
      return;
    }
    const rawLimit = Number(req.query.limit);
    const limit = Math.max(
      1,
      Math.min(
        MAX_STORED_ACCOUNT_HANDS,
        Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 5000,
      ),
    );
    const archive = sharedDb.getAccountHandArchiveSummary(uid);
    const points = sharedDb.getAccountHandPoints(uid, limit);
    const playstyleAnalysis = detectPlaystyleShifts(points);
    res.json({ ok: true, archive, playstyleAnalysis });
  });

  app.get("/api/rooms/:roomId/history", (req, res) => {
    const id = normalizeRoomId(req.params.roomId);
    const rawLimit = Number(req.query.limit);
    const limit = Math.max(
      1,
      Math.min(
        MAX_STORED_HANDS_PER_ROOM,
        Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 50,
      ),
    );
    const rawBefore = Number(req.query.beforeHand);
    const beforeHand =
      Number.isFinite(rawBefore) && rawBefore > 0
        ? Math.floor(rawBefore)
        : null;
    const history = sharedDb.getRoomHandHistory(id, limit, beforeHand);
    const totalStored = sharedDb.countRoomHandHistory(id);
    const oldestHandNumber =
      history.length > 0 ? history[history.length - 1].handNumber : null;
    const hasMore =
      oldestHandNumber !== null
        ? beforeHand === null
          ? history.length < totalStored
          : sharedDb.getRoomHandHistory(id, 1, oldestHandNumber).length > 0
        : false;
    res.json({
      roomId: id,
      history,
      totalStored,
      hasMore,
      oldestHandNumber,
    });
  });

  app.post("/api/rooms/:roomId/hand-review", (req, res) => {
    const id = normalizeRoomId(req.params.roomId);
    const ctx = rooms.get(id);
    if (!ctx) {
      res.status(404).json({ ok: false, error: "牌桌不存在或已关闭" });
      return;
    }

    const body = (req.body ?? {}) as {
      playerId?: unknown;
      handNumber?: unknown;
      seatSecret?: unknown;
    };
    const headerPlayerId =
      typeof req.headers["x-player-id"] === "string"
        ? req.headers["x-player-id"].trim()
        : "";
    const headerSeatSecret =
      typeof req.headers["x-seat-secret"] === "string"
        ? req.headers["x-seat-secret"].trim().slice(0, 64)
        : "";
    const playerId =
      typeof body.playerId === "string" && body.playerId.trim()
        ? body.playerId.trim().slice(0, 48)
        : headerPlayerId.slice(0, 48);
    const providedSecret =
      typeof body.seatSecret === "string" && body.seatSecret.trim()
        ? body.seatSecret.trim().slice(0, 64)
        : headerSeatSecret;
    const verifiedReqUid = getVerifiedUidFromReq(req);

    if (!playerId && !verifiedReqUid) {
      res
        .status(400)
        .json({ ok: false, error: "缺少玩家标识，无法生成复盘报告" });
      return;
    }

    const storedSecret = playerId ? (ctx.seatSecrets.get(playerId) ?? null) : null;
    const seatUid = playerId ? (ctx.playerUids.get(playerId) ?? null) : null;
    const isVerifiedOwner =
      (Boolean(storedSecret) && secretsMatch(storedSecret, providedSecret)) ||
      (Boolean(verifiedReqUid) && Boolean(seatUid) && verifiedReqUid === seatUid);

    const requestedHandNumber =
      typeof body.handNumber === "number" && Number.isFinite(body.handNumber)
        ? Math.floor(body.handNumber)
        : null;

    let targetRecord: (typeof ctx.state.handHistory)[number] | null = null;
    let effectiveHeroId = playerId;
    let matchedViaUid = false;

    if (requestedHandNumber !== null) {
      const memMatch = playerId
        ? ctx.state.handHistory.find(
            (h) =>
              h.handNumber === requestedHandNumber &&
              h.players.some((pl) => pl.id === playerId),
          )
        : undefined;
      if (memMatch) {
        targetRecord = memMatch;
      } else {
        const archived = sharedDb.getPrivateRoomHand(id, requestedHandNumber, {
          playerId: playerId || undefined,
          uid: verifiedReqUid,
        });
        if (archived) {
          targetRecord = archived.record;
          effectiveHeroId = archived.matchedHeroId;
          matchedViaUid = Boolean(
            verifiedReqUid && archived.matchedHeroId && archived.matchedHeroId !== playerId,
          );
        }
      }
    } else {
      const memHands = playerId
        ? ctx.state.handHistory.filter((h) =>
            h.players.some((pl) => pl.id === playerId),
          )
        : [];
      if (memHands.length > 0) {
        targetRecord = memHands[memHands.length - 1];
      } else {
        const archivedList = sharedDb.getPrivateRoomHands(id, {
          playerId: playerId || undefined,
          uid: verifiedReqUid,
          limit: 1,
        });
        if (archivedList.length > 0) {
          const last = archivedList[archivedList.length - 1];
          targetRecord = last.record;
          effectiveHeroId = last.matchedHeroId;
          matchedViaUid = Boolean(
            verifiedReqUid && last.matchedHeroId !== playerId,
          );
        }
      }
    }

    if (!targetRecord || !effectiveHeroId) {
      res.status(404).json({ ok: false, error: "未找到指定局号的历史记录" });
      return;
    }

    const canSeeHeroPrivate = isVerifiedOwner || matchedViaUid;
    if (canSeeHeroPrivate) {
      const cached = sharedDb.getCachedHandReview(
        id,
        targetRecord.handNumber,
        effectiveHeroId,
        verifiedReqUid,
      );
      if (cached) {
        const archivedNums = sharedDb
          .getPrivateRoomHands(id, {
            playerId: effectiveHeroId,
            uid: verifiedReqUid,
            limit: MAX_STORED_HANDS_PER_ROOM,
          })
          .map((x) => x.record.handNumber);
        const memNums = ctx.state.handHistory
          .filter((h) => h.players.some((pl) => pl.id === effectiveHeroId))
          .map((h) => h.handNumber);
        const availableHandNumbers = Array.from(
          new Set([...archivedNums, ...memNums]),
        ).sort((a, b) => b - a);
        res.json({ ok: true, report: cached, availableHandNumbers });
        return;
      }
    }

    // Strictly sanitize unrevealed opponent cards and protect private hero cards if secret mismatch
    const safeRecord = {
      ...targetRecord,
      players: targetRecord.players.map((pl) => {
        if (pl.id === effectiveHeroId) {
          return {
            ...pl,
            holeCards: canSeeHeroPrivate || pl.revealed ? pl.holeCards : null,
          };
        }
        return {
          ...pl,
          holeCards: pl.revealed ? pl.holeCards : null,
        };
      }),
    };

    const report = generateHandReview({
      record: safeRecord,
      heroId: effectiveHeroId,
      startingChips: ctx.state.startingChips,
      profiler: ctx.opponentProfiler,
    });
    if (!report) {
      res
        .status(400)
        .json({ ok: false, error: "该局记录缺少有效数据，暂无法复盘" });
      return;
    }

    if (canSeeHeroPrivate) {
      sharedDb.saveCachedHandReview(
        id,
        targetRecord.handNumber,
        effectiveHeroId,
        verifiedReqUid ?? seatUid,
        targetRecord.timestamp,
        report,
        MAX_STORED_HANDS_PER_ROOM,
      );
    }

    const archivedNums = sharedDb
      .getPrivateRoomHands(id, {
        playerId: effectiveHeroId,
        uid: verifiedReqUid,
        limit: MAX_STORED_HANDS_PER_ROOM,
      })
      .map((x) => x.record.handNumber);
    const memNums = ctx.state.handHistory
      .filter((h) => h.players.some((pl) => pl.id === effectiveHeroId))
      .map((h) => h.handNumber);
    const availableHandNumbers = Array.from(
      new Set([...archivedNums, ...memNums]),
    ).sort((a, b) => b - a);
    res.json({ ok: true, report, availableHandNumbers });
  });

  app.post("/api/rooms/:roomId/session-review", async (req, res) => {
    try {
      const id = normalizeRoomId(req.params.roomId);
      const ctx = rooms.get(id);
      if (!ctx) {
        res.status(404).json({ ok: false, error: "牌桌不存在或已关闭" });
        return;
      }

      const body = (req.body ?? {}) as {
        playerId?: unknown;
        seatSecret?: unknown;
        bookmarkedHandNumbers?: unknown;
        scope?: unknown;
      };
      const headerPlayerId =
        typeof req.headers["x-player-id"] === "string"
          ? req.headers["x-player-id"].trim()
          : "";
      const headerSeatSecret =
        typeof req.headers["x-seat-secret"] === "string"
          ? req.headers["x-seat-secret"].trim().slice(0, 64)
          : "";
      const playerId =
        typeof body.playerId === "string" && body.playerId.trim()
          ? body.playerId.trim().slice(0, 48)
          : headerPlayerId.slice(0, 48);
      const providedSecret =
        typeof body.seatSecret === "string" && body.seatSecret.trim()
          ? body.seatSecret.trim().slice(0, 64)
          : headerSeatSecret;
      const verifiedReqUid = getVerifiedUidFromReq(req);

      const rawScope = typeof body.scope === "string" ? body.scope : "all";
      const scope: SessionReviewScope =
        rawScope === "recent_50" ||
        rawScope === "recent_200" ||
        rawScope === "recent_500"
          ? rawScope
          : "all";

      if (!playerId && !verifiedReqUid) {
        res
          .status(400)
          .json({ ok: false, error: "缺少玩家标识，无法生成整场复盘" });
        return;
      }

      const storedSecret = playerId ? (ctx.seatSecrets.get(playerId) ?? null) : null;
      const seatUid = playerId ? (ctx.playerUids.get(playerId) ?? null) : null;
      const isVerifiedOwner =
        (Boolean(storedSecret) && secretsMatch(storedSecret, providedSecret)) ||
        (Boolean(verifiedReqUid) && Boolean(seatUid) && verifiedReqUid === seatUid);

      const currentContext = {
        squidEnabled: Boolean(
          ctx.state.squidGame?.config.enabled || ctx.state.squidGame?.roundActive,
        ),
        bounty27Enabled: Boolean(ctx.state.bonusGames?.config.enable27),
        bounty68Enabled: Boolean(ctx.state.bonusGames?.config.enable68),
      };

      // Merge long-term SQLite private archive with in-memory latest hands (deduped by handNumber)
      const mergedByHand = new Map<
        number,
        {
          record: (typeof ctx.state.handHistory)[number];
          heroId: string;
          matchedViaUid: boolean;
          context: {
            squidEnabled?: boolean;
            bounty27Enabled?: boolean;
            bounty68Enabled?: boolean;
          };
        }
      >();

      const archivedHands = sharedDb.getPrivateRoomHands(id, {
        playerId: playerId || undefined,
        uid: verifiedReqUid,
        limit: MAX_STORED_HANDS_PER_ROOM,
      });
      for (const item of archivedHands) {
        mergedByHand.set(item.record.handNumber, {
          record: item.record,
          heroId: item.matchedHeroId,
          matchedViaUid: Boolean(
            verifiedReqUid && item.matchedHeroId !== playerId,
          ),
          context: item.context,
        });
      }
      for (const rec of ctx.state.handHistory) {
        if (playerId && rec.players.some((pl) => pl.id === playerId)) {
          const prev = mergedByHand.get(rec.handNumber);
          mergedByHand.set(rec.handNumber, {
            record: rec,
            heroId: playerId,
            matchedViaUid: false,
            context: prev?.context ?? currentContext,
          });
        }
      }

      const allHeroEntries = Array.from(mergedByHand.values()).sort(
        (a, b) => a.record.handNumber - b.record.handNumber,
      );
      if (allHeroEntries.length === 0) {
        res
          .status(404)
          .json({ ok: false, error: "当前房间暂无你参与的已结束牌局记录" });
        return;
      }

      const totalAvailableHands = allHeroEntries.length;
      const scopeLimit =
        scope === "recent_50"
          ? 50
          : scope === "recent_200"
            ? 200
            : scope === "recent_500"
              ? 500
              : totalAvailableHands;
      const scopedEntries =
        allHeroEntries.length > scopeLimit
          ? allHeroEntries.slice(allHeroEntries.length - scopeLimit)
          : allHeroEntries;

      const bookmarkedHandNumbers: number[] = Array.isArray(
        body.bookmarkedHandNumbers,
      )
        ? body.bookmarkedHandNumbers
            .filter(
              (n): n is number => typeof n === "number" && Number.isFinite(n),
            )
            .map((n) => Math.floor(n))
            .slice(0, 500)
        : [];

      const cachedReports =
        isVerifiedOwner || Boolean(verifiedReqUid)
          ? sharedDb.getCachedHandReviewsForRoom(
              id,
              playerId || scopedEntries[scopedEntries.length - 1].heroId,
              verifiedReqUid,
            )
          : new Map<number, NonNullable<ReturnType<typeof generateHandReview>>>();

      const reports: Array<NonNullable<ReturnType<typeof generateHandReview>>> =
        [];
      const allReportsByHand: Record<
        number,
        NonNullable<ReturnType<typeof generateHandReview>>
      > = {};
      const playstylePoints: PlaystyleHandPoint[] = [];

      let vpipTotal = 0;
      let pfrTotal = 0;
      let computeMisses = 0;

      for (const entry of scopedEntries) {
        const { record, heroId, matchedViaUid, context } = entry;
        const canSeeHeroPrivate = isVerifiedOwner || matchedViaUid;
        let report = canSeeHeroPrivate
          ? (cachedReports.get(record.handNumber) ?? null)
          : null;

        if (!report) {
          computeMisses += 1;
          if (computeMisses % 12 === 0) {
            await new Promise<void>((resolve) => setImmediate(resolve));
            if (res.destroyed) return;
          }
          const safeRecord = {
            ...record,
            players: record.players.map((pl) => {
              if (pl.id === heroId) {
                return {
                  ...pl,
                  holeCards:
                    canSeeHeroPrivate || pl.revealed ? pl.holeCards : null,
                };
              }
              return {
                ...pl,
                holeCards: pl.revealed ? pl.holeCards : null,
              };
            }),
          };

          report = generateHandReview({
            record: safeRecord,
            heroId,
            startingChips: ctx.state.startingChips,
            profiler: ctx.opponentProfiler,
          });
          if (report && canSeeHeroPrivate) {
            sharedDb.saveCachedHandReview(
              id,
              record.handNumber,
              heroId,
              verifiedReqUid ?? seatUid,
              record.timestamp,
              report,
              MAX_STORED_HANDS_PER_ROOM,
            );
          }
        }

        if (!report) continue;
        reports.push(report);
        allReportsByHand[report.handNumber] = report;

        const deltas = extractHandBehaviorDeltas(record)[heroId];
        if (deltas?.vpipHands) vpipTotal += 1;
        if (deltas?.pfrHands) pfrTotal += 1;

        let opt = 0;
        let mis = 0;
        let totalDec = 0;
        for (const st of report.streets) {
          for (const dec of st.heroDecisions) {
            totalDec += 1;
            if (dec.verdict === "optimal") opt += 1;
            else if (dec.verdict === "mistake") mis += 1;
          }
        }

        playstylePoints.push({
          handNumber: record.handNumber,
          roomId: id,
          timestamp: record.timestamp,
          bigBlind: record.bigBlind,
          vpip: Boolean(deltas?.vpipHands),
          pfr: Boolean(deltas?.pfrHands),
          threeBetOpp: (deltas?.threeBetOpps ?? 0) > 0,
          threeBet: (deltas?.threeBetCount ?? 0) > 0,
          postflopBetsRaises: deltas?.postflopBetsRaises ?? 0,
          postflopCalls: deltas?.postflopCalls ?? 0,
          wtsd: Boolean(deltas?.wtsdHands),
          won: report.outcome === "win",
          netBB: report.netBB,
          optimalDecisions: opt,
          mistakeDecisions: mis,
          totalDecisions: totalDec,
          squidEnabled: Boolean(context.squidEnabled),
          bounty27Enabled: Boolean(context.bounty27Enabled),
          bounty68Enabled: Boolean(context.bounty68Enabled),
        });
      }

      if (reports.length === 0) {
        res
          .status(400)
          .json({ ok: false, error: "本场记录缺少有效数据，暂无法复盘" });
        return;
      }

      const vpipPct = Math.round((vpipTotal / reports.length) * 100);
      const pfrPct = Math.round((pfrTotal / reports.length) * 100);
      const playstyleAnalysis = detectPlaystyleShifts(playstylePoints);

      const summary = buildSessionReviewSummary({
        reports,
        bookmarkedHandNumbers,
        vpipPct,
        pfrPct,
        scope,
        totalAvailableHands,
        playstyleAnalysis,
      });

      // Keep payload lean for huge sessions: send latest 200 + bookmarked + keyHands eagerly.
      // Older hands clicked in UI are fetched on demand via /api/rooms/:roomId/hand-review.
      const keepHandNumbers = new Set<number>(bookmarkedHandNumbers);
      for (const kh of summary.keyHands) keepHandNumbers.add(kh.handNumber);
      for (const r of reports.slice(Math.max(0, reports.length - 200))) {
        keepHandNumbers.add(r.handNumber);
      }
      const reportsByHand: Record<
        number,
        NonNullable<ReturnType<typeof generateHandReview>>
      > = {};
      for (const hn of keepHandNumbers) {
        if (allReportsByHand[hn]) {
          reportsByHand[hn] = allReportsByHand[hn];
        }
      }

      if (!res.destroyed) {
        res.json({ ok: true, summary, reportsByHand });
      }
    } catch (err) {
      console.error("[session-review] Failed to build session review:", err);
      if (!res.headersSent && !res.destroyed) {
        res.status(500).json({ ok: false, error: "生成整场复盘失败，请稍后重试" });
      }
    }
  });

  app.post("/api/rooms", (req, res) => {
    const ip = getClientIp(req);
    const rate = roomCreateLimiter.consume(ip);
    if (!rate.allowed) {
      runtimeMetrics.rateLimitRejections += 1;
      res
        .status(429)
        .json({ error: `创建牌桌过于频繁，请 ${rate.retryAfterSec} 秒后再试` });
      return;
    }
    const creatorId =
      typeof req.headers["x-player-id"] === "string"
        ? req.headers["x-player-id"].trim().slice(0, 48)
        : null;
    const ownerSecret =
      typeof req.headers["x-owner-secret"] === "string"
        ? req.headers["x-owner-secret"].trim().slice(0, 64)
        : null;
    const seatSecret =
      typeof req.headers["x-seat-secret"] === "string"
        ? req.headers["x-seat-secret"].trim().slice(0, 64)
        : null;
    const creatorSecret = ownerSecret || seatSecret || null;
    const creatorUid = getVerifiedUidFromReq(req);
    const {
      tableName,
      roomId,
      smallBlind,
      bigBlind,
      ante,
      anteMode,
      blindSchedule,
      squidGame,
      bonusGames,
      startingChips,
      turnTimeoutSec,
      allowRebuy,
      allowCustomRebuy,
      botAutoReveal,
      hideBotPersonality,
      defaultBotStrategyMode,
    } = req.body ?? {};
    const created = createCustomRoom({
      tableName,
      roomId,
      smallBlind,
      bigBlind,
      ante: typeof ante === "number" ? ante : undefined,
      anteMode:
        anteMode === "none" || anteMode === "bb_ante" || anteMode === "classic_ante"
          ? anteMode
          : undefined,
      blindSchedule:
        blindSchedule && typeof blindSchedule === "object"
          ? (blindSchedule as Partial<BlindScheduleConfig>)
          : undefined,
      squidGame:
        squidGame && typeof squidGame === "object"
          ? (squidGame as Partial<SquidGameConfig>)
          : undefined,
      bonusGames:
        bonusGames && typeof bonusGames === "object"
          ? (bonusGames as Partial<BonusGamesConfig>)
          : undefined,
      startingChips,
      turnTimeoutSec:
        typeof turnTimeoutSec === "number" ? turnTimeoutSec : undefined,
      allowRebuy: typeof allowRebuy === "boolean" ? allowRebuy : undefined,
      allowCustomRebuy:
        typeof allowCustomRebuy === "boolean" ? allowCustomRebuy : undefined,
      botAutoReveal:
        typeof botAutoReveal === "boolean" ? botAutoReveal : undefined,
      hideBotPersonality:
        typeof hideBotPersonality === "boolean" ? hideBotPersonality : undefined,
      defaultBotStrategyMode: isBotStrategyMode(defaultBotStrategyMode)
        ? defaultBotStrategyMode
        : undefined,
      creatorId,
      creatorSecret,
      creatorUid,
    });
    if (!created.ok) {
      res.status(429).json({ error: created.error });
      return;
    }
    broadcastRoomsList();
    res.status(201).json({
      room: toRoomSummary(created.ctx, buildHttpRoomViewer(req)),
    });
  });

  app.delete("/api/rooms/:roomId", (req, res) => {
    const id = normalizeRoomId(req.params.roomId);
    const ctx = rooms.get(id);
    if (!ctx) {
      res.status(404).json({ error: "牌桌不存在或已被删除" });
      return;
    }
    const requesterId =
      typeof req.headers["x-player-id"] === "string"
        ? req.headers["x-player-id"].trim().slice(0, 48)
        : null;
    const requesterSecret =
      typeof req.headers["x-seat-secret"] === "string"
        ? req.headers["x-seat-secret"].trim().slice(0, 64)
        : null;
    const requesterOwnerSecret =
      typeof req.headers["x-owner-secret"] === "string"
        ? req.headers["x-owner-secret"].trim().slice(0, 64)
        : null;
    const requesterUid = getVerifiedUidFromReq(req);
    const authCheck = canRequesterDeleteRoom(
      ctx,
      requesterId,
      requesterSecret,
      true,
      { ownerSecret: requesterOwnerSecret, uid: requesterUid },
    );
    if (!authCheck.ok) {
      res.status(authCheck.status ?? 403).json({ error: authCheck.error });
      return;
    }
    const result = deleteRoomById(id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.get("/api/rooms/:roomId/bot-chat/status", (req, res) => {
    const id = normalizeRoomId(req.params.roomId);
    const ctx = rooms.get(id);
    if (!ctx) {
      res.status(404).json({ error: "牌桌不存在" });
      return;
    }
    res.json({ status: getBotChatStatus(ctx) });
  });

  app.post("/api/rooms/:roomId/bot-chat/config", async (req, res) => {
    const ip = getClientIp(req);
    const rate = gtoEvalLimiter.consume(ip);
    if (!rate.allowed) {
      runtimeMetrics.rateLimitRejections += 1;
      res
        .status(429)
        .json({ error: `操作过于频繁，请 ${rate.retryAfterSec} 秒后再试` });
      return;
    }
    const id = normalizeRoomId(req.params.roomId);
    const ctx = rooms.get(id);
    if (!ctx) {
      res.status(404).json({ error: "牌桌不存在" });
      return;
    }

    const requesterId =
      typeof req.headers["x-player-id"] === "string"
        ? req.headers["x-player-id"].trim()
        : null;
    const requesterSecret =
      typeof req.headers["x-seat-secret"] === "string"
        ? req.headers["x-seat-secret"].trim().slice(0, 64)
        : null;

    const seatedPlayer = requesterId
      ? ctx.state.players.find((p) => p.id === requesterId && !p.isBot)
      : null;
    if (!seatedPlayer || !requesterId) {
      res.status(403).json({ error: "仅在座玩家可配置当前牌桌的陪练对话" });
      return;
    }
    const storedSecret = ctx.seatSecrets.get(requesterId) ?? null;
    if (!storedSecret || !secretsMatch(storedSecret, requesterSecret)) {
      res.status(403).json({ error: "座位身份校验失败" });
      return;
    }

    const body = (req.body ?? {}) as {
      enabled?: unknown;
      apiKey?: unknown;
      clearKey?: unknown;
      testConnection?: unknown;
    };

    const nextClearKey = body.clearKey === true;
    const rawKey =
      typeof body.apiKey === "string" ? body.apiKey.trim().slice(0, 160) : "";
    const nextEnabled =
      typeof body.enabled === "boolean" ? body.enabled : ctx.botChatEnabled;

    const candidateKey = nextClearKey
      ? process.env.DEEPSEEK_API_KEY?.trim() || null
      : rawKey || getEffectiveDeepSeekKey(ctx);

    if (nextEnabled && !candidateKey) {
      res
        .status(400)
        .json({ error: "启用陪练对话前，请先填入 DeepSeek API Key" });
      return;
    }

    if (body.testConnection === true && candidateKey) {
      try {
        await requestDeepSeekReply({
          apiKey: candidateKey,
          messages: [
            {
              role: "system",
              content: "你是一名德州扑克牌友，只回复一个简短的打招呼表情或词。",
            },
            { role: "user", content: "打个招呼" },
          ],
          timeoutMs: 8000,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "DeepSeek 连通性校验失败",
        });
        return;
      }
    }

    if (nextClearKey) {
      ctx.deepseekApiKey = null;
    } else if (rawKey) {
      ctx.deepseekApiKey = rawKey;
    }

    ctx.botChatEnabled = nextEnabled && Boolean(getEffectiveDeepSeekKey(ctx));
    broadcastBotChatStatus(ctx);
    res.json({ ok: true, status: getBotChatStatus(ctx) });
  });

  // Two-phase non-racy seat takeover:
  // - If caller already owns the seat (same verified UID or matching X-Player-Id + X-Seat-Secret),
  //   reuse the active secret without rotating credentials or evicting any socket.
  // - Otherwise issue a short-lived pending seatSecret; the old WS session is only evicted once
  //   the new device completes WS `join_room` with that exact pending secret.
  const prepareSeatForDeviceTakeover = (
    ctx: RoomContext,
    targetPlayerId: string,
    req: express.Request,
  ): { seatSecret: string; reusedSession: boolean } => {
    pruneExpiredPendingSeatSecrets(ctx);
    const storedSecret = ctx.seatSecrets.get(targetPlayerId) ?? null;
    const callerUid = getVerifiedUidFromReq(req);
    const callerId =
      typeof req.headers["x-player-id"] === "string"
        ? req.headers["x-player-id"].trim().slice(0, 48)
        : "";
    const callerSecret =
      typeof req.headers["x-seat-secret"] === "string"
        ? req.headers["x-seat-secret"].trim().slice(0, 64)
        : "";
    const sameUid = Boolean(
      callerUid && ctx.playerUids.get(targetPlayerId) === callerUid,
    );
    const sameSeatCred = Boolean(
      storedSecret &&
        callerId === targetPlayerId &&
        secretsMatch(storedSecret, callerSecret),
    );
    if (storedSecret && (sameUid || sameSeatCred)) {
      return { seatSecret: storedSecret, reusedSession: true };
    }

    const newSecret = crypto.randomBytes(16).toString("hex");
    ctx.pendingSeatSecrets.set(targetPlayerId, {
      secret: newSecret,
      expiresAt: Date.now() + PENDING_SEAT_SECRET_TTL_MS,
    });
    return { seatSecret: newSecret, reusedSession: false };
  };

  // Plan 1: Issue a one-time 6-digit code + QR token for an active seated player
  app.post("/api/rooms/:roomId/handoff", (req, res) => {
    const ip = getClientIp(req);
    const rate = handoffLimiter.consume(ip);
    if (!rate.allowed) {
      runtimeMetrics.rateLimitRejections += 1;
      res.status(429).json({
        ok: false,
        error: `生成换机码过于频繁，请 ${rate.retryAfterSec} 秒后再试`,
      });
      return;
    }
    const id = normalizeRoomId(req.params.roomId);
    const ctx = rooms.get(id);
    if (!ctx) {
      res.status(404).json({ ok: false, error: "牌桌不存在或已关闭" });
      return;
    }

    const requesterId =
      typeof req.headers["x-player-id"] === "string"
        ? req.headers["x-player-id"].trim().slice(0, 48)
        : "";
    const requesterSecret =
      typeof req.headers["x-seat-secret"] === "string"
        ? req.headers["x-seat-secret"].trim().slice(0, 64)
        : "";
    const requesterUid = getVerifiedUidFromReq(req);

    const seatedPlayer = requesterId
      ? ctx.state.players.find((p) => p.id === requesterId && !p.isBot)
      : requesterUid
        ? ctx.state.players.find(
            (p) => !p.isBot && ctx.playerUids.get(p.id) === requesterUid,
          )
        : null;
    if (!seatedPlayer) {
      res.status(403).json({ ok: false, error: "仅在座玩家可生成换机凭证" });
      return;
    }
    const storedSecret = ctx.seatSecrets.get(seatedPlayer.id) ?? null;
    const sameUid = Boolean(
      requesterUid && ctx.playerUids.get(seatedPlayer.id) === requesterUid,
    );
    if (!sameUid && (!storedSecret || !secretsMatch(storedSecret, requesterSecret))) {
      res.status(403).json({ ok: false, error: "座位身份校验失败" });
      return;
    }

    const ticket = deviceHandoff.createTicket({
      roomId: ctx.state.roomId,
      playerId: seatedPlayer.id,
      playerName: seatedPlayer.name,
      avatar: seatedPlayer.avatar ?? "default",
    });

    res.json({
      ok: true,
      code: ticket.code,
      token: ticket.token,
      expiresAt: ticket.expiresAt,
      hasPin: deviceHandoff.hasSeatPin(ctx.state.roomId, seatedPlayer.id),
    });
  });

  // Plan 2: Set or clear an optional 4-digit per-seat takeover PIN
  app.post("/api/rooms/:roomId/seat-pin", (req, res) => {
    const ip = getClientIp(req);
    const rate = handoffLimiter.consume(ip);
    if (!rate.allowed) {
      runtimeMetrics.rateLimitRejections += 1;
      res.status(429).json({
        ok: false,
        error: `操作过于频繁，请 ${rate.retryAfterSec} 秒后再试`,
      });
      return;
    }
    const id = normalizeRoomId(req.params.roomId);
    const ctx = rooms.get(id);
    if (!ctx) {
      res.status(404).json({ ok: false, error: "牌桌不存在或已关闭" });
      return;
    }

    const requesterId =
      typeof req.headers["x-player-id"] === "string"
        ? req.headers["x-player-id"].trim().slice(0, 48)
        : "";
    const requesterSecret =
      typeof req.headers["x-seat-secret"] === "string"
        ? req.headers["x-seat-secret"].trim().slice(0, 64)
        : "";
    const requesterUid = getVerifiedUidFromReq(req);

    const seatedPlayer = requesterId
      ? ctx.state.players.find((p) => p.id === requesterId && !p.isBot)
      : requesterUid
        ? ctx.state.players.find(
            (p) => !p.isBot && ctx.playerUids.get(p.id) === requesterUid,
          )
        : null;
    if (!seatedPlayer) {
      res.status(403).json({ ok: false, error: "仅在座玩家可设置接管口令" });
      return;
    }
    const storedSecret = ctx.seatSecrets.get(seatedPlayer.id) ?? null;
    const sameUid = Boolean(
      requesterUid && ctx.playerUids.get(seatedPlayer.id) === requesterUid,
    );
    if (!sameUid && (!storedSecret || !secretsMatch(storedSecret, requesterSecret))) {
      res.status(403).json({ ok: false, error: "座位身份校验失败" });
      return;
    }

    const body = (req.body ?? {}) as { pin?: unknown };
    const rawPin =
      body.pin === null || body.pin === undefined
        ? null
        : typeof body.pin === "string"
          ? body.pin
          : String(body.pin);
    const result = deviceHandoff.setSeatPin(
      ctx.state.roomId,
      seatedPlayer.id,
      rawPin,
    );
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error, hasPin: result.hasPin });
      return;
    }

    broadcastRoomState(ctx);
    flushRoomSnapshotNow(ctx);
    res.json({ ok: true, hasPin: result.hasPin });
  });

  // Plan 1: Claim a one-time 6-digit handoff code or QR URL token from the new device
  app.post("/api/handoff/claim", (req, res) => {
    const ip = getClientIp(req);
    const rate = handoffLimiter.consume(ip);
    if (!rate.allowed) {
      runtimeMetrics.rateLimitRejections += 1;
      res.status(429).json({
        ok: false,
        error: `尝试次数过多，请 ${rate.retryAfterSec} 秒后再试`,
      });
      return;
    }
    const body = (req.body ?? {}) as { code?: unknown; token?: unknown };
    const claimed = deviceHandoff.claimTicket({
      code: typeof body.code === "string" ? body.code : null,
      token: typeof body.token === "string" ? body.token : null,
    });
    if (!claimed.ok) {
      res.status(400).json({ ok: false, error: claimed.error });
      return;
    }

    const { ticket } = claimed;
    const ctx = rooms.get(ticket.roomId);
    if (!ctx) {
      res.status(404).json({ ok: false, error: "原牌桌已关闭，无法接管座位" });
      return;
    }
    const seatedPlayer = ctx.state.players.find(
      (p) => p.id === ticket.playerId && !p.isBot,
    );
    if (!seatedPlayer) {
      res.status(404).json({
        ok: false,
        error: "该座位已彻底退座清除，请直接点「进入」重新入座（如需保留座位请使用「暂离回大厅」）",
      });
      return;
    }

    const { seatSecret, reusedSession } = prepareSeatForDeviceTakeover(
      ctx,
      seatedPlayer.id,
      req,
    );
    res.json({
      ok: true,
      roomId: ctx.state.roomId,
      playerId: seatedPlayer.id,
      seatSecret,
      reusedSession,
      playerName: seatedPlayer.name,
      avatar: seatedPlayer.avatar ?? "default",
    });
  });

  // Plan 2: Reclaim an active seat remotely via Room ID + Nickname + 4-digit PIN
  // (also allows same-device owner or same verified logged-in account to reclaim directly without PIN).
  app.post("/api/rooms/:roomId/takeover-pin", (req, res) => {
    const ip = getClientIp(req);
    const rate = pinTakeoverLimiter.consume(ip);
    if (!rate.allowed) {
      runtimeMetrics.rateLimitRejections += 1;
      res.status(429).json({
        ok: false,
        error: `口令验证过于频繁，请 ${rate.retryAfterSec} 秒后再试`,
      });
      return;
    }
    const id = normalizeRoomId(req.params.roomId);
    const ctx = rooms.get(id);
    if (!ctx) {
      res.status(404).json({ ok: false, error: "牌桌不存在或已关闭" });
      return;
    }
    const body = (req.body ?? {}) as { playerName?: unknown; pin?: unknown };
    const cleanName =
      typeof body.playerName === "string" ? body.playerName.trim() : "";
    const rawPin = typeof body.pin === "string" ? body.pin.trim() : "";
    const callerUid = getVerifiedUidFromReq(req);
    const callerId =
      typeof req.headers["x-player-id"] === "string"
        ? req.headers["x-player-id"].trim().slice(0, 48)
        : "";
    const callerSecret =
      typeof req.headers["x-seat-secret"] === "string"
        ? req.headers["x-seat-secret"].trim().slice(0, 64)
        : "";

    if (callerUid) {
      const uidSeat = ctx.state.players.find(
        (p) => !p.isBot && ctx.playerUids.get(p.id) === callerUid,
      );
      if (
        uidSeat &&
        (!cleanName || uidSeat.name.trim().toLowerCase() === cleanName.toLowerCase())
      ) {
        const { seatSecret, reusedSession } = prepareSeatForDeviceTakeover(
          ctx,
          uidSeat.id,
          req,
        );
        res.json({
          ok: true,
          roomId: ctx.state.roomId,
          playerId: uidSeat.id,
          seatSecret,
          reusedSession,
          playerName: uidSeat.name,
          avatar: uidSeat.avatar ?? "default",
        });
        return;
      }
    }

    if (!cleanName) {
      res.status(400).json({ ok: false, error: "请输入你在牌桌中的昵称" });
      return;
    }

    const targetLower = cleanName.toLowerCase();
    const candidates = ctx.state.players.filter(
      (p) => !p.isBot && p.name.trim().toLowerCase() === targetLower,
    );
    if (candidates.length === 0) {
      res.status(404).json({
        ok: false,
        error: `牌桌 ${ctx.state.roomId} 中未找到昵称为「${cleanName}」的保留座位（若此前已选择「彻底退座」，座位与口令已清除，可直接点击「进入」重新入座）`,
      });
      return;
    }

    // Same-device owner bypasses PIN requirement when presenting matching seat secret
    const sameDeviceSeat = candidates.find((p) => {
      if (callerId !== p.id) return false;
      const stored = ctx.seatSecrets.get(p.id) ?? null;
      return Boolean(stored && secretsMatch(stored, callerSecret));
    });
    if (sameDeviceSeat) {
      const { seatSecret, reusedSession } = prepareSeatForDeviceTakeover(
        ctx,
        sameDeviceSeat.id,
        req,
      );
      res.json({
        ok: true,
        roomId: ctx.state.roomId,
        playerId: sameDeviceSeat.id,
        seatSecret,
        reusedSession,
        playerName: sameDeviceSeat.name,
        avatar: sameDeviceSeat.avatar ?? "default",
      });
      return;
    }

    if (!isValidSeatPin(rawPin)) {
      res.status(400).json({ ok: false, error: "请输入 4 位数字接管口令" });
      return;
    }

    // Prefer a candidate that has a seat PIN configured
    const targetPlayer =
      candidates.find((p) => deviceHandoff.hasSeatPin(ctx.state.roomId, p.id)) ??
      candidates[0];
    const verified = deviceHandoff.verifySeatPin(
      ctx.state.roomId,
      targetPlayer.id,
      rawPin,
    );
    if (!verified.ok) {
      res.status(verified.locked ? 429 : 403).json({
        ok: false,
        error: verified.error ?? "接管口令校验失败",
      });
      return;
    }

    const { seatSecret, reusedSession } = prepareSeatForDeviceTakeover(
      ctx,
      targetPlayer.id,
      req,
    );
    res.json({
      ok: true,
      roomId: ctx.state.roomId,
      playerId: targetPlayer.id,
      seatSecret,
      reusedSession,
      playerName: targetPlayer.name,
      avatar: targetPlayer.avatar ?? "default",
    });
  });

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (err instanceof SyntaxError && "body" in err) {
        res.status(400).json({ error: "无效的 JSON 请求体" });
        return;
      }
      next(err);
    },
  );

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = resolveDistDir();
    app.use(express.static(distDir, { maxAge: "1h", index: false }));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: "/ws",
    maxPayload: 64 * 1024,
    perMessageDeflate: WS_PER_MESSAGE_DEFLATE,
    verifyClient: (info, done) => {
      if (!ALLOWED_CORS_ORIGINS) {
        done(true);
        return;
      }
      const origin = info.origin || info.req.headers.origin;
      if (origin && ALLOWED_CORS_ORIGINS.has(origin)) {
        done(true);
        return;
      }
      done(false, 403, "Forbidden Origin");
    },
  });

  wss.on("connection", (ws, req) => {
    const wsKey = `ws_${crypto.randomBytes(6).toString("hex")}`;
    const session: ClientSession = {
      ws,
      isAlive: true,
      roomId: null,
      playerId: null,
      clientPlayerId: null,
      ownerSecret: null,
      roomSeats: new Map(),
      verifiedUid: null,
      lastChatAt: 0,
      nudgeCooldowns: new Map(),
      supportsHandHistorySync: clientSupportsHandHistorySync(req.url),
      handHistorySync: null,
    };
    sessions.set(ws, session);

    ws.on("pong", () => {
      session.isAlive = true;
    });

    sendJson(ws, {
      type: "rooms_update",
      rooms: getRoomSummaries(sessionToRoomViewer(session)),
    });
    sendJson(ws, {
      type: "leaderboard_update",
      entries: leaderboard.getRankedList(30),
    });

    ws.on("message", (raw) => {
      session.isAlive = true;
      runtimeMetrics.wsMessagesHandled += 1;
      const wsRate = wsMessageLimiter.consume(wsKey);
      if (!wsRate.allowed) {
        runtimeMetrics.rateLimitRejections += 1;
        sendJson(ws, { type: "error", message: "操作频率过高，请稍后再试" });
        return;
      }

      try {
        let msg: ClientWsMessage;
        try {
          const parsed: unknown = JSON.parse(raw.toString());
          if (
            !parsed ||
            typeof parsed !== "object" ||
            typeof (parsed as { type?: unknown }).type !== "string"
          ) {
            sendJson(ws, { type: "error", message: "无效的消息格式" });
            return;
          }
          msg = parsed as ClientWsMessage;
        } catch {
          sendJson(ws, { type: "error", message: "无效的消息格式" });
          return;
        }

        if (msg.type === "ping") {
          sendJson(ws, { type: "pong" });
          return;
        }

        if (msg.type === "identify_client") {
          if (typeof msg.playerId === "string" && msg.playerId.trim()) {
            session.clientPlayerId = msg.playerId.trim().slice(0, 48);
          }
          if (typeof msg.ownerSecret === "string" && msg.ownerSecret.trim()) {
            session.ownerSecret = msg.ownerSecret.trim().slice(0, 64);
          }
          if (typeof msg.authToken === "string" && msg.authToken.trim()) {
            session.verifiedUid =
              authStore.verifySessionToken(msg.authToken)?.uid ?? null;
          } else if (msg.authToken === "") {
            session.verifiedUid = null;
          }
          if (msg.roomSeats && typeof msg.roomSeats === "object") {
            const nextSeats = new Map<
              string,
              { playerId: string; seatSecret: string }
            >();
            for (const [rawRoomId, cred] of Object.entries(msg.roomSeats)) {
              const rId = normalizeRoomId(rawRoomId);
              if (
                !rId ||
                !cred ||
                typeof cred.playerId !== "string" ||
                typeof cred.seatSecret !== "string"
              ) {
                continue;
              }
              const pId = cred.playerId.trim().slice(0, 48);
              const sec = cred.seatSecret.trim().slice(0, 64);
              if (pId && sec) {
                nextSeats.set(rId, { playerId: pId, seatSecret: sec });
              }
            }
            session.roomSeats = nextSeats;
          }
          sendJson(ws, {
            type: "rooms_update",
            rooms: getRoomSummaries(sessionToRoomViewer(session)),
          });
          return;
        }

        if (msg.type === "create_room") {
          const wsAuthUid =
            typeof msg.authToken === "string"
              ? (authStore.verifySessionToken(msg.authToken)?.uid ?? null)
              : session.verifiedUid;
          const wsCreatorSecret =
            typeof msg.ownerSecret === "string" && msg.ownerSecret.trim()
              ? msg.ownerSecret.trim().slice(0, 64)
              : session.ownerSecret;
          const wsCreatorId = session.playerId ?? session.clientPlayerId;
          const created = createCustomRoom({
            tableName:
              typeof msg.tableName === "string" ? msg.tableName : undefined,
            roomId: typeof msg.roomId === "string" ? msg.roomId : undefined,
            smallBlind:
              typeof msg.smallBlind === "number" ? msg.smallBlind : undefined,
            bigBlind:
              typeof msg.bigBlind === "number" ? msg.bigBlind : undefined,
            ante: typeof msg.ante === "number" ? msg.ante : undefined,
            anteMode:
              msg.anteMode === "none" ||
              msg.anteMode === "bb_ante" ||
              msg.anteMode === "classic_ante"
                ? msg.anteMode
                : undefined,
            blindSchedule:
              msg.blindSchedule && typeof msg.blindSchedule === "object"
                ? msg.blindSchedule
                : undefined,
            squidGame:
              msg.squidGame && typeof msg.squidGame === "object"
                ? msg.squidGame
                : undefined,
            bonusGames:
              msg.bonusGames && typeof msg.bonusGames === "object"
                ? msg.bonusGames
                : undefined,
            startingChips:
              typeof msg.startingChips === "number"
                ? msg.startingChips
                : undefined,
            turnTimeoutSec:
              typeof msg.turnTimeoutSec === "number"
                ? msg.turnTimeoutSec
                : undefined,
            allowRebuy:
              typeof msg.allowRebuy === "boolean" ? msg.allowRebuy : undefined,
            allowCustomRebuy:
              typeof msg.allowCustomRebuy === "boolean"
                ? msg.allowCustomRebuy
                : undefined,
            botAutoReveal:
              typeof msg.botAutoReveal === "boolean"
                ? msg.botAutoReveal
                : undefined,
            hideBotPersonality:
              typeof msg.hideBotPersonality === "boolean"
                ? msg.hideBotPersonality
                : undefined,
            defaultBotStrategyMode: isBotStrategyMode(msg.defaultBotStrategyMode)
              ? msg.defaultBotStrategyMode
              : undefined,
            creatorId: wsCreatorId,
            creatorSecret: wsCreatorSecret,
            creatorUid: wsAuthUid,
          });
          if (!created.ok) {
            sendJson(ws, { type: "error", message: created.error });
            return;
          }
          broadcastRoomsList();
          return;
        }

        if (msg.type === "delete_room") {
          if (typeof msg.roomId !== "string") {
            sendJson(ws, { type: "error", message: "缺少牌桌编号" });
            return;
          }
          const targetId = normalizeRoomId(msg.roomId);
          const targetCtx = rooms.get(targetId);
          if (!targetCtx) {
            sendJson(ws, { type: "error", message: "牌桌不存在或已被删除" });
            return;
          }
          const roomCred = session.roomSeats.get(targetId);
          const authCheck = canRequesterDeleteRoom(
            targetCtx,
            session.playerId ?? roomCred?.playerId ?? session.clientPlayerId,
            roomCred?.seatSecret ?? null,
            true,
            { ownerSecret: session.ownerSecret, uid: session.verifiedUid },
          );
          if (!authCheck.ok) {
            sendJson(ws, {
              type: "error",
              message: authCheck.error ?? "无权删除牌桌",
            });
            return;
          }
          const result = deleteRoomById(targetId);
          if (!result.ok) {
            sendJson(ws, {
              type: "error",
              message: result.error ?? "删除牌桌失败",
            });
          }
          return;
        }

        if (msg.type === "join_room") {
          if (
            typeof msg.playerName !== "string" ||
            typeof msg.playerId !== "string"
          ) {
            sendJson(ws, { type: "error", message: "缺少有效的玩家信息" });
            return;
          }
          const cleanName = msg.playerName.trim().slice(0, 18);
          const cleanId = msg.playerId.trim().slice(0, 48);
          if (!cleanName || !cleanId) {
            sendJson(ws, { type: "error", message: "请输入有效的玩家昵称" });
            return;
          }
          if (cleanId.startsWith("bot_")) {
            sendJson(ws, { type: "error", message: "无效的玩家身份标识" });
            return;
          }

          const targetRoomId =
            normalizeRoomId(
              typeof msg.roomId === "string" ? msg.roomId : "CLUB01",
            ) || "CLUB01";
          const ctx = getOrCreateRoom(targetRoomId);
          if (!ctx) {
            sendJson(ws, {
              type: "error",
              message: "当前在线牌桌数量已达上限",
            });
            return;
          }

          const verifiedAccount =
            typeof msg.authToken === "string"
              ? authStore.verifySessionToken(msg.authToken)
              : null;
          const verifiedUid = verifiedAccount?.uid ?? null;
          session.verifiedUid = verifiedUid;

          const incomingSecret =
            typeof msg.seatSecret === "string"
              ? msg.seatSecret.trim().slice(0, 64)
              : "";
          const incomingOwnerSecret =
            typeof msg.ownerSecret === "string" && msg.ownerSecret.trim()
              ? msg.ownerSecret.trim().slice(0, 64)
              : null;
          if (incomingOwnerSecret) {
            session.ownerSecret = incomingOwnerSecret;
          }
          pruneExpiredPendingSeatSecrets(ctx);

          const syncCreatorAndDepartedOnRebind = (
            oldId: string,
            newId: string,
            nextSecret: string,
          ) => {
            if (ctx.creatorId === oldId) {
              ctx.creatorId = newId;
              if (nextSecret) {
                ctx.creatorSecret = nextSecret;
              }
              if (verifiedUid && !ctx.creatorUid) {
                ctx.creatorUid = verifiedUid;
              }
            }
            for (const dep of ctx.departedContributors) {
              if (dep.playerId === oldId) {
                dep.playerId = newId;
              }
            }
          };

          // Deduplicate same authenticated user OR same-nickname + 4-digit seat PIN takeover from another device
          let existingPlayer = ctx.state.players.find((p) => p.id === cleanId);
          let pinReclaimedSeat = false;
          if (!existingPlayer && verifiedUid) {
            const sameAccountSeat = ctx.state.players.find(
              (p) => !p.isBot && ctx.playerUids.get(p.id) === verifiedUid,
            );
            if (sameAccountSeat) {
              const oldId = sameAccountSeat.id;
              const oldKey = `${targetRoomId}:${oldId}`;
              const oldTimer = disconnectTimers.get(oldKey);
              if (oldTimer) {
                clearTimeout(oldTimer);
                disconnectTimers.delete(oldKey);
              }
              for (const other of sessions.values()) {
                if (
                  other !== session &&
                  other.roomId === targetRoomId &&
                  other.playerId === oldId
                ) {
                  other.handHistorySync = null;
                  evictReplacedSession(other, targetRoomId, {
                    openReadyState: WebSocket.OPEN,
                    closedReadyState: WebSocket.CLOSED,
                  });
                }
              }
              if (rebindPlayerIdInTable(ctx.state, oldId, cleanId)) {
                ctx.seatSecrets.delete(oldId);
                ctx.pendingSeatSecrets.delete(oldId);
                if (incomingSecret) {
                  ctx.seatSecrets.set(cleanId, incomingSecret);
                }
                ctx.playerUids.delete(oldId);
                ctx.playerUids.set(cleanId, verifiedUid);
                const prevTimeouts = ctx.consecutiveTimeouts.get(oldId);
                ctx.consecutiveTimeouts.delete(oldId);
                if (prevTimeouts !== undefined) {
                  ctx.consecutiveTimeouts.set(cleanId, prevTimeouts);
                }
                const prevDeparted = ctx.departedChips.get(oldId);
                if (prevDeparted !== undefined) {
                  ctx.departedChips.delete(oldId);
                  ctx.departedChips.set(cleanId, prevDeparted);
                }
                deviceHandoff.migrateSeatPin(targetRoomId, oldId, cleanId);
                syncCreatorAndDepartedOnRebind(oldId, cleanId, incomingSecret);
                existingPlayer = sameAccountSeat;
              }
            }
          }

          // Cross-device PIN takeover directly from SeatEntryModal / join_room:
          // If a seated human in this room has the same nickname and a 4-digit seat PIN configured,
          // entering the matching 4-digit PIN reclaims that exact seat (chips, hole cards, squid count, host)
          // and evicts the old device instead of creating a duplicate player.
          if (!existingPlayer) {
            const cleanNameLower = cleanName.toLowerCase();
            const pinProtectedSeat = ctx.state.players.find(
              (p) =>
                !p.isBot &&
                p.name.trim().toLowerCase() === cleanNameLower &&
                deviceHandoff.hasSeatPin(targetRoomId, p.id),
            );
            if (pinProtectedSeat) {
              const incomingPin =
                typeof msg.seatPin === "string" ? msg.seatPin.trim() : "";
              if (!incomingPin) {
                sendJson(ws, {
                  type: "error",
                  message: `昵称「${pinProtectedSeat.name}」已在本桌设置 4 位换机口令，如需接管原座位请填写口令，或更换其他昵称入座`,
                });
                return;
              }
              const verifiedPin = deviceHandoff.verifySeatPin(
                targetRoomId,
                pinProtectedSeat.id,
                incomingPin,
              );
              if (!verifiedPin.ok) {
                sendJson(ws, {
                  type: "error",
                  message: verifiedPin.error ?? "接管口令不正确，无法接管该座位",
                });
                return;
              }
              const oldId = pinProtectedSeat.id;
              const oldKey = `${targetRoomId}:${oldId}`;
              const oldTimer = disconnectTimers.get(oldKey);
              if (oldTimer) {
                clearTimeout(oldTimer);
                disconnectTimers.delete(oldKey);
              }
              for (const other of sessions.values()) {
                if (
                  other !== session &&
                  other.roomId === targetRoomId &&
                  other.playerId === oldId
                ) {
                  other.handHistorySync = null;
                  evictReplacedSession(other, targetRoomId, {
                    openReadyState: WebSocket.OPEN,
                    closedReadyState: WebSocket.CLOSED,
                  });
                }
              }
              if (rebindPlayerIdInTable(ctx.state, oldId, cleanId)) {
                ctx.seatSecrets.delete(oldId);
                ctx.pendingSeatSecrets.delete(oldId);
                if (incomingSecret) {
                  ctx.seatSecrets.set(cleanId, incomingSecret);
                }
                const prevUid = ctx.playerUids.get(oldId);
                ctx.playerUids.delete(oldId);
                if (verifiedUid) {
                  ctx.playerUids.set(cleanId, verifiedUid);
                } else if (prevUid) {
                  ctx.playerUids.set(cleanId, prevUid);
                }
                const prevTimeouts = ctx.consecutiveTimeouts.get(oldId);
                ctx.consecutiveTimeouts.delete(oldId);
                if (prevTimeouts !== undefined) {
                  ctx.consecutiveTimeouts.set(cleanId, prevTimeouts);
                }
                const prevDeparted = ctx.departedChips.get(oldId);
                if (prevDeparted !== undefined) {
                  ctx.departedChips.delete(oldId);
                  ctx.departedChips.set(cleanId, prevDeparted);
                }
                deviceHandoff.migrateSeatPin(targetRoomId, oldId, cleanId);
                syncCreatorAndDepartedOnRebind(oldId, cleanId, incomingSecret);
                existingPlayer = pinProtectedSeat;
                pinReclaimedSeat = true;
              }
            }
          }

          if (existingPlayer?.isBot) {
            sendJson(ws, { type: "error", message: "不可接管陪练 AI 座位" });
            return;
          }

          const storedSecret = ctx.seatSecrets.get(cleanId);
          const pendingSeat = ctx.pendingSeatSecrets.get(cleanId);
          const matchedPendingHandoff = Boolean(
            pendingSeat &&
              pendingSeat.expiresAt > Date.now() &&
              secretsMatch(pendingSeat.secret, incomingSecret),
          );

          if (existingPlayer) {
            const sameVerifiedOwner =
              Boolean(verifiedUid) &&
              ctx.playerUids.get(cleanId) === verifiedUid;
            if (
              storedSecret &&
              !sameVerifiedOwner &&
              !matchedPendingHandoff &&
              !secretsMatch(storedSecret, incomingSecret)
            ) {
              sendJson(ws, {
                type: "error",
                message: "该座位已被其他会话占用",
              });
              return;
            }
            if (!storedSecret && !sameVerifiedOwner && !matchedPendingHandoff) {
              for (const other of sessions.values()) {
                if (
                  other !== session &&
                  other.ws.readyState === WebSocket.OPEN &&
                  other.roomId === targetRoomId &&
                  other.playerId === cleanId
                ) {
                  sendJson(ws, {
                    type: "error",
                    message: "该玩家已在牌桌在线，请勿重复登录",
                  });
                  return;
                }
              }
            } else {
              // Promote pending handoff secret atomically ONLY when the new WS actually connects,
              // keeping creator ownership synced and evicting only OTHER sockets (never self!).
              if (matchedPendingHandoff && incomingSecret) {
                ctx.seatSecrets.set(cleanId, incomingSecret);
                ctx.pendingSeatSecrets.delete(cleanId);
                if (ctx.creatorId === cleanId) {
                  ctx.creatorSecret = incomingSecret;
                  if (verifiedUid && !ctx.creatorUid) {
                    ctx.creatorUid = verifiedUid;
                  }
                }
              }
              for (const other of sessions.values()) {
                if (
                  other !== session &&
                  other.roomId === targetRoomId &&
                  other.playerId === cleanId
                ) {
                  other.handHistorySync = null;
                  evictReplacedSession(other, targetRoomId, {
                    openReadyState: WebSocket.OPEN,
                    closedReadyState: WebSocket.CLOSED,
                  });
                }
              }
              if (sameVerifiedOwner && incomingSecret) {
                ctx.seatSecrets.set(cleanId, incomingSecret);
                if (ctx.creatorId === cleanId) {
                  ctx.creatorSecret = incomingSecret;
                  if (verifiedUid && !ctx.creatorUid) {
                    ctx.creatorUid = verifiedUid;
                  }
                }
              }
            }
          }

          if (session.roomId && session.roomId !== targetRoomId) {
            cleanupPlayerFromCurrentRoom(session, true);
          }

          const key = `${targetRoomId}:${cleanId}`;
          const pendingDisconnect = disconnectTimers.get(key);
          if (pendingDisconnect) {
            clearTimeout(pendingDisconnect);
            disconnectTimers.delete(key);
          }

          const lbProfile = leaderboard.getPlayerProfile(
            cleanName,
            verifiedUid,
          );
          let authoritativeAch: AchievementId[];
          let authoritativeDates: AchievementDatesMap;
          let authoritativeStreak: number;

          if (verifiedAccount) {
            authoritativeAch = sanitizeAchievementIds([
              ...verifiedAccount.achievements,
              ...lbProfile.achievements,
            ]);
            authoritativeDates = {
              ...lbProfile.achievementDates,
              ...verifiedAccount.achievementDates,
            };
            authoritativeStreak = Math.max(
              verifiedAccount.currentWinStreak,
              lbProfile.currentWinStreak,
            );
          } else {
            authoritativeAch = sanitizeAchievementIds(lbProfile.achievements);
            authoritativeDates = sanitizeAchievementDates(
              lbProfile.achievementDates,
            );
            authoritativeStreak = lbProfile.currentWinStreak;
          }

          const resolvedAvatar =
            typeof msg.avatar === "string"
              ? sanitizeAvatar(msg.avatar)
              : verifiedAccount?.avatar
                ? sanitizeAvatar(verifiedAccount.avatar)
                : lbProfile.avatar
                  ? sanitizeAvatar(lbProfile.avatar)
                  : "default";
          const incomingEquipped = sanitizeEquippedAchievement(
            msg.equippedAchievement,
          );
          const resolvedEquipped =
            incomingEquipped ??
            verifiedAccount?.equippedAchievement ??
            lbProfile.equippedAchievement;

          let leaderboardDirty = false;
          if (
            leaderboard.syncPlayerAvatar(cleanName, resolvedAvatar, verifiedUid)
          ) {
            leaderboardDirty = true;
          }
          if (
            leaderboard.syncPlayerEquippedAchievement(
              cleanName,
              resolvedEquipped,
              verifiedUid,
            )
          ) {
            leaderboardDirty = true;
          }
          if (leaderboardDirty) {
            broadcastLeaderboard();
          }

          const resolvedLevel = computePlayerLevel({
            achievements: authoritativeAch,
            handsPlayed: Math.max(
              verifiedAccount?.handsPlayed ?? 0,
              lbProfile.handsPlayed,
            ),
            handsWon: Math.max(
              verifiedAccount?.handsWon ?? 0,
              lbProfile.handsWon,
            ),
            points: Math.max(verifiedAccount?.points ?? 1000, lbProfile.points),
            explicitLevel: lbProfile.level,
          }).level;

          const rememberedChips = !ctx.state.allowRebuy
            ? (ctx.departedChips.get(cleanId) ??
              (verifiedUid
                ? ctx.departedChips.get(`uid:${verifiedUid}`)
                : undefined))
            : undefined;

          const effectiveAvatar =
            pinReclaimedSeat &&
            existingPlayer?.avatar &&
            existingPlayer.avatar !== "default" &&
            resolvedAvatar === "default"
              ? existingPlayer.avatar
              : resolvedAvatar;

          const res = addPlayerToTable(ctx.state, {
            id: cleanId,
            name: cleanName,
            chips: rememberedChips,
            avatar: effectiveAvatar,
            achievements: authoritativeAch,
            achievementDates: authoritativeDates,
            equippedAchievement: resolvedEquipped,
            winStreak: authoritativeStreak,
            level: resolvedLevel,
          });

          if (!res.ok) {
            sendJson(ws, {
              type: "error",
              message: res.error ?? "无法加入牌桌",
            });
            return;
          }

          if (incomingSecret && !ctx.seatSecrets.has(cleanId)) {
            ctx.seatSecrets.set(cleanId, incomingSecret);
          }
          if (incomingSecret) {
            session.roomSeats.set(targetRoomId, {
              playerId: cleanId,
              seatSecret: incomingSecret,
            });
          }
          if (!session.clientPlayerId) {
            session.clientPlayerId = cleanId;
          }
          if (
            !pinReclaimedSeat &&
            typeof msg.seatPin === "string" &&
            isValidSeatPin(msg.seatPin)
          ) {
            deviceHandoff.setSeatPin(targetRoomId, cleanId, msg.seatPin);
          }
          if (verifiedUid) {
            ctx.playerUids.set(cleanId, verifiedUid);
          }
          const warmStats =
            verifiedAccount?.behaviorStats ?? lbProfile.behaviorStats ?? null;
          if (warmStats) {
            ctx.opponentProfiler.seedPriorFromBehaviorStats(cleanId, warmStats);
          }
          ctx.consecutiveTimeouts.set(cleanId, 0);

          session.roomId = targetRoomId;
          session.playerId = cleanId;
          session.handHistorySync = null;
          syncPauseEligibility(ctx, "有新玩家入座，已自动解除暂停");
          flushRoomSnapshotNow(ctx);
          broadcastRoomState(ctx);
          sendJson(ws, {
            type: "chat_history",
            roomId: ctx.state.roomId,
            messages: ctx.chatHistory,
          });
          sendJson(ws, {
            type: "bot_chat_status",
            roomId: ctx.state.roomId,
            status: getBotChatStatus(ctx),
          });
          broadcastRoomsList();
          return;
        }

        if (msg.type === "leave_room") {
          const isSitOut = msg.mode === "sit_out";
          if (!isSitOut && session.roomId) {
            session.roomSeats.delete(session.roomId);
          }
          cleanupPlayerFromCurrentRoom(session, !isSitOut);
          return;
        }

        if (!session.roomId || !session.playerId) {
          sendJson(ws, { type: "error", message: "请先加入一个牌桌" });
          return;
        }

        const ctx = rooms.get(session.roomId);
        if (!ctx) {
          sendJson(ws, { type: "error", message: "牌桌不存在" });
          return;
        }

        if (msg.type === "update_profile") {
          const seatPlayer = ctx.state.players.find(
            (p) => p.id === session.playerId && !p.isBot,
          );
          if (!seatPlayer) return;
          let changed = false;
          let lbDirty = false;
          if (typeof msg.playerName === "string") {
            const nextName = msg.playerName.trim().slice(0, 18);
            if (nextName && nextName !== seatPlayer.name) {
              seatPlayer.name = nextName;
              changed = true;
            }
          }
          if (typeof msg.avatar === "string") {
            const nextAvatar = sanitizeAvatar(msg.avatar);
            if (nextAvatar !== seatPlayer.avatar) {
              seatPlayer.avatar = nextAvatar;
              changed = true;
              if (
                leaderboard.syncPlayerAvatar(
                  seatPlayer.name,
                  nextAvatar,
                  session.verifiedUid,
                )
              ) {
                lbDirty = true;
              }
            }
          }
          if (msg.equippedAchievement !== undefined) {
            const safeEquipped = sanitizeEquippedAchievement(
              msg.equippedAchievement,
            );
            if (
              safeEquipped &&
              safeEquipped !== seatPlayer.equippedAchievement
            ) {
              seatPlayer.equippedAchievement = safeEquipped;
              changed = true;
              if (
                leaderboard.syncPlayerEquippedAchievement(
                  seatPlayer.name,
                  safeEquipped,
                  session.verifiedUid,
                )
              ) {
                lbDirty = true;
              }
            }
          }
          if (changed) broadcastRoomState(ctx);
          if (lbDirty) broadcastLeaderboard();
          return;
        }

        const isRoomHost =
          !ctx.state.hostId || ctx.state.hostId === session.playerId;

        if (msg.type === "start_hand") {
          if (ctx.state.isPaused) {
            sendJson(ws, {
              type: "error",
              message: "牌局已暂停，请先点击继续后再开局",
            });
            return;
          }
          const previewDealer = resolveNextHandSeats(ctx.state).dealerSeatIndex;
          const starter = resolveNextHandStarter(ctx.state, previewDealer);
          if (
            starter.starterPlayerId &&
            starter.starterPlayerId !== session.playerId
          ) {
            sendJson(ws, {
              type: "error",
              message: starter.isDealerControlled
                ? starter.starterPlayerName
                  ? `当前由庄位「${starter.starterPlayerName}」决定是否提前开启下一局`
                  : "当前由庄位决定是否提前开启下一局"
                : "仅房主或庄位可提前开启下一局",
            });
            return;
          }
          autoRebuyBustedBots(ctx.state);
          if (!canStartHand(ctx.state)) {
            sendJson(ws, {
              type: "error",
              message: "至少需要 2 名有筹码的玩家才能开始",
            });
            return;
          }
          ctx.departedContributors = [];
          const started = startNewHand(ctx.state, cryptoRng, Date.now(), {
            stepAllIn: true,
            intRng: cryptoIntRng,
          });
          if (!started.ok) {
            sendJson(ws, {
              type: "error",
              message: started.error ?? "无法开始牌局",
            });
            return;
          }
          broadcastRoomState(ctx);
          broadcastRoomsList();
          return;
        }

        if (msg.type === "player_action") {
          if (ctx.state.isPaused) {
            sendJson(ws, {
              type: "error",
              message: "牌局已暂停，请先继续后再行动",
            });
            return;
          }
          if (
            !msg.action ||
            typeof msg.action !== "object" ||
            typeof msg.action.type !== "string"
          ) {
            sendJson(ws, { type: "error", message: "操作格式无效" });
            return;
          }
          if (
            msg.action.type !== "fold" &&
            msg.action.type !== "check" &&
            msg.action.type !== "call" &&
            msg.action.type !== "raise"
          ) {
            sendJson(ws, { type: "error", message: "未知操作类型" });
            return;
          }
          const availBefore = getAvailableActions(ctx.state, session.playerId);
          let validatedAction = msg.action;
          let canObserve = false;
          if (availBefore) {
            if (msg.action.type === "fold" && availBefore.canFold) {
              canObserve = true;
            } else if (msg.action.type === "check" && availBefore.canCheck) {
              canObserve = true;
            } else if (msg.action.type === "call") {
              canObserve = true;
            } else if (
              msg.action.type === "raise" &&
              availBefore.canRaise &&
              (msg.action.amount === undefined ||
                (typeof msg.action.amount === "number" && Number.isFinite(msg.action.amount)))
            ) {
              const targetBet = Math.floor(msg.action.amount ?? availBefore.minRaiseTo);
              const clampedTarget = Math.max(
                availBefore.minRaiseTo,
                Math.min(availBefore.maxRaiseTo, targetBet),
              );
              validatedAction = { type: "raise", amount: clampedTarget };
              canObserve = true;
            }
          }
          if (canObserve) {
            ctx.opponentProfiler.observeAction(
              ctx.state,
              session.playerId,
              validatedAction,
            );
          }
          const res = applyPlayerAction(
            ctx.state,
            session.playerId,
            msg.action,
            Date.now(),
            {
              stepAllIn: true,
            },
          );
          if (!res.ok) {
            sendJson(ws, { type: "error", message: res.error ?? "操作无效" });
            return;
          }
          ctx.consecutiveTimeouts.set(session.playerId, 0);
          broadcastRoomState(ctx);
          return;
        }

        if (msg.type === "reveal_cards") {
          const res = revealPlayerCards(ctx.state, session.playerId);
          if (!res.ok) {
            sendJson(ws, {
              type: "error",
              message: res.error ?? "当前无法亮牌",
            });
            return;
          }
          persistCompletedHandRecord(
            sharedDb,
            ctx.state.roomId,
            ctx.state.handHistory,
            ctx.state.handNumber,
            MAX_STORED_HANDS_PER_ROOM,
            buildHandArchiveMeta(ctx),
          );
          broadcastRoomState(ctx);
          return;
        }

        if (msg.type === "nudge_player") {
          if (typeof msg.targetPlayerId !== "string") return;
          const sender = ctx.state.players.find(
            (p) => p.id === session.playerId,
          );
          const target = ctx.state.players.find(
            (p) => p.id === msg.targetPlayerId,
          );
          if (!sender || !target || sender.id === target.id) return;

          const now = Date.now();
          for (const [k, ts] of session.nudgeCooldowns.entries()) {
            if (now - ts > 15_000) session.nudgeCooldowns.delete(k);
          }
          const lastAt = session.nudgeCooldowns.get(target.id) ?? 0;
          if (now - lastAt < 3500) {
            sendJson(ws, { type: "error", message: "催促冷却中，请稍后再试" });
            return;
          }
          session.nudgeCooldowns.set(target.id, now);
          const phrase =
            NUDGE_PHRASES[crypto.randomInt(0, NUDGE_PHRASES.length)];
          broadcastRoomNudge(ctx, {
            fromPlayerId: sender.id,
            fromPlayerName: sender.name,
            targetPlayerId: target.id,
            targetPlayerName: target.name,
            message: `${sender.name}：${phrase}`,
            createdAt: now,
          });
          if (target.isBot) {
            scheduleBotChatReaction(ctx, {
              kind: "nudge",
              fromName: sender.name,
              targetBotId: target.id,
            });
          }
          return;
        }

        if (msg.type === "toggle_auto_next") {
          ctx.state.autoNextHandEnabled = Boolean(msg.enabled);
          if (ctx.state.phase === "showdown") {
            const hasFundedHuman = ctx.state.players.some(
              (p) => !p.isBot && p.connected && p.chips > 0,
            );
            const botsCanRebuy = canBotsAutoRebuy(ctx.state);
            const potentialCount = ctx.state.players.filter(
              (p) => p.chips > 0 || (botsCanRebuy && p.isBot),
            ).length;
            if (ctx.state.isPaused) {
              ctx.state.nextHandAt = null;
              ctx.state.pausedNextHandRemainingMs =
                ctx.state.autoNextHandEnabled &&
                hasFundedHuman &&
                potentialCount >= 2
                  ? (ctx.state.pausedNextHandRemainingMs ??
                    AUTO_NEXT_HAND_DELAY_MS)
                  : null;
            } else {
              ctx.state.nextHandAt =
                ctx.state.autoNextHandEnabled &&
                hasFundedHuman &&
                potentialCount >= 2
                  ? Date.now() + AUTO_NEXT_HAND_DELAY_MS
                  : null;
            }
          }
          broadcastRoomState(ctx);
          return;
        }

        if (msg.type === "toggle_pause") {
          if (!canPauseSoloBotTable(ctx.state, session.playerId)) {
            sendJson(ws, {
              type: "error",
              message: "仅在除你以外全部为陪练时可使用暂停功能",
            });
            return;
          }
          const targetPaused =
            typeof msg.paused === "boolean" ? msg.paused : !ctx.state.isPaused;
          const res = setTablePaused(ctx.state, targetPaused, Date.now());
          if (!res.ok) {
            sendJson(ws, {
              type: "error",
              message: res.error ?? "当前无法切换暂停状态",
            });
            return;
          }
          if (res.changed) {
            if (ctx.state.isPaused) {
              clearRoomTimers(ctx);
              ctx.state.actionLog.unshift("已暂停牌局 · 全局读秒与行动已冻结");
            } else {
              ctx.state.actionLog.unshift("已恢复牌局 · 继续进行");
            }
            if (ctx.state.actionLog.length > 24) {
              ctx.state.actionLog.length = 24;
            }
            broadcastRoomState(ctx);
          }
          return;
        }

        if (msg.type === "add_bot") {
          if (!isRoomHost) {
            sendJson(ws, { type: "error", message: "仅房主可添加陪练" });
            return;
          }
          const requestedPersonality =
            msg.personality === "random" || isBotPersonalityName(msg.personality)
              ? msg.personality
              : undefined;
          const requestedMode = isBotStrategyMode(msg.strategyMode)
            ? msg.strategyMode
            : undefined;
          const customName =
            typeof msg.customName === "string" ? msg.customName : undefined;
          const added = addSingleBotToRoom(ctx, {
            personality: requestedPersonality,
            strategyMode: requestedMode,
            customName,
          });
          if (!added.ok) {
            sendJson(ws, {
              type: "error",
              message: added.error ?? "无法添加陪练",
            });
            return;
          }
          broadcastRoomState(ctx);
          broadcastRoomsList();
          return;
        }

        if (msg.type === "fill_bots") {
          if (!isRoomHost) {
            sendJson(ws, { type: "error", message: "仅房主可一键补满陪练" });
            return;
          }
          if (
            ctx.state.phase !== "waiting" &&
            ctx.state.phase !== "showdown"
          ) {
            sendJson(ws, {
              type: "error",
              message: "请在本局结束后再一键补满陪练",
            });
            return;
          }
          const targetCount = Math.max(
            2,
            Math.min(9, Math.floor(Number(msg.targetCount) || 6)),
          );
          const fillMode: BotFillMode =
            msg.mode === "random" || msg.mode === "specific"
              ? msg.mode
              : "mixed";
          const specificPersonality = isBotPersonalityName(msg.personality)
            ? msg.personality
            : undefined;
          const requestedMode = isBotStrategyMode(msg.strategyMode)
            ? msg.strategyMode
            : undefined;
          let addedAny = false;
          while (ctx.state.players.length < targetCount) {
            const added = addSingleBotToRoom(ctx, {
              personality:
                fillMode === "random"
                  ? "random"
                  : fillMode === "specific" && specificPersonality
                    ? specificPersonality
                    : undefined,
              strategyMode: requestedMode,
            });
            if (!added.ok) break;
            addedAny = true;
          }
          if (addedAny) {
            broadcastRoomState(ctx);
            broadcastRoomsList();
          }
          return;
        }

        if (msg.type === "update_bot_settings") {
          if (!isRoomHost) {
            sendJson(ws, { type: "error", message: "仅房主可修改陪练风格配置" });
            return;
          }
          // Validate target botId up front before mutating any room state
          const targetBotId =
            typeof msg.botId === "string" && msg.botId.trim()
              ? msg.botId.trim()
              : null;
          const targetBot = targetBotId
            ? ctx.state.players.find((p) => p.id === targetBotId && p.isBot)
            : null;
          if (targetBotId && !targetBot) {
            sendJson(ws, { type: "error", message: "未找到指定的 AI 陪练" });
            return;
          }
          let changed = false;
          if (typeof msg.hideBotPersonality === "boolean") {
            ctx.state.hideBotPersonality = msg.hideBotPersonality;
            changed = true;
            ctx.state.actionLog.unshift(
              msg.hideBotPersonality
                ? "房主已隐藏 AI 陪练风格标签（盲测模式）"
                : "房主已公开 AI 陪练风格标签",
            );
          }
          if (
            msg.defaultBotStrategyMode === "gto" ||
            msg.defaultBotStrategyMode === "balanced" ||
            msg.defaultBotStrategyMode === "exploit"
          ) {
            ctx.state.defaultBotStrategyMode = msg.defaultBotStrategyMode;
            for (const p of ctx.state.players) {
              if (p.isBot && !targetBotId) {
                p.botStrategyMode = msg.defaultBotStrategyMode;
              }
            }
            changed = true;
            const modeLabel =
              msg.defaultBotStrategyMode === "gto"
                ? "纯 GTO 特训"
                : msg.defaultBotStrategyMode === "exploit"
                  ? "深度剥削"
                  : "均衡剥削";
            ctx.state.actionLog.unshift(`房主将 AI 陪练全局博弈模式切换为「${modeLabel}」`);
          }
          if (targetBot) {
            if (isBotPersonalityName(msg.personality)) {
              const profile = getBotPersonalityProfile(msg.personality);
              targetBot.botPersonality = profile.name;
              targetBot.botPersonalityLabel = profile.label;
              changed = true;
              ctx.state.actionLog.unshift(
                ctx.state.hideBotPersonality
                  ? `房主已调整陪练「${targetBot.name}」的打法风格`
                  : `房主将陪练「${targetBot.name}」的打法风格调整为 ${profile.label}`,
              );
            }
            if (isBotStrategyMode(msg.strategyMode)) {
              targetBot.botStrategyMode = msg.strategyMode;
              changed = true;
            }
          }
          if (changed) {
            if (ctx.state.actionLog.length > 24) {
              ctx.state.actionLog.length = 24;
            }
            broadcastRoomState(ctx);
            broadcastRoomsList();
          }
          return;
        }

        if (msg.type === "remove_bot") {
          if (!isRoomHost) {
            sendJson(ws, { type: "error", message: "仅房主可移除陪练" });
            return;
          }
          if (ctx.state.isPaused) {
            sendJson(ws, {
              type: "error",
              message: "牌局已暂停，请先继续后再移除陪练",
            });
            return;
          }
          if (typeof msg.botId !== "string") return;
          const target = ctx.state.players.find(
            (p) => p.id === msg.botId && p.isBot,
          );
          if (!target) return;
          removePlayerFromTable(ctx.state, target.id);
          ctx.botStats.delete(target.id);
          forgetRead(ctx.opponentProfiler, target.id);
          ctx.opponentProfiler.resetPlayer(target.id);
          ctx.botPsychology.resetBot(target.id);
          syncPauseEligibility(ctx, "陪练已清空，已自动解除暂停");
          broadcastRoomState(ctx);
          broadcastRoomsList();
          return;
        }

        if (msg.type === "rebuy") {
          if (!ctx.state.allowRebuy) {
            sendJson(ws, { type: "error", message: "本牌桌已禁止补充筹码" });
            return;
          }
          const customAmount =
            typeof msg.amount === "number" ? msg.amount : undefined;
          const res = rebuyPlayerChipsDetailed(
            ctx.state,
            session.playerId,
            customAmount,
          );
          if (!res.ok) {
            sendJson(ws, {
              type: "error",
              message: res.error ?? "当前筹码已满或本局进行中，暂不可补充",
            });
            return;
          }
          broadcastRoomState(ctx);
          return;
        }

        if (msg.type === "update_blind_settings") {
          if (!isRoomHost) {
            sendJson(ws, { type: "error", message: "仅房主可调整盲注设置" });
            return;
          }
          const res = updateTableBlindSettings(ctx.state, {
            smallBlind: msg.smallBlind,
            bigBlind: msg.bigBlind,
            ante: msg.ante,
            anteMode: msg.anteMode,
            blindSchedule: msg.blindSchedule,
            manualBlindTarget: msg.manualBlindTarget,
            allowCustomRebuy:
              typeof msg.allowCustomRebuy === "boolean"
                ? msg.allowCustomRebuy
                : undefined,
          });
          if (!res.ok) {
            sendJson(ws, {
              type: "error",
              message: res.error ?? "大小盲设置无效",
            });
            return;
          }
          broadcastRoomState(ctx);
          broadcastRoomsList();
          return;
        }

        if (msg.type === "update_squid_game_settings") {
          if (!isRoomHost) {
            sendJson(ws, { type: "error", message: "仅房主可调整鱿鱼游戏设置" });
            return;
          }
          const rawCfg =
            msg.config && typeof msg.config === "object" ? msg.config : null;
          const res = updateSquidGameSettings(ctx.state, rawCfg);
          if (!res.ok) {
            sendJson(ws, {
              type: "error",
              message: res.error ?? "鱿鱼游戏配置无效",
            });
            return;
          }
          broadcastRoomState(ctx);
          broadcastRoomsList();
          return;
        }

        if (msg.type === "update_bonus_games_settings") {
          if (!isRoomHost) {
            sendJson(ws, { type: "error", message: "仅房主可调整 27/68 赏金设置" });
            return;
          }
          const rawCfg =
            msg.config && typeof msg.config === "object" ? msg.config : null;
          updateBonusGamesSettings(ctx.state, rawCfg);
          broadcastRoomState(ctx);
          broadcastRoomsList();
          return;
        }

        if (msg.type === "toggle_bot_auto_reveal") {
          if (!isRoomHost) {
            sendJson(ws, {
              type: "error",
              message: "仅房主可修改 AI 陪练自动亮牌设置",
            });
            return;
          }
          ctx.state.botAutoReveal = Boolean(msg.enabled);
          if (ctx.state.botAutoReveal && ctx.state.phase === "showdown") {
            if (revealAllBotCardsInShowdown(ctx.state)) {
              persistCompletedHandRecord(
                sharedDb,
                ctx.state.roomId,
                ctx.state.handHistory,
                ctx.state.handNumber,
                MAX_STORED_HANDS_PER_ROOM,
                buildHandArchiveMeta(ctx),
              );
            }
          }
          ctx.state.actionLog.unshift(
            ctx.state.botAutoReveal
              ? "房主已开启：一局结束后 AI 陪练自动亮牌"
              : "房主已关闭：下局起 AI 陪练按常规隐藏未摊底牌",
          );
          if (ctx.state.actionLog.length > 24) {
            ctx.state.actionLog.length = 24;
          }
          broadcastRoomState(ctx);
          broadcastRoomsList();
          return;
        }

        if (msg.type === "send_chat") {
          if (typeof msg.text !== "string") return;
          const now = Date.now();
          if (now - session.lastChatAt < 350) {
            return;
          }
          const player = ctx.state.players.find(
            (p) => p.id === session.playerId,
          );
          if (!player) return;

          const cleanText = sanitizeChatText(msg.text);
          if (!cleanText) return;

          session.lastChatAt = now;
          const chatMsg: ChatMessage = {
            id: `chat_${now.toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
            roomId: ctx.state.roomId,
            playerId: player.id,
            playerName: player.name,
            text: cleanText,
            createdAt: now,
          };
          ctx.chatHistory = appendChatHistory(
            ctx.chatHistory,
            chatMsg,
            MAX_CHAT_HISTORY,
          );
          broadcastRoomChat(ctx, chatMsg);
          scheduleBotChatReaction(ctx, {
            kind: "player_chat",
            senderName: player.name,
            text: cleanText,
          });
        }
      } catch (err) {
        console.error("[WS Message Error]", err);
        sendJson(ws, { type: "error", message: "请求处理异常，请重试" });
      }
    });

    ws.on("close", () => {
      sessions.delete(ws);
      cleanupPlayerFromCurrentRoom(session, false);
    });
  });

  const heartbeatInterval = setInterval(() => {
    for (const [ws, session] of sessions.entries()) {
      if (!session.isAlive) {
        try {
          ws.terminate();
        } catch {
          // Ignore already closed
        }
        continue;
      }
      session.isAlive = false;
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.ping();
        } catch {
          // Ignore ping error
        }
      }
    }
  }, 15_000);

  const gcInterval = setInterval(
    () => {
      const now = Date.now();
      authStore.pruneExpiredOtps(now);
      deviceHandoff.pruneExpired(now);
      // Rooms (including bot-only and PIN-seat rooms) are retained permanently until explicitly deleted.
    },
    5 * 60 * 1000,
  );

  const turnWatchdogInterval = setInterval(() => {
    const now = Date.now();
    for (const ctx of rooms.values()) {
      const { state } = ctx;
      if (state.isPaused) continue;
      if (!state.players.some((p) => !p.isBot && p.connected)) continue;
      if (
        state.phase !== "waiting" &&
        state.phase !== "showdown" &&
        state.currentTurnPlayerId &&
        state.turnDeadline &&
        now >= state.turnDeadline
      ) {
        const turnPlayer = state.players.find(
          (p) => p.id === state.currentTurnPlayerId,
        );
        if (!turnPlayer) continue;
        const canCheck = state.currentBet <= turnPlayer.currentBet;
        const timeoutAction = { type: canCheck ? "check" : "fold" } as const;
        ctx.opponentProfiler.observeAction(state, turnPlayer.id, timeoutAction);
        const res = applyPlayerAction(
          state,
          turnPlayer.id,
          timeoutAction,
          now,
          { stepAllIn: true },
        );
        if (res.ok) {
          if (!turnPlayer.isBot) {
            const strikes =
              (ctx.consecutiveTimeouts.get(turnPlayer.id) ?? 0) + 1;
            ctx.consecutiveTimeouts.set(turnPlayer.id, strikes);
            if (strikes >= AFK_MAX_CONSECUTIVE_TIMEOUTS) {
              for (const s of sessions.values()) {
                if (s.roomId === state.roomId && s.playerId === turnPlayer.id) {
                  sendJson(s.ws, {
                    type: "removed_from_room",
                    roomId: state.roomId,
                    code: "afk_timeout",
                    reason: `连续 ${AFK_MAX_CONSECUTIVE_TIMEOUTS} 次操作超时，已自动离座`,
                  });
                  cleanupPlayerFromCurrentRoom(s, true);
                  break;
                }
              }
              continue;
            }
          }
          broadcastRoomState(ctx);
        }
      }
    }
  }, 1000);

  let shuttingDown = false;
  const gracefulShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(
      `[Velvet Hold'em] Received ${signal}, shutting down gracefully...`,
    );

    clearInterval(heartbeatInterval);
    clearInterval(gcInterval);
    clearInterval(turnWatchdogInterval);

    for (const ctx of rooms.values()) {
      clearRoomTimers(ctx);
    }
    flushAllDirtySnapshots();
    for (const timer of roomSnapshotTimers.values()) {
      clearTimeout(timer);
    }
    roomSnapshotTimers.clear();
    for (const timer of disconnectTimers.values()) {
      clearTimeout(timer);
    }
    disconnectTimers.clear();

    for (const ws of sessions.keys()) {
      try {
        ws.close(1001, "Server shutting down");
      } catch {
        // Ignore already closed sockets
      }
    }

    const forceExitTimer = setTimeout(() => {
      sharedDb.close();
      process.exit(0);
    }, 8_000);
    forceExitTimer.unref();

    wss.close(() => {
      server.close(() => {
        sharedDb.close();
        clearTimeout(forceExitTimer);
        console.log("[Velvet Hold'em] Shutdown complete.");
        process.exit(0);
      });
    });
  };

  process.once("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.once("SIGINT", () => gracefulShutdown("SIGINT"));

  restoreRoomsFromDatabase();
  const backfillRes = backfillLegacyHandArchives(
    sharedDb,
    Array.from(rooms.values()).map((ctx) => ({
      roomId: ctx.state.roomId,
      startingChips: ctx.state.startingChips,
      playerUids: Object.fromEntries(ctx.playerUids.entries()),
      context: buildHandArchiveMeta(ctx).context,
      handHistory: ctx.state.handHistory,
      profiler: ctx.opponentProfiler,
    })),
  );
  if (!backfillRes.skipped) {
    console.log(
      `[Backfill] Legacy hand archive complete: privateInserted=${backfillRes.privateInserted}, privateUpgraded=${backfillRes.privateUpgraded}, accountInserted=${backfillRes.accountInserted}, reviewsCached=${backfillRes.reviewsCached}`,
    );
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Velvet Hold'em server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
