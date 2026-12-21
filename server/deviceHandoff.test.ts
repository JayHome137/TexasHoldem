import test from 'node:test';
import assert from 'node:assert/strict';
import { DeviceHandoffManager, HANDOFF_TTL_MS, isValidSeatPin } from './deviceHandoff';

test('DeviceHandoffManager issues single-use 6-digit code & token and rejects replay', () => {
  const mgr = new DeviceHandoffManager('unit-test-secret');
  const now = 1_700_000_000_000;
  const ticket = mgr.createTicket(
    { roomId: 'club01', playerId: 'p_pc_1', playerName: 'Jay', avatar: 'spade' },
    now
  );

  assert.match(ticket.code, /^\d{6}$/);
  assert.equal(ticket.token.length, 32);
  assert.equal(ticket.roomId, 'CLUB01');
  assert.equal(ticket.expiresAt, now + HANDOFF_TTL_MS);

  // Claim by spaced 6-digit code succeeds once
  const firstClaim = mgr.claimTicket({ code: `${ticket.code.slice(0, 3)} ${ticket.code.slice(3)}` }, now + 5_000);
  assert.equal(firstClaim.ok, true);
  if (firstClaim.ok) {
    assert.equal(firstClaim.ticket.playerId, 'p_pc_1');
    assert.equal(firstClaim.ticket.playerName, 'Jay');
  }

  // Reusing either the same code or the paired token MUST fail
  const replayCode = mgr.claimTicket({ code: ticket.code }, now + 6_000);
  assert.equal(replayCode.ok, false);
  const replayToken = mgr.claimTicket({ token: ticket.token }, now + 6_000);
  assert.equal(replayToken.ok, false);
});

test('DeviceHandoffManager expires tickets after TTL and replaces prior ticket for same seat', () => {
  const mgr = new DeviceHandoffManager('unit-test-secret');
  const t0 = 1_700_000_000_000;
  const first = mgr.createTicket(
    { roomId: 'CLUB01', playerId: 'p_1', playerName: 'Alice', avatar: 'fox' },
    t0
  );
  const second = mgr.createTicket(
    { roomId: 'CLUB01', playerId: 'p_1', playerName: 'Alice', avatar: 'fox' },
    t0 + 1000
  );

  // Old ticket invalidated immediately when regenerated
  assert.equal(mgr.claimTicket({ token: first.token }, t0 + 2000).ok, false);

  // Expired ticket rejected
  const expired = mgr.claimTicket({ token: second.token }, second.expiresAt + 1);
  assert.equal(expired.ok, false);
});

test('DeviceHandoffManager validates, locks out, migrates, and clears 4-digit seat PINs', () => {
  const mgr = new DeviceHandoffManager('unit-test-secret');
  const now = 1_700_000_000_000;

  assert.equal(isValidSeatPin('1234'), true);
  assert.equal(isValidSeatPin('123'), false);
  assert.equal(isValidSeatPin('12ab'), false);

  assert.equal(mgr.hasSeatPin('CLUB01', 'p_1'), false);
  const badSet = mgr.setSeatPin('CLUB01', 'p_1', '12a4', now);
  assert.equal(badSet.ok, false);
  assert.equal(mgr.hasSeatPin('CLUB01', 'p_1'), false);

  const okSet = mgr.setSeatPin('CLUB01', 'p_1', '2580', now);
  assert.equal(okSet.ok, true);
  assert.equal(okSet.hasPin, true);
  assert.equal(mgr.hasSeatPin('CLUB01', 'p_1'), true);

  // Wrong PIN increments failure count and locks out after 5 attempts
  for (let i = 0; i < 4; i++) {
    const wrong = mgr.verifySeatPin('CLUB01', 'p_1', '0000', now + i * 1000);
    assert.equal(wrong.ok, false);
    assert.equal(wrong.locked ?? false, false);
  }
  const fifth = mgr.verifySeatPin('CLUB01', 'p_1', '0000', now + 5000);
  assert.equal(fifth.ok, false);
  assert.equal(fifth.locked, true);

  // Even the right PIN is blocked while locked
  const duringLock = mgr.verifySeatPin('CLUB01', 'p_1', '2580', now + 60_000);
  assert.equal(duringLock.ok, false);
  assert.equal(duringLock.locked, true);

  // After 10-minute lockout expires, correct PIN succeeds
  const afterLock = mgr.verifySeatPin('CLUB01', 'p_1', '2580', now + 11 * 60_000);
  assert.equal(afterLock.ok, true);

  // Migrate PIN on playerId rebind
  mgr.migrateSeatPin('CLUB01', 'p_1', 'p_2');
  assert.equal(mgr.hasSeatPin('CLUB01', 'p_1'), false);
  assert.equal(mgr.hasSeatPin('CLUB01', 'p_2'), true);
  assert.equal(mgr.verifySeatPin('CLUB01', 'p_2', '2580', now + 12 * 60_000).ok, true);

  // Clear seat removes PIN & active tickets
  const t = mgr.createTicket({ roomId: 'CLUB01', playerId: 'p_2', playerName: 'Jay', avatar: 'default' }, now);
  mgr.clearSeat('CLUB01', 'p_2');
  assert.equal(mgr.hasSeatPin('CLUB01', 'p_2'), false);
  assert.equal(mgr.claimTicket({ token: t.token }, now + 1000).ok, false);
});
