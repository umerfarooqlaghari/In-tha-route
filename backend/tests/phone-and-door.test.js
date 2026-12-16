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

const ADMIN = { email: 'owner@door.test', password: 'AdminPass123' };
const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const photoBytes = (byte) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, byte)]);
const photo = (byte) => photoBytes(byte).toString('base64');

let stopDb, app, pool, adminToken, driverToken;
const shop = {};
const other = {};

const deliveryFiles = async () => (await pool.query(`SELECT id FROM files WHERE folder = 'delivery'`)).rows;

before(async () => {
  stopDb = await startTestDatabase();
  app = require('../src/app');
  ({ pool } = require('../src/config/db'));
  await require('../src/db/migrate').runMigrations(pool, () => {});
  await require('../src/db/seedAdmin').seedAdmin(pool, { ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password }, () => {});
  adminToken = (await request(app).post('/api/auth/login').send(ADMIN)).body.tokens.accessToken;

  for (const [who, email, name] of [[shop, 'shop@door.test', 'Quadrant Kitchen'], [other, 'other@door.test', 'Other Place']]) {
    const res = await request(app).post('/api/auth/signup').send({
      role: 'restaurant', email, password: 'Passw0rd123', fullName: `${name} Staff`,
      phone: '020 8940 5521', restaurantName: name, address: '5 The Square, Richmond', postcode: 'TW9 1DT',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    who.token = res.body.tokens.accessToken;
  }
  const d = await request(app).post('/api/auth/signup').send({
    role: 'driver', email: 'rider@door.test', password: 'Passw0rd123', fullName: 'Door Rider',
    phone: '+44 7841 000000', vehicle: 'Car', plateNumber: 'ab12 cde',
  });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  driverToken = d.body.tokens.accessToken;
  await pool.query(`UPDATE driver_profiles SET status = 'offline' WHERE id = $1`, [d.body.user.driver.id]);
});

after(async () => {
  global.fetch = realFetch;
  if (pool) await pool.end();
  if (stopDb) await stopDb();
});

describe('a phone order typed in by the merchant', () => {
  test('the draft has the distance and fee, like a scanned receipt', async () => {
    const res = await request(app).post('/api/restaurant/orders/draft').set(bearer(shop.token)).send({
      customerName: 'Liam Test',
      customerPhone: '07700 900123',
      deliveryAddress: '22 Kings Road, Richmond',
      postcode: 'tw10 6qn',
      orderTotalGbp: 24.5,
      deliveryInstructions: 'Blue door',
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { draft } = res.body;
    assert.equal(draft.source, 'Phone order');
    assert.equal(draft.postcode, 'TW10 6QN');
    assert.equal(draft.customerName, 'Liam Test');
    assert.equal(draft.orderTotalGbp, 24.5);
    assert.equal(draft.deliveryInstructions, 'Blue door');
    assert.equal(draft.externalOrderId, '');
    assert.deepEqual(draft.items, []);
    assert.equal(draft.receiptFileId, undefined);
    assert.ok(draft.distanceMiles > 0, 'distance worked out');
    assert.ok(draft.estimatedFeeGbp > 0, 'fee worked out');
    assert.ok(draft.dropoffCoords);
  });

  test('address and postcode are required; a bad postcode is refused', async () => {
    let res = await request(app).post('/api/restaurant/orders/draft').set(bearer(shop.token)).send({ postcode: 'TW10 6QN' });
    assert.equal(res.status, 400);
    res = await request(app)
      .post('/api/restaurant/orders/draft')
      .set(bearer(shop.token))
      .send({ deliveryAddress: '22 Kings Road', postcode: 'not a postcode' });
    assert.equal(res.status, 400);
  });

  test('only merchants can ask for a draft', async () => {
    const res = await request(app)
      .post('/api/restaurant/orders/draft')
      .set(bearer(driverToken))
      .send({ deliveryAddress: '22 Kings Road', postcode: 'TW10 6QN' });
    assert.equal(res.status, 403);
  });

  test('two phone orders in a row are both posted (no order number to clash)', async () => {
    for (let i = 0; i < 2; i++) {
      const res = await request(app).post('/api/restaurant/orders').set(bearer(shop.token)).send({
        source: 'Phone order', customerName: 'Liam Test', customerPhone: '07700 900123',
        deliveryAddress: '22 Kings Road, Richmond', postcode: 'TW10 6QN', prepMinutes: 15,
        dispatchType: 'open_platform', items: [], orderTotalGbp: 24.5,
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.order.source, 'Phone order');
    }
  });
});

describe('customer didn\'t answer: left at the door with a photo', () => {
  let orderId;
  const leave = (byte = 7) =>
    request(app)
      .post('/api/driver/batch/leave-at-door')
      .set(bearer(driverToken))
      .send({ imageBase64: photo(byte), mimeType: 'image/jpeg' });

  before(async () => {
    const res = await request(app).post('/api/restaurant/orders').set(bearer(shop.token)).send({
      source: 'Phone order', customerName: 'Door Test', deliveryAddress: '22 Kings Road, Richmond',
      postcode: 'TW10 6QN', prepMinutes: 15, dispatchType: 'open_platform', items: [],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    orderId = res.body.order.id;
    await request(app).put('/api/driver/availability').set(bearer(driverToken)).send({ online: true });
    await request(app).put('/api/driver/location').set(bearer(driverToken)).send({ latitude: 51.4613, longitude: -0.3037 });
    const add = await request(app).post(`/api/driver/pool/${orderId}/add`).set(bearer(driverToken));
    assert.equal(add.body.ok, true, JSON.stringify(add.body));
  });

  test('not at the pick-up: refused, and the photo is not kept', async () => {
    const res = await leave();
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'NOT_A_DROPOFF');
    assert.equal((await deliveryFiles()).length, 0);
    const { rows } = await pool.query('SELECT status FROM orders WHERE id = $1', [orderId]);
    assert.notEqual(rows[0].status, 'delivered');
  });

  test('a photo is required', async () => {
    await request(app).post('/api/driver/batch/advance').set(bearer(driverToken)).expect(200); // picked up
    const res = await request(app).post('/api/driver/batch/leave-at-door').set(bearer(driverToken)).send({});
    assert.equal(res.status, 400);
  });

  test('at the drop-off: the order is delivered, marked left at door, with the photo', async () => {
    const res = await leave(7);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { rows } = await pool.query(
      'SELECT status, left_at_door, delivery_photo_file_id FROM orders WHERE id = $1',
      [orderId]
    );
    assert.equal(rows[0].status, 'delivered');
    assert.equal(rows[0].left_at_door, true);
    assert.ok(rows[0].delivery_photo_file_id);
    assert.equal((await deliveryFiles()).length, 1);
    assert.ok(!JSON.stringify(res.body).includes(rows[0].delivery_photo_file_id), 'file id never sent');
  });

  test('the merchant sees it in past orders and opens the photo', async () => {
    const hist = await request(app).get('/api/restaurant/history').set(bearer(shop.token));
    assert.equal(hist.status, 200, JSON.stringify(hist.body));
    const json = JSON.stringify(hist.body);
    assert.match(json, new RegExp(`"id":"${orderId}"[^}]*`));
    const found = JSON.parse(json, (k, v) => v);
    const flat = [];
    (function walk(x) {
      if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === 'object') {
        if (x.id === orderId) flat.push(x);
        Object.values(x).forEach(walk);
      }
    })(found);
    assert.equal(flat[0].leftAtDoor, true);
    assert.equal(flat[0].hasDeliveryPhoto, true);

    const res = await request(app).get(`/api/restaurant/orders/${orderId}/delivery-photo`).set(bearer(shop.token));
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'image/jpeg');
    assert.deepEqual(res.body, photoBytes(7));
  });

  test('another merchant cannot open it; the admin can', async () => {
    let res = await request(app).get(`/api/restaurant/orders/${orderId}/delivery-photo`).set(bearer(other.token));
    assert.equal(res.status, 404);
    res = await request(app).get(`/api/admin/orders/${orderId}/delivery-photo`).set(bearer(adminToken));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, photoBytes(7));
  });

  test('an order delivered the normal way has no photo', async () => {
    const res = await request(app).post('/api/restaurant/orders').set(bearer(shop.token)).send({
      source: 'Phone order', customerName: 'Normal', deliveryAddress: '22 Kings Road, Richmond',
      postcode: 'TW10 6QN', prepMinutes: 15, dispatchType: 'open_platform', items: [],
    });
    const id = res.body.order.id;
    await request(app).post('/api/driver/batch/next').set(bearer(driverToken)).expect(200);
    const add = await request(app).post(`/api/driver/pool/${id}/add`).set(bearer(driverToken));
    assert.equal(add.body.ok, true, JSON.stringify(add.body));
    await request(app).post('/api/driver/batch/advance').set(bearer(driverToken)).expect(200);
    await request(app).post('/api/driver/batch/advance').set(bearer(driverToken)).expect(200);
    const { rows } = await pool.query('SELECT status, left_at_door, delivery_photo_file_id FROM orders WHERE id = $1', [id]);
    assert.deepEqual(rows[0], { status: 'delivered', left_at_door: false, delivery_photo_file_id: null });
    const photoRes = await request(app).get(`/api/restaurant/orders/${id}/delivery-photo`).set(bearer(shop.token));
    assert.equal(photoRes.status, 404);
  });
});
