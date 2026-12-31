const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-1234';
process.env.BCRYPT_ROUNDS = '4';
process.env.PUSH_DISABLED = 'true';
process.env.SIGNUP_CREDITS = '100';
delete process.env.GOOGLE_MAPS_API_KEY;

const { startTestDatabase } = require('./helpers/testDb');

// postcodes.io stand-in. The restaurant, two drop-offs a few doors apart, and one ~3.5 miles away.
const PINS = {
  TW91DT: { latitude: 51.4613, longitude: -0.3037 }, // restaurant
  TW106QN: { latitude: 51.456, longitude: -0.299 },
  TW106QP: { latitude: 51.4565, longitude: -0.2985 },
  SW151AA: { latitude: 51.46, longitude: -0.22 },
};
const realFetch = global.fetch;
global.fetch = async (url, init) => {
  const u = decodeURIComponent(String(url));
  if (u.startsWith('https://api.postcodes.io/postcodes/')) {
    const key = u.slice('https://api.postcodes.io/postcodes/'.length).replace(/\s/g, '').toUpperCase();
    const pin = PINS[key];
    if (!pin) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify({ result: pin }), { status: 200 });
  }
  return realFetch(url, init);
};

let stopDb, app, pool, merchant;
const drivers = {}; // name -> driver profile id
const bearer = (who) => ({ Authorization: `Bearer ${who.token}` });

const post = (ref, postcode, extra = {}) =>
  request(app)
    .post('/api/restaurant/orders')
    .set(bearer(merchant))
    .send({
      source: 'Deliveroo', externalOrderId: ref, customerName: 'Anna T.', customerPhone: '+442033195035',
      deliveryAddress: '19 Rosemont Rd, Richmond', postcode, prepMinutes: 20, dispatchType: 'own_driver', items: [],
      ...extra,
    });

const setDriver = (name, { online, at = null }) =>
  pool.query(
    `UPDATE driver_profiles SET status = $2, last_latitude = $3, last_longitude = $4,
            last_location_at = CASE WHEN $3::float8 IS NULL THEN NULL ELSE now() END
      WHERE id = $1`,
    [drivers[name], online ? 'approved_online' : 'offline', at?.latitude ?? null, at?.longitude ?? null]
  );

before(async () => {
  stopDb = await startTestDatabase();
  app = require('../src/app');
  ({ pool } = require('../src/config/db'));
  await require('../src/db/migrate').runMigrations(pool, () => {});

  const m = await request(app).post('/api/auth/signup').send({
    role: 'restaurant', email: 'auto@merchant.test', password: 'Passw0rd123', fullName: 'Auto Staff',
    phone: '020 8940 5521', restaurantName: 'Auto Kitchen', address: '5 The Square, Richmond', postcode: 'TW9 1DT',
  });
  assert.equal(m.status, 201, JSON.stringify(m.body));
  merchant = { token: m.body.tokens.accessToken };
  await pool.query(`UPDATE restaurants SET driver_policy = 'own_drivers'`);

  for (const [i, name] of ['Near', 'Far'].entries()) {
    const res = await request(app).post('/api/restaurant/drivers').set(bearer(merchant)).send({
      fullName: `${name} Rider`, email: `${name.toLowerCase()}@auto.test`, password: 'Passw0rd123',
      phone: `+44 7841 92010${i}`, vehicle: 'Car',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    drivers[name] = res.body.dashboard.drivers.find((x) => x.email === `${name.toLowerCase()}@auto.test`).id;
  }
});

after(async () => {
  global.fetch = realFetch;
  if (pool) await pool.end();
  if (stopDb) await stopDb();
});

describe('Auto: the nearest free in-house driver', () => {
  test('with none of the drivers online, Auto is refused and nothing is posted', async () => {
    await setDriver('Near', { online: false });
    await setDriver('Far', { online: false });
    const res = await post('#A0', 'TW10 6QN');
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'NO_DRIVER_AVAILABLE');
    const { rows } = await pool.query(`SELECT 1 FROM orders WHERE external_order_id = '#A0'`);
    assert.equal(rows.length, 0);
  });

  test('the free driver nearest to the restaurant gets the order', async () => {
    await setDriver('Near', { online: true, at: { latitude: 51.4615, longitude: -0.3035 } });
    await setDriver('Far', { online: true, at: { latitude: 51.5, longitude: -0.2 } });
    const res = await post('#A1', 'TW10 6QN');
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.order.assignedDriverId, drivers.Near);
    assert.equal(res.body.order.status, 'driver_assigned');
  });

  test('an order ready at the same time going the same way joins that driver’s run', async () => {
    const res = await post('#A2', 'TW10 6QP');
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.order.assignedDriverId, drivers.Near, 'grouped with #A1, not given to the free driver');
    const { rows } = await pool.query(
      `SELECT count(DISTINCT batch_id)::int AS runs FROM orders WHERE external_order_id IN ('#A1', '#A2')`
    );
    assert.equal(rows[0].runs, 1, 'both orders are in one run');
  });

  test('an order going somewhere else goes to the free driver instead', async () => {
    const res = await post('#A3', 'SW15 1AA');
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.order.assignedDriverId, drivers.Far);
  });

  test('with only one driver online, Auto uses them even when the order does not fit their run', async () => {
    await setDriver('Far', { online: false });
    // Near's run (#A1, #A2) does not fit an order ready 40 minutes later, but Near is the
    // only driver online, so it still goes to Near (as a last resort).
    const res = await post('#A4', 'TW10 6QN', { prepMinutes: 60 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.order.assignedDriverId, drivers.Near);
  });

  test('choosing a driver by hand still gives the order to that driver', async () => {
    const res = await post('#A5', 'TW10 6QN', { ownDriverId: drivers.Far });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.order.assignedDriverId, drivers.Far);
  });
});
