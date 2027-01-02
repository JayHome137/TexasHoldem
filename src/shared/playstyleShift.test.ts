import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyPlaystyleLabel,
  detectPlaystyleShifts,
  type PlaystyleHandPoint,
} from './playstyleShift';

function makePoint(overrides: Partial<PlaystyleHandPoint> & { handNumber: number }): PlaystyleHandPoint {
  return {
    roomId: 'ROOM1',
    timestamp: 1_700_000_000_000 + overrides.handNumber * 1000,
    bigBlind: 200,
    vpip: false,
    pfr: false,
    threeBetOpp: false,
    threeBet: false,
    postflopBetsRaises: 0,
    postflopCalls: 0,
    wtsd: false,
    won: false,
    netBB: 0,
    optimalDecisions: 1,
    mistakeDecisions: 0,
    totalDecisions: 1,
    squidEnabled: false,
    bounty27Enabled: false,
    bounty68Enabled: false,
    ...overrides,
  };
}

test('detectPlaystyleShifts returns enoughSample=false below 40 hands', () => {
  const pts = Array.from({ length: 30 }, (_, i) =>
    makePoint({ handNumber: i + 1, vpip: i % 4 === 0, pfr: i % 5 === 0 })
  );
  const res = detectPlaystyleShifts(pts);
  assert.equal(res.enoughSample, false);
  assert.equal(res.totalHands, 30);
  assert.equal(res.minHandsRequired, 40);
  assert.equal(res.shifts.length, 0);
  assert.equal(res.segments.length, 1);
  assert.ok(res.overall);
  assert.ok(res.recent50);
});

test('detectPlaystyleShifts identifies exact tight-to-loose shift with blind jump & tilt triggers', () => {
  const pts: PlaystyleHandPoint[] = [];
  // Hands 1..80: tight (~15% VPIP, ~10% PFR, low mistake rate)
  for (let h = 1; h <= 80; h++) {
    const isVpip = h % 6 === 0;
    const isPfr = h % 10 === 0;
    pts.push(
      makePoint({
        handNumber: h,
        bigBlind: 200,
        vpip: isVpip,
        pfr: isPfr,
        postflopBetsRaises: isPfr ? 1 : 0,
        postflopCalls: isVpip && !isPfr ? 1 : 0,
        wtsd: h % 10 === 0,
        won: isPfr,
        netBB: isPfr ? 2 : 0,
        optimalDecisions: 1,
        mistakeDecisions: 0,
        totalDecisions: 1,
      })
    );
  }
  // Hands 70..80 suffer a big downswing right before the transition
  for (let i = 69; i < 80; i++) {
    pts[i].netBB = -4;
  }
  // Hands 81..160: loose-aggressive (~75% VPIP, ~50% PFR, higher mistake rate, blind jumped to 600, squid turned on)
  for (let h = 81; h <= 160; h++) {
    const isVpip = h % 4 !== 0;
    const isPfr = h % 2 === 0;
    pts.push(
      makePoint({
        handNumber: h,
        bigBlind: 600,
        squidEnabled: true,
        vpip: isVpip,
        pfr: isPfr,
        postflopBetsRaises: isVpip ? 2 : 0,
        postflopCalls: 0,
        wtsd: h % 2 === 0,
        won: h % 3 === 0,
        netBB: h % 3 === 0 ? 3 : -2,
        optimalDecisions: h % 2 === 0 ? 0 : 1,
        mistakeDecisions: h % 2 === 0 ? 1 : 0,
        totalDecisions: 1,
      })
    );
  }

  const res = detectPlaystyleShifts(pts);
  assert.equal(res.enoughSample, true);
  assert.ok(res.shifts.length >= 1, 'Expected at least 1 playstyle shift');
  const mainShift = res.shifts.reduce((best, cur) => (cur.score > best.score ? cur : best));
  assert.ok(
    Math.abs(mainShift.handNumber - 81) <= 10,
    `Expected shift near hand #81, got #${mainShift.handNumber}`
  );
  assert.ok(mainShift.deltaVpip >= 30, `Expected strong positive VPIP delta, got ${mainShift.deltaVpip}`);
  assert.ok(mainShift.deltaMistakeRate !== null && mainShift.deltaMistakeRate >= 25);
  assert.ok(
    mainShift.triggers.some((t) => t.includes('盲注变化')),
    `Expected blind jump trigger, got ${JSON.stringify(mainShift.triggers)}`
  );
  assert.ok(
    mainShift.triggers.some((t) => t.includes('鱿鱼')),
    `Expected squid trigger, got ${JSON.stringify(mainShift.triggers)}`
  );
  assert.ok(res.segments.length >= 2);
});

test('detectPlaystyleShifts flags room switch trigger across rooms and stays quiet on stable play', () => {
  const stable = Array.from({ length: 120 }, (_, idx) =>
    makePoint({
      handNumber: idx + 1,
      vpip: idx % 3 === 0,
      pfr: idx % 4 === 0,
      postflopBetsRaises: idx % 4 === 0 ? 1 : 0,
      postflopCalls: idx % 6 === 0 ? 1 : 0,
      wtsd: idx % 5 === 0,
    })
  );
  const stableRes = detectPlaystyleShifts(stable);
  assert.equal(stableRes.enoughSample, true);
  assert.equal(stableRes.shifts.length, 0);

  const crossRoom: PlaystyleHandPoint[] = [];
  for (let i = 1; i <= 50; i++) {
    crossRoom.push(
      makePoint({
        roomId: 'AAAA',
        handNumber: i,
        vpip: i % 5 === 0,
        pfr: i % 10 === 0,
        postflopCalls: i % 5 === 0 ? 1 : 0,
      })
    );
  }
  for (let i = 1; i <= 50; i++) {
    crossRoom.push(
      makePoint({
        roomId: 'BBBB',
        handNumber: i,
        timestamp: 1_700_000_200_000 + i * 1000,
        vpip: i % 5 !== 0,
        pfr: i % 2 === 0,
        postflopBetsRaises: i % 2 === 0 ? 2 : 0,
      })
    );
  }
  const crossRes = detectPlaystyleShifts(crossRoom);
  assert.ok(crossRes.shifts.length >= 1);
  assert.equal(classifyPlaystyleLabel({ vpipPct: 50, pfrPct: 32, aggPct: 68, handCount: 40 }), '偏松凶');
  assert.ok(
    crossRes.shifts.some((s) => s.triggers.some((t) => t.includes('切换牌桌')) || s.roomId === 'BBBB'),
    `Expected cross-room shift in BBBB, got ${JSON.stringify(crossRes.shifts)}`
  );
});
