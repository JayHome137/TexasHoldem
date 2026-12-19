import { canonicalizeSuitIsomorphism } from './gtoIsomorphism';
import { comboWeight, encodeCardInt, evaluateCardsFast, getGtoPreflopMixForKey } from './gtoRanges';
import type { Card, OpponentLine } from '../src/shared/types';

export const PREFLOP_RUNOUTS = 8192;

// Closed, single-opponent pots only. The matrix gives the reference action;
// this independent estimate prices a call against the assumed shoving range.
export function preflopShowdown(hole: Card[], line: OpponentLine | undefined, facingBB: number) {
  if (!line?.preflop.length || hole.length !== 2) return undefined;
  const [a, b] = canonicalizeSuitIsomorphism([], hole).canonicalHoleCards.map(encodeCardInt);
  const weight = comboWeight([], line, 0);
  const choices: { first: number; second: number; cumulative: number }[] = [];
  let total = 0;
  for (let i = 0; i < 51; i++) {
    if (i === a || i === b) continue;
    for (let j = i + 1; j < 52; j++) {
      if (j === a || j === b) continue;
      let w = weight(i, j, 0);
      if (facingBB > 15) {
        // Deep open-shoves are not ordinary opens. Use the value-jam tier
        // with a small off-chart tail, retaining earlier action information.
        const hi = Math.max(i % 13, j % 13), lo = Math.min(i % 13, j % 13);
        const ranks = '23456789TJQKA';
        const handKey = ranks[hi] + ranks[lo] + (hi === lo ? '' : Math.floor(i / 13) === Math.floor(j / 13) ? 's' : 'o');
        const value = getGtoPreflopMixForKey({
          handKey, position: line.position, facingRaises: 3, facingBetBB: facingBB,
          effectiveStackBB: facingBB, isHeadsUp: !!line.headsUp, canCheck: false,
        });
        w *= 0.01 + value.raise + 0.25 * value.call;
      }
      total += w;
      choices.push({ first: i, second: j, cumulative: total });
    }
  }

  if (!(total > 0) || choices.length === 0) return undefined;
  // Stratify over the range CDF, then draw five distinct board cards.
  const hero = new Int32Array(7), villain = new Int32Array(7);
  hero[0] = a;
  hero[1] = b;
  let seed = 173 + a * 53 + b;
  const rng = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  let index = 0, share = 0;
  for (let draw = 0; draw < PREFLOP_RUNOUTS; draw++) {
    const point = total * (draw + rng()) / PREFLOP_RUNOUTS;
    while (index < choices.length - 1 && choices[index].cumulative < point) index++;
    const { first, second } = choices[index];
    villain[0] = first;
    villain[1] = second;
    for (let c = 2; c < 7; c++) {
      let card: number;
      do {
        card = Math.floor(52 * rng());
      } while (card === first || card === second || hero.lastIndexOf(card, c - 1) !== -1);
      hero[c] = villain[c] = card;
    }
    share += (1 + Math.sign(evaluateCardsFast(hero, 7) - evaluateCardsFast(villain, 7))) / 2;
  }
  return share / PREFLOP_RUNOUTS;
}
