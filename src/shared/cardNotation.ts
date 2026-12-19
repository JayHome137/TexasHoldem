import { formatRank } from './handEvaluator';
import type { Card, Suit } from './types';

const SUIT_CODE: Record<Suit, string> = { spades: 's', hearts: 'h', diamonds: 'd', clubs: 'c' };

export function cardCode(card: Card): string {
  return (card.rank === 10 ? 'T' : formatRank(card.rank)) + SUIT_CODE[card.suit];
}
