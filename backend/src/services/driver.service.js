const db = require('../config/db');
const { ROLES } = require('../constants/roles');
const AppError = require('../utils/AppError');
const { londonDay, tripTimeLabel, weekdayLetter } = require('../utils/labels');
const { hashPassword } = require('./password.service');
const kyc = require('./kyc.service');

const DRIVER_SELECT = `
  SELECT d.*, u.full_name, u.email, u.phone, u.is_active, r.name AS employer_name,
         (SELECT count(*) FROM orders x
           WHERE x.assigned_driver_id = d.id
             AND x.status IN ('batched_offered', 'driver_assigned', 'picked_up'))::int AS active_orders
    FROM driver_profiles d
    JOIN users u ON u.id = d.user_id
    LEFT JOIN restaurants r ON r.id = d.employer_restaurant_id
`;

const isApproved = (status) => status === 'approved_online' || status === 'offline';

/**
 * The driver's last GPS fix, or null if location is off. There is no time limit: a position
 * stays in use until the app sends a new one, or clears it when the driver turns location off.
 */
function freshLocation(row) {
  if (row.last_latitude == null || row.last_longitude == null || !row.last_location_at) return null;
  return {
    latitude: row.last_latitude,
    longitude: row.last_longitude,
    updatedAt: new Date(row.last_location_at).toISOString(),
  };
}

/**
 * Shape the mobile app calls a "driver profile".
 * `status` follows the app's three values. For lists shown to admins and
 * restaurants an approved driver is always "approved_online" (the app reads
 * that as "Active"); the driver's own view carries the real online state.
 */
function toProfile(row, documents = [], { self = false } = {}) {
  const approved = isApproved(row.status);
  return {
    id: row.id,
    name: row.full_name,
    email: row.email,
    phone: row.phone || '—',
    driverType: row.driver_type,
    employerRestaurantId: row.employer_restaurant_id || undefined,
    employerRestaurantName: row.employer_name || undefined,
    vehicle: row.vehicle,
    plateNumber: row.plate_number || (row.driver_type === 'restaurant_own' ? 'In-House Fleet' : '—'),
    status: self ? (row.status === 'rejected' ? 'pending_kyc' : row.status) : approved ? 'approved_online' : 'pending_kyc',
    approval: approved ? 'approved' : row.status === 'rejected' ? 'rejected' : 'pending',
    isOnline: row.status === 'approved_online',
    location: freshLocation(row),
    rating: Number(row.rating),
    completedDeliveries: row.completed_deliveries,
    // Orders still to collect or deliver (counts towards the admin's max per run).
    activeOrders: row.active_orders ?? 0,
    kycDocuments: documents,
  };
}

async function withDocuments(rows, options) {
  const docs = await kyc.listForDrivers(rows.map((r) => r.id));
  return rows.map((r) => toProfile(r, docs.get(r.id), options));
}

async function getRow(id, client = db) {
  const { rows } = await client.query(`${DRIVER_SELECT} WHERE d.id = $1`, [id]);
  return rows[0] || null;
}

async function getSelf(id) {
  const row = await getRow(id);
  if (!row) throw new AppError(404, 'DRIVER_NOT_FOUND', 'Driver profile not found.');
  return { row, profile: (await withDocuments([row], { self: true }))[0] };
}

async function listByRestaurant(restaurantId) {
  const { rows } = await db.query(
    `${DRIVER_SELECT} WHERE d.employer_restaurant_id = $1 AND d.driver_type = 'restaurant_own' AND u.is_active
      ORDER BY d.created_at DESC`,
    [restaurantId]
  );
  return withDocuments(rows);
}

/** "Ali Khan" → "Ali K.": enough for a merchant to tell riders apart. */
const shortName = (fullName) => {
  const [first, ...rest] = String(fullName || '').trim().split(/\s+/);
  const last = rest.pop();
  return last ? `${first} ${last[0].toUpperCase()}.` : first || 'Rider';
};

/**
 * Every online platform driver, for a merchant's live map: a short name, where they are
 * (null with location off) and how many orders they are carrying. No contact details.
 */
async function listOnlinePlatformRiders() {
  const { rows } = await db.query(
    `${DRIVER_SELECT} WHERE d.driver_type = 'platform_contracted' AND d.status = 'approved_online' AND u.is_active
      ORDER BY u.full_name`
  );
  return rows.map((r) => ({
    id: r.id,
    name: shortName(r.full_name),
    driverType: 'platform_contracted',
    isOnline: true,
    location: freshLocation(r),
    activeOrders: r.active_orders,
  }));
}

async function listAll() {
  const { rows } = await db.query(`${DRIVER_SELECT} WHERE u.is_active ORDER BY d.created_at DESC`);
  return withDocuments(rows);
}

/**
 * A restaurant adds one of its own drivers. No documents and no approval:
 * the driver can sign in straight away with the email and password given here.
 */
async function createOwnDriver(restaurantId, data) {
  const passwordHash = await hashPassword(data.password);
  try {
    return await db.withTransaction(async (client) => {
      const user = await client.query(
        `INSERT INTO users (email, password_hash, role, full_name, phone)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [data.email, passwordHash, ROLES.DRIVER, data.fullName, data.phone || null]
      );
      const profile = await client.query(
        `INSERT INTO driver_profiles (user_id, driver_type, employer_restaurant_id, vehicle, plate_number, status)
         VALUES ($1, 'restaurant_own', $2, $3, $4, 'offline') RETURNING id`,
        [user.rows[0].id, restaurantId, data.vehicle, data.plateNumber || null]
      );
      return profile.rows[0].id;
    });
  } catch (err) {
    if (err.code === '23505') {
      throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists.');
    }
    throw err;
  }
}

/** Driver goes online / offline. Only approved drivers have an online state. */
async function setOnline(driverId, online) {
  return db.withTransaction(async (client) => {
    const { rows } = await client.query('SELECT status FROM driver_profiles WHERE id = $1 FOR UPDATE', [driverId]);
    if (!rows[0] || !isApproved(rows[0].status)) {
      throw new AppError(403, 'DRIVER_NOT_APPROVED', 'Your documents are still being reviewed.');
    }
    const next = online ? 'approved_online' : 'offline';
    if (rows[0].status === next) return;
    // Going online counts as hearing from the app (see presence.service).
    await client.query(
      `UPDATE driver_profiles SET status = $1, updated_at = now(),
              last_contact_at = CASE WHEN $1 = 'approved_online' THEN now() ELSE last_contact_at END
        WHERE id = $2`,
      [next, driverId]
    );
    if (online) {
      await client.query('INSERT INTO driver_online_sessions (driver_id) VALUES ($1)', [driverId]);
    } else {
      await client.query(
        'UPDATE driver_online_sessions SET ended_at = now() WHERE driver_id = $1 AND ended_at IS NULL',
        [driverId]
      );
    }
  });
}

/** Stores the driver's latest GPS position. */
async function updateLocation(driverId, { latitude, longitude }) {
  await db.query(
    `UPDATE driver_profiles
        SET last_latitude = $1, last_longitude = $2, last_location_at = now()
      WHERE id = $3`,
    [latitude, longitude, driverId]
  );
}

/** The driver turned location off on their phone: forget the position until they turn it back on. */
async function clearLocation(driverId) {
  await db.query(
    `UPDATE driver_profiles SET last_latitude = NULL, last_longitude = NULL, last_location_at = NULL WHERE id = $1`,
    [driverId]
  );
}

const shortArea = (address) => {
  const parts = String(address || '').split(',').map((p) => p.trim()).filter(Boolean);
  return parts[parts.length - 1] || 'Delivery';
};

/**
 * Delivered orders, newest first, with what each one paid.
 * `before` (ISO time of the last row shown) loads the next page.
 */
async function history(driverId, { before, limit = 30 } = {}) {
  const now = new Date();
  const [page, totals] = await Promise.all([
    db.query(
      `SELECT o.id, o.source, o.external_order_id, o.delivery_address, o.postcode, o.distance_miles,
              o.driver_payout_gbp, o.dispatch_type, o.batch_position, o.items, o.created_at,
              o.picked_up_at, o.delivered_at, r.name AS restaurant_name, r.address AS restaurant_address,
              r.postcode AS restaurant_postcode, b.accepted_at,
              (SELECT count(*)::int FROM orders x WHERE x.batch_id = o.batch_id) AS batch_size
         FROM orders o
         JOIN restaurants r ON r.id = o.restaurant_id
         LEFT JOIN batches b ON b.id = o.batch_id
        WHERE o.assigned_driver_id = $1 AND o.status = 'delivered'
          AND ($2::timestamptz IS NULL OR o.delivered_at < $2)
        ORDER BY o.delivered_at DESC
        LIMIT $3`,
      [driverId, before || null, limit]
    ),
    db.query(
      `SELECT count(*)::int AS orders, coalesce(sum(driver_payout_gbp), 0) AS total
         FROM orders WHERE assigned_driver_id = $1 AND status = 'delivered'`,
      [driverId]
    ),
  ]);

  const minutesBetween = (a, b) => (a && b ? Math.max(1, Math.round((new Date(b) - new Date(a)) / 60000)) : null);
  const orders = page.rows.map((o) => {
    const items = Array.isArray(o.items) ? o.items : [];
    return {
      id: o.id,
      source: o.source,
      externalOrderId: o.external_order_id,
      restaurantName: o.restaurant_name,
      restaurantAddress: o.restaurant_address,
      restaurantPostcode: o.restaurant_postcode,
      // Customers' full details are not kept on the driver's history.
      deliveryArea: shortArea(o.delivery_address),
      postcode: o.postcode,
      distanceMiles: Number(o.distance_miles),
      payoutGbp: Number(o.driver_payout_gbp),
      dispatchType: o.dispatch_type,
      batchPosition: o.batch_position,
      batchSize: o.batch_size,
      itemCount: items.reduce((n, i) => n + (Number(i.quantity) || 0), 0),
      acceptedAt: o.accepted_at ? new Date(o.accepted_at).toISOString() : null,
      pickedUpAt: o.picked_up_at ? new Date(o.picked_up_at).toISOString() : null,
      deliveredAt: new Date(o.delivered_at).toISOString(),
      deliveredLabel: tripTimeLabel(o.delivered_at, now),
      // Collected -> delivered.
      deliveryMinutes: minutesBetween(o.picked_up_at, o.delivered_at),
    };
  });

  return {
    orders,
    totals: { orders: totals.rows[0].orders, earnedGbp: Number(Number(totals.rows[0].total).toFixed(2)) },
    nextBefore: orders.length === limit ? orders[orders.length - 1].deliveredAt : null,
  };
}

/** Figures for the driver's Earnings screen: the last seven days, ending today. */
async function earnings(driverRow) {
  const driverId = driverRow.id;
  const [daily, trips, online, recent] = await Promise.all([
    db.query(
      `SELECT to_char(delivered_at AT TIME ZONE 'Europe/London', 'YYYY-MM-DD') AS day,
              sum(driver_payout_gbp) AS total
         FROM orders
        WHERE assigned_driver_id = $1 AND status = 'delivered' AND delivered_at >= now() - interval '8 days'
        GROUP BY 1`,
      [driverId]
    ),
    db.query(
      `SELECT count(*)::int AS n FROM batches
        WHERE driver_id = $1 AND status = 'completed' AND completed_at >= now() - interval '7 days'`,
      [driverId]
    ),
    db.query(
      `SELECT coalesce(sum(extract(epoch FROM (coalesce(ended_at, now())
                 - greatest(started_at, now() - interval '7 days')))), 0) AS seconds
         FROM driver_online_sessions
        WHERE driver_id = $1 AND coalesce(ended_at, now()) >= now() - interval '7 days'`,
      [driverId]
    ),
    db.query(
      `SELECT b.id, b.completed_at, count(o.id)::int AS orders, sum(o.driver_payout_gbp) AS pay,
              (array_agg(o.delivery_address ORDER BY o.batch_position))[1] AS address
         FROM batches b JOIN orders o ON o.batch_id = b.id
        WHERE b.driver_id = $1 AND b.status = 'completed'
        GROUP BY b.id ORDER BY b.completed_at DESC LIMIT 4`,
      [driverId]
    ),
  ]);

  const byDay = new Map(daily.rows.map((r) => [r.day, Number(r.total)]));
  const now = new Date();
  const week = [];
  for (let i = 6; i >= 0; i--) {
    const date = new Date(now.getTime() - i * 86400000);
    week.push({ day: weekdayLetter(date), value: byDay.get(londonDay(date)) || 0 });
  }

  return {
    week, // last entry is today
    totalGbp: Number(week.reduce((s, d) => s + d.value, 0).toFixed(2)),
    trips: trips.rows[0].n,
    onlineHours: Math.round(Number(online.rows[0].seconds) / 3600),
    rating: Number(driverRow.rating),
    recentTrips: recent.rows.map((t) => ({
      id: t.id,
      title: `${shortArea(t.address)} · ${t.orders} ${t.orders === 1 ? 'order' : 'orders'}`,
      time: tripTimeLabel(t.completed_at, now),
      pay: Number(t.pay),
    })),
  };
}

module.exports = {
  isApproved,
  toProfile,
  getRow,
  getSelf,
  listByRestaurant,
  listAll,
  createOwnDriver,
  setOnline,
  updateLocation,
  clearLocation,
  listOnlinePlatformRiders,
  freshLocation,
  earnings,
  history,
  shortArea,
};
