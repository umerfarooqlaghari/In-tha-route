/**
 * "Forgot password" for every role: a 6-digit code is emailed, and the code plus a new
 * password set the password. The answers never say whether an email has an account.
 *
 * - Only an HMAC of the code (keyed with the server secret and the user id) is stored.
 * - A code lasts CODE_TTL_MINUTES, works once, and allows MAX_ATTEMPTS wrong guesses.
 * - Asking again ends the earlier codes; at most MAX_CODES_PER_HOUR are sent per account,
 *   and none within RESEND_COOLDOWN_SECONDS of the last one.
 * - A new password signs the account out everywhere (refresh tokens are removed).
 */
const crypto = require('crypto');

const db = require('../config/db');
const { JWT_SECRET } = require('../config/env');
const AppError = require('../utils/AppError');
const users = require('./user.service');
const { hashPassword } = require('./password.service');
const email = require('./email.service');

const CODE_TTL_MINUTES = 15;
const MAX_ATTEMPTS = 5;
const MAX_CODES_PER_HOUR = 5;
const RESEND_COOLDOWN_SECONDS = 60;

const hashCode = (userId, code) =>
  crypto.createHmac('sha256', JWT_SECRET).update(`password-reset:${userId}:${code}`).digest('hex');

const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

const invalidCode = () =>
  new AppError(400, 'INVALID_RESET_CODE', 'That code is wrong or has expired. Ask for a new code.');

/**
 * Emails a reset code if the address belongs to an active account. Resolves either way, and
 * the caller answers before this finishes, so the reply time does not tell either.
 */
async function requestReset(address) {
  const user = await users.findByEmail(address);
  if (!user || !user.is_active) return;

  const { rows } = await db.query(
    `SELECT count(*)::int AS recent,
            coalesce(bool_or(created_at > now() - make_interval(secs => $2)), false) AS too_soon
       FROM password_reset_codes
      WHERE user_id = $1 AND created_at > now() - interval '1 hour'`,
    [user.id, RESEND_COOLDOWN_SECONDS]
  );
  if (rows[0].too_soon || rows[0].recent >= MAX_CODES_PER_HOUR) return;

  const code = newCode();
  await db.withTransaction(async (client) => {
    await client.query(
      'UPDATE password_reset_codes SET used_at = now() WHERE user_id = $1 AND used_at IS NULL',
      [user.id]
    );
    await client.query(
      `INSERT INTO password_reset_codes (user_id, code_hash, expires_at)
       VALUES ($1, $2, now() + make_interval(mins => $3))`,
      [user.id, hashCode(user.id, code), CODE_TTL_MINUTES]
    );
  });

  const name = (user.full_name || '').split(' ')[0] || 'there';
  await email.send({
    to: user.email,
    subject: `${code} is your In Tha Route reset code`,
    text:
      `Hi ${name},\n\n` +
      `Your code to reset your In Tha Route password is: ${code}\n\n` +
      `Enter it in the app within ${CODE_TTL_MINUTES} minutes. It works once.\n\n` +
      `If you did not ask to reset your password, ignore this email: your password stays the same.\n`,
    html:
      `<p>Hi ${escapeHtml(name)},</p>` +
      `<p>Your code to reset your In Tha Route password is:</p>` +
      `<p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:16px 0">${code}</p>` +
      `<p>Enter it in the app within ${CODE_TTL_MINUTES} minutes. It works once.</p>` +
      `<p style="color:#666">If you did not ask to reset your password, ignore this email: your password stays the same.</p>`,
  });
}

/** Checks the code and sets the new password. Wrong email, code or expiry all give the same error. */
async function resetPassword({ email: address, code, newPassword }) {
  const user = await users.findByEmail(address);
  if (!user || !user.is_active) {
    // Similar work to the real path, so timing does not reveal unknown emails.
    hashCode('00000000-0000-0000-0000-000000000000', code);
    throw invalidCode();
  }

  const hash = await hashPassword(newPassword);
  const ok = await db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT id, code_hash, attempts FROM password_reset_codes
        WHERE user_id = $1 AND used_at IS NULL AND expires_at > now()
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [user.id]
    );
    const row = rows[0];
    if (!row || row.attempts >= MAX_ATTEMPTS) return false;
    if (!sameHash(row.code_hash, hashCode(user.id, code))) {
      // The last allowed wrong guess also ends the code.
      await client.query(
        `UPDATE password_reset_codes SET attempts = attempts + 1,
                used_at = CASE WHEN attempts + 1 >= $2 THEN now() ELSE used_at END
          WHERE id = $1`,
        [row.id, MAX_ATTEMPTS]
      );
      return false;
    }
    await client.query('UPDATE password_reset_codes SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [user.id]);
    await client.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [user.id, hash]);
    // Removed rather than revoked, as on a password change: other devices are simply signed out.
    await client.query('DELETE FROM refresh_tokens WHERE user_id = $1', [user.id]);
    return true;
  });
  if (!ok) throw invalidCode();
}

/**
 * The admin gives a driver who forgot their password a temporary one (as for merchants).
 * It is shown to the admin once, and the driver is signed out everywhere.
 */
async function resetDriverPassword(driverId) {
  const { rows } = await db.query(
    'SELECT u.id, u.email FROM driver_profiles d JOIN users u ON u.id = d.user_id WHERE d.id = $1',
    [driverId]
  );
  if (!rows[0]) throw new AppError(404, 'DRIVER_NOT_FOUND', 'Driver not found.');
  const password = require('./restaurant.service').temporaryPassword();
  const hash = await hashPassword(password);
  await db.withTransaction(async (client) => {
    await client.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [rows[0].id, hash]);
    await client.query('DELETE FROM refresh_tokens WHERE user_id = $1', [rows[0].id]);
    await client.query('UPDATE password_reset_codes SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [rows[0].id]);
  });
  return { email: rows[0].email, temporaryPassword: password };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

module.exports = { requestReset, resetPassword, resetDriverPassword, CODE_TTL_MINUTES, MAX_ATTEMPTS };
