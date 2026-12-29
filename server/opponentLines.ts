import type { HandReplayAction, OpponentLine, StreetPhase } from '../src/shared/types';
import { normalizeToGtoPosition } from '../src/shared/gtoPreflopRanges';

// Use only public actions before the decision. In particular the final list
// of folded players in a replay is not the list of live opponents now.
export function opponentLines(
  positions: Map<string, string>, hero: string, actions: HandReplayAction[], street: StreetPhase,
  bigBlind: number, depthBB: number,
) {
  const lines = new Map<string, OpponentLine>();
  for (const [id, position] of positions) {
    lines.set(id, {
      depthBB: Math.round(depthBB * 10) / 10, facingBB: [],
      position: normalizeToGtoPosition(position), headsUp: positions.size === 2, preflop: [],
    });
  }
  let raises = 0;
  let opener: OpponentLine['position'] | undefined;
  let current: StreetPhase = 'preflop';
  const paid = new Map<string, number>();
  let bet = 0;
  for (const { playerId, actionType, street: round, amountAdded, potAfter } of actions) {
    if (actionType === 'ante' || actionType === 'refund') continue;
    if (current !== round) {
      current = round;
      paid.clear();
      bet = 0;
    }
    const total = (paid.get(playerId) ?? 0) + amountAdded;
    const action = actionType === 'allin' && total <= bet ? 'call' : actionType;
    const previous = bet;
    paid.set(playerId, total);
    bet = Math.max(bet, total);
    if (action === 'fold') lines.delete(playerId);
    const line = lines.get(playerId);
    if (round === 'preflop') {
      if (action === 'raise' || action === 'bet' || action === 'allin') {
        if (!raises) opener = line?.position;
        line?.facingBB?.push(Math.max(1, previous / bigBlind));
        line?.preflop.push(raises === 0 ? 'open' : raises === 1 ? 'threeBet' : 'fourBet');
        raises++;
      } else if (action === 'call' && raises > 0) {
        line?.facingBB?.push(Math.max(1, previous / bigBlind));
        line?.preflop.push(raises === 1 ? 'flat' : raises === 2 ? 'call3' : 'call4');
      }
    } else if (line && round !== street && (round === 'flop' || round === 'turn')) {
      const isFlop = round === 'flop';
      const checkedFirstKey = isFlop ? 'flopCheckedFirst' : 'turnCheckedFirst';
      const checkRaisedKey = isFlop ? 'flopCheckRaised' : 'turnCheckRaised';
      if (action === 'check' && !line[round]) {
        line[checkedFirstKey] = true;
      }
      if (amountAdded > 0 && action !== 'refund') {
        const size = Math.min(5, amountAdded / Math.max(1, potAfter - amountAdded));
        if (isFlop) {
          line.flopSize = size;
          if (total > previous && previous > 0) {
            line.flopRaised = true;
            if (line.flopCheckedFirst) line.flopCheckRaised = true;
          }
        } else {
          line.turnSize = size;
          if (total > previous && previous > 0) {
            line.turnRaised = true;
            if (line.turnCheckedFirst) line.turnCheckRaised = true;
          }
        }
      }
      if (action === 'bet' || action === 'raise' || action === 'allin') {
        if (total > previous && previous > 0 && line[checkedFirstKey]) {
          line[checkRaisedKey] = true;
        }
        line[round] = 'bet';
      } else if (action === 'call' || action === 'check') {
        line[round] = action;
      }
    } else if (line && round === street) {
      if (action === 'bet' || action === 'raise' || action === 'allin') {
        line.currentStreetAction = 'bet';
      } else if (action === 'call') {
        if (line.currentStreetAction !== 'bet') line.currentStreetAction = 'call';
      } else if (action === 'check') {
        if (!line.currentStreetAction) line.currentStreetAction = 'check';
      }
    }
  }
  for (const line of lines.values()) line.opener = opener;
  const heroLine = lines.get(hero);
  lines.delete(hero);
  return { heroLine, opponentLines: Array.from(lines.values()) };
}

export function parseOpponentLines(raw: unknown, street: StreetPhase): OpponentLine[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const action = (v: unknown) => v === 'bet' || v === 'call' || v === 'check' ? v : undefined;
  const finite = (n: unknown, max: number) =>
    typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(max, n)) : undefined;
  return raw.slice(0, 5).map((line): OpponentLine => ({
    position: normalizeToGtoPosition(typeof line?.position === 'string' ? line.position : 'BTN'),
    headsUp: line?.headsUp === true,
    depthBB: finite(line?.depthBB, 5000),
    facingBB: Array.isArray(line?.facingBB) ? line.facingBB.slice(0, 6).map((n: unknown) => finite(n, 5000) ?? 1) : undefined,
    opener: typeof line?.opener === 'string' ? normalizeToGtoPosition(line.opener) : undefined,
    flopSize: finite(line?.flopSize, 5), turnSize: finite(line?.turnSize, 5),
    flopRaised: line?.flopRaised === true, turnRaised: line?.turnRaised === true,
    flopCheckedFirst: line?.flopCheckedFirst === true, turnCheckedFirst: line?.turnCheckedFirst === true,
    flopCheckRaised: line?.flopCheckRaised === true, turnCheckRaised: line?.turnCheckRaised === true,
    preflop: Array.isArray(line?.preflop) ? line.preflop.slice(0, 6).filter((a: unknown) =>
      a === 'open' || a === 'threeBet' || a === 'fourBet' || a === 'flat' || a === 'call3' || a === 'call4') : [],
    flop: street === 'turn' || street === 'river' ? action(line?.flop) : undefined,
    turn: street === 'river' ? action(line?.turn) : undefined,
    currentStreetAction: street !== 'preflop' ? action(line?.currentStreetAction) : undefined,
  }));
}
