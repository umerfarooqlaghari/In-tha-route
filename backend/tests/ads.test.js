const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-1234';
process.env.BCRYPT_ROUNDS = '4';
process.env.PUSH_DISABLED = 'true';
delete process.env.GOOGLE_MAPS_API_KEY;

const { startTestDatabase } = require('./helpers/testDb');

// postcodes.io stand-in: Richmond for TW postcodes, Manchester for M1, unknown for ZZ.
const realFetch = global.fetch;
global.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith('https://api.postcodes.io/postcodes/')) {
    const pc = decodeURIComponent(u.split('/').pop()).toUpperCase();
    if (pc.startsWith('M1')) return new Response(JSON.stringify({ result: { latitude: 53.4794, longitude: -2.2453 } }), { status: 200 });
    if (pc.startsWith('ZZ')) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify({ result: { latitude: 51.4613, longitude: -0.3037 } }), { status: 200 });
  }
  return realFetch(url, init);
};

let stopDb, app, pool, merchant, admin, driver, otherDriver;
const bearer = (who) => ({ Authorization: `Bearer ${who.token}` });

// The smallest valid PNG, and the start of an MP4 file.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(200, 1)]);

const upload = (bytes, type, who = admin) =>
  request(app).post('/api/admin/ads/media').set(bearer(who)).set('Content-Type', type).send(bytes);
const adsFor = async (who) => (await request(app).get('/api/ads').set(bearer(who))).body.ads;
const newAd = async (fields = {}) => {
  const media = await upload(PNG, 'image/png');
  assert.equal(media.status, 201, JSON.stringify(media.body));
  const res = await request(app).post('/api/admin/ads').set(bearer(admin))
    .send({ title: 'Test ad', mediaFileId: media.body.mediaFileId, placements: ['driver.open_pool'], ...fields });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.ad;
};

before(async () => {
  stopDb = await startTestDatabase();
  app = require('../src/app');
  ({ pool } = require('../src/config/db'));
  await require('../src/db/migrate').runMigrations(pool, () => {});

  const m = await request(app).post('/api/auth/signup').send({
    role: 'restaurant', email: 'shop@ads.test', password: 'Passw0rd123', fullName: 'Ad Staff', phone: '020 8940 5521',
    restaurantName: 'Ad Kitchen', address: '5 The Square, Richmond', postcode: 'TW9 1DT',
  });
  merchant = { token: m.body.tokens.accessToken, userId: m.body.user.id };

  const ADMIN = { email: 'owner@ads.test', password: 'AdminPass123' };
  await require('../src/db/seedAdmin').seedAdmin(pool, { ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password }, () => {});
  admin = { token: (await request(app).post('/api/auth/login').send(ADMIN)).body.tokens.accessToken };

  const signupDriver = async (email, plate) => {
    const d = await request(app).post('/api/auth/signup').send({
      role: 'driver', email, password: 'Passw0rd123', fullName: `Rider ${plate}`, phone: '+44 7841 920001',
      vehicle: 'Car', plateNumber: plate,
    });
    return { token: d.body.tokens.accessToken, userId: d.body.user.id };
  };
  driver = await signupDriver('rider@ads.test', 'AD12 ONE');
  otherDriver = await signupDriver('far@ads.test', 'AD12 TWO');
  // One driver in Richmond, the other in Manchester.
  await pool.query(`UPDATE driver_profiles d SET last_latitude = 51.462, last_longitude = -0.304
                      FROM users u WHERE u.id = d.user_id AND u.email = 'rider@ads.test'`);
  await pool.query(`UPDATE driver_profiles d SET last_latitude = 53.48, last_longitude = -2.245
                      FROM users u WHERE u.id = d.user_id AND u.email = 'far@ads.test'`);
});

after(async () => {
  global.fetch = realFetch;
  if (pool) await pool.end();
  if (stopDb) await stopDb();
});

describe('uploading ad media', () => {
  test('takes an image or a video and refuses anything else', async () => {
    const img = await upload(PNG, 'image/png');
    assert.equal(img.status, 201);
    assert.equal(img.body.mediaType, 'image');
    const vid = await upload(MP4, 'video/mp4');
    assert.equal(vid.status, 201, JSON.stringify(vid.body));
    assert.equal(vid.body.mediaType, 'video');
    assert.equal((await upload(Buffer.from('%PDF-1.4 hello'), 'application/pdf')).status, 400);
    assert.equal((await upload(Buffer.from('not really a png'), 'image/png')).status, 400, 'checked by its first bytes');
  });

  test('only the admin can upload or manage ads', async () => {
    assert.equal((await upload(PNG, 'image/png', merchant)).status, 403);
    assert.equal((await request(app).get('/api/admin/ads').set(bearer(driver))).status, 403);
  });
});

describe('creating and showing ads', () => {
  test('an ad shows on the chosen screens of the chosen role only', async () => {
    const ad = await newAd({ title: 'Both', placements: ['driver.open_pool', 'driver.earnings', 'restaurant.live_orders'] });
    assert.equal(ad.status, 'live');
    const mine = (await adsFor(driver)).find((a) => a.id === ad.id);
    assert.deepEqual(mine.screens, ['open_pool', 'earnings']);
    const shop = (await adsFor(merchant)).find((a) => a.id === ad.id);
    assert.deepEqual(shop.screens, ['live_orders']);

    const driverOnly = await newAd({ title: 'Drivers', placements: ['driver.live_route'] });
    assert.ok(!(await adsFor(merchant)).some((a) => a.id === driverOnly.id));
  });

  test('the media is served, also in parts for video players', async () => {
    const ad = await newAd({ title: 'Media' });
    const full = await request(app).get(ad.mediaUrl);
    assert.equal(full.status, 200);
    assert.equal(full.headers['content-type'], 'image/png');
    assert.equal(full.body.length, PNG.length);
    const part = await request(app).get(ad.mediaUrl).set('Range', 'bytes=0-9');
    assert.equal(part.status, 206);
    assert.equal(part.headers['content-range'], `bytes 0-9/${PNG.length}`);
  });

  test('publication time and end time decide when it shows', async () => {
    const later = await newAd({ title: 'Later', startsAt: new Date(Date.now() + 3600e3).toISOString() });
    assert.equal(later.status, 'scheduled');
    assert.ok(!(await adsFor(driver)).some((a) => a.id === later.id));

    const running = await newAd({ title: 'Ends soon', endsAt: new Date(Date.now() + 3600e3).toISOString() });
    assert.ok((await adsFor(driver)).some((a) => a.id === running.id));
    await pool.query(`UPDATE ads SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 minute' WHERE id = $1`, [running.id]);
    assert.ok(!(await adsFor(driver)).some((a) => a.id === running.id), 'gone after its end time');

    const bad = await request(app).post('/api/admin/ads').set(bearer(admin)).send({
      title: 'Backwards', mediaFileId: (await upload(PNG, 'image/png')).body.mediaFileId, placements: ['driver.open_pool'],
      startsAt: new Date(Date.now() + 7200e3).toISOString(), endsAt: new Date(Date.now() + 3600e3).toISOString(),
    });
    assert.equal(bad.status, 400);
  });

  test('an area ad shows only to people within the radius of its postcode', async () => {
    const local = await newAd({ title: 'Richmond only', areas: [{ postcode: 'tw106qn', radiusMiles: 5 }] });
    assert.deepEqual(local.areas, [{ postcode: 'TW10 6QN', radiusMiles: 5 }]);
    assert.ok((await adsFor(driver)).some((a) => a.id === local.id));
    assert.ok(!(await adsFor(otherDriver)).some((a) => a.id === local.id), 'the Manchester driver is too far');

    const unknown = await request(app).post('/api/admin/ads').set(bearer(admin)).send({
      title: 'Nowhere', mediaFileId: (await upload(PNG, 'image/png')).body.mediaFileId, placements: ['driver.open_pool'],
      areas: [{ postcode: 'TW10 6QN', radiusMiles: 5 }, { postcode: 'ZZ1 1ZZ', radiusMiles: 5 }],
    });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.error.code, 'POSTCODE_NOT_FOUND');
    assert.match(unknown.body.error.message, /ZZ1 1ZZ/);
  });

  test('an ad with several areas shows to people in any of them', async () => {
    const both = await newAd({
      title: 'Richmond and Manchester',
      areas: [{ postcode: 'TW10 6QN', radiusMiles: 3 }, { postcode: 'M1 1AE', radiusMiles: 2 }],
    });
    assert.deepEqual(both.areas.map((a) => a.postcode), ['TW10 6QN', 'M1 1AE']);
    assert.ok((await adsFor(driver)).some((a) => a.id === both.id), 'Richmond driver');
    assert.ok((await adsFor(otherDriver)).some((a) => a.id === both.id), 'Manchester driver');
  });

  test('no areas, or an empty list, means everywhere and everyone', async () => {
    const none = await newAd({ title: 'No areas given' });
    const empty = await newAd({ title: 'Empty areas', areas: [] });
    for (const ad of [none, empty]) {
      assert.deepEqual(ad.areas, []);
      assert.ok((await adsFor(driver)).some((a) => a.id === ad.id));
      assert.ok((await adsFor(otherDriver)).some((a) => a.id === ad.id));
    }
  });

  test('areas can be added, changed and cleared; the same postcode twice is kept once', async () => {
    const ad = await newAd({ title: 'Moving ad', areas: [{ postcode: 'M1 1AE', radiusMiles: 2 }] });
    const edit = (body) => request(app).patch(`/api/admin/ads/${ad.id}`).set(bearer(admin)).send(body);
    assert.ok(!(await adsFor(driver)).some((a) => a.id === ad.id));

    const added = await edit({ areas: [{ postcode: 'M1 1AE', radiusMiles: 2 }, { postcode: 'TW10 6QN', radiusMiles: 5 }, { postcode: 'tw10 6qn', radiusMiles: 8 }] });
    assert.equal(added.status, 200);
    assert.deepEqual(added.body.ad.areas, [{ postcode: 'M1 1AE', radiusMiles: 2 }, { postcode: 'TW10 6QN', radiusMiles: 8 }]);
    assert.ok((await adsFor(driver)).some((a) => a.id === ad.id));

    assert.deepEqual((await edit({ title: 'Renamed' })).body.ad.areas.length, 2, 'other edits keep the areas');
    assert.deepEqual((await edit({ areas: null })).body.ad.areas, []);
    assert.ok((await adsFor(otherDriver)).some((a) => a.id === ad.id), 'cleared: shown everywhere');

    assert.equal((await edit({ areas: [{ postcode: 'TW10 6QN', radiusMiles: 0 }] })).status, 400, 'radius too small');
    assert.equal((await edit({ areas: [{ postcode: 'NOT A PC', radiusMiles: 5 }] })).status, 400, 'bad postcode');
  });

  test('an ad for one user is shown to that user only', async () => {
    const found = (await request(app).get('/api/admin/ads/users?q=far@ads').set(bearer(admin))).body.users;
    assert.equal(found.length, 1);
    const ad = await newAd({ title: 'Just you', userId: found[0].id });
    assert.equal(ad.user.email, 'far@ads.test');
    assert.ok((await adsFor(otherDriver)).some((a) => a.id === ad.id));
    assert.ok(!(await adsFor(driver)).some((a) => a.id === ad.id));
  });
});

describe('changing ads', () => {
  test('deactivating hides it, activating shows it again', async () => {
    const ad = await newAd({ title: 'Toggle' });
    const off = await request(app).patch(`/api/admin/ads/${ad.id}`).set(bearer(admin)).send({ isActive: false });
    assert.equal(off.body.ad.status, 'inactive');
    assert.ok(!(await adsFor(driver)).some((a) => a.id === ad.id));
    await request(app).patch(`/api/admin/ads/${ad.id}`).set(bearer(admin)).send({ isActive: true });
    assert.ok((await adsFor(driver)).some((a) => a.id === ad.id));
  });

  test('a new video replaces the image and the old file is deleted', async () => {
    const ad = await newAd({ title: 'Swap' });
    const oldFile = (await pool.query('SELECT media_file_id FROM ads WHERE id = $1', [ad.id])).rows[0].media_file_id;
    const vid = (await upload(MP4, 'video/mp4')).body;
    const res = await request(app).patch(`/api/admin/ads/${ad.id}`).set(bearer(admin)).send({ mediaFileId: vid.mediaFileId });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.ad.mediaType, 'video');
    assert.equal((await pool.query('SELECT 1 FROM files WHERE id = $1', [oldFile])).rowCount, 0);
  });

  test('the list has every ad and the screens to choose from; deleting removes the ad and its file', async () => {
    const ad = await newAd({ title: 'Delete me' });
    const list = (await request(app).get('/api/admin/ads').set(bearer(admin))).body;
    assert.ok(list.ads.some((a) => a.id === ad.id));
    assert.ok(list.placements.some((p) => p.key === 'restaurant.live_orders' && p.label === 'Live orders'));
    const fileId = (await pool.query('SELECT media_file_id FROM ads WHERE id = $1', [ad.id])).rows[0].media_file_id;
    assert.equal((await request(app).delete(`/api/admin/ads/${ad.id}`).set(bearer(admin))).status, 200);
    assert.equal((await request(app).get(ad.mediaUrl)).status, 404);
    assert.equal((await pool.query('SELECT 1 FROM files WHERE id = $1', [fileId])).rowCount, 0);
  });

  test('an unknown screen is refused', async () => {
    const res = await request(app).post('/api/admin/ads').set(bearer(admin)).send({
      title: 'Bad place', mediaFileId: (await upload(PNG, 'image/png')).body.mediaFileId, placements: ['driver.nowhere'],
    });
    assert.equal(res.status, 400);
  });
});

describe('claim offer link', () => {
  test('an ad carries its link to the app; without one it has none', async () => {
    const withLink = await newAd({ title: 'Linked', claimUrl: '  https://shop.example.com/offer?id=7  ' });
    const plain = await newAd({ title: 'Plain', claimUrl: '' });
    assert.equal(withLink.claimUrl, 'https://shop.example.com/offer?id=7');
    assert.equal(plain.claimUrl, null);
    const shown = await adsFor(driver);
    assert.equal(shown.find((a) => a.id === withLink.id).claimUrl, 'https://shop.example.com/offer?id=7');
    assert.equal(shown.find((a) => a.id === plain.id).claimUrl, null);
  });

  test('the link can be changed or removed, and other edits keep it', async () => {
    const ad = await newAd({ claimUrl: 'https://one.example.com' });
    const edit = (body) => request(app).patch(`/api/admin/ads/${ad.id}`).set(bearer(admin)).send(body);
    assert.equal((await edit({ title: 'Renamed' })).body.ad.claimUrl, 'https://one.example.com');
    assert.equal((await edit({ claimUrl: 'https://two.example.com/x' })).body.ad.claimUrl, 'https://two.example.com/x');
    assert.equal((await edit({ claimUrl: null })).body.ad.claimUrl, null);
  });

  test('anything that is not a web link is refused', async () => {
    const mediaFileId = (await upload(PNG, 'image/png')).body.mediaFileId;
    for (const claimUrl of ['shop.example.com', 'javascript:alert(1)', 'ftp://files.example.com', 'https://has space.com']) {
      const res = await request(app).post('/api/admin/ads').set(bearer(admin))
        .send({ title: 'Bad link', mediaFileId, placements: ['driver.open_pool'], claimUrl });
      assert.equal(res.status, 400, claimUrl);
    }
  });
});
