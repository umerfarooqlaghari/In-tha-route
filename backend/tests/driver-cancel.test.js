const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-1234';
process.env.BCRYPT_ROUNDS = '4';
process.env.PUSH_DISABLED = 'true';
delete process.env.GOOGLE_MAPS_API_KEY;
delete process.env.S3_BUCKET;

const { startTestDatabase } = require('./helpers/testDb');

/* ---- postcodes.io only ---- */
const POSTCODES = {
  TW91DT: { latitude: 51.4613, longitude: -0.3037 },
  TW106QN: { latitude: 51.4545, longitude: -0.297 },
};
const realFetch = global.fetch;
global.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith('https://api.postcodes.io/postcodes/')) {
    const hit = POSTCODES[decodeURIComponent(u.split('/').pop())];
    return new Response(JSON.stringify(hit ? { result: hit } : { error: 'Invalid postcode' }), {
      status: hit ? 200 : 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return realFetch(url, init);
};

const ADMIN = { email: 'owner@cancel.test', password: 'AdminPass123' };
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

let stopDb, app, pool, shopToken;
const riders = {};

before(async () => {
  stopDb = await startTestDatabase();
  app = require('../src/app');
  ({ pool } = require('../src/config/db'));
  await require('../src/db/migrate').runMigrations(pool, () => {});
  await require('../src/db/seedAdmin').seedAdmin(pool, { ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password }, () => {});
  const shop = await request(app).post('/api/auth/signup').send({
    role: 'restaurant', email: 'shop@cancel.test', password: 'Passw0rd123', fullName: 'Shop Staff',
    phone: '020 8940 5521', restaurantName: 'Cancel Kitchen', address: '5 The Square, Richmond', postcode: 'TW9 1DT',
  });
  assert.equal(shop.status, 201, JSON.stringify(shop.body));
  shopToken = shop.body.tokens.accessToken;
  for (const name of ['a', 'b']) {
    const d = await request(app).post('/api/auth/signup').send({
      role: 'driver', email: `rider-${name}@cancel.test`, password: 'Passw0rd123', fullName: `Rider ${name.toUpperCase()}`,
      phone: '+44 7841 000000', vehicle: 'Car', plateNumber: 'ab12 cde',
    });
    assert.equal(d.status, 201, JSON.stringify(d.body));
    riders[name] = d.body.tokens.accessToken;
    await pool.query(`UPDATE driver_profiles SET status = 'offline' WHERE id = $1`, [d.body.user.driver.id]);
    await request(app).put('/api/driver/availability').set(bearer(riders[name])).send({ online: true }).expect(200);
    await request(app).put('/api/driver/location').set(bearer(riders[name])).send({ latitude: 51.4613, longitude: -0.3037 }).expect(204);
  }
});

after(async () => {
  global.fetch = realFetch;
  if (pool) await pool.end();
  if (stopDb) await stopDb();
});

const newOrder = async () => {
  const res = await request(app).post('/api/restaurant/orders').set(bearer(shopToken)).send({
    source: 'Phone order', customerName: 'Cancel Test', deliveryAddress: '22 Kings Road, Richmond',
    postcode: 'TW10 6QN', prepMinutes: 15, dispatchType: 'open_platform', items: [],
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.order.id;
};
const take = async (rider, orderId) => {
  const res = await request(app).post(`/api/driver/pool/${orderId}/add`).set(bearer(riders[rider]));
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  return res.body.dashboard;
};
const cancel = (rider, orderId) => request(app).post(`/api/driver/orders/${orderId}/cancel`).set(bearer(riders[rider]));
const dashboard = async (rider) => (await request(app).get('/api/driver/dashboard').set(bearer(riders[rider]))).body;
const inPool = (dash, orderId) => dash.orders.some((o) => o.id === orderId && !o.batchId);

describe('a driver cancels an order they accepted', () => {
  test('within 2 minutes: it goes back to the pool for others, not for them', async () => {
    const orderId = await newOrder();
    const dash = await take('a', orderId);
    const mine = dash.orders.find((o) => o.id === orderId);
    assert.ok(mine.driverCancelSecondsLeft > 110 && mine.driverCancelSecondsLeft <= 120, String(mine.driverCancelSecondsLeft));

    const res = await cancel('a', orderId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { rows } = await pool.query(
      'SELECT batch_id, assigned_driver_id, status, driver_accepted_at, pool_expires_at > now() AS open FROM orders WHERE id = $1',
      [orderId]
    );
    assert.equal(rows[0].batch_id, null);
    assert.equal(rows[0].assigned_driver_id, null);
    assert.equal(rows[0].status, 'preparing');
    assert.equal(rows[0].driver_accepted_at, null);
    assert.equal(rows[0].open, true, 'a new pool window started');

    assert.equal(inPool(res.body.dashboard, orderId), false, 'hidden from the driver who cancelled');
    const again = await request(app).post(`/api/driver/pool/${orderId}/add`).set(bearer(riders.a));
    assert.equal(again.body.ok, false, 'and they cannot take it straight back');
    assert.equal(inPool(await dashboard('b'), orderId), true, 'other drivers see it');
    await take('b', orderId); // leaves rider B with this order for the next tests
  });

  test('after 2 minutes: refused, contact the merchant or support', async () => {
    const orderId = (await dashboard('b')).orders.find((o) => o.batchId).id;
    await pool.query(`UPDATE orders SET driver_accepted_at = now() - interval '3 minutes' WHERE id = $1`, [orderId]);
    const mine = (await dashboard('b')).orders.find((o) => o.id === orderId);
    assert.equal(mine.driverCancelSecondsLeft, undefined, 'no Cancel button any more');
    const res = await cancel('b', orderId);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'CANCEL_WINDOW_OVER');
    assert.match(res.body.error.message, /merchant or In Tha Route/);
  });

  test('once collected: refused, even within 2 minutes', async () => {
    const orderId = (await dashboard('b')).orders.find((o) => o.batchId).id;
    await pool.query(`UPDATE orders SET driver_accepted_at = now() WHERE id = $1`, [orderId]);
    await request(app).post('/api/driver/batch/advance').set(bearer(riders.b)).expect(200); // picked up
    const res = await cancel('b', orderId);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'CANCEL_WINDOW_OVER');
  });

  test("another driver's order: not found", async () => {
    const orderId = (await dashboard('b')).orders.find((o) => o.batchId).id;
    const res = await cancel('a', orderId);
    assert.equal(res.status, 404);
  });
});
