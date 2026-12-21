import type { Card, OpponentLine, PlayerActionType, RiverSolution } from '../src/shared/types';
import { type RangeTilt, comboWeight, encodeCardInt, evaluateCardsFast } from './gtoRanges';

// Both players see their own strength class, never the opponent's holding.
// The public game is built before conditioning the EV report on Hero's cards.
export interface RiverSpot {
  board: Card[];
  holeCards: Card[];
  heroLine?: OpponentLine;
  opponentLines?: OpponentLine[];
  pot: number;
  toCall: number;
  stackBehind: number;
  bigBlind: number;
  inPosition?: boolean;
  tightness: number;
  tilt?: RangeTilt;
}

interface Combo {
  a: number;
  b: number;
  score: number;
  hero: number;
  villain: number;
  bucket: number;
}

function createSolver(B: number) {
  const vector = () => new Float64Array(B);
  const ones = vector().fill(1);

  function buildRanges(spot: RiverSpot, sampled?: Combo[]) {
    const board = spot.board.map(encodeCardInt);
    const dead = new Set(board);
    const cards = new Int32Array(7);
    cards.set(board, 2);
    const heroPrior = comboWeight(spot.board, spot.heroLine, 0);
    const villainPrior = comboWeight(spot.board, spot.opponentLines?.[0], spot.tightness, spot.tilt);
    const combos: Combo[] = sampled ?? [];
    let total = 0;
    if (!sampled) for (let a = 0; a < 51; a++) {
      if (dead.has(a)) continue;
      cards[0] = a;
      for (let b = a + 1; b < 52; b++) {
        if (dead.has(b)) continue;
        cards[1] = b;
        const score = evaluateCardsFast(cards, 7);
        const hero = heroPrior(a, b, score >> 20);
        const villain = villainPrior(a, b, score >> 20);
        combos.push({ a, b, score, hero, villain, bucket: 0 });
        total += hero + villain;
      }
    }
    if (!sampled) combos.sort((a, b) => a.score - b.score);

    // Keep tied ranks together. Prefix sums per bucket and per blocked card
    // replace a quadratic loop over 1,081 x 990 ordered legal deals.
    const totals = new Float64Array(53 * B);
    const below = new Float64Array(53 * B);
    const add = (sums: Float64Array, c: Combo, amount: number) => {
      sums[c.bucket] += amount;
      sums[(c.a + 1) * B + c.bucket] += amount;
      sums[(c.b + 1) * B + c.bucket] += amount;
    };
    let running = 0;
    if (sampled) for (const c of combos) add(totals, c, c.villain);
    else for (let i = 0; i < combos.length;) {
      let j = i, mass = 0;
      while (j < combos.length && combos[j].score === combos[i].score) {
        mass += combos[j].hero + combos[j].villain;
        j++;
      }
      // Reserve fine resolution for the top end of polarized ranges.
      const quantile = (running + mass / 2) / total;
      const bucket = quantile >= 0.985 ? B - 1 : quantile >= 0.94 ? B - 2
        : Math.min(B - 3, Math.floor((B - 2) * quantile / 0.94));
      running += mass;
      for (; i < j; i++) {
        combos[i].bucket = bucket;
        add(totals, combos[i], combos[i].villain);
      }
    }

    const deals = new Float64Array(B * B);
    const wins = new Float64Array(B * B);
    const handDeals = vector(), handWins = vector();
    const [h1, h2] = spot.holeCards.map(encodeCardInt).sort((a, b) => a - b);
    let heroBucket = -1, norm = 0, handNorm = 0;
    for (let i = 0; i < combos.length;) {
      let j = i;
      // Half the equal-score mass counts toward each player's showdown share.
      while (j < combos.length && combos[j].score === combos[i].score) {
        add(below, combos[j], combos[j].villain / 2);
        j++;
      }
      for (let k = i; k < j; k++) {
        const c = combos[k];
        const exact = c.a === h1 && c.b === h2;
        if (exact) heroBucket = c.bucket;
        const a = (c.a + 1) * B, b = (c.b + 1) * B;
        for (let v = 0; v < B; v++) {
          const both = v === c.bucket ? c.villain : 0;
          const n = Math.max(0, totals[v] - totals[a + v] - totals[b + v] + both);
          const w = Math.min(n, Math.max(0, below[v] - below[a + v] - below[b + v] + both / 2));
          deals[c.bucket * B + v] += c.hero * n;
          wins[c.bucket * B + v] += c.hero * w;
          norm += c.hero * n;
          if (exact) {
            handNorm += n;
            handDeals[v] = n;
            handWins[v] = w;
          }
        }
      }
      for (; i < j; i++) add(below, combos[i], combos[i].villain / 2);
    }
    if (!sampled && (heroBucket < 0 || !(norm > 0 && handNorm > 0))) return null;
    return { deals, wins, norm, handDeals, handWins, handNorm, heroBucket };
  }

  type Ranges = NonNullable<ReturnType<typeof buildRanges>>;
  type RiverGroup = Ranges & { variants: Ranges[] };
  type Seat = 0 | 1;
  interface Branch {
    key: PlayerActionType;
    amount: number;
    child: Node;
    regret: Float64Array;
    policy: Float64Array;
    saved: Float64Array;
    average: Float64Array;
    reach: Float64Array;
  }
  interface Node {
    player: Seat | null;
    edges: Branch[];
    // Terminal utility is offset + prize * Hero's share, in chips at this node.
    offset: number;
    prize: number;
    payoff?: Float64Array;
    realization?: number;
    chance?: { range: RiverGroup; child: Node }[];
    own?: Float64Array;
    other?: Float64Array;
    values: Float64Array;
  }
  const leaf = (offset: number, prize = 0): Node =>
    ({ player: null, edges: [], offset, prize, values: vector() });

  function decision(player: Seat, actions: [PlayerActionType, number, Node][]): Node {
    return { player, offset: 0, prize: 0, values: vector(),
      edges: actions.map(([key, amount, child]) => ({
        key, amount, child, regret: vector(), policy: vector().fill(1 / actions.length),
        saved: vector(), average: vector(), reach: vector(),
      })) };
  }

  function riverTree({ pot, bigBlind, stackBehind, toCall, inPosition, board }: RiverSpot): Node {
    // Incremental investments only. Flops allow a raise and a re-raise,
    // later streets one raise. No rake and no chips beyond the cap.
    const showdown = (paid: number, caller?: Seat) => {
      const node = leaf(-paid, pot + paid * 2 - toCall);
      if (board.length === 3 && caller != null) {
        // Depth-limited flop leaves have no later betting. Discount the
        // caller's uncertain equity, with no penalty once stacks are in.
        const spr = (stackBehind - paid) / node.prize;
        const ip = caller === (inPosition ? 0 : 1);
        node.realization = (caller === 0 ? -1 : 1) * (ip ? 0.28 : 0.62) * spr / (1 + spr);
      }
      return node;
    };
    // Geometric SPR commitment snap: never leave awkward tiny stubs (<20% resulting pot or >=68% stack invested)
    const snapCommit = (amt: number, basePot: number): number => {
      if (amt >= stackBehind) return stackBehind;
      const rem = stackBehind - amt;
      if (amt >= stackBehind * 0.68 || rem <= (basePot + amt * 2) * 0.2) {
        return stackBehind;
      }
      return amt;
    };
    const facing = (player: Seat, bet: number, raiseAllowed: boolean): Node => {
      const heroActs = player === 0;
      const actions: [PlayerActionType, number, Node][] = [
        ['fold', 0, leaf(heroActs ? 0 : pot)],
        ['call', bet, showdown(bet, player)],
      ];
      if (raiseAllowed && stackBehind > bet) {
        const extra = Math.max(bet, Math.round((pot + 2 * bet - toCall) * 0.75));
        const raised = snapCommit(Math.min(stackBehind, bet + extra), pot - toCall);
        const replies: [PlayerActionType, number, Node][] = [
          ['fold', 0, leaf(heroActs ? pot + bet - toCall : -bet)],
          ['call', raised - bet, showdown(raised, heroActs ? 1 : 0)],
        ];
        // Allow a 3-bet/shove re-raise when stack remains so flop, turn, and river
        // subgames all model re-raising pressure and bluff-3bet / value-jam dynamics.
        if (raised < stackBehind) {
          const thirdRaw = board.length === 3
            ? Math.min(stackBehind, raised + Math.max(raised - bet, Math.round((pot + 2 * raised - toCall) * 0.75)))
            : stackBehind;
          const third = snapCommit(thirdRaw, pot - toCall);
          replies.push(['raise', third - bet, decision(player, [
            ['fold', 0, leaf(heroActs ? -raised : pot + raised - toCall)],
            ['call', third - raised, showdown(third, player)],
          ])]);
        }
        actions.push(['raise', raised, decision(heroActs ? 1 : 0, replies)]);
      }
      return decision(player, actions);
    };
    if (toCall > 0) return facing(0, toCall, true);
    const fractions = board.length === 3 ? [0.33, 2 / 3] : [0.33, 0.75, 1.25];
    const sizes = [...new Set(fractions.map(f =>
      snapCommit(Math.min(stackBehind, Math.max(bigBlind, Math.round(pot * f))), pot)))];
    const open = (seat: Seat, check: Node) => decision(seat, [
      ['check', 0, check],
      ...(board.length === 4 && seat === 1 ? [sizes[Math.floor(sizes.length / 2)]] : sizes).map((amount): [PlayerActionType, number, Node] =>
        ['raise', amount, facing(seat === 0 ? 1 : 0, amount, true)]),
    ]);
    return open(0, inPosition ? showdown(0) : open(1, showdown(0)));
  }

  // Public dealing schedule, fixed before conditioning on either holding.
  // On the flop a shuffled cycle samples 49 unordered boards. Every card
  // appears exactly twice, and identical samples are used for AI re-pricing.
  function futureRanges(spot: RiverSpot) {
    const board = spot.board.map(encodeCardInt);
    const flop = board.length === 3;
    const left = Array.from({ length: 52 }, (_, i) => i).filter(i => !board.includes(i));
    const cards = new Int32Array(7);
    cards.set(board, 2);
    const hero = comboWeight(spot.board, spot.heroLine, 0);
    const villain = comboWeight(spot.board, spot.opponentLines?.[0], spot.tightness, spot.tilt);
    const pool: Combo[] = [];
    for (const a of left) for (const b of left) {
      if (b <= a) continue;
      cards[0] = a;
      cards[1] = b;
      const category = evaluateCardsFast(cards, 2 + board.length) >> 20;
      pool.push({ a, b, score: 0, hero: hero(a, b, category), villain: villain(a, b, category), bucket: 0 });
    }
    if (flop) {
      let seed = board.reduce((s,c) => 53 * s + c, 17);
      for (let i = left.length - 1; i; i--) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const j = Math.floor((i + 1) * seed / 4294967296);
        [left[i], left[j]] = [left[j], left[i]];
      }
    } else {
      const effects = left.map(id => {
        const sameSuit = board.filter(c => (c / 13 | 0) === (id / 13 | 0)).length;
        const pair = board.some(c => c % 13 === id % 13);
        return { id, key: (sameSuit >= 2 ? 64 : 0) + (pair ? 32 : 0) + id % 13 };
      });
      effects.sort((a,b) => a.key - b.key);
      effects.forEach((e,i) => { left[i] = e.id; });
    }

    // Group by average showdown rank across possible boards, including
    // draws. A future rank must never determine the current information set.
    // Pack the combo index into the low 11 bits for native numeric sorting.
    const ranks = new Float64Array(pool.length);
    const seen = new Uint8Array(pool.length);
    const orders = left.map((river, index) => {
      const turn = flop ? left[(index + 1) % left.length] : board[3];
      cards[5] = turn;
      cards[6] = river;
      const order = new Float64Array(1081);
      let n = 0;
      for (let i = 0; i < pool.length; i++) {
        const c = pool[i];
        if (c.a === turn || c.b === turn || c.a === river || c.b === river) continue;
        cards[0] = c.a;
        cards[1] = c.b;
        order[n++] = evaluateCardsFast(cards,7) * 2048 + i;
      }
      order.sort();
      for (let i = 0; i < n;) {
        let j = i + 1;
        const limit = (Math.floor(order[i] / 2048) + 1) * 2048;
        while (j < n && order[j] < limit) j++;
        const mid = (i + j) / 2;
        for (; i < j; i++) {
          const id = order[i] & 2047;
          ranks[id] += mid;
          seen[id]++;
        }
      }
      return order;
    });
    const parent = new Uint8Array(pool.length);
    const sorted = pool.map((c, i) => ({ i, strength: ranks[i] / seen[i], mass: c.hero + c.villain }))
      .sort((a, b) => a.strength - b.strength);
    const mass = sorted.reduce((n, c) => n + c.mass, 0);
    let prefix = 0;
    for (let i = 0; i < sorted.length;) {
      let j = i, w = 0;
      while (j < sorted.length && sorted[j].strength === sorted[i].strength) w += sorted[j++].mass;
      const q = (prefix + w / 2) / mass;
      // Reserve the top 3.5% of flop mass for the strongest holdings.
      // Turn buckets occupy even indices, reserving odd indices for rivers.
      const bucket = flop ? (q >= .965 ? B - 1 : Math.floor((B - 1) * q / .965)) : 2 * Math.floor(B / 2 * q);
      for (; i < j; i++) parent[sorted[i].i] = bucket;
      prefix += w;
    }

    const empty = () => ({ deals: new Float64Array(B * B), wins: new Float64Array(B * B),
      handWins: vector(), handDeals: vector(), heroBucket: -1, handNorm: 0, norm: 0 });
    const total = empty();
    // Share continuation policies across similar rivers. Each concrete river
    // still contributes its own legal deals, showdown values and hero blockers.
    const outcomes = Array.from({ length: flop ? 0 : 8 }, () => ({ ...empty(), variants: [] as Ranges[] }));
    const combos = new Array<Combo>(1081);
    const count = vector(), cumulative = vector(), cutoff = vector();
    for (let s = 0; s < orders.length; s++) {
      const order = orders[s];
      count.fill(0);
      for (let i = 0; i < order.length; i++) {
        const index = order[i] & 2047;
        const c = combos[i] = pool[index];
        c.score = Math.floor(order[i] / 2048);
        c.bucket = parent[index];
        count[c.bucket] += c.hero + c.villain;
      }
      if (!flop) {
        cumulative.fill(0);
        cutoff.fill(Infinity);
        for (const c of combos) {
          const k = c.bucket;
          if (c.score > cutoff[k]) c.bucket++;
          cumulative[k] += c.hero + c.villain;
          if (cumulative[k] >= count[k] / 2 && cutoff[k] === Infinity) cutoff[k] = c.score;
        }
      }
      const r = buildRanges(spot, combos)!;
      const group = outcomes[Math.floor(s / 6)];
      if (group) {
        group.norm += r.norm;
        group.variants.push(r);
      }
      total.norm += r.norm;
      total.handNorm += r.handNorm;
      if (r.heroBucket >= 0) total.heroBucket = flop ? r.heroBucket : r.heroBucket & ~1;
      for (let i = 0; i < B; i++) {
        const k = flop ? i : i & ~1;
        total.handDeals[k] += r.handDeals[i];
        total.handWins[k] += r.handWins[i];
        for (let j = 0; j < B; j++) {
          const src = i * B + j, dst = k * B + (flop ? j : j & ~1);
          total.deals[dst] += r.deals[src];
          total.wins[dst] += r.wins[src];
          if (group) {
            group.deals[src] += r.deals[src];
            group.wins[src] += r.wins[src];
          }
        }
      }
    }
    return { total, outcomes: flop ? undefined : outcomes, runouts: orders.length };
  }

  // Continue each matched bet into its own river subgame. Each player can
  // check or bet 75% (capped), then face call/fold. No second river bet.
  function continuation(spot: RiverSpot, paid: number, pot: number): Node {
    const size = Math.min(spot.stackBehind - paid, Math.max(spot.bigBlind, Math.round(pot * 0.75)));
    const facing = (actor: Seat) => decision(actor, [
      ['fold', 0, leaf(actor === 0 ? -paid : pot - paid)],
      ['call', size, leaf(-paid - size, pot + size * 2)],
    ]);
    const last: Seat = spot.inPosition ? 0 : 1;
    const ip = decision(last, [
      ['check', 0, leaf(-paid, pot)],
      ['raise', size, facing(last === 0 ? 1 : 0)],
    ]);
    return decision(last === 0 ? 1 : 0, [['check', 0, ip], ['raise', size, facing(last)]]);
  }

  function payoff(n: Node, deals: number, wins: number) {
    const transfer = n.realization && deals > 0 ? n.realization * wins * (1 - wins / deals) : 0;
    return deals * n.offset + (wins + transfer) * n.prize;
  }

  function prepare(n: Node, r: Ranges, spot: RiverSpot, rivers?: RiverGroup[]) {
    if (n.player !== null) {
      for (const e of n.edges) prepare(e.child, r, spot, rivers);
      return;
    }
    if (rivers && n.prize > 0 && -n.offset < spot.stackBehind) {
      n.chance = rivers.map(range => {
        const child = continuation(spot, -n.offset, n.prize);
        prepare(child, range, spot);
        return { range, child };
      });
      n.own = vector();
      n.other = vector();
      return;
    }
    const a = n.payoff = new Float64Array(B * B);
    for (let i = 0; i < a.length; i++) a[i] = payoff(n, r.deals[i], r.wins[i]);
  }

  // Alternating vector CFR+ (Tammelin, arXiv:1407.5042). The opponent's
  // reach multiplies terminal utilities. Own reach only weights the average.
  function traverse(n: Node, seat: Seat, own: Float64Array, other: Float64Array,
    ranges: Ranges, weight: number, bestResponse = false): Float64Array {
    const v = n.values;
    v.fill(0);
    if (n.player === null) {
      if (n.chance) {
        const ours = n.own!, theirs = n.other!;
        for (let i = 0; i < B; i++) {
          ours[i] = own[i & ~1];
          theirs[i] = other[i & ~1];
        }
        for (const { child, range } of n.chance) {
          const next = traverse(child, seat, ours, theirs, range, weight, bestResponse);
          for (let i = 0; i < B; i += 2) v[i] += next[i] + next[i+1];
        }
        return v;
      }
      const a = n.payoff!;
      if (seat === 0) {
        for (let i = 0, k = 0; i < B; i++) {
          let x = 0;
          for (let j = 0; j < B; j++, k++) x += a[k] * other[j];
          v[i] = x;
        }
      } else {
        for (let i = 0, k = 0; i < B; i++) {
          const x = other[i];
          for (let j = 0; j < B; j++, k++) v[j] -= a[k] * x;
        }
      }
      return v;
    }
    const us = n.player === seat;
    if (bestResponse && us) v.fill(-Infinity);
    for (const edge of n.edges) {
      const reach = edge.reach;
      for (let i = 0; i < B; i++) {
        reach[i] = (us ? own : other)[i] * edge.policy[i];
        if (us && !bestResponse) edge.average[i] += weight * reach[i];
      }
      const next = traverse(edge.child, seat, us ? reach : own, us ? other : reach, ranges, weight, bestResponse);
      for (let i = 0; i < B; i++) {
        if (!us) v[i] += next[i];
        else if (bestResponse) v[i] = Math.max(v[i], next[i]);
        else v[i] += edge.policy[i] * next[i];
      }
    }
    if (us && !bestResponse) {
      for (let i = 0; i < B; i++) {
        let sum = 0;
        for (const edge of n.edges) {
          edge.regret[i] = Math.max(0, edge.regret[i] + edge.child.values[i] - v[i]);
          sum += edge.regret[i];
        }
        for (const edge of n.edges) edge.policy[i] = sum > 0 ? edge.regret[i] / sum : 1 / n.edges.length;
      }
    }
    return v;
  }

  function restore(n: Node) {
    if (n.chance) for (const {child} of n.chance) restore(child);
    for (const e of n.edges) {
      e.policy.set(e.saved);
      restore(e.child);
    }
  }

  function useAverage(n: Node) {
    if (n.chance) for (const {child} of n.chance) useAverage(child);
    for (const e of n.edges) e.saved.set(e.policy);
    if (!n.edges.length) return;
    for (let i = 0; i < B; i++) {
      let sum = 0;
      for (const e of n.edges) sum += e.average[i];
      if (sum > 0) for (const e of n.edges) e.policy[i] = e.average[i] / sum;
    }
    for (const e of n.edges) useAverage(e.child);
  }

  // Re-price each action with Hero's actual blockers, keeping both players'
  // downstream average strategies fixed. No actual action or result is used.
  function handValue(n: Node, r: Ranges, villainBucket: number): number {
    if (n.player === null) {
      if (n.chance) {
        if (villainBucket % 2) return 0;
        let sum = 0;
        for (const { child, range } of n.chance) {
          for (const r of range.variants) {
            if (r.handNorm) sum += handValue(child, r, villainBucket) + handValue(child, r, villainBucket + 1);
          }
        }
        return sum;
      }
      return payoff(n, r.handDeals[villainBucket], r.handWins[villainBucket]);
    }
    const bucket = n.player === 0 ? r.heroBucket : villainBucket;
    let value = 0;
    for (const e of n.edges) value += e.policy[bucket] * handValue(e.child, r, villainBucket);
    return value;
  }

  function solve(spot: RiverSpot, fixed?: number): RiverSolution | undefined {
    if (!(spot.pot > 0) || spot.stackBehind < spot.toCall) return undefined;
    const turn = spot.board.length === 4, flop = spot.board.length === 3;
    const future = turn || flop ? futureRanges(spot) : undefined;
    const ranges = future?.total ?? buildRanges(spot);
    if (!ranges || !ranges.handNorm) return undefined;
    const root = riverTree(spot);
    prepare(root, ranges, spot, future?.outcomes);
    const big = spot.pot >= 24 * spot.bigBlind || spot.toCall > spot.pot / 2;
    const cap = fixed ?? (turn ? 128 : flop ? 384 : big ? 3072 : 768);
    const first = fixed ?? (turn ? 64 : flop ? 128 : 192);
    const delay = Math.floor(first / 4);
    const response = (player: Seat) => traverse(root, player, ones, ones, ranges, 0, true)
      .reduce((sum, v) => sum + v, 0) / ranges.norm;
    let iterations = 0, gapPctPot = Infinity;
    for (let limit = first; ; limit = Math.min(cap, limit * 2)) {
      while (iterations < limit) {
        const weight = Math.max(0, ++iterations - delay);
        traverse(root, 0, ones, ones, ranges, weight);
        traverse(root, 1, ones, ones, ranges, weight);
      }
      useAverage(root);
      gapPctPot = Math.max(0, (response(0) + response(1)) * 100 / spot.pot);
      if (limit === cap || gapPctPot <= (turn ? 1 : flop ? 0.35 : big ? 0.10 : 0.20)) break;
      // Continue from the current regret-matching policy, never the average.
      restore(root);
    }
    const actions = root.edges.map(edge => {
      let ev = 0;
      for (let i = 0; i < B; i++) ev += handValue(edge.child, ranges, i);
      return { key: edge.key, amount: edge.amount, evChips: ev / ranges.handNorm,
        frequency: edge.policy[ranges.heroBucket] * 100 };
    });
    const best = Math.max(...actions.map(a => a.evChips));
    // A bucket can include both winners and losers. Drop clearly dominated
    // actions for this concrete combo; retain mixing inside a tight EV band
    // and never keep deeply -EV river bluff-raises in large pots.
    const tolerance =
      spot.board.length === 5 && spot.toCall > 0
        ? Math.min(0.014 * spot.pot, Math.max(spot.bigBlind * 1.2, 0.012 * spot.pot))
        : 0.025 * spot.pot;
    for (const a of actions) {
      if (best - a.evChips > tolerance) a.frequency = 0;
      if (spot.board.length === 5 && spot.toCall > 0 && a.key === 'raise' && a.evChips < -0.35 * spot.bigBlind) {
        a.frequency = 0;
      }
    }
    const total = actions.reduce((sum, a) => sum + a.frequency, 0);
    let left = 100;
    const raw = actions.map(a => total > 1e-8 ? a.frequency * 100 / total : a.evChips === best ? 100 : 0);
    for (let i = 0; i < actions.length; i++) {
      actions[i].frequency = Math.min(left, Math.floor(raw[i]));
      left -= actions[i].frequency;
    }
    const order = raw.map((x, i) => ({ i, remainder: x - Math.floor(x) })).sort((a, b) => b.remainder - a.remainder);
    for (let i = 0; i < left; i++) actions[order[i].i].frequency++;
    const equity = ranges.handWins.reduce((sum, w) => sum + w, 0) / ranges.handNorm;
    return { iterations, gapPctPot, actions, equity, buckets: turn ? B / 2 : B, runouts: future?.runouts };
  }
  return solve;
}

const small = createSolver(12);
const deep = createSolver(24);

export function solveRiver(spot: RiverSpot, iterations?: number) {
  if (spot.board.length !== 5) return undefined;
  return (spot.pot >= 24 * spot.bigBlind ? deep : small)(spot, iterations);
}

export function solveTurn(spot: RiverSpot) {
  if (spot.board.length !== 4) return undefined;
  return small(spot);
}

export function solveFlop(spot: RiverSpot) {
  if (spot.board.length !== 3) return undefined;
  return small(spot);
}
