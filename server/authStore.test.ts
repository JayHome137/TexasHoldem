import assert from 'node:assert/strict';
import test from 'node:test';
import { EmailAuthStore } from './authStore';

test('requests 6-digit email OTP, enforces cooldown, and signs in cleanly', async () => {
  const store = new EmailAuthStore({
    disableDiskPersistence: true,
    sessionSecret: 'test-session-secret-0123456789abcdef',
    emailSender: async () => ({ delivered: false, mode: 'preview' }),
  });

  const t0 = 1_700_000_000_000;
  const badReq = await store.requestOtp('not-an-email', t0);
  assert.equal(badReq.ok, false);

  const req1 = await store.requestOtp('Player@Example.com', t0);
  assert.equal(req1.ok, true);
  assert.equal(req1.deliveryMode, 'preview');
  assert.match(req1.previewCode ?? '', /^\d{6}$/);

  const spamReq = await store.requestOtp('player@example.com', t0 + 10_000);
  assert.equal(spamReq.ok, false);
  assert.ok((spamReq.retryAfterSec ?? 0) > 0);

  const verified = store.verifyOtp(
    'player@example.com',
    req1.previewCode!,
    { displayName: '林深', avatar: 'spade' },
    t0 + 5_000
  );
  assert.equal(verified.ok, true);
  assert.ok(verified.token);
  assert.equal(verified.profile?.email, 'player@example.com');
  assert.equal(verified.profile?.displayName, '林深');
  assert.equal(verified.profile?.avatar, 'spade');

  const sessionProfile = store.verifySessionToken(verified.token, t0 + 60_000);
  assert.equal(sessionProfile?.uid, verified.profile?.uid);

  const tampered = store.verifySessionToken(`${verified.token}x`, t0 + 60_000);
  assert.equal(tampered, null);
});

test('locks out OTP after 5 wrong guesses and rejects expired codes', async () => {
  const store = new EmailAuthStore({
    disableDiskPersistence: true,
    sessionSecret: 'test-session-secret-0123456789abcdef',
    emailSender: async () => ({ delivered: false, mode: 'preview' }),
  });

  const t0 = 1_700_000_000_000;
  const req = await store.requestOtp('alice@club.dev', t0);
  assert.equal(req.ok, true);
  const wrongCode = req.previewCode === '000000' ? '111111' : '000000';

  for (let i = 0; i < 4; i++) {
    const attempt = store.verifyOtp('alice@club.dev', wrongCode, undefined, t0 + 1000);
    assert.equal(attempt.ok, false);
  }
  const fifth = store.verifyOtp('alice@club.dev', wrongCode, undefined, t0 + 1000);
  assert.equal(fifth.ok, false);

  // Even the real code should now be invalidated
  const afterLock = store.verifyOtp('alice@club.dev', req.previewCode!, undefined, t0 + 1500);
  assert.equal(afterLock.ok, false);

  // Expiry check after cooldown
  const req2 = await store.requestOtp('alice@club.dev', t0 + 65_000);
  assert.equal(req2.ok, true);
  const expired = store.verifyOtp('alice@club.dev', req2.previewCode!, undefined, t0 + 65_000 + 11 * 60_000);
  assert.equal(expired.ok, false);
});

test('OTP lockout keeps the 60s resend cooldown instead of allowing an immediate new code', async () => {
  const store = new EmailAuthStore({
    disableDiskPersistence: true,
    sessionSecret: 'test-session-secret-0123456789abcdef',
    emailSender: async () => ({ delivered: false, mode: 'preview' }),
  });

  const t0 = 1_700_000_000_000;
  const req = await store.requestOtp('locked@club.dev', t0);
  assert.equal(req.ok, true);
  const wrongCode = req.previewCode === '000000' ? '111111' : '000000';

  for (let i = 0; i < 5; i++) {
    const attempt = store.verifyOtp('locked@club.dev', wrongCode, undefined, t0 + 1000);
    assert.equal(attempt.ok, false);
  }

  // Lockout must not erase the cooldown: a fresh code is rejected until 60s after the send.
  const tooSoon = await store.requestOtp('locked@club.dev', t0 + 2_000);
  assert.equal(tooSoon.ok, false);
  assert.ok((tooSoon.retryAfterSec ?? 0) > 0);

  const afterCooldown = await store.requestOtp('locked@club.dev', t0 + 61_000);
  assert.equal(afterCooldown.ok, true);
  assert.match(afterCooldown.previewCode ?? '', /^\d{6}$/);
});

test('production refuses preview OTP delivery and never returns the plaintext code', async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousPreviewFlag = process.env.ALLOW_OTP_PREVIEW;
  process.env.NODE_ENV = 'production';
  delete process.env.ALLOW_OTP_PREVIEW;

  try {
    const store = new EmailAuthStore({
      disableDiskPersistence: true,
      sessionSecret: 'test-session-secret-0123456789abcdef',
      emailSender: async () => ({ delivered: false, mode: 'preview' }),
    });

    const req = await store.requestOtp('prod@club.dev', 1_700_000_000_000);
    assert.equal(req.ok, false);
    assert.equal(req.previewCode, undefined);
    assert.match(req.error ?? '', /邮件服务未配置/);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousPreviewFlag === undefined) delete process.env.ALLOW_OTP_PREVIEW;
    else process.env.ALLOW_OTP_PREVIEW = previousPreviewFlag;
  }
});

test('quickLogin signs in with 1 step via nickname or email and auto-links achievements and stats', () => {
  const store = new EmailAuthStore({
    disableDiskPersistence: true,
    sessionSecret: 'test-session-secret-0123456789abcdef',
  });

  const t0 = 1_700_000_000_000;
  const emptyRes = store.quickLogin('   ', undefined, undefined, t0);
  assert.equal(emptyRes.ok, false);

  const loginRes = store.quickLogin(
    '林深',
    { avatar: 'spade' },
    {
      avatar: 'crown',
      equippedAchievement: 'mega_pot',
      points: 4280,
      netChips: 2640,
      handsPlayed: 48,
      handsWon: 29,
      bestHandName: '同花顺',
      bestHandScore: 8140000,
      achievements: ['first_blood', 'mega_pot', 'pocket_rockets'],
      achievementDates: {
        first_blood: t0 - 86_400_000 * 5,
        mega_pot: t0 - 86_400_000 * 2,
      },
      currentWinStreak: 4,
      maxWinStreak: 6,
    },
    t0
  );

  assert.equal(loginRes.ok, true);
  assert.ok(loginRes.token);
  assert.equal(loginRes.profile?.displayName, '林深');
  assert.equal(loginRes.profile?.avatar, 'crown');
  assert.equal(loginRes.profile?.points, 4280);
  assert.equal(loginRes.profile?.handsPlayed, 48);
  assert.equal(loginRes.profile?.handsWon, 29);
  assert.equal(loginRes.profile?.bestHandName, '同花顺');
  assert.equal(loginRes.profile?.equippedAchievement, 'mega_pot');
  assert.deepEqual(loginRes.profile?.achievements, ['mega_pot', 'pocket_rockets', 'first_blood']);
  assert.equal(loginRes.profile?.achievementDates.first_blood, t0 - 86_400_000 * 5);
  assert.ok(loginRes.profile?.achievementDates.pocket_rockets);

  // Logging in again with the same nickname resolves the exact same account UID and merges newly earned badges
  const secondLogin = store.quickLogin(
    '林深',
    undefined,
    {
      achievements: ['showdown_streak_3'],
      achievementDates: { showdown_streak_3: t0 + 5_000 },
    },
    t0 + 10_000
  );
  assert.equal(secondLogin.ok, true);
  assert.equal(secondLogin.profile?.uid, loginRes.profile?.uid);
  assert.ok(secondLogin.profile?.achievements.includes('showdown_streak_3'));
  assert.ok(secondLogin.profile?.achievements.includes('mega_pot'));
});

test('verifyOtp auto-links local achievements and stats into verified email account', async () => {
  const store = new EmailAuthStore({
    disableDiskPersistence: true,
    sessionSecret: 'test-session-secret-0123456789abcdef',
    emailSender: async () => ({ delivered: false, mode: 'preview' }),
  });

  const t0 = 1_700_000_000_000;
  const req = await store.requestOtp('verified@club.dev', t0);
  assert.equal(req.ok, true);

  const verified = store.verifyOtp(
    'verified@club.dev',
    req.previewCode!,
    { displayName: '游客牌手', avatar: 'spade' },
    t0 + 2_000,
    {
      points: 1850,
      handsPlayed: 12,
      handsWon: 7,
      achievements: ['first_blood', 'mega_pot'],
      achievementDates: { first_blood: t0 - 10_000 },
    }
  );
  assert.equal(verified.ok, true);
  assert.equal(verified.profile?.email, 'verified@club.dev');
  assert.equal(verified.profile?.points, 1850);
  assert.equal(verified.profile?.handsPlayed, 12);
  assert.ok(verified.profile?.achievements.includes('first_blood'));
  assert.ok(verified.profile?.achievements.includes('mega_pot'));
});

test('password auth supports username & email registration, SQLite persistence, password change, and legacy OTP migration', async () => {
  const { HoldemDatabase } = await import('./db');
  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'holdem-pwd-auth-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');

  try {
    const db1 = new HoldemDatabase({ dbPath });
    const store1 = new EmailAuthStore({
      database: db1,
      sessionSecret: 'test-session-secret-0123456789abcdef',
      emailSender: async () => ({ delivered: false, mode: 'preview' }),
    });

    // Rejects short password
    const shortRes = store1.registerWithPassword({ identifier: 'jayboy', password: '123' });
    assert.equal(shortRes.ok, false);

    // Register with username + password
    const regUser = store1.registerWithPassword({
      identifier: 'JayBoy',
      password: 'secretPassword1',
      displayName: '老王',
      avatar: 'crown',
    });
    assert.equal(regUser.ok, true);
    assert.ok(regUser.token);
    assert.equal(regUser.profile?.username, 'JayBoy');
    assert.equal(regUser.profile?.hasPassword, true);
    assert.equal(regUser.profile?.displayName, '老王');
    assert.equal('passwordHash' in (regUser.profile ?? {}), false);

    // Duplicate username (case-insensitive) is rejected with conflict=true
    const dupUser = store1.registerWithPassword({
      identifier: 'jayboy',
      password: 'anotherPassword',
    });
    assert.equal(dupUser.ok, false);
    assert.equal(dupUser.conflict, true);

    // Register with email + password
    const regEmail = store1.registerWithPassword({
      identifier: 'Alice@Example.com',
      password: 'alicePassword',
    });
    assert.equal(regEmail.ok, true);
    assert.equal(regEmail.profile?.email, 'alice@example.com');
    assert.equal(regEmail.profile?.hasPassword, true);

    // Legacy OTP-only account (no password yet)
    const otpReq = await store1.requestOtp('legacy@club.dev', 1_700_000_000_000);
    assert.equal(otpReq.ok, true);
    const otpVerified = store1.verifyOtp('legacy@club.dev', otpReq.previewCode!, undefined, 1_700_000_001_000);
    assert.equal(otpVerified.ok, true);
    assert.equal(otpVerified.profile?.hasPassword, false);
    const legacyPwdAttempt = store1.loginWithPassword({
      identifier: 'legacy@club.dev',
      password: 'somePassword',
    });
    assert.equal(legacyPwdAttempt.ok, false);
    // Authenticated legacy OTP user can set password directly
    const setLegacy = store1.changePassword(otpVerified.profile!.uid, {
      newPassword: 'newLegacyPassword',
    });
    assert.equal(setLegacy.ok, true);
    assert.equal(setLegacy.profile?.hasPassword, true);

    db1.close();

    // Reload from SQLite and verify password auth persists cleanly
    const db2 = new HoldemDatabase({ dbPath });
    const store2 = new EmailAuthStore({
      database: db2,
      sessionSecret: 'test-session-secret-0123456789abcdef',
    });

    const badLogin = store2.loginWithPassword({ identifier: 'jayboy', password: 'wrongPassword' });
    assert.equal(badLogin.ok, false);

    const okLogin = store2.loginWithPassword({ identifier: 'jayboy', password: 'secretPassword1' });
    assert.equal(okLogin.ok, true);
    assert.equal(okLogin.profile?.uid, regUser.profile?.uid);

    const legacyLogin = store2.loginWithPassword({
      identifier: 'legacy@club.dev',
      password: 'newLegacyPassword',
    });
    assert.equal(legacyLogin.ok, true);

    // Change password requires correct current password and revokes previous token
    const badChange = store2.changePassword(okLogin.profile!.uid, {
      currentPassword: 'wrong',
      newPassword: 'updatedPassword2',
    });
    assert.equal(badChange.ok, false);

    const goodChange = store2.changePassword(okLogin.profile!.uid, {
      currentPassword: 'secretPassword1',
      newPassword: 'updatedPassword2',
    });
    assert.equal(goodChange.ok, true);
    assert.ok(goodChange.token);
    assert.equal(store2.verifySessionToken(okLogin.token!), null);
    assert.ok(store2.verifySessionToken(goodChange.token!));

    const reLogin = store2.loginWithPassword({ identifier: 'JayBoy', password: 'updatedPassword2' });
    assert.equal(reLogin.ok, true);

    db2.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('getCapabilities reports emailOtpMode accurately for disabled, preview, and email environments', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevPreview = process.env.ALLOW_OTP_PREVIEW;
  const prevResend = process.env.RESEND_API_KEY;
  const prevSmtp = process.env.SMTP_HOST;
  const store = new EmailAuthStore({
    disableDiskPersistence: true,
    sessionSecret: 'test-session-secret-0123456789abcdef',
  });
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.ALLOW_OTP_PREVIEW;
    delete process.env.RESEND_API_KEY;
    delete process.env.SMTP_HOST;
    assert.deepEqual(store.getCapabilities(), {
      passwordEnabled: true,
      emailOtpEnabled: false,
      emailOtpMode: 'disabled',
    });

    process.env.ALLOW_OTP_PREVIEW = 'true';
    assert.equal(store.getCapabilities().emailOtpMode, 'preview');
    assert.equal(store.getCapabilities().emailOtpEnabled, true);

    process.env.RESEND_API_KEY = 're_test_key';
    assert.equal(store.getCapabilities().emailOtpMode, 'email');
    assert.equal(store.getCapabilities().emailOtpEnabled, true);
  } finally {
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
    if (prevPreview === undefined) delete process.env.ALLOW_OTP_PREVIEW;
    else process.env.ALLOW_OTP_PREVIEW = prevPreview;
    if (prevResend === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResend;
    if (prevSmtp === undefined) delete process.env.SMTP_HOST;
    else process.env.SMTP_HOST = prevSmtp;
  }
});

