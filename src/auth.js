// Artist logins: scrypt password hashes and session cookies stored in the database.
const crypto = require('crypto');
const { pool } = require('./db');

const COOKIE = 'km_session';
const SESSION_DAYS = 30;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function checkPassword(pw, stored) {
  if (!stored || !stored.startsWith('scrypt$')) return false;
  const [, salt, hash] = stored.split('$');
  const got = crypto.scryptSync(String(pw), salt, 64);
  const want = Buffer.from(hash, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

function readCookie(req) {
  const m = (req.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([a-f0-9]{64})'));
  return m ? m[1] : null;
}

function setCookie(req, res, token, maxAgeSec) {
  const secure = req.secure ? '; Secure' : '';
  res.set('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`);
}

async function startSession(req, res, artistId) {
  const token = crypto.randomBytes(32).toString('hex');
  await pool.query(`INSERT INTO sessions (token_hash, artist_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`,
    [sha(token), artistId, SESSION_DAYS]);
  await pool.query('DELETE FROM sessions WHERE expires_at < now()');
  setCookie(req, res, token, SESSION_DAYS * 86400);
}

async function endSession(req, res) {
  const t = readCookie(req);
  if (t) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [sha(t)]);
  setCookie(req, res, '', 0);
}

// Middleware: only logged-in artists. Changes must be sent as JSON, which blocks forms posted from other sites.
async function requireArtist(req, res, next) {
  try {
    if (req.method !== 'GET' && !req.is('application/json')) return res.status(415).json({ error: 'Send JSON.' });
    const t = readCookie(req);
    if (!t) return res.status(401).json({ error: 'Please log in.' });
    const { rows } = await pool.query(
      `SELECT a.id, a.name, a.email, a.notify_new, a.notify_digest, a.notify_soon FROM sessions s JOIN artists a ON a.id = s.artist_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`, [sha(t)]);
    if (!rows.length) return res.status(401).json({ error: 'Please log in again.' });
    req.artist = rows[0];
    next();
  } catch (e) { next(e); }
}

// Simple brute-force protection: 5 wrong passwords in 15 minutes locks that email/IP pair for 15 minutes.
const fails = new Map();
function tooManyAttempts(key) {
  const f = fails.get(key);
  return f && f.count >= 5 && Date.now() - f.first < 15 * 60000;
}
function recordFail(key) {
  const f = fails.get(key);
  if (!f || Date.now() - f.first > 15 * 60000) fails.set(key, { count: 1, first: Date.now() });
  else f.count += 1;
}
function clearFails(key) { fails.delete(key); }

module.exports = { hashPassword, checkPassword, startSession, endSession, requireArtist, tooManyAttempts, recordFail, clearFails };
