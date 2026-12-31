const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-1234';
process.env.BCRYPT_ROUNDS = '4';
process.env.PUSH_DISABLED = 'true';
delete process.env.GOOGLE_MAPS_API_KEY;

const { startTestDatabase } = require('./helpers/testDb');

let stopDb, app, pool, presence;
const riders = {}; // name -> { token, refreshToken, userId, driverId }
const bearer = (who) => ({ Authorization: `Bearer ${who.token}` });
const statusOf = async (name) =>
  (await pool.query('SELECT status FROM driver_profiles WHERE id = $1', [riders[name].driverId])).rows[0].status;
const pushTokens = async (name) =>
  (await pool.query('SELECT count(*)::int AS n FROM push_tokens WHERE user_id = $1', [riders[name].userId])).rows[0].n;

before(async () => {
  stopDb = await startTestDatabase();
  app = require('../src/app');
  ({ pool } = require('../src/config/db'));
  await require('../src/db/migrate').runMigrations(pool, () => {});
  presence = require('../src/services/presence.service');

  for (const [i, name] of ['Active', 'Silent', 'SignedOut'].entries()) {
    const res = await request(app).post('/api/auth/signup').send({
      role: 'driver', email: `${name.toLowerCase()}@presence.test`, password: 'Passw0rd123', fullName: `${name} Rider`,
      phone: `+44 7841 93000${i}`, vehicle: 'Car', plateNumber: `PR1${i} SNC`,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    riders[name] = {
      token: res.body.tokens.accessToken,
      refreshToken: res.body.tokens.refreshToken,
      userId: res.body.user.id,
      driverId: res.body.user.driver.id,
    };
  }
  await pool.query(`UPDATE driver_profiles SET status = 'offline'`); // approved
  for (const name of Object.keys(riders)) {
    const res = await request(app).put('/api/driver/availability').set(bearer(riders[name])).send({ online: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    await request(app)
      .put('/api/auth/push-token')
      .set(bearer(riders[name]))
      .send({ token: `ExponentPushToken[${name}]`, platform: 'ios' });
  }
});

after(async () => {
  if (pool) await pool.end();
  if (stopDb) await stopDb();
});

describe('a driver is only online while their app can take orders', () => {
  test('a signed-in request from the app records that the driver is still there', async () => {
    await pool.query(`UPDATE driver_profiles SET last_contact_at = now() - interval '1 hour' WHERE id = $1`, [
      riders.Active.driverId,
    ]);
    presence.touchedAt.clear(); // the stamp is written at most once a minute per driver
    const { rows: before } = await pool.query('SELECT last_contact_at FROM driver_profiles WHERE id = $1', [
      riders.Active.driverId,
    ]);
    await new Promise((r) => setTimeout(r, 50));
    await request(app).put('/api/driver/location').set(bearer(riders.Active)).send({ latitude: 51.46, longitude: -0.3 });
    await new Promise((r) => setTimeout(r, 50));
    const { rows: afterRows } = await pool.query('SELECT last_contact_at FROM driver_profiles WHERE id = $1', [
      riders.Active.driverId,
    ]);
    assert.ok(new Date(afterRows[0].last_contact_at) > new Date(before[0].last_contact_at));
  });

  test('a driver the app has not been heard from for 20 minutes is set offline, and told', async () => {
    await pool.query(`UPDATE driver_profiles SET last_contact_at = now() - interval '25 minutes' WHERE id = $1`, [
      riders.Silent.driverId,
    ]);
    const offline = await presence.sweepUnreachableDrivers();
    assert.deepEqual(offline, [riders.Silent.driverId]);
    assert.equal(await statusOf('Silent'), 'offline');
    assert.equal(await statusOf('Active'), 'approved_online', 'a driver heard from recently stays online');
    assert.equal(await pushTokens('Silent'), 1, 'still signed in: keeps notifications, so the "You are offline" push arrives');
  });

  test('a driver with no live sign-in left is set offline and gets no more notifications', async () => {
    // The session ends on the server without the app signing out (expired, or ended).
    await pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1', [riders.SignedOut.userId]);
    const offline = await presence.sweepUnreachableDrivers();
    assert.deepEqual(offline, [riders.SignedOut.driverId]);
    assert.equal(await statusOf('SignedOut'), 'offline');
    assert.equal(await pushTokens('SignedOut'), 0);
    assert.equal(await statusOf('Active'), 'approved_online');
  });

  test('going online again counts as hearing from the app', async () => {
    const res = await request(app).put('/api/driver/availability').set(bearer(riders.Silent)).send({ online: true });
    assert.equal(res.status, 200);
    assert.deepEqual(await presence.sweepUnreachableDrivers(), []);
    assert.equal(await statusOf('Silent'), 'approved_online');
  });
});
