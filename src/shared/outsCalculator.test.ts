import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateHandOuts, formatOutCardLabel } from './outsCalculator';
import type { Card } from './types';

function c(rank: Card['rank'], suit: Card['suit']): Card {
  return { rank, suit };
}

test('calculateHandOuts returns null outside Flop and Turn or with incomplete cards', () => {
  assert.equal(calculateHandOuts([], [c(14, 'spades'), c(13, 'hearts'), c(2, 'clubs')]), null);
  assert.equal(calculateHandOuts([c(14, 'spades'), c(13, 'spades')], []), null);
  assert.equal(
    calculateHandOuts(
      [c(14, 'spades'), c(13, 'spades')],
      [c(12, 'spades'), c(11, 'spades'), c(2, 'clubs'), c(3, 'hearts'), c(4, 'diamonds')]
    ),
    null
  );
});

test('pocket pair on unpaired flop has exactly 2 set outs and excludes board-pairing counterfeit cards', () => {
  const res = calculateHandOuts(
    [c(8, 'spades'), c(8, 'hearts')],
    [c(14, 'diamonds'), c(13, 'clubs'), c(7, 'spades')]
  );
  assert.ok(res);
  assert.equal(res.unseenCount, 47);
  assert.equal(res.currentCategoryName, '一对');
  assert.equal(res.totalOuts, 2);
  assert.equal(res.groups.length, 1);
  assert.equal(res.groups[0].categoryName, '三条');
  assert.deepEqual(
    res.groups[0].cards.map(formatOutCardLabel).sort(),
    ['8♣', '8♦']
  );
  assert.equal(res.nextCardPct, 4.3);
  assert.equal(res.byRiverPct, 8.4);
});

test('combo draw (OESD + flush draw + overcards) deduplicates outs into highest category cleanly', () => {
  // J♠ T♠ on Q♠ 9♠ 2♣ (true straight-flush combo draw):
  // - Straight flush: K♠, 8♠ (2)
  // - Flush: A♠, 7♠, 6♠, 5♠, 4♠, 3♠, 2♠ (7)
  // - Straight: K♥ K♦ K♣, 8♥ 8♦ 8♣ (6)
  // - One pair: J♥ J♦ J♣, T♥ T♦ T♣ (6)
  // Total unique outs = 21 (never double-counting K♠/8♠, and never counting Q/9/2 board pairs)
  const sfCombo = calculateHandOuts(
    [c(11, 'spades'), c(10, 'spades')],
    [c(12, 'spades'), c(9, 'spades'), c(2, 'clubs')]
  );
  assert.ok(sfCombo);
  assert.equal(sfCombo.currentCategoryName, '高牌');
  assert.equal(sfCombo.totalOuts, 21);
  assert.deepEqual(
    sfCombo.groups.map((g) => [g.categoryName, g.count]),
    [
      ['同花顺', 2],
      ['同花', 7],
      ['顺子', 6],
      ['一对', 6],
    ]
  );
  const flatLabels = sfCombo.groups.flatMap((g) => g.cards.map(formatOutCardLabel));
  assert.equal(new Set(flatLabels).size, 21);

  // J♠ T♠ on Q♠ 9♣ 2♠ (9 is offsuit -> K♠/8♠ make Flush, not Straight Flush):
  const flushStraight = calculateHandOuts(
    [c(11, 'spades'), c(10, 'spades')],
    [c(12, 'spades'), c(9, 'clubs'), c(2, 'spades')]
  );
  assert.ok(flushStraight);
  assert.deepEqual(
    flushStraight.groups.map((g) => [g.categoryName, g.count]),
    [
      ['同花', 9],
      ['顺子', 6],
      ['一对', 6],
    ]
  );
});

test('pure nut flush draw on turn computes exact 9 flush outs and river probability', () => {
  // A♥ K♥ on 8♥ 4♥ 8♣ 2♦ -> current One Pair (board 8s):
  // - Flush: 9 remaining hearts (not 8♥/4♥/A♥/K♥; wait 8♥ and 4♥ are on board, A♥/K♥ in hand -> 9 hearts left)
  // - Two Pair (pairing hero's A or K with board 8s): A♠ A♦ A♣ (3) + K♠ K♦ K♣ (3) = 6
  const res = calculateHandOuts(
    [c(14, 'hearts'), c(13, 'hearts')],
    [c(8, 'hearts'), c(4, 'hearts'), c(8, 'clubs'), c(2, 'diamonds')]
  );
  assert.ok(res);
  assert.equal(res.unseenCount, 46);
  assert.equal(res.hasTwoCardsToCome, false);
  const flushGroup = res.groups.find((g) => g.categoryName === '同花');
  const twoPairGroup = res.groups.find((g) => g.categoryName === '两对');
  assert.equal(flushGroup?.count, 9);
  assert.equal(twoPairGroup?.count, 6);
  // Board-only trips (8♠/8♦) and board-only two-pair (4/2) must NOT be counted
  assert.equal(res.groups.some((g) => g.categoryName === '三条'), false);
  assert.equal(res.totalOuts, 15);
  assert.equal(res.nextCardPct, res.byRiverPct);
});

test('playing-the-board flush or straight on turn is excluded when hero does not contribute', () => {
  // Hero has 2♣ 3♦ on A♠ K♠ Q♠ J♠ (4 spades on turn -> 5th spade gives everyone a board flush!)
  const res = calculateHandOuts(
    [c(2, 'clubs'), c(3, 'diamonds')],
    [c(14, 'spades'), c(13, 'spades'), c(12, 'spades'), c(11, 'spades')]
  );
  assert.ok(res);
  // None of the remaining 9 spades should be counted as a hero flush/royal-flush out!
  assert.equal(res.groups.some((g) => g.categoryName === '同花'), false);
  assert.equal(res.groups.some((g) => g.categoryName === '皇家同花顺'), false);
  // Only hero's pair outs (2♥ 2♦, 3♥ 3♣ — excluding 2♠/3♠ because those make a board flush that plays the board!)
  const pairGroup = res.groups.find((g) => g.categoryName === '一对');
  assert.equal(pairGroup?.count, 4);
  assert.equal(res.totalOuts, 4);
});

test('top two pair on turn counts exact 4 full house outs', () => {
  const res = calculateHandOuts(
    [c(14, 'spades'), c(13, 'diamonds')],
    [c(14, 'clubs'), c(13, 'hearts'), c(7, 'spades'), c(2, 'clubs')]
  );
  assert.ok(res);
  assert.equal(res.currentCategoryName, '两对');
  assert.equal(res.totalOuts, 4);
  assert.equal(res.groups[0].categoryName, '葫芦');
  assert.deepEqual(
    res.groups[0].cards.map(formatOutCardLabel).sort(),
    ['A♦', 'A♥', 'K♣', 'K♠'].sort()
  );
});
