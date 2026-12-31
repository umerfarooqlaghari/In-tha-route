const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-1234';
process.env.BCRYPT_ROUNDS = '4';
process.env.S3_BUCKET = '';

const { startTestDatabase } = require('./helpers/testDb');

let stopDb, app, pool, outbox, driverId, adminToken, tempPassword;
const DRIVER = { email: 'forgetful@reset.test', password: 'Passw0rd123' };
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

/** The forgot-password reply comes before the email is sent, so wait for it. */
async function codeFor(email) {
  const before = outbox.length;
  const res = await request(app).post('/api/auth/forgot-password').send({ email });
  assert.equal(res.status, 202);
  for (let i = 0; i < 100 && outbox.length === before; i++) await new Promise((r) => setTimeout(r, 20));
  const mail = outbox.slice(before).find((m) => m.to === email.toLowerCase());
  assert.ok(mail, `no email to ${email}`);
  return mail.text.match(/\b(\d{6})\b/)[1];
}

/** Lets a new code be asked for straight away (skips the one-minute wait between codes). */
const skipCooldown = () => pool.query(`UPDATE password_reset_codes SET created_at = created_at - interval '2 minutes'`);
/** Forgets earlier codes, so the five-an-hour cap does not get in the way of the next test. */
const freshStart = () => pool.query('DELETE FROM password_reset_codes');

const settle = () => new Promise((r) => setTimeout(r, 200));

before(async () => {
  stopDb = await startTestDatabase();
  app = require('../src/app');
  ({ pool } = require('../src/config/db'));
  ({ outbox } = require('../src/services/email.service'));
  await require('../src/db/migrate').runMigrations(pool, () => {});
  const d = await request(app).post('/api/auth/signup').send({
    role: 'driver', ...DRIVER, fullName: 'Forgetful Rider', phone: '+44 7841 930001', vehicle: 'Car', plateNumber: 'FR12 GOT',
  });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  driverId = d.body.user.driver.id;

  const ADMIN = { email: 'owner@reset.test', password: 'AdminPass123' };
  await require('../src/db/seedAdmin').seedAdmin(pool, { ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password }, () => {});
  adminToken = (await request(app).post('/api/auth/login').send(ADMIN)).body.tokens.accessToken;
});

after(async () => {
  if (pool) await pool.end();
  if (stopDb) await stopDb();
});

describe('forgot password', () => {
  test('answers the same for an unknown email, and sends nothing', async () => {
    const before = outbox.length;
    const unknown = await request(app).post('/api/auth/forgot-password').send({ email: 'nobody@reset.test' });
    assert.equal(unknown.status, 202);
    await settle();
    assert.equal(outbox.length, before);

    const known = await request(app).post('/api/auth/forgot-password').send({ email: 'Forgetful@Reset.TEST' });
    assert.equal(known.status, 202);
    assert.deepEqual(known.body, unknown.body);
    await settle();
    assert.equal(outbox.length, before + 1);
    assert.equal(outbox.at(-1).to, DRIVER.email);
  });

  test('the code is stored hashed, not as the code itself', async () => {
    const code = outbox.at(-1).text.match(/\b(\d{6})\b/)[1];
    const { rows } = await pool.query('SELECT code_hash FROM password_reset_codes');
    assert.ok(rows.length > 0);
    for (const r of rows) {
      assert.notEqual(r.code_hash, code);
      assert.ok(!r.code_hash.includes(code));
    }
  });

  test('asking again within a minute sends no second email', async () => {
    const before = outbox.length;
    await request(app).post('/api/auth/forgot-password').send({ email: DRIVER.email });
    await settle();
    assert.equal(outbox.length, before);
  });

  test('a wrong code is refused, and an invalid email or code is a validation error', async () => {
    const wrong = await request(app).post('/api/auth/reset-password').send({ email: DRIVER.email, code: '000000', newPassword: 'NewPassw0rd1' });
    // The real code could be 000000 one time in a million; not worth guarding.
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.error.code, 'INVALID_RESET_CODE');
    const unknown = await request(app).post('/api/auth/reset-password').send({ email: 'nobody@reset.test', code: '123456', newPassword: 'NewPassw0rd1' });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.error.code, 'INVALID_RESET_CODE');
    const badCode = await request(app).post('/api/auth/reset-password').send({ email: DRIVER.email, code: '12ab', newPassword: 'NewPassw0rd1' });
    assert.equal(badCode.status, 400);
    assert.equal(badCode.body.error.code, 'VALIDATION_ERROR');
  });

  test('the new password must follow the password rules', async () => {
    await skipCooldown();
    const code = await codeFor(DRIVER.email);
    const weak = await request(app).post('/api/auth/reset-password').send({ email: DRIVER.email, code, newPassword: 'short' });
    assert.equal(weak.status, 400);
    assert.equal(weak.body.error.code, 'VALIDATION_ERROR');
  });

  test('the right code sets the new password once and signs out every device', async () => {
    const session = await request(app).post('/api/auth/login').send(DRIVER);
    assert.equal(session.status, 200);
    await skipCooldown();
    const code = await codeFor(DRIVER.email);

    const ok = await request(app).post('/api/auth/reset-password').send({ email: DRIVER.email, code: ` ${code.slice(0, 3)} ${code.slice(3)} `, newPassword: 'NewPassw0rd1' });
    assert.equal(ok.status, 204, JSON.stringify(ok.body));

    assert.equal((await request(app).post('/api/auth/login').send(DRIVER)).status, 401);
    assert.equal((await request(app).post('/api/auth/login').send({ email: DRIVER.email, password: 'NewPassw0rd1' })).status, 200);
    const refresh = await request(app).post('/api/auth/refresh').send({ refreshToken: session.body.tokens.refreshToken });
    assert.equal(refresh.status, 401);

    const again = await request(app).post('/api/auth/reset-password').send({ email: DRIVER.email, code, newPassword: 'OtherPassw0rd1' });
    assert.equal(again.status, 400);
    assert.equal(again.body.error.code, 'INVALID_RESET_CODE');
  });

  test('a new code ends the earlier one', async () => {
    await freshStart();
    const first = await codeFor(DRIVER.email);
    await skipCooldown();
    const second = await codeFor(DRIVER.email);
    if (first === second) return; // one time in a million
    const old = await request(app).post('/api/auth/reset-password').send({ email: DRIVER.email, code: first, newPassword: 'OtherPassw0rd1' });
    assert.equal(old.status, 400);
    const ok = await request(app).post('/api/auth/reset-password').send({ email: DRIVER.email, code: second, newPassword: 'OtherPassw0rd1' });
    assert.equal(ok.status, 204);
  });

  test('five wrong guesses end the code, even the right one fails after that', async () => {
    await freshStart();
    const code = await codeFor(DRIVER.email);
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
    for (let i = 0; i < 5; i++) {
      const res = await request(app).post('/api/auth/reset-password').send({ email: DRIVER.email, code: wrong, newPassword: 'ThirdPassw0rd1' });
      assert.equal(res.status, 400);
    }
    const right = await request(app).post('/api/auth/reset-password').send({ email: DRIVER.email, code, newPassword: 'ThirdPassw0rd1' });
    assert.equal(right.status, 400);
    assert.equal(right.body.error.code, 'INVALID_RESET_CODE');
  });

  test('an expired code does not work', async () => {
    await freshStart();
    const code = await codeFor(DRIVER.email);
    await pool.query(`UPDATE password_reset_codes SET expires_at = now() - interval '1 second' WHERE used_at IS NULL`);
    const res = await request(app).post('/api/auth/reset-password').send({ email: DRIVER.email, code, newPassword: 'ThirdPassw0rd1' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_RESET_CODE');
  });

  test('no more than five codes an hour are emailed to one account', async () => {
    await pool.query('DELETE FROM password_reset_codes');
    for (let i = 0; i < 5; i++) {
      await skipCooldown();
      await codeFor(DRIVER.email);
    }
    await skipCooldown(); // still within the hour: the codes are only 2-10 minutes "old"
    const before = outbox.length;
    await request(app).post('/api/auth/forgot-password').send({ email: DRIVER.email });
    await settle();
    assert.equal(outbox.length, before);
  });

  test('a disabled account gets no code', async () => {
    await pool.query('DELETE FROM password_reset_codes');
    await pool.query('UPDATE users SET is_active = false WHERE email = $1', [DRIVER.email]);
    const before = outbox.length;
    await request(app).post('/api/auth/forgot-password').send({ email: DRIVER.email });
    await settle();
    assert.equal(outbox.length, before);
    await pool.query('UPDATE users SET is_active = true WHERE email = $1', [DRIVER.email]);
  });
});

describe('the admin resetting a driver\'s password', () => {
  test('gives a temporary password that works and signs the driver out', async () => {
    const session = await request(app).post('/api/auth/login').send({ email: DRIVER.email, password: 'OtherPassw0rd1' });
    assert.equal(session.status, 200);
    const res = await request(app).post(`/api/admin/drivers/${driverId}/reset-password`).set(bearer(adminToken));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.email, DRIVER.email);
    assert.match(res.body.temporaryPassword, /^[a-z]{4}-[2-9]{4}-[a-z]{4}$/);
    tempPassword = res.body.temporaryPassword;
    assert.equal((await request(app).post('/api/auth/login').send({ email: DRIVER.email, password: 'OtherPassw0rd1' })).status, 401);
    assert.equal((await request(app).post('/api/auth/login').send({ email: DRIVER.email, password: res.body.temporaryPassword })).status, 200);
    assert.equal((await request(app).post('/api/auth/refresh').send({ refreshToken: session.body.tokens.refreshToken })).status, 401);
  });

  test('only the admin can do it, and only for a driver that exists', async () => {
    const driver = await request(app).post('/api/auth/login').send({ email: DRIVER.email, password: tempPassword });
    const asDriver = await request(app).post(`/api/admin/drivers/${driverId}/reset-password`).set(bearer(driver.body.tokens.accessToken));
    assert.equal(asDriver.status, 403);
    const missing = await request(app).post(`/api/admin/drivers/${crypto.randomUUID()}/reset-password`).set(bearer(adminToken));
    assert.equal(missing.status, 404);
    const noAuth = await request(app).post(`/api/admin/drivers/${driverId}/reset-password`);
    assert.equal(noAuth.status, 401);
  });
});
