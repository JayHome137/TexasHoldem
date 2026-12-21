import { evaluateBestHand, formatRank, HAND_CATEGORY_NAMES } from './handEvaluator';
import type { Card, HandCategory, Rank, Suit } from './types';

const ALL_SUITS: Suit[] = ['spades', 'hearts', 'diamonds', 'clubs'];
const ALL_RANKS: Rank[] = [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2];

export interface OutsCategoryGroup {
  category: HandCategory;
  categoryName: string;
  cards: Card[];
  count: number;
}

export interface HandOutsSummary {
  /** Number of unseen cards remaining in the 52-card deck (47 on Flop, 46 on Turn). */
  unseenCount: number;
  /** Current evaluated hand category using hero's 2 hole cards + visible board. */
  currentCategory: HandCategory;
  currentCategoryName: string;
  /** Total unique single-card outs that strictly improve hero's made hand category. */
  totalOuts: number;
  /** Exact probability (0..100) of hitting an out on the very next street (Turn on Flop, River on Turn). */
  nextCardPct: number;
  /** Exact probability (0..100) of hitting at least one out by the River (Flop: 2 cards to come; Turn: same as nextCardPct). */
  byRiverPct: number;
  /** Whether 2 cards remain to be dealt (Flop = true, Turn = false). */
  hasTwoCardsToCome: boolean;
  /** Grouped outs sorted from highest target HandCategory down to lowest. */
  groups: OutsCategoryGroup[];
}

function cardKey(card: Card): string {
  return `${card.suit}:${card.rank}`;
}

function sameCard(a: Card, b: Card): boolean {
  return a.suit === b.suit && a.rank === b.rank;
}

/**
 * Checks whether hero's hole cards genuinely participate in the newly upgraded hand
 * rather than being a pure board-only upgrade (e.g., board pairing/tripping/playing the board).
 */
function isGenuineHeroUpgrade(
  holeCards: Card[],
  nextBoard: Card[],
  candidate: Card,
  nextBestCards: Card[],
  nextCategory: HandCategory,
  nextScore: number
): boolean {
  // 1. At least one of hero's hole cards must appear in the best 5-card hand
  const usesHoleCard = holeCards.some((hc) =>
    nextBestCards.some((bc) => sameCard(bc, hc))
  );
  if (!usesHoleCard) {
    return false;
  }

  // 2. When 5 board cards exist (Turn -> River), hero must strictly beat playing the board
  if (nextBoard.length >= 5) {
    const boardOnlyEval = evaluateBestHand(nextBoard);
    if (nextScore <= boardOnlyEval.score) {
      return false;
    }
  }

  const holeRanks = new Set<Rank>(holeCards.map((c) => c.rank));

  // 3. For One Pair / Two Pair / Trips, the candidate card itself must match a hole-card rank
  // so board-only pairs (e.g. holding AK on Q-7-2 and turning a 7) are never counted as outs.
  if (nextCategory === 1 || nextCategory === 2 || nextCategory === 3) {
    return holeRanks.has(candidate.rank);
  }

  // 4. For Quads, hero must hold at least one card of the quad rank (exclude board quads + Ace kicker)
  if (nextCategory === 7) {
    const rankCounts = new Map<Rank, number>();
    for (const c of nextBestCards) {
      rankCounts.set(c.rank, (rankCounts.get(c.rank) ?? 0) + 1);
    }
    let quadRank: Rank | null = null;
    for (const [r, cnt] of rankCounts.entries()) {
      if (cnt === 4) {
        quadRank = r;
        break;
      }
    }
    return quadRank !== null && holeRanks.has(quadRank);
  }

  // 5. For Full House, hero must hold a card of either the trips rank or the pair rank
  // (guaranteed by usesHoleCard since all 5 bestCards are part of the 3+2 structure,
  // and on 5-card board step 2 already ensures strictly beating board-only full house).
  // 6. For Straight / Flush / Straight Flush / Royal Flush, all 5 bestCards form the made hand,
  // so usesHoleCard + strictly beating boardOnlyEval is exact.
  return true;
}

/**
 * Computes strictly fair, zero-peeking personal Outs using ONLY the player's own 2 hole cards
 * and the currently visible community cards (Flop: 3 cards, Turn: 4 cards).
 *
 * Returns null outside Flop/Turn or when hole cards are incomplete.
 */
export function calculateHandOuts(
  holeCards: Card[] | null | undefined,
  communityCards: Card[] | null | undefined
): HandOutsSummary | null {
  if (!holeCards || holeCards.length < 2) return null;
  if (!communityCards || (communityCards.length !== 3 && communityCards.length !== 4)) {
    return null;
  }

  const knownCards = [...holeCards, ...communityCards];
  const knownKeys = new Set<string>(knownCards.map(cardKey));
  const currentEval = evaluateBestHand(knownCards);

  const unseenDeck: Card[] = [];
  for (const rank of ALL_RANKS) {
    for (const suit of ALL_SUITS) {
      const candidate: Card = { suit, rank };
      if (!knownKeys.has(cardKey(candidate))) {
        unseenDeck.push(candidate);
      }
    }
  }

  const grouped = new Map<HandCategory, Card[]>();
  for (const candidate of unseenDeck) {
    const nextBoard = [...communityCards, candidate];
    const nextEval = evaluateBestHand([...holeCards, ...nextBoard]);
    if (nextEval.category <= currentEval.category) continue;
    if (
      !isGenuineHeroUpgrade(
        holeCards,
        nextBoard,
        candidate,
        nextEval.bestCards,
        nextEval.category,
        nextEval.score
      )
    ) {
      continue;
    }

    const list = grouped.get(nextEval.category);
    if (list) {
      list.push(candidate);
    } else {
      grouped.set(nextEval.category, [candidate]);
    }
  }

  const groups: OutsCategoryGroup[] = Array.from(grouped.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([category, cards]) => ({
      category,
      categoryName: HAND_CATEGORY_NAMES[category],
      cards,
      count: cards.length,
    }));

  const unseenCount = unseenDeck.length;
  const totalOuts = groups.reduce((sum, g) => sum + g.count, 0);
  const hasTwoCardsToCome = communityCards.length === 3;

  const nextCardProb = unseenCount > 0 ? totalOuts / unseenCount : 0;
  const byRiverProb =
    hasTwoCardsToCome && unseenCount > 1
      ? 1 - ((unseenCount - totalOuts) / unseenCount) * ((unseenCount - 1 - totalOuts) / (unseenCount - 1))
      : nextCardProb;

  return {
    unseenCount,
    currentCategory: currentEval.category,
    currentCategoryName: currentEval.categoryName,
    totalOuts,
    nextCardPct: Math.round(nextCardProb * 1000) / 10,
    byRiverPct: Math.round(byRiverProb * 1000) / 10,
    hasTwoCardsToCome,
    groups,
  };
}

export function formatOutCardLabel(card: Card): string {
  const suitSymbol: Record<Suit, string> = {
    spades: '♠',
    hearts: '♥',
    diamonds: '♦',
    clubs: '♣',
  };
  return `${formatRank(card.rank)}${suitSymbol[card.suit]}`;
}
