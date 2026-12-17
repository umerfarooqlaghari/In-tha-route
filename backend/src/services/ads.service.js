const db = require('../config/db');
const AppError = require('../utils/AppError');
const files = require('./file.service');
const geo = require('./geo.service');

/**
 * Ads: uploaded by the admin in the web Ads Manager, shown by the apps as a banner on the
 * screens each ad is placed on. An ad can be limited to an area (a postcode and a radius)
 * and to one person, and runs from its publication time until its end time (or until it
 * is deactivated, when it has none).
 */

/** The app screens an ad can be shown on, per role. Keys match the apps' screen keys. */
const PLACEMENTS = [
  { key: 'restaurant.scan_receipt', role: 'restaurant', label: 'New order' },
  { key: 'restaurant.live_orders', role: 'restaurant', label: 'Live orders' },
  { key: 'restaurant.past_orders', role: 'restaurant', label: 'Past orders' },
  { key: 'restaurant.analytics', role: 'restaurant', label: 'Analytics' },
  { key: 'restaurant.live_riders', role: 'restaurant', label: 'Live riders' },
  { key: 'restaurant.messages', role: 'restaurant', label: 'Messages' },
  { key: 'restaurant.own_drivers', role: 'restaurant', label: 'My drivers' },
  { key: 'restaurant.credits', role: 'restaurant', label: 'Credits' },
  { key: 'restaurant.dispatch_policy', role: 'restaurant', label: 'Delivery settings' },
  { key: 'restaurant.account', role: 'restaurant', label: 'Account' },
  { key: 'driver.live_route', role: 'driver', label: 'Drive' },
  { key: 'driver.open_pool', role: 'driver', label: 'Order pool' },
  { key: 'driver.messages', role: 'driver', label: 'Messages' },
  { key: 'driver.earnings', role: 'driver', label: 'Earnings' },
  { key: 'driver.order_history', role: 'driver', label: 'Past orders' },
  { key: 'driver.kyc_docs', role: 'driver', label: 'Documents' },
  { key: 'driver.account', role: 'driver', label: 'Account' },
];
const PLACEMENT_KEYS = PLACEMENTS.map((p) => p.key);

// What can be uploaded, checked by the file's first bytes too.
const MEDIA = {
  'image/jpeg': { kind: 'image', ok: (b) => b[0] === 0xff && b[1] === 0xd8 },
  'image/png': { kind: 'image', ok: (b) => b.subarray(1, 4).toString('latin1') === 'PNG' },
  'image/webp': { kind: 'image', ok: (b) => b.subarray(8, 12).toString('latin1') === 'WEBP' },
  'image/gif': { kind: 'image', ok: (b) => b.subarray(0, 4).toString('latin1') === 'GIF8' },
  'video/mp4': { kind: 'video', ok: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp' },
  'video/quicktime': { kind: 'video', ok: (b) => ['ftyp', 'moov', 'wide', 'mdat'].includes(b.subarray(4, 8).toString('latin1')) },
};
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const VIDEO_MAX_BYTES = 30 * 1024 * 1024;

/** Stores an uploaded ad image or video (raw bytes) and returns its id and kind. */
async function saveMedia(data, mimeType, adminUserId) {
  const type = String(mimeType || '').split(';')[0].trim().toLowerCase();
  const media = MEDIA[type];
  if (!media) {
    throw new AppError(400, 'UNSUPPORTED_MEDIA', 'Please upload a JPEG, PNG, WebP or GIF image, or an MP4 or MOV video.');
  }
  if (!Buffer.isBuffer(data) || data.length === 0) throw new AppError(400, 'EMPTY_MEDIA', 'The file was empty.');
  const max = media.kind === 'video' ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES;
  if (data.length > max) {
    throw new AppError(413, 'MEDIA_TOO_LARGE', `That ${media.kind} is too large. Please use one under ${max / 1024 / 1024} MB.`);
  }
  if (!media.ok(data)) throw new AppError(400, 'UNSUPPORTED_MEDIA', `That file could not be read as a ${media.kind}.`);
  const id = await files.saveBytes({ data, mimeType: type, ownerUserId: adminUserId, folder: 'ads' });
  return { mediaFileId: id, mediaType: media.kind };
}

/** Where an ad is shown, from its postcode: coordinates, or an error the admin can act on. */
async function locate(postcode) {
  const hit = await geo.lookupPostcode(postcode);
  if (hit.status === 'ok') return hit;
  if (hit.status === 'not_found') throw new AppError(400, 'POSTCODE_NOT_FOUND', `Postcode ${postcode} was not found.`);
  throw new AppError(503, 'POSTCODE_LOOKUP_UNAVAILABLE', 'The postcode could not be checked just now. Please try again.');
}

async function checkMedia(mediaFileId) {
  const { rows } = await db.query(`SELECT mime_type FROM files WHERE id = $1 AND folder = 'ads'`, [mediaFileId]);
  if (!rows[0]) throw new AppError(400, 'MEDIA_NOT_FOUND', 'Upload the ad image or video first.');
  return MEDIA[rows[0].mime_type].kind;
}

async function checkUser(userId) {
  if (!userId) return;
  const { rows } = await db.query(`SELECT 1 FROM users WHERE id = $1 AND role IN ('restaurant', 'driver')`, [userId]);
  if (!rows[0]) throw new AppError(400, 'USER_NOT_FOUND', 'That user was not found.');
}

const statusOf = (row, now = new Date()) =>
  !row.is_active
    ? 'inactive'
    : row.ends_at && new Date(row.ends_at) <= now
      ? 'ended'
      : new Date(row.starts_at) > now
        ? 'scheduled'
        : 'live';

const mediaUrl = (row) => `/api/ads/${row.id}/media?v=${row.media_file_id}`;

const toAdminAd = (row) => ({
  id: row.id,
  title: row.title,
  mediaType: row.media_type,
  mediaUrl: mediaUrl(row),
  startsAt: row.starts_at,
  endsAt: row.ends_at,
  postcode: row.postcode,
  radiusMiles: row.radius_miles == null ? null : Number(row.radius_miles),
  user: row.target_user_id
    ? { id: row.target_user_id, name: row.target_name, email: row.target_email, role: row.target_role }
    : null,
  placements: row.placements,
  isActive: row.is_active,
  claimUrl: row.claim_url,
  status: statusOf(row),
  createdAt: row.created_at,
});

const ADMIN_SELECT = `
  SELECT a.*, u.full_name AS target_name, u.email AS target_email, u.role AS target_role
    FROM ads a LEFT JOIN users u ON u.id = a.target_user_id`;

async function getForAdmin(id) {
  const { rows } = await db.query(`${ADMIN_SELECT} WHERE a.id = $1`, [id]);
  if (!rows[0]) throw new AppError(404, 'AD_NOT_FOUND', 'Ad not found.');
  return toAdminAd(rows[0]);
}

/** Every ad, newest first, with the screens they can be placed on. */
async function listForAdmin() {
  const { rows } = await db.query(`${ADMIN_SELECT} ORDER BY a.created_at DESC`);
  return { ads: rows.map(toAdminAd), placements: PLACEMENTS };
}

async function create(input, adminUserId) {
  const mediaType = await checkMedia(input.mediaFileId);
  await checkUser(input.userId);
  const where = input.postcode ? await locate(input.postcode) : null;
  const { rows } = await db.query(
    `INSERT INTO ads (title, media_file_id, media_type, starts_at, ends_at, postcode, latitude, longitude,
                      radius_miles, target_user_id, placements, is_active, created_by, claim_url)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
    [
      input.title,
      input.mediaFileId,
      mediaType,
      input.startsAt ?? new Date(),
      input.endsAt ?? null,
      input.postcode || null,
      where?.latitude ?? null,
      where?.longitude ?? null,
      input.postcode ? input.radiusMiles : null,
      input.userId || null,
      input.placements,
      input.isActive ?? true,
      adminUserId,
      input.claimUrl ?? null,
    ]
  );
  return getForAdmin(rows[0].id);
}

/** Changes the fields given. A new image or video replaces the old one, which is deleted. */
async function update(id, input) {
  const { rows } = await db.query('SELECT * FROM ads WHERE id = $1', [id]);
  const ad = rows[0];
  if (!ad) throw new AppError(404, 'AD_NOT_FOUND', 'Ad not found.');

  const next = {
    title: input.title ?? ad.title,
    media_file_id: input.mediaFileId ?? ad.media_file_id,
    media_type: ad.media_type,
    starts_at: input.startsAt ?? ad.starts_at,
    ends_at: input.endsAt !== undefined ? input.endsAt : ad.ends_at,
    postcode: input.postcode !== undefined ? input.postcode || null : ad.postcode,
    latitude: ad.latitude,
    longitude: ad.longitude,
    radius_miles: input.radiusMiles !== undefined ? input.radiusMiles : ad.radius_miles,
    target_user_id: input.userId !== undefined ? input.userId || null : ad.target_user_id,
    placements: input.placements ?? ad.placements,
    is_active: input.isActive ?? ad.is_active,
    claim_url: input.claimUrl !== undefined ? input.claimUrl : ad.claim_url,
  };
  if (next.ends_at && new Date(next.ends_at) <= new Date(next.starts_at)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'The end time must be after the publication time.');
  }
  if (input.mediaFileId && input.mediaFileId !== ad.media_file_id) next.media_type = await checkMedia(input.mediaFileId);
  if (input.userId) await checkUser(input.userId);
  if (!next.postcode) {
    Object.assign(next, { latitude: null, longitude: null, radius_miles: null });
  } else {
    if (next.radius_miles == null) throw new AppError(400, 'VALIDATION_ERROR', 'Give the radius in miles for the area.');
    if (next.postcode !== ad.postcode) Object.assign(next, await locate(next.postcode));
  }

  await db.query(
    `UPDATE ads SET title = $2, media_file_id = $3, media_type = $4, starts_at = $5, ends_at = $6, postcode = $7,
            latitude = $8, longitude = $9, radius_miles = $10, target_user_id = $11, placements = $12,
            is_active = $13, claim_url = $14, updated_at = now()
      WHERE id = $1`,
    [
      id, next.title, next.media_file_id, next.media_type, next.starts_at, next.ends_at, next.postcode,
      next.latitude, next.longitude, next.radius_miles, next.target_user_id, next.placements, next.is_active,
      next.claim_url,
    ]
  );
  if (next.media_file_id !== ad.media_file_id) await files.deleteFile(ad.media_file_id);
  return getForAdmin(id);
}

async function remove(id) {
  const { rows } = await db.query('DELETE FROM ads WHERE id = $1 RETURNING media_file_id', [id]);
  if (!rows[0]) throw new AppError(404, 'AD_NOT_FOUND', 'Ad not found.');
  await files.deleteFile(rows[0].media_file_id);
}

/** Merchants and drivers matching a name or email, to show an ad to one person only. */
async function searchUsers(query) {
  const q = `%${String(query || '').trim().replace(/[%_\\]/g, '\\$&')}%`;
  const { rows } = await db.query(
    `SELECT u.id, u.full_name, u.email, u.role, r.name AS restaurant_name
       FROM users u LEFT JOIN restaurants r ON r.owner_user_id = u.id
      WHERE u.role IN ('restaurant', 'driver')
        AND (u.full_name ILIKE $1 OR u.email ILIKE $1 OR r.name ILIKE $1)
      ORDER BY u.full_name LIMIT 20`,
    [q]
  );
  return rows.map((r) => ({ id: r.id, name: r.restaurant_name || r.full_name, email: r.email, role: r.role }));
}

/** Where this person is, for ads limited to an area: the merchant's address, the driver's last GPS fix. */
async function whereIs(user) {
  if (user.role === 'restaurant' && user.restaurant_id) {
    const { rows } = await db.query('SELECT latitude, longitude FROM restaurants WHERE id = $1', [user.restaurant_id]);
    return rows[0]?.latitude != null ? rows[0] : null;
  }
  if (user.role === 'driver' && user.driver_id) {
    const { rows } = await db.query(
      'SELECT last_latitude AS latitude, last_longitude AS longitude FROM driver_profiles WHERE id = $1',
      [user.driver_id]
    );
    return rows[0]?.latitude != null ? rows[0] : null;
  }
  return null;
}

/**
 * The ads this merchant or driver should see now, each with the screens of their role it is
 * placed on. Ads limited to an area are left out when we don't know where the person is.
 */
async function forUser(user) {
  const mine = PLACEMENTS.filter((p) => p.role === user.role).map((p) => p.key);
  if (!mine.length) return [];
  const { rows } = await db.query(
    `SELECT * FROM ads
      WHERE is_active AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())
        AND (target_user_id IS NULL OR target_user_id = $1)
        AND placements && $2::text[]
      ORDER BY starts_at DESC`,
    [user.id, mine]
  );
  const needsPlace = rows.some((r) => r.postcode);
  const here = needsPlace ? await whereIs(user) : null;
  return rows
    .filter(
      (r) =>
        !r.postcode ||
        (here && geo.straightLineMiles(here, { latitude: r.latitude, longitude: r.longitude }) <= Number(r.radius_miles))
    )
    .map((r) => ({
      id: r.id,
      title: r.title,
      mediaType: r.media_type,
      mediaUrl: mediaUrl(r),
      // Screen keys without the role, as the app names them: 'open_pool', 'live_orders'.
      screens: r.placements.filter((k) => mine.includes(k)).map((k) => k.split('.')[1]),
      endsAt: r.ends_at,
      claimUrl: r.claim_url,
    }));
}

/** An ad's image or video bytes and type, or null. */
async function mediaFile(id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) return null;
  const { rows } = await db.query('SELECT media_file_id FROM ads WHERE id = $1', [id]);
  return rows[0] ? files.getFile(rows[0].media_file_id) : null;
}

module.exports = {
  PLACEMENTS,
  PLACEMENT_KEYS,
  IMAGE_MAX_BYTES,
  VIDEO_MAX_BYTES,
  saveMedia,
  listForAdmin,
  create,
  update,
  remove,
  searchUsers,
  forUser,
  mediaFile,
};
