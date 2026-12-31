import { chooseBotAction } from './botAi';
import { NEUTRAL_EXPLOIT_PLAN, type ExploitPlan, type SessionOpponentProfiler } from './opponentProfiler';
import type { BotPsychSnapshot } from './botPsychology';
import type { RangeTilt } from './gtoRanges';
import type { TableState, PlayerAction } from '../src/shared/types';
import type { postflopStrategy } from './postflopStrategy';

export interface LocalTask {
  state: TableState;
  id: string;
  roll: number;
  plans: [string, ExploitPlan][];
  tilt?: RangeTilt;
  training?: boolean;
  psych?: BotPsychSnapshot;
}
export interface LocalResult {
  action: PlayerAction;
  strategy?: ReturnType<typeof postflopStrategy>;
}

// A worker gets a decision snapshot, never the remaining deck, hidden
// opponent cards, old hand reports or a mutable reference to a live table.
export function localTask(
  state: TableState,
  id: string,
  roll: number,
  profiler?: SessionOpponentProfiler,
  psych?: BotPsychSnapshot
): LocalTask {
  const squidGame = state.squidGame
    ? {
        ...state.squidGame,
        participantIds: [...state.squidGame.participantIds],
        counts: { ...state.squidGame.counts },
        lastAward: null,
        lastSettlement: null,
      }
    : null;
  const bonusGames = state.bonusGames
    ? {
        ...state.bonusGames,
        config: { ...state.bonusGames.config },
        pendingConfig: null,
        lastAwards: [],
        recentAwards: [],
      }
    : null;
  const visible: TableState = {
    ...state, deck: [], winners: [], handHistory: [], actionLog: [], playerStats: {},
    squidGame,
    bonusGames,
    players: state.players.map(p => p.id === id ? { ...p } : { ...p, name: '', holeCards: [] }),
    currentHandActions: state.currentHandActions.map(a => ({...a, playerName: ''})),
    currentPotTimeline: state.currentPotTimeline.slice(),
  };
  return {
    state: visible,
    id,
    roll,
    plans: profiler
      ? state.players.filter(p => p.id !== id && !p.folded).map(p => [p.id, profiler.buildExploitPlan(p.id)])
      : [],
    psych,
  };
}

export function runLocal(task: LocalTask): LocalResult {
  const plans = new Map(task.plans);
  let strategy: LocalResult['strategy'];
  const action = chooseBotAction(
    task.state,
    task.id,
    () => task.roll,
    { buildExploitPlan: id => id && plans.get(id) || NEUTRAL_EXPLOIT_PLAN },
    s => { strategy = s; },
    task.tilt,
    task.training,
    task.psych
  );
  return { action, strategy };
}
