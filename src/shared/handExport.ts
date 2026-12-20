import { cardCode } from './cardNotation';
import { replayHand } from './handReplay';
import { resolveSeatPositions } from './tableOverview';
import type { HandReplayRecord } from './types';

/** Explicit allowlist. A raw replay may include private cards, names, avatars and player IDs. */
export function exportHandHistory(records: HandReplayRecord[], heroId: string) {
  const hands = records.filter(r => r.players.some(p => p.id === heroId)).map(record => {
    const positions = resolveSeatPositions(record);
    const seats = new Map(record.players.map(p => [p.id, p.seatIndex]));
    const board = record.communityCards.map(cardCode);
    return {
      handNumber: record.handNumber,
      heroSeat: seats.get(heroId),
      buttonSeat: record.dealerSeatIndex,
      smallBlind: record.smallBlind,
      bigBlind: record.bigBlind,
      players: record.players.map(p => ({
        seat: p.seatIndex,
        position: positions.get(p.id),
        startingStack: p.chipsAfter - p.netChange,
        holeCards: p.id === heroId || p.revealed ? p.holeCards?.map(cardCode) ?? null : null,
        folded: p.folded,
        endingStack: p.chipsAfter,
        netChange: p.netChange,
      })),
      board: { flop: board.slice(0, 3), turn: board[3] ?? null, river: board[4] ?? null },
      actionSource: record.actions?.length ? 'actions' : 'potTimeline',
      actions: replayHand(record).map(snapshot => {
        const { pt, stack, paid, context } = snapshot;
        const decision = pt.actionType !== 'refund' && pt.actionType !== 'blind' && pt.actionType !== 'ante';
        const type = pt.actionType === 'allin' ? (snapshot.bet ? 'raise' : 'bet') : pt.actionType;
        return {
          step: pt.step, street: pt.street, seat: seats.get(pt.actorId), type,
          potBefore: snapshot.potBefore,
          ...(decision && {
            contestablePot: snapshot.contestablePot,
            toCall: snapshot.toCall, canRaise: context.canRaise,
            effectiveStack: snapshot.effectiveStack,
          }),
          stackBefore: stack, amountAdded: pt.amountAdded,
          streetTotal: paid + pt.amountAdded,
          allIn: pt.amountAdded > 0 && pt.amountAdded === stack,
          potAfter: pt.potAfter,
        };
      }),
      pot: record.pot,
      winners: record.winners.map(w => ({ seat: seats.get(w.playerId), amount: w.amount })),
    };
  });
  return { schemaVersion: 1, game: 'NLHE', unit: 'chips', hands };
}
