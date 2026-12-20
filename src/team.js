// Team area: artist logins, availability, bookings, client history, notification settings, email list.
const express = require('express');
const { pool } = require('./db');
const R = require('./rules');
const auth = require('./auth');

module.exports = function teamRoutes({ busyFor, wrap, bad }) {
  const r = express.Router();
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const phoneKey = (p) => String(p || '').replace(/\D/g, '').slice(-9);

  // ---- Login ----
  r.post('/login', wrap(async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const key = `${req.ip}|${email}`;
    if (auth.tooManyAttempts(key)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
    const { rows } = await pool.query('SELECT id, name, password_hash FROM artists WHERE lower(email) = $1', [email]);
    if (!rows.length || !auth.checkPassword(req.body.password || '', rows[0].password_hash)) {
      auth.recordFail(key);
      return res.status(401).json({ error: 'Wrong email or password.' });
    }
    auth.clearFails(key);
    await auth.startSession(req, res, rows[0].id);
    res.json({ ok: true, name: rows[0].name });
  }));

  r.post('/logout', wrap(async (req, res) => { await auth.endSession(req, res); res.json({ ok: true }); }));

  // Everything below needs a logged-in artist.
  r.use(auth.requireArtist);

  r.get('/me', (req, res) => res.json(req.artist));

  r.put('/settings', wrap(async (req, res) => {
    const b = req.body || {};
    await pool.query('UPDATE artists SET notify_new = $2, notify_digest = $3, notify_soon = $4 WHERE id = $1',
      [req.artist.id, b.notify_new !== false, b.notify_digest !== false, b.notify_soon !== false]);
    res.json({ ok: true });
  }));

  r.post('/password', wrap(async (req, res) => {
    const { current, next } = req.body || {};
    const { rows } = await pool.query('SELECT password_hash FROM artists WHERE id = $1', [req.artist.id]);
    if (!auth.checkPassword(current || '', rows[0].password_hash)) throw bad('Your current password is wrong.');
    if (!next || String(next).length < 8) throw bad('New password must be at least 8 characters.');
    await pool.query('UPDATE artists SET password_hash = $2 WHERE id = $1', [req.artist.id, auth.hashPassword(String(next))]);
    res.json({ ok: true });
  }));

  // ---- Availability ----
  r.get('/day', wrap(async (req, res) => {
    const day = req.query.date; if (!DATE_RE.test(day || '')) throw bad('Pick a valid date.');
    const { list, busy } = await busyFor(day);
    res.json({
      me: req.artist.id,
      artists: list.map((a) => ({ id: a.id, name: a.name, hours: Array.from({ length: 17 }, (_, i) => {
        const h = i + 3; const blocks = busy[a.id].filter((x) => !(h * 60 >= x.end || h * 60 + 60 <= x.start));
        return { hour: h, label: R.hm(h * 60), state: blocks.some((x) => x.kind === 'booked') ? 'booked' : blocks.length ? 'off' : 'free' };
      }) })),
    });
  }));

  // Each artist can only change their own hours.
  r.put('/off', wrap(async (req, res) => {
    const { date, hours } = req.body || {};
    if (!DATE_RE.test(date || '')) throw bad('Pick a valid date.');
    const hs = [...new Set((hours || []).map(Number).filter((h) => Number.isInteger(h) && h >= 3 && h <= 19))];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM artist_off WHERE artist_id = $1 AND day = $2', [req.artist.id, date]);
      for (const h of hs) await client.query('INSERT INTO artist_off (artist_id, day, hour) VALUES ($1,$2,$3)', [req.artist.id, date, h]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    res.json({ ok: true });
  }));

  // ---- Bookings ----
  async function bookingRows(where, params) {
    const { rows } = await pool.query(
      `SELECT b.id, b.ref, b.name, b.phone, b.email, b.day, b.mode, b.distance_km, b.lat, b.lng, b.status, b.pay_now, b.makeup_total, b.deposit_total, b.created_at,
              json_agg(json_build_object('service', i.service, 'start', i.start_min, 'end', i.end_min, 'artist', a.name, 'artistId', a.id) ORDER BY i.start_min) AS items
       FROM bookings b JOIN booking_items i ON i.booking_id = b.id JOIN artists a ON a.id = i.artist_id
       WHERE ${where} GROUP BY b.id ORDER BY b.day, min(i.start_min)`, params);
    return rows.map((b) => ({
      ref: b.ref, name: b.name, phone: b.phone, email: b.email, day: b.day, mode: b.mode, distanceKm: b.distance_km,
      mapUrl: b.lat != null ? `https://www.google.com/maps?q=${b.lat},${b.lng}` : null,
      status: b.status, paid: b.pay_now, balance: b.makeup_total - b.deposit_total, total: b.makeup_total, clientKey: phoneKey(b.phone),
      items: b.items.map((i) => ({ ...i, label: R.SERVICES[i.service].label, time: `${R.hm(i.start)}–${R.hm(i.end)}` })),
    }));
  }

  r.get('/bookings', wrap(async (req, res) => {
    const today = new Date(Date.now() + 2 * 3600000).toISOString().slice(0, 10);
    const past = req.query.scope === 'past';
    const mine = req.query.mine === '1';
    const params = [today];
    let where = `b.status ${past ? "= 'paid'" : "IN ('paid','pending')"} AND b.day ${past ? '<' : '>='} $1`;
    if (mine) { params.push(req.artist.id); where += ` AND b.id IN (SELECT booking_id FROM booking_items WHERE artist_id = $${params.length})`; }
    if (!past) where += ` AND (b.status = 'paid' OR b.created_at > now() - interval '15 minutes')`;
    let list = await bookingRows(where, params);
    if (past) list = list.reverse().slice(0, 200);
    res.json({ bookings: list });
  }));

  // ---- Clients ----
  r.get('/clients', wrap(async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const { rows } = await pool.query(
      `SELECT right(regexp_replace(phone, '\\D', '', 'g'), 9) AS key,
              (array_agg(name ORDER BY created_at DESC))[1] AS name, (array_agg(phone ORDER BY created_at DESC))[1] AS phone,
              (array_agg(email ORDER BY created_at DESC))[1] AS email, count(*)::int AS bookings, sum(makeup_total)::int AS spent,
              max(day) FILTER (WHERE day < (now() + interval '2 hours')::date) AS last_visit,
              min(day) FILTER (WHERE day >= (now() + interval '2 hours')::date) AS next_visit
       FROM bookings WHERE status = 'paid' GROUP BY 1 ORDER BY max(created_at) DESC`);
    const list = rows.filter((c) => !q || c.name.toLowerCase().includes(q) || c.phone.includes(q) || c.email.toLowerCase().includes(q));
    res.json({ clients: list.slice(0, 300) });
  }));

  r.get('/clients/:key', wrap(async (req, res) => {
    const key = String(req.params.key).replace(/\D/g, '').slice(-9);
    if (key.length !== 9) throw bad('Unknown client.');
    const bookings = await bookingRows(`b.status = 'paid' AND right(regexp_replace(b.phone, '\\D', '', 'g'), 9) = $1`, [key]);
    const note = await pool.query('SELECT n.note, n.updated_at, a.name AS by FROM client_notes n LEFT JOIN artists a ON a.id = n.updated_by WHERE phone_key = $1', [key]);
    res.json({ key, bookings: bookings.reverse(), note: note.rows[0] || { note: '' } });
  }));

  r.put('/clients/:key/note', wrap(async (req, res) => {
    const key = String(req.params.key).replace(/\D/g, '').slice(-9);
    if (key.length !== 9) throw bad('Unknown client.');
    const note = String(req.body.note || '').slice(0, 2000);
    await pool.query(`INSERT INTO client_notes (phone_key, note, updated_by) VALUES ($1,$2,$3)
      ON CONFLICT (phone_key) DO UPDATE SET note = $2, updated_by = $3, updated_at = now()`, [key, note, req.artist.id]);
    res.json({ ok: true });
  }));

  // ---- Email list ----
  const optedIn = `SELECT * FROM (SELECT DISTINCT ON (lower(email)) lower(email) AS email, name, phone, marketing_opt_in, marketing_opt_in_at
     FROM bookings WHERE status = 'paid' ORDER BY lower(email), created_at DESC) x WHERE marketing_opt_in`;

  r.get('/subscribers/count', wrap(async (req, res) => {
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM (${optedIn}) y`);
    res.json({ count: rows[0].n });
  }));

  r.get('/subscribers.csv', wrap(async (req, res) => {
    const { rows } = await pool.query(optedIn);
    const cell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    const lines = [['email', 'name', 'whatsapp', 'opted_in_at'].join(',')];
    for (const x of rows) lines.push([x.email, x.name, x.phone, x.marketing_opt_in_at && x.marketing_opt_in_at.toISOString()].map(cell).join(','));
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="km-beauty-co-email-list.csv"');
    res.send(lines.join('\r\n') + '\r\n');
  }));

  return r;
};
