require('dotenv').config({ quiet: true });
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { pool } = require('./src/db');
const R = require('./src/rules');
const { distanceKm } = require('./src/distance');
const { requestPayment } = require('./src/payments');
const notify = require('./src/notify');

const app = express();
app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

const HOLD_MINUTES = 15; // an unpaid booking holds its slots this long
const PHONE_RE = /^(\+?260|0)?[79]\d{8}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.error(e);
  res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong. Please try again.' });
});
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lusaka' });

function checkDate(d) {
  if (!DATE_RE.test(d || '')) throw bad('Pick a valid date.');
  if (d < today()) throw bad('That date has already passed.');
}

async function artists(db = pool) {
  const { rows } = await db.query('SELECT id, name FROM artists ORDER BY id');
  return rows;
}

// Everything that blocks each artist on a day: active bookings plus hours they marked off.
async function busyFor(day, db = pool) {
  const list = await artists(db);
  const busy = {}; for (const a of list) busy[a.id] = [];
  const items = await db.query(
    `SELECT i.artist_id, i.start_min, i.end_min FROM booking_items i JOIN bookings b ON b.id = i.booking_id
     WHERE i.day = $1 AND (b.status = 'paid' OR (b.status = 'pending' AND b.created_at > now() - make_interval(mins => $2)))`, [day, HOLD_MINUTES]);
  for (const r of items.rows) busy[r.artist_id].push({ start: r.start_min, end: r.end_min, kind: 'booked' });
  const off = await db.query('SELECT artist_id, hour FROM artist_off WHERE day = $1', [day]);
  for (const r of off.rows) busy[r.artist_id].push({ start: r.hour * 60, end: r.hour * 60 + 60, kind: 'off' });
  return { list, busy };
}

const isFree = (blocks, t, d) => blocks.every((b) => t >= b.end || t + d <= b.start);

app.get('/api/config', (req, res) => {
  res.json({
    mapsKey: process.env.GOOGLE_MAPS_BROWSER_KEY || '',
    studio: { lat: Number(process.env.STUDIO_LAT), lng: Number(process.env.STUDIO_LNG) },
    paymentMode: process.env.PAYMENT_MODE || 'mock',
    services: R.SERVICES,
  });
});

app.get('/api/availability', wrap(async (req, res) => {
  const day = req.query.date; checkDate(day);
  const { list, busy } = await busyFor(day);
  const slots = [];
  for (let h = 3; h <= 19; h++) {
    slots.push({ hour: h, label: R.hm(h * 60), free: list.filter((a) => isFree(busy[a.id], h * 60, 60)).map((a) => a.name) });
  }
  res.json({ date: day, slots });
}));

// Works out the schedule and every amount. Used for the live check and again when booking.
async function quote(body, db = pool) {
  const day = body.date; checkDate(day);
  const start = Number(body.start);
  if (!Number.isInteger(start) || start < R.OPEN || start > R.CLOSE - 60) throw bad('Pick a start time.');
  const mode = body.mode === 'house' ? 'house' : 'studio';
  const counts = R.cleanCounts(body.counts);
  const list = R.people(counts);
  let km = 0; let fee = 0; let method = null;
  if (mode === 'house') {
    const lat = Number(body.lat); const lng = Number(body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw bad('Set your location on the map.');
    ({ km, method } = await distanceKm(lat, lng)); fee = R.transportFee(km);
  }
  const { makeup, deposit, lines } = R.money(counts, mode);
  const out = { day, start, mode, counts, people: list.length, distanceKm: km, distanceMethod: method, transportFee: fee, farNote: fee === 550,
    makeupTotal: makeup, depositTotal: deposit, payNow: deposit + fee, balance: makeup - deposit,
    lines: lines.map((l) => ({ ...l, policy: R.SERVICES[l.service].policy })) };
  if (!list.length) return { ...out, ok: false, reason: 'empty' };
  const { list: arts, busy } = await busyFor(day, db);
  const ids = arts.map((a) => a.id); const names = Object.fromEntries(arts.map((a) => [a.id, a.name]));
  const p = R.plan(busy, ids, start, list);
  if (!p.ok) {
    const s = R.suggestStart(busy, ids, start, list);
    return { ...out, ok: false, reason: 'full', suggestion: s, suggestionLabel: s === null ? null : R.hm(s) };
  }
  return { ...out, ok: true, finish: p.finish, finishLabel: R.hm(p.finish),
    schedule: p.rows.map((r) => ({ ...r, artist: names[r.artistId], label: R.SERVICES[r.service].label, time: `${R.hm(r.start)}–${R.hm(r.end)}` })) };
}

app.post('/api/quote', wrap(async (req, res) => res.json(await quote(req.body))));

app.post('/api/bookings', wrap(async (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim(); const phone = String(b.phone || '').replace(/[\s-]/g, ''); const email = String(b.email || '').trim();
  if (name.length < 2) throw bad('Please enter your full name.');
  if (!PHONE_RE.test(phone)) throw bad('Enter a Zambian WhatsApp number, e.g. 097 123 4567.');
  if (!EMAIL_RE.test(email)) throw bad('Enter a valid email address.');
  if (b.agreed !== true) throw bad('Please agree to the booking policies.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // One booking at a time per day, so two clients can never take the same last slot.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['day:' + b.date]);
    const q = await quote(b, client);
    if (!q.ok) { await client.query('ROLLBACK'); throw bad(q.reason === 'empty' ? 'Add at least one person.' : 'Sorry, that time was just taken. Please pick another time.'); }
    const ref = 'KMB-' + crypto.randomInt(100000, 999999);
    const ins = await client.query(
      `INSERT INTO bookings (ref, name, phone, email, day, start_min, mode, lat, lng, distance_km, transport_fee, makeup_total, deposit_total, pay_now,
                             marketing_opt_in, marketing_opt_in_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15, CASE WHEN $15 THEN now() END) RETURNING id`,
      [ref, name, phone, email, q.day, q.start, q.mode, q.mode === 'house' ? Number(b.lat) : null, q.mode === 'house' ? Number(b.lng) : null,
        q.mode === 'house' ? q.distanceKm : null, q.transportFee, q.makeupTotal, q.depositTotal, q.payNow, b.marketing === true]);
    for (const r of q.schedule) {
      await client.query('INSERT INTO booking_items (booking_id, service, artist_id, day, start_min, end_min) VALUES ($1,$2,$3,$4,$5,$6)',
        [ins.rows[0].id, r.service, r.artistId, q.day, r.start, r.end]);
    }
    await client.query('COMMIT');
    res.json({ ref, payNow: q.payNow, holdMinutes: HOLD_MINUTES });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}));

async function loadBooking(ref) {
  const { rows } = await pool.query('SELECT * FROM bookings WHERE ref = $1', [ref]);
  return rows[0];
}

async function markPaid(ref, providerRef) {
  const { rows } = await pool.query(
    `UPDATE bookings SET status = 'paid', paid_at = now(), payment_ref = $2 WHERE ref = $1 AND status = 'pending' RETURNING *`, [ref, providerRef]);
  if (!rows.length) return;
  const b = rows[0];
  const items = await pool.query('SELECT service, max(end_min) AS fin FROM booking_items WHERE booking_id = $1 GROUP BY service', [b.id]);
  const counts = {}; const cnt = await pool.query('SELECT service, count(*)::int AS n FROM booking_items WHERE booking_id = $1 GROUP BY service', [b.id]);
  for (const r of cnt.rows) counts[r.service] = r.n;
  const { lines } = R.money(R.cleanCounts(counts), b.mode);
  const fin = Math.max(...items.rows.map((r) => r.fin));
  b.dateLabel = new Date(b.day + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  b.timeLabel = R.hm(b.start_min); b.finishLabel = R.hm(fin);
  await notify.sendConfirmation(b, lines.map((l) => ({ ...l, policy: R.SERVICES[l.service].policy })));
}

app.post('/api/bookings/:ref/pay', wrap(async (req, res) => {
  const b = await loadBooking(req.params.ref);
  if (!b) throw bad('Booking not found.');
  if (b.status === 'paid') return res.json({ status: 'paid' });
  if (b.status !== 'pending' || Date.now() - new Date(b.created_at) > HOLD_MINUTES * 60000) throw bad('This booking has expired. Please start again.');
  const provider = ['MTN MoMo', 'Airtel Money', 'Zamtel Kwacha'].includes(req.body.provider) ? req.body.provider : null;
  const payPhone = String(req.body.payPhone || '').replace(/[\s-]/g, '');
  if (!provider) throw bad('Choose MTN, Airtel or Zamtel.');
  if (!PHONE_RE.test(payPhone)) throw bad('Enter the mobile money number to charge.');
  await pool.query('UPDATE bookings SET provider = $2, pay_phone = $3 WHERE ref = $1', [b.ref, provider, payPhone]);
  const r = await requestPayment({ booking: b, provider, payPhone, markPaid });
  res.json(r);
}));

app.get('/api/bookings/:ref', wrap(async (req, res) => {
  const b = await loadBooking(req.params.ref);
  if (!b) throw bad('Booking not found.');
  res.json({ ref: b.ref, status: b.status });
}));

// Your payment provider calls this when a payment succeeds (live mode only).
app.post('/api/payments/webhook', wrap(async (req, res) => {
  if (!process.env.PAYMENT_WEBHOOK_SECRET || req.get('x-webhook-secret') !== process.env.PAYMENT_WEBHOOK_SECRET) return res.sendStatus(401);
  if (req.body && req.body.status === 'success' && req.body.reference) await markPaid(req.body.reference, req.body.providerRef || null);
  res.sendStatus(200);
}));

app.post('/api/policies/send', wrap(async (req, res) => {
  const phone = String(req.body.phone || '').replace(/[\s-]/g, ''); const email = String(req.body.email || '').trim();
  const okP = PHONE_RE.test(phone); const okE = EMAIL_RE.test(email);
  if (!okP && !okE) throw bad('Enter a Zambian WhatsApp number, an email, or both.');
  if (phone && !okP) throw bad('That WhatsApp number doesn’t look right.');
  if (email && !okE) throw bad('That email doesn’t look right.');
  await notify.sendPolicies(okP ? phone : null, okE ? email : null);
  res.json({ ok: true });
}));

// ----- Team area (password in .env) -----
const teamToken = () => crypto.createHmac('sha256', process.env.TEAM_PASSWORD || '').update('km-team').digest('hex');
function team(req, res, next) {
  if (!process.env.TEAM_PASSWORD) return res.status(500).json({ error: 'Set TEAM_PASSWORD in .env first.' });
  const t = req.get('x-team-token') || '';
  if (t.length !== 64 || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(teamToken()))) return res.status(401).json({ error: 'Please log in.' });
  next();
}

app.post('/api/team/login', (req, res) => {
  if (!process.env.TEAM_PASSWORD) return res.status(500).json({ error: 'Set TEAM_PASSWORD in .env first.' });
  const a = Buffer.from(String(req.body.password || '')); const b = Buffer.from(process.env.TEAM_PASSWORD);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Wrong password.' });
  res.json({ token: teamToken() });
});

app.get('/api/team/day', team, wrap(async (req, res) => {
  const day = req.query.date; if (!DATE_RE.test(day || '')) throw bad('Pick a valid date.');
  const { list, busy } = await busyFor(day);
  const bookings = await pool.query(
    `SELECT b.ref, b.name, b.phone, b.mode, b.status, b.pay_now, b.distance_km, i.service, i.start_min, i.end_min, a.name AS artist
     FROM bookings b JOIN booking_items i ON i.booking_id = b.id JOIN artists a ON a.id = i.artist_id
     WHERE b.day = $1 AND b.status IN ('paid', 'pending') ORDER BY i.start_min`, [day]);
  res.json({
    artists: list.map((a) => ({ id: a.id, name: a.name, hours: Array.from({ length: 17 }, (_, i) => {
      const h = i + 3; const blocks = busy[a.id].filter((b) => !(h * 60 >= b.end || h * 60 + 60 <= b.start));
      return { hour: h, label: R.hm(h * 60), state: blocks.some((b) => b.kind === 'booked') ? 'booked' : blocks.length ? 'off' : 'free' };
    }) })),
    bookings: bookings.rows.map((r) => ({ ...r, label: R.SERVICES[r.service].label, time: `${R.hm(r.start_min)}–${R.hm(r.end_min)}` })),
  });
}));

// Email list: everyone who ticked the marketing box on a paid booking. Latest choice per email wins.
app.get('/api/team/subscribers.csv', wrap(async (req, res) => {
  const t = String(req.query.token || '');
  if (!process.env.TEAM_PASSWORD || t.length !== 64 || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(teamToken()))) return res.sendStatus(401);
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (lower(email)) lower(email) AS email, name, phone, marketing_opt_in, marketing_opt_in_at, created_at
     FROM bookings WHERE status = 'paid' ORDER BY lower(email), created_at DESC`);
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(s)) s = "'" + s; // stop spreadsheet formulas
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const lines = [['email', 'name', 'whatsapp', 'opted_in_at'].join(',')];
  for (const r of rows.filter((x) => x.marketing_opt_in)) {
    lines.push([r.email, r.name, r.phone, r.marketing_opt_in_at && r.marketing_opt_in_at.toISOString()].map(cell).join(','));
  }
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="km-beauty-co-email-list.csv"');
  res.send(lines.join('\r\n') + '\r\n');
}));

app.get('/api/team/subscribers/count', team, wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM (SELECT DISTINCT ON (lower(email)) marketing_opt_in FROM bookings
     WHERE status = 'paid' ORDER BY lower(email), created_at DESC) x WHERE marketing_opt_in`);
  res.json({ count: rows[0].n });
}));

app.put('/api/team/off', team, wrap(async (req, res) => {
  const { date, artistId, hours } = req.body || {};
  if (!DATE_RE.test(date || '')) throw bad('Pick a valid date.');
  const hs = [...new Set((hours || []).map(Number).filter((h) => Number.isInteger(h) && h >= 3 && h <= 19))];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM artist_off WHERE artist_id = $1 AND day = $2', [artistId, date]);
    for (const h of hs) await client.query('INSERT INTO artist_off (artist_id, day, hour) VALUES ($1,$2,$3)', [artistId, date, h]);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
  res.json({ ok: true });
}));

const port = Number(process.env.PORT || 3000);
if (require.main === module) {
  // Clear out unpaid bookings that ran past their hold time.
  setInterval(() => {
    pool.query(`UPDATE bookings SET status = 'expired' WHERE status = 'pending' AND created_at < now() - make_interval(mins => $1)`, [HOLD_MINUTES])
      .catch((e) => console.error('Expiry job:', e.message));
  }, 60000);
  app.listen(port, () => console.log(`KM Beauty Co is running at http://localhost:${port}`));
}
module.exports = { app, markPaid };
