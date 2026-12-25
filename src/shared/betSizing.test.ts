import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SLIDER_RESOLUTION,
  amountToSliderPos,
  buildBetPresets,
  buildSliderCurve,
  computeAdaptiveStep,
  formatBetSizingReadout,
  sliderPosToAmount,
  type BetSizingContext,
} from './betSizing';

test('Deep-stack non-linear slider dedicates 45% to 0..1x pot and 35% to 1x..3x overbets', () => {
  // User scenario: pot = 700, deep 200,000 stack, blinds 100/200
  const ctx: BetSizingContext = {
    min: 200,
    max: 200_000,
    pot: 700,
    bigBlind: 200,
    callAmount: 0,
    myCurrentBet: 0,
    isOpeningBet: true,
    phase: 'flop',
  };

  const curve = buildSliderCurve(ctx);
  assert.equal(curve.ticks.length, 2);
  assert.equal(curve.ticks[0].pos, 450);
  assert.equal(curve.ticks[0].amount, 700); // 1x pot
  assert.equal(curve.ticks[1].pos, 800);
  assert.equal(curve.ticks[1].amount, 2100); // 3x overbet

  // Exact endpoints
  assert.equal(sliderPosToAmount(0, ctx), 200);
  assert.equal(sliderPosToAmount(SLIDER_RESOLUTION, ctx), 200_000);
  // 45% snaps to 1x pot (700)
  assert.equal(sliderPosToAmount(450, ctx), 700);
  // 62.5% sits right in the middle of 1x..3x overbet (~1400 = 2x pot!)
  const midOverbet = sliderPosToAmount(625, ctx);
  assert.ok(midOverbet >= 1300 && midOverbet <= 1500, `expected ~1400, got ${midOverbet}`);
  // 80% snaps to 3x overbet (2100)
  assert.equal(sliderPosToAmount(800, ctx), 2100);

  // Monotonically non-decreasing across the entire 0..1000 range
  let prev = 0;
  for (let p = 0; p <= SLIDER_RESOLUTION; p += 10) {
    const val = sliderPosToAmount(p, ctx);
    assert.ok(val >= prev, `non-monotonic at pos=${p}: ${val} < ${prev}`);
    assert.ok(val >= ctx.min && val <= ctx.max);
    prev = val;
  }

  // Inverse mapping puts 700 at 450, 1400 at 625, 2100 at 800
  assert.equal(amountToSliderPos(200, ctx), 0);
  assert.equal(amountToSliderPos(700, ctx), 450);
  assert.equal(amountToSliderPos(1400, ctx), 625);
  assert.equal(amountToSliderPos(2100, ctx), 800);
  assert.equal(amountToSliderPos(200_000, ctx), SLIDER_RESOLUTION);
});

test('Short-stack and medium-stack slider curves degrade gracefully without NaN or inversion', () => {
  const shortCtx: BetSizingContext = {
    min: 400,
    max: 600,
    pot: 1000,
    bigBlind: 100,
    callAmount: 200,
    myCurrentBet: 0,
    isOpeningBet: false,
    phase: 'turn',
  };
  assert.equal(buildSliderCurve(shortCtx).ticks.length, 0);
  assert.equal(sliderPosToAmount(0, shortCtx), 400);
  assert.equal(sliderPosToAmount(500, shortCtx), 500);
  assert.equal(sliderPosToAmount(1000, shortCtx), 600);
  assert.equal(amountToSliderPos(500, shortCtx), 500);

  const medCtx: BetSizingContext = {
    min: 200,
    max: 1500,
    pot: 700,
    bigBlind: 100,
    callAmount: 0,
    myCurrentBet: 0,
    isOpeningBet: true,
    phase: 'flop',
  };
  const medCurve = buildSliderCurve(medCtx);
  assert.equal(medCurve.ticks.length, 1);
  assert.equal(medCurve.ticks[0].amount, 700);
  assert.equal(sliderPosToAmount(500, medCtx), 700);
});

test('buildBetPresets includes 1.5x and 2x overbet/isolation presets and deduplicates cleanly', () => {
  const flopCtx: BetSizingContext = {
    min: 200,
    max: 200_000,
    pot: 700,
    bigBlind: 200,
    callAmount: 0,
    myCurrentBet: 0,
    isOpeningBet: true,
    phase: 'flop',
  };
  const presets = buildBetPresets(flopCtx);
  const byId = Object.fromEntries(presets.map((p) => [p.id, p]));
  assert.equal(byId.min.amount, 200);
  assert.equal(byId.half.amount, 350);
  assert.equal(byId.pot.amount, 700);
  assert.equal(byId.over15.amount, 1050);
  assert.equal(byId.over15.kind, 'overbet');
  assert.equal(byId.over20.amount, 1400);
  assert.equal(byId.over20.kind, 'overbet');
  assert.equal(byId.allin.amount, 200_000);

  // Preflop facing limpers (pot=700, call=200 -> potAfterCall=900, base=200)
  const isoCtx: BetSizingContext = {
    min: 400,
    max: 200_000,
    pot: 700,
    bigBlind: 200,
    callAmount: 200,
    myCurrentBet: 0,
    isOpeningBet: false,
    phase: 'preflop',
  };
  const isoPresets = buildBetPresets(isoCtx);
  const isoById = Object.fromEntries(isoPresets.map((p) => [p.id, p]));
  assert.equal(isoById['3bb'].amount, 600);
  assert.equal(isoById.pot.amount, 1100);
  assert.equal(isoById.over15.amount, 1550);
  assert.equal(isoById.over20.amount, 2000);
});

test('formatBetSizingReadout and computeAdaptiveStep scale cleanly across standard & overbet ranges', () => {
  const ctx: BetSizingContext = {
    min: 200,
    max: 200_000,
    pot: 700,
    bigBlind: 200,
    callAmount: 0,
    myCurrentBet: 0,
    isOpeningBet: true,
    phase: 'flop',
  };
  const half = formatBetSizingReadout(350, ctx);
  assert.equal(half.potLabel, '50%池');
  assert.equal(half.isOverbet, false);

  const pot = formatBetSizingReadout(700, ctx);
  assert.equal(pot.potLabel, '满池');
  assert.equal(pot.isOverbet, false);

  const over = formatBetSizingReadout(1400, ctx);
  assert.equal(over.potLabel, '2×超池');
  assert.equal(over.bbLabel, '7BB');
  assert.equal(over.isOverbet, true);

  const allin = formatBetSizingReadout(200_000, ctx);
  assert.equal(allin.potLabel, 'ALL-IN');
  assert.equal(allin.isAllIn, true);

  assert.equal(computeAdaptiveStep(600, ctx), 200);
  assert.ok(computeAdaptiveStep(1400, ctx) >= 200);
  assert.ok(computeAdaptiveStep(5000, ctx) >= 400);
});
