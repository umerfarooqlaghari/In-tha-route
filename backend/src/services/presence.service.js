const db = require('../config/db');
const dispatch = require('./dispatch.service');
const drivers = require('./driver.service');
const push = require('./push.service');
const realtime = require('./realtime.service');

/**
 * Keeps "online" honest: a driver only stays online while their app can actually take orders.
 *
 * The app reports in all the time while the driver is online (location every few seconds,
 * also with the phone locked), so a long silence means the app was closed, the phone is off
 * or out of signal. A driver with no live sign-in left (signed out, the session expired or
 * was ended on the server) cannot accept anything either.
 */
const UNREACHABLE_MINUTES = 20;
// Signed-in requests stamp the driver at most this often.
const TOUCH_EVERY_MS = 60_000;

const touchedAt = new Map(); // driver id -> last stamp (ms)

/** A signed-in request from a driver's app: remember when we last heard from it. */
function touch(driverId) {
  if (!driverId) return;
  const now = Date.now();
  if (now - (touchedAt.get(driverId) ?? 0) < TOUCH_EVERY_MS) return;
  touchedAt.set(driverId, now);
  db.query('UPDATE driver_profiles SET last_contact_at = now() WHERE id = $1', [driverId]).catch(() => {
    touchedAt.delete(driverId);
  });
}

/**
 * Sets offline every online driver who is signed out everywhere or whose app has not been
 * heard from for UNREACHABLE_MINUTES. An offer waiting for them goes to the next driver.
 * A signed-out phone also stops getting order notifications.
 * @returns {Promise<string[]>} the drivers set offline
 */
async function sweepUnreachableDrivers() {
  const { rows } = await db.query(
    `SELECT d.id, d.user_id,
            NOT EXISTS (SELECT 1 FROM refresh_tokens t
                         WHERE t.user_id = d.user_id AND t.revoked_at IS NULL AND t.expires_at > now()) AS signed_out,
            (d.last_contact_at IS NULL OR d.last_contact_at < now() - make_interval(mins => $1)) AS silent
       FROM driver_profiles d
      WHERE d.status = 'approved_online'`,
    [UNREACHABLE_MINUTES]
  );
  const offline = [];
  for (const d of rows) {
    // An open live connection means the app is on screen right now.
    if (!d.signed_out && (!d.silent || realtime.isOnline(d.user_id))) continue;
    await drivers.setOnline(d.id, false);
    const released = await dispatch.releaseOffer(d.id);
    offline.push(d.id);
    if (d.signed_out) {
      await db.query('DELETE FROM push_tokens WHERE user_id = $1', [d.user_id]);
    } else {
      push.later(() => push.driverSetOffline(d.user_id, UNREACHABLE_MINUTES));
    }
    push.later(async () => {
      for (const id of released) await dispatch.notifyNearbyDrivers(id);
    });
  }
  return offline;
}

module.exports = { touch, sweepUnreachableDrivers, UNREACHABLE_MINUTES, touchedAt };
