import type {
  AchievementDatesMap,
  AchievementId,
  EquippedAchievementPref,
  PlayerAchievementStats,
} from './achievements';
import type { PlayerBehaviorStats } from './playerInsights';

export type Suit = 'spades' | 'hearts' | 'diamonds' | 'clubs';

export type Rank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14; // 11=J, 12=Q, 13=K, 14=A

export type JokerKind = 'little' | 'big';

export interface Card {
  suit: Suit;
  rank: Rank;
  joker?: JokerKind;
}

export type HandCategory =
  | 0 // High Card
  | 1 // One Pair
  | 2 // Two Pair
  | 3 // Three of a Kind
  | 4 // Straight
  | 5 // Flush
  | 6 // Full House
  | 7 // Four of a Kind
  | 8 // Straight Flush
  | 9; // Royal Flush

export interface HandEvaluation {
  category: HandCategory;
  categoryName: string;
  score: number;
  bestCards: Card[];
}

export type StreetPhase =
  | 'waiting'
  | 'preflop'
  | 'flop'
  | 'turn'
  | 'river'
  | 'showdown';

export type PlayerActionType = 'fold' | 'check' | 'call' | 'raise';

export interface PlayerAction {
  type: PlayerActionType;
  amount?: number; // Target total bet for the street when raising
}

export interface AvailableActions {
  canFold: boolean;
  canCheck: boolean;
  canCall: boolean;
  callAmount: number;
  canRaise: boolean;
  isOpeningBet: boolean;
  minRaiseTo: number;
  maxRaiseTo: number;
}

export type BotPersonalityName =
  | 'gto_pro'
  | 'tag'
  | 'lag'
  | 'balanced'
  | 'calling_station'
  | 'nit'
  | 'maniac'
  | 'hero_caller'
  | 'trapper';

export type BotStrategyMode = 'gto' | 'balanced' | 'exploit' | 'practice';

export type BotFillMode = 'mixed' | 'random' | 'specific';

export type AnteMode = 'none' | 'bb_ante' | 'classic_ante';

export type BlindScheduleMode = 'off' | 'hands' | 'time';

export type BlindSchedulePreset = 'standard' | 'turbo' | 'hyper' | 'custom';

export interface BlindLevel {
  smallBlind: number;
  bigBlind: number;
  ante: number;
}

export interface BlindScheduleConfig {
  mode: BlindScheduleMode;
  preset: BlindSchedulePreset;
  anteMode: AnteMode;
  intervalHands: number;
  intervalSec: number;
  levels: BlindLevel[];
  autoRebuyBots: boolean;
}

export interface BlindEscalationState {
  config: BlindScheduleConfig;
  currentLevelIndex: number;
  handsAtCurrentLevel: number;
  levelStartedAt: number | null;
  nextLevelAt: number | null;
  pausedRemainingMs: number | null;
}

export type SquidGameMode = 'classic_n_minus_1' | 'multi_n_plus_k';

export type SquidBountyUnit = 'bb' | 'chips';

export interface SquidTierRule {
  minSquids: number;
  multiplier: number;
}

export interface SquidGameConfig {
  enabled: boolean;
  mode: SquidGameMode;
  extraSquidsK: number; // 3 (classic infinite) or 4 (16x advanced) for multi_n_plus_k
  bountyUnit: SquidBountyUnit;
  bountyValue: number;
  baseMultiplier: number;
  tiers: SquidTierRule[];
  /** Multi-squid N+k: settle early with 0 transfers once every active participant has >=1 squid (default true). */
  endOnAllSafe?: boolean;
}

export interface SquidLastAward {
  handNumber: number;
  awarded: boolean;
  reason: 'awarded' | 'split_pot' | 'already_safe' | 'not_participant' | 'no_remaining';
  winnerIds: string[];
  winnerNames: string[];
  awardedPlayerId?: string;
  awardedPlayerName?: string;
  awardedCount?: number;
  carryoverAfter?: number;
  newCount?: number;
  tierMultiplier?: number;
  tierUnlocked?: boolean;
  firstPotDouble?: boolean;
  lastPotDouble?: boolean;
  firstSquidBonus?: boolean;
  lastSquidBonus?: boolean;
  forcedReveal?: boolean;
}

export interface SquidSettlementTransfer {
  fromPlayerId: string;
  fromPlayerName: string;
  toPlayerId: string;
  toPlayerName: string;
  squidCount: number;
  bonusUnits?: number;
  effectiveUnits?: number;
  tierMultiplier: number;
  owedAmount: number;
  paidAmount: number;
  truncated: boolean;
}

export interface SquidSettlementPlayerSummary {
  playerId: string;
  playerName: string;
  seatIndex: number;
  squidCount: number;
  bonusUnits?: number;
  effectiveUnits?: number;
  isFirstSquidHolder?: boolean;
  isLastSquidHolder?: boolean;
  tierMultiplier: number;
  role: 'winner' | 'loser' | 'safe';
  expectedNet: number;
  actualNet: number;
  chipsBefore: number;
  chipsAfter: number;
  shortfall: number;
}

export interface SquidSettlementReport {
  id: string;
  roundNumber: number;
  settledAtHandNumber: number;
  timestamp: number;
  mode: SquidGameMode;
  extraSquidsK?: number;
  totalSquids: number;
  unitChipValue: number;
  bountyUnit: SquidBountyUnit;
  bountyValue: number;
  baseMultiplier: number;
  loserCount: number;
  winnerCount: number;
  allSafe: boolean;
  totalTransferred: number;
  anyTruncated: boolean;
  players: SquidSettlementPlayerSummary[];
  transfers: SquidSettlementTransfer[];
}

export interface SquidGameState {
  config: SquidGameConfig;
  pendingConfig: SquidGameConfig | null;
  roundNumber: number;
  roundActive: boolean;
  participantIds: string[];
  counts: Record<string, number>;
  /** N+4 bonus value units from holding the 1st and/or last dealt squid (+1 equivalent base unit each). */
  bonusUnits?: Record<string, number>;
  firstSquidHolderId?: string | null;
  lastSquidHolderId?: string | null;
  totalSquids: number;
  squidsDealt: number;
  remainingSquids: number;
  carryoverSquids: number;
  unitChipValue: number;
  lastAward: SquidLastAward | null;
  lastSettlement: SquidSettlementReport | null;
}

export type BonusBountyUnit = 'bb' | 'chips';

export type BonusHandAwardKind =
  | '27'
  | '68'
  | 'quads'
  | 'straight_flush'
  | 'royal_flush';

export interface BonusGamesConfig {
  enable27: boolean;
  bounty27Value: number;
  enable68: boolean;
  bounty68Value: number;
  bountyUnit: BonusBountyUnit;
  bombPotEnabled: boolean;
  bombPotEveryHands: number;
  bombPotUnit: BonusBountyUnit;
  bombPotValue: number;
  bombHandEnabled: boolean;
  bombHandUnit: BonusBountyUnit;
  quadsValue: number;
  straightFlushValue: number;
  royalFlushValue: number;
}

export interface BonusBountyTransfer {
  fromPlayerId: string;
  fromPlayerName: string;
  toPlayerId: string;
  toPlayerName: string;
  owedAmount: number;
  paidAmount: number;
  truncated: boolean;
}

export interface BonusHandAwardReport {
  id: string;
  handNumber: number;
  timestamp: number;
  kind: BonusHandAwardKind;
  label: string;
  winnerId: string;
  winnerName: string;
  unitChipValue: number;
  totalPaid: number;
  anyTruncated: boolean;
  forcedReveal?: boolean;
  transfers: BonusBountyTransfer[];
}

export interface BonusGamesState {
  config: BonusGamesConfig;
  pendingConfig: BonusGamesConfig | null;
  isBombPotHand: boolean;
  bombPotUnitChips: number;
  handsSinceLastBombPot: number;
  lastAwards: BonusHandAwardReport[];
  recentAwards: BonusHandAwardReport[];
}

export interface TablePlayer {
  id: string;
  name: string;
  avatar?: string;
  seatIndex: number;
  isBot: boolean;
  botPersonality?: BotPersonalityName;
  botPersonalityLabel?: string;
  botStrategyMode?: BotStrategyMode;
  connected: boolean;
  chips: number;
  holeCards: Card[];
  inHand: boolean;
  folded: boolean;
  allIn: boolean;
  revealed?: boolean;
  joinedAt?: number;
  currentBet: number;
  totalContributed: number;
  anteContributed?: number;
  actedThisRound: boolean;
  lastActionLabel?: string;
  achievements?: AchievementId[];
  achievementDates?: AchievementDatesMap;
  equippedAchievement?: EquippedAchievementPref;
  winStreak?: number;
  level?: number;
}

export interface WinnerInfo {
  playerId: string;
  playerName: string;
  amount: number;
  handName: string;
  bestCards: Card[];
  netChange: number;
}

export interface SidePotInfo {
  amount: number;
  eligiblePlayerIds: string[];
  isMain: boolean;
}

export interface PotTimelinePoint {
  step: number;
  street: StreetPhase;
  actorId: string;
  actorName: string;
  actionType: string;
  actionLabel: string;
  amountAdded: number;
  potAfter: number;
  timestamp: number;
}

export interface HandReplayAction {
  street: StreetPhase;
  playerId: string;
  playerName: string;
  actionType?: string;
  actionLabel: string;
  amountAdded: number;
  potAfter: number;
  timestamp: number;
}

export interface HandReplayPlayerSnapshot {
  id: string;
  name: string;
  avatar?: string;
  seatIndex: number;
  chipsAfter: number;
  netChange: number;
  folded: boolean;
  allIn: boolean;
  revealed: boolean;
  holeCards: Card[] | null;
}

export interface HandReplayRecord {
  handNumber: number;
  timestamp: number;
  smallBlind: number;
  bigBlind: number;
  pot: number;
  dealerSeatIndex?: number;
  smallBlindSeatIndex?: number | null;
  bigBlindSeatIndex?: number | null;
  communityCards: Card[];
  winners: WinnerInfo[];
  players: HandReplayPlayerSnapshot[];
  actions: HandReplayAction[];
  potTimeline: PotTimelinePoint[];
}

export type DecisionVerdict = 'unpriced' | 'optimal' | 'acceptable' | 'inaccuracy' | 'mistake';

export interface OpponentLine {
  position: import('./gtoPreflopRanges').GtoPosition;
  headsUp?: boolean;
  depthBB?: number;
  facingBB?: number[];
  opener?: import('./gtoPreflopRanges').GtoPosition;
  flopSize?: number;
  turnSize?: number;
  flopRaised?: boolean;
  turnRaised?: boolean;
  flopCheckedFirst?: boolean;
  turnCheckedFirst?: boolean;
  flopCheckRaised?: boolean;
  turnCheckRaised?: boolean;
  preflop: ('open' | 'flat' | 'threeBet' | 'call3' | 'fourBet' | 'call4')[];
  flop?: 'check' | 'call' | 'bet';
  turn?: 'check' | 'call' | 'bet';
  currentStreetAction?: 'check' | 'call' | 'bet';
}

/** Local postflop CFR+ result. The historical name is retained for replay compatibility. */
export interface RiverSolution {
  equity?: number;
  runouts?: number; // Public boards before removing private blockers, absent on the river.
  buckets?: number;
  iterations: number;
  gapPctPot: number;
  actions: {
    key: PlayerActionType;
    amount: number; // New chips invested by the acting player
    frequency: number;
    evChips: number;
  }[];
}

export interface DecisionContext {
  heroLine?: OpponentLine;
  opponentLines?: OpponentLine[];
  canRaise?: boolean;
  coldFacingThreeBet?: boolean;
  activeOpponents?: number;
  playersLeftToActBehind?: number;
  inPosition?: boolean;
  isDonkSpot?: boolean;
  checkedBeforeBet?: boolean;
  priorBarrels?: number;
}

export interface HandReviewDecisionEvidence extends DecisionContext {
  effectiveStackChips?: number;
  potBefore: number;
  toCall: number;
  potOddsPct: number;
  mdfPct: number;
  estimatedEquityPct: number | null;
  cfr?: RiverSolution;
  actionChips?: number;
  showdownEquity?: number; // Unrounded share of a contested pot, including ties.
  guaranteedSplit?: boolean;
  postflopMix?: Record<'raise' | 'check' | 'call' | 'fold', number>;
  preflopMix: { raise: number; call: number; fold: number } | null;
  betToPotPct: number | null;
  spr: number;
  facingRaises?: number;
  facingBetBB?: number;
  effectiveStackBB?: number;
  isHeadsUp?: boolean;
  heroIsPfa?: boolean;
  drawLabel?: string | null;
}

export interface HandReviewHeroDecision {
  step: number;
  street: StreetPhase;
  actualActionType: string;
  actualActionLabel: string;
  recommendedAction: 'raise' | 'call' | 'check' | 'fold';
  recommendedLabel: string;
  verdict: DecisionVerdict;
  verdictLabel: string;
  evidence: HandReviewDecisionEvidence;
  analysis: string;
  suggestion: string;
}

export interface HandReviewStreetSection {
  street: 'preflop' | 'flop' | 'turn' | 'river';
  streetLabel: string;
  boardCards: Card[];
  boardSummary: string;
  potStart: number;
  potEnd: number;
  events: Array<{
    step: number;
    actorId: string;
    actorName: string;
    actorPosition?: string;
    isHero: boolean;
    actionType: string;
    actionLabel: string;
    amountAdded: number;
    potAfter: number;
    betToPotPct: number | null;
  }>;
  heroDecisions: HandReviewHeroDecision[];
}

export interface HandReviewTeachingPoint {
  topic: string;
  principle: string;
  formulaOrRule: string;
  nextHandDrill: string;
}

export interface HandReviewSessionOpponentRead {
  playerId: string;
  playerName: string;
  handsObserved: number;
  archetypeLabel: string;
  vpipPct: number;
  pfrPct: number;
  foldToBetPct: number;
  aggressionFactor: number;
  exploitativeAdvice: string;
}

export interface HandReviewHeroTableImage {
  handsObserved: number;
  archetype: string;
  archetypeLabel: string;
  confidencePct: number;
  botCounterSummary: string;
  antiExploitTip: string;
}

export interface HandReviewSessionContext {
  heroTableImage: HandReviewHeroTableImage | null;
  opponentReads: HandReviewSessionOpponentRead[];
  exploitativeNotes: string[];
}

export interface HandReviewReport {
  handNumber: number;
  timestamp: number;
  outcome: 'win' | 'loss' | 'split';
  wonByFold: boolean;
  netChips: number;
  netBB: number;
  pot: number;
  smallBlind: number;
  bigBlind: number;
  heroId: string;
  heroName: string;
  heroPosition: string;
  heroHoleCards: Card[] | null;
  canonicalHand: string | null;
  heroFinalHandName: string | null;
  communityCards: Card[];
  showdownOpponents: Array<{
    id: string;
    name: string;
    position?: string;
    holeCards: Card[];
    handName: string;
    netChange: number;
    isWinner: boolean;
  }>;
  participants?: Array<{
    id: string;
    name: string;
    position: string;
    isHero: boolean;
    folded: boolean;
    netChange: number;
  }>;
  headline: string;
  overallSummary: string;
  streets: HandReviewStreetSection[];
  strengthsFound: string[];
  lessonsLearned: string[];
  teaching: HandReviewTeachingPoint;
  sessionProfileContext?: HandReviewSessionContext;
}

export interface PlayerMatchStats {
  playerId: string;
  playerName: string;
  handsPlayed: number;
  vpipHands: number;
  handsWon: number;
  showdownReached: number;
  showdownWon: number;
  sessionNetChips: number;
}

export interface RoomAnalyticsView {
  currentPotTimeline: PotTimelinePoint[];
  handHistory: HandReplayRecord[];
  playerStats: Record<string, PlayerMatchStats>;
}

export type BlindRoleTarget = 'dealer' | 'sb' | 'bb';

export interface ManualBlindTarget {
  role: BlindRoleTarget;
  seatIndex: number;
}

export interface BlindPair {
  smallBlind: number;
  bigBlind: number;
}

export interface NextBlindPreview {
  dealerSeatIndex: number | null;
  smallBlindSeatIndex: number | null;
  bigBlindSeatIndex: number | null;
}

export interface TableState {
  roomId: string;
  hostId: string | null;
  phase: StreetPhase;
  handNumber: number;
  smallBlind: number;
  bigBlind: number;
  ante?: number;
  anteMode?: AnteMode;
  antePot?: number;
  blindEscalation?: BlindEscalationState | null;
  squidGame?: SquidGameState | null;
  bonusGames?: BonusGamesState | null;
  startingChips: number;
  allowRebuy: boolean;
  allowCustomRebuy?: boolean;
  botAutoReveal?: boolean;
  hideBotPersonality?: boolean;
  defaultBotStrategyMode?: BotStrategyMode;
  dealerSeatIndex: number;
  smallBlindSeatIndex: number | null;
  bigBlindSeatIndex: number | null;
  manualBlindTarget: ManualBlindTarget | null;
  pendingBlinds: BlindPair | null;
  pendingAnte?: number | null;
  pendingAnteMode?: AnteMode | null;
  pendingBlindSchedule?: Partial<BlindScheduleConfig> | null;
  hasPendingBlindSchedule?: boolean;
  currentTurnPlayerId: string | null;
  turnTimeoutSec: number;
  turnDeadline: number | null;
  allInRunout: boolean;
  nextHandAt: number | null;
  autoNextHandEnabled: boolean;
  isPaused: boolean;
  pausedTurnRemainingMs: number | null;
  pausedNextHandRemainingMs: number | null;
  pot: number;
  deadContributions?: number[];
  currentBet: number;
  lastFullBet: number;
  minRaise: number;
  raiseLockedPlayerIds: string[];
  communityCards: Card[];
  deck: Card[];
  players: TablePlayer[];
  winners: WinnerInfo[];
  actionLog: string[];
  currentPotTimeline: PotTimelinePoint[];
  currentHandActions: HandReplayAction[];
  handHistory: HandReplayRecord[];
  playerStats: Record<string, PlayerMatchStats>;
  currentHandVpipIds: string[];
  currentHandRecorded: boolean;
}

export interface ClientPlayerView {
  id: string;
  name: string;
  avatar?: string;
  seatIndex: number;
  isBot: boolean;
  botPersonality?: BotPersonalityName;
  botPersonalityLabel?: string;
  botStrategyMode?: BotStrategyMode;
  connected: boolean;
  chips: number;
  holeCards: Card[] | null; // null if hidden from viewer
  cardCount: number;
  inHand: boolean;
  folded: boolean;
  allIn: boolean;
  revealed?: boolean;
  joinedAt?: number;
  currentBet: number;
  totalContributed: number;
  anteContributed?: number;
  lastActionLabel?: string;
  handEvaluation?: HandEvaluation | null;
  achievements?: AchievementId[];
  achievementDates?: AchievementDatesMap;
  equippedAchievement?: EquippedAchievementPref;
  winStreak?: number;
  level?: number;
  squidCount?: number;
  squidMultiplier?: number;
  squidParticipant?: boolean;
}

export interface ClientTableView {
  roomId: string;
  hostId: string | null;
  phase: StreetPhase;
  handNumber: number;
  smallBlind: number;
  bigBlind: number;
  ante?: number;
  anteMode?: AnteMode;
  blindEscalation?: BlindEscalationState | null;
  squidGame?: SquidGameState | null;
  bonusGames?: BonusGamesState | null;
  startingChips: number;
  allowRebuy: boolean;
  allowCustomRebuy?: boolean;
  botAutoReveal?: boolean;
  hideBotPersonality?: boolean;
  defaultBotStrategyMode?: BotStrategyMode;
  dealerSeatIndex: number;
  smallBlindSeatIndex: number | null;
  bigBlindSeatIndex: number | null;
  manualBlindTarget: ManualBlindTarget | null;
  pendingBlinds: BlindPair | null;
  pendingAnte?: number | null;
  pendingAnteMode?: AnteMode | null;
  pendingBlindSchedule?: Partial<BlindScheduleConfig> | null;
  hasPendingBlindSchedule?: boolean;
  previewNextBlinds: NextBlindPreview;
  currentTurnPlayerId: string | null;
  turnTimeoutSec: number;
  turnDeadline: number | null;
  allInRunout: boolean;
  nextHandAt: number | null;
  autoNextHandEnabled: boolean;
  isPaused: boolean;
  pausedTurnRemainingMs: number | null;
  pausedNextHandRemainingMs: number | null;
  canRevealMyCards: boolean;
  pot: number;
  sidePots?: SidePotInfo[];
  currentBet: number;
  minRaise: number;
  communityCards: Card[];
  players: ClientPlayerView[];
  winners: WinnerInfo[];
  actionLog: string[];
  analytics: RoomAnalyticsView;
  myAvailableActions: AvailableActions | null;
  myHandEvaluation: HandEvaluation | null;
  myHasSeatPin?: boolean;
}

export interface LeaderboardEntry {
  playerName: string;
  avatar?: string;
  level?: number;
  points: number;
  netChips: number;
  handsPlayed: number;
  handsWon: number;
  bestHandName: string;
  bestHandScore: number;
  updatedAt: number;
  achievements?: AchievementId[];
  achievementDates?: AchievementDatesMap;
  equippedAchievement?: EquippedAchievementPref;
  currentWinStreak?: number;
  maxWinStreak?: number;
  stats?: PlayerAchievementStats;
  behaviorStats?: PlayerBehaviorStats;
}

export interface RoomSummary {
  roomId: string;
  tableName: string;
  playerCount: number;
  phase: StreetPhase;
  smallBlind: number;
  bigBlind: number;
  ante?: number;
  anteMode?: AnteMode;
  blindEscalationMode?: BlindScheduleMode;
  squidGameEnabled?: boolean;
  squidGameMode?: SquidGameMode;
  squidGameExtraK?: number;
  bonusGamesEnabled?: boolean;
  bounty27Enabled?: boolean;
  bounty68Enabled?: boolean;
  bombPotEnabled?: boolean;
  bombHandEnabled?: boolean;
  startingChips: number;
  turnTimeoutSec: number;
  allowRebuy: boolean;
  allowCustomRebuy?: boolean;
  botAutoReveal?: boolean;
  hideBotPersonality?: boolean;
  humanCount?: number;
  canDelete?: boolean;
  hasMySeat?: boolean;
  mySeatName?: string;
  mySeatChips?: number;
  createdAt: number;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  playerId: string;
  playerName: string;
  text: string;
  createdAt: number;
  isBot?: boolean;
}

export interface BotChatStatus {
  enabled: boolean;
  configured: boolean;
  source: 'room' | 'server' | 'none';
}

export interface PlayerNudgeEvent {
  fromPlayerId: string;
  fromPlayerName: string;
  targetPlayerId: string;
  targetPlayerName: string;
  message: string;
  createdAt: number;
}

// WebSocket protocol messages
export type ClientWsMessage =
    | {
        type: 'identify_client';
        playerId: string;
        ownerSecret?: string;
        authToken?: string;
        roomSeats?: Record<string, { playerId: string; seatSecret: string }>;
      }
    | {
        type: 'join_room';
        roomId: string;
        playerId: string;
        playerName: string;
        seatSecret?: string;
        seatPin?: string;
        authToken?: string;
        ownerSecret?: string;
        avatar?: string;
        achievements?: AchievementId[];
        achievementDates?: AchievementDatesMap;
        equippedAchievement?: EquippedAchievementPref;
      }
  | {
      type: 'update_profile';
      playerName?: string;
      avatar?: string;
      equippedAchievement?: EquippedAchievementPref;
    }
  | {
      type: 'create_room';
      tableName?: string;
      roomId?: string;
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
      ownerSecret?: string;
      authToken?: string;
    }
  | { type: 'delete_room'; roomId: string }
  | { type: 'leave_room'; mode?: 'sit_out' | 'leave' }
  | { type: 'start_hand' }
  | { type: 'player_action'; action: PlayerAction }
  | { type: 'reveal_cards' }
  | { type: 'nudge_player'; targetPlayerId: string }
  | { type: 'toggle_auto_next'; enabled: boolean }
  | { type: 'toggle_pause'; paused?: boolean }
  | { type: 'toggle_bot_auto_reveal'; enabled: boolean }
  | {
      type: 'add_bot';
      personality?: BotPersonalityName | 'random';
      strategyMode?: BotStrategyMode;
      customName?: string;
    }
  | {
      type: 'fill_bots';
      targetCount?: number;
      mode?: BotFillMode;
      personality?: BotPersonalityName;
      strategyMode?: BotStrategyMode;
    }
  | { type: 'remove_bot'; botId: string }
  | {
      type: 'update_bot_settings';
      hideBotPersonality?: boolean;
      defaultBotStrategyMode?: BotStrategyMode;
      botId?: string;
      personality?: BotPersonalityName;
      strategyMode?: BotStrategyMode;
    }
  | { type: 'rebuy'; amount?: number }
  | {
      type: 'update_blind_settings';
      smallBlind?: number;
      bigBlind?: number;
      ante?: number;
      anteMode?: AnteMode;
      blindSchedule?: Partial<BlindScheduleConfig> | null;
      manualBlindTarget?: ManualBlindTarget | null;
      allowCustomRebuy?: boolean;
    }
  | {
      type: 'update_squid_game_settings';
      config: Partial<SquidGameConfig> | null;
    }
  | {
      type: 'update_bonus_games_settings';
      config: Partial<BonusGamesConfig> | null;
    }
  | { type: 'send_chat'; text: string }
  | { type: 'ping' };

export const WS_CLOSE_SESSION_REPLACED = 4001;
export const SESSION_REPLACED_REASON =
  '已在其他标签页或设备进入该牌桌，当前页面已自动退出';

export type HandHistorySyncPayload =
  | { mode: 'unchanged' }
  | { mode: 'patch'; records: HandReplayRecord[]; maxRecords: number };

export type ServerWsMessage =
  | { type: 'table_state'; state: ClientTableView; handHistorySync?: HandHistorySyncPayload }
  | { type: 'leaderboard_update'; entries: LeaderboardEntry[] }
  | { type: 'rooms_update'; rooms: RoomSummary[] }
  | { type: 'room_deleted'; roomId: string; reason: string }
  | {
      type: 'removed_from_room';
      roomId: string;
      code: 'afk_timeout' | 'session_replaced';
      reason: string;
    }
  | { type: 'chat_history'; roomId: string; messages: ChatMessage[] }
  | { type: 'chat_message'; message: ChatMessage }
  | { type: 'bot_chat_status'; roomId: string; status: BotChatStatus }
  | { type: 'player_nudged'; nudge: PlayerNudgeEvent }
  | { type: 'achievement_unlocked'; achievementIds: AchievementId[] }
  | { type: 'error'; message: string }
  | { type: 'pong' };

