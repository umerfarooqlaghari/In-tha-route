const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const db = require('../config/db');
const { JWT_SECRET, ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_DAYS } = require('../config/env');
const AppError = require('../utils/AppError');

const ISSUER = 'in-tha-route-api';
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

function signAccessToken(user) {
  return jwt.sign({ role: user.role, typ: 'access' }, JWT_SECRET, {
    subject: user.id,
    issuer: ISSUER,
    algorithm: 'HS256',
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });
}

function verifyAccessToken(token) {
  const payload = jwt.verify(token, JWT_SECRET, { issuer: ISSUER, algorithms: ['HS256'] });
  if (payload.typ !== 'access') throw new Error('Wrong token type');
  return payload;
}

// Refresh tokens are opaque random strings; only their hash is stored.
// `parentId`: the refresh token this one replaces.
async function createRefreshToken(userId, client = db, parentId = null) {
  const token = crypto.randomBytes(48).toString('base64url');
  await client.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, parent_id)
     VALUES ($1, $2, now() + make_interval(days => $3), $4)`,
    [userId, sha256(token), REFRESH_TOKEN_TTL_DAYS, parentId]
  );
  return token;
}

async function issueTokens(user, client = db, { parentId = null } = {}) {
  return {
    accessToken: signAccessToken(user),
    refreshToken: await createRefreshToken(user.id, client, parentId),
    tokenType: 'Bearer',
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  };
}

/**
 * Single-use refresh tokens: the presented token is revoked and the caller gets the owning
 * user id, plus the token's id to link the replacement to (pass it to issueTokens, in the
 * same transaction).
 *
 * A token that was already swapped still works while the token that replaced it has never
 * been used: the app did not get the reply (weak signal, closed mid-request), so the unused
 * replacement is revoked and a new one issued. A swapped token whose replacement WAS used is
 * treated as theft: every session of that user is revoked.
 * @returns {Promise<{userId: string, parentId: string}>}
 */
async function consumeRefreshToken(token, client) {
  const invalid = new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired.');
  const { rows } = await client.query(
    'SELECT id, user_id, revoked_at, expires_at FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE',
    [sha256(token)]
  );
  const row = rows[0];
  if (!row || new Date(row.expires_at) <= new Date()) throw invalid;
  if (!row.revoked_at) {
    await client.query('UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1', [row.id]);
    return { userId: row.user_id, parentId: row.id };
  }
  const { rows: children } = await client.query(
    'SELECT id, revoked_at FROM refresh_tokens WHERE parent_id = $1 ORDER BY created_at DESC LIMIT 1 FOR UPDATE',
    [row.id]
  );
  const child = children[0];
  if (child && !child.revoked_at) {
    await client.query('UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1', [child.id]);
    return { userId: row.user_id, parentId: row.id };
  }
  // Swapped and its replacement was used (or the user signed out): someone else has it.
  if (child) invalid.theftOf = row.user_id;
  throw invalid;
}

/** Returns the user the token belonged to (null if it was unknown or already revoked). */
async function revokeRefreshToken(token) {
  const { rows } = await db.query(
    'UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL RETURNING user_id',
    [sha256(token)]
  );
  return rows[0]?.user_id ?? null;
}

async function revokeAllForUser(userId) {
  await db.query(
    'UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
    [userId]
  );
}

module.exports = {
  signAccessToken,
  verifyAccessToken,
  issueTokens,
  consumeRefreshToken,
  revokeRefreshToken,
  revokeAllForUser,
};
