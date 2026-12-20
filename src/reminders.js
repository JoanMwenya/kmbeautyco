// Artist and client notifications.
//  - New booking: email to each artist on the booking, as soon as it's paid.
//  - Evening digest: at REMINDER_HOUR (default 18:00) each artist gets tomorrow's schedule.
//  - Two hours before: each artist gets a reminder before their next client.
//  - Client reminder: at REMINDER_HOUR the day before, clients get a reminder by email (and WhatsApp once set up).
// All times are Lusaka time (UTC+2, no daylight saving).
const { pool } = require('./db');
const R = require('./rules');
const notify = require('./notify');

const SOON_MINUTES = 120;

function lusakaNow() {
  const d = new Date(Date.now() + 2 * 3600000);
  return { day: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
function addDays(day, n) {
  const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
const dayLabel = (day) => new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const siteUrl = () => (process.env.PUBLIC_URL || 'http://localhost:' + (process.env.PORT || 3000)).replace(/\/$/, '');

function where(b) {
  if (b.mode !== 'house') return 'Studio (House 14, Malindi Street)';
  const map = b.lat != null ? ` - map: https://www.google.com/maps?q=${b.lat},${b.lng}` : '';
  return `House call, about ${b.distance_km} km away${map}`;
}

// Record a notification; returns false if it was already sent.
async function claim(kind, ref, recipient) {
  const r = await pool.query('INSERT INTO notifications_sent (kind, ref, recipient) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [kind, ref, recipient]);
  return r.rowCount === 1;
}

async function itemsFor(bookingId) {
  const { rows } = await pool.query(
    `SELECT i.service, i.start_min, i.end_min, a.id AS artist_id, a.name AS artist, a.email, a.notify_new
     FROM booking_items i JOIN artists a ON a.id = i.artist_id WHERE i.booking_id = $1 ORDER BY i.start_min`, [bookingId]);
  return rows;
}

async function notifyNewBooking(b) {
  const items = await itemsFor(b.id);
  const byArtist = new Map();
  for (const it of items) { if (!byArtist.has(it.artist_id)) byArtist.set(it.artist_id, []); byArtist.get(it.artist_id).push(it); }
  for (const list of byArtist.values()) {
    const a = list[0];
    if (!a.email || !a.notify_new || !(await claim('artist_new', b.ref, a.email))) continue;
    const lines = list.map((it) => `  ${R.hm(it.start_min)}-${R.hm(it.end_min)}  ${R.SERVICES[it.service].label}`).join('\n');
    const text = [
      `Hi ${a.artist},`, '',
      `New booking ${b.ref} on ${dayLabel(b.day)}:`, '',
      `Client: ${b.name}, ${b.phone}, ${b.email}`,
      `Where: ${where(b)}`, '',
      'Your appointments:', lines, '',
      `Paid online: K${b.pay_now}${b.transport_fee ? ` (includes K${b.transport_fee} transport)` : ""}. Balance to collect on the day: K${b.makeup_total - b.deposit_total}.`, '',
      `Team page: ${siteUrl()}/team`,
    ].join('\n');
    await notify.sendEmail(a.email, `New booking: ${b.name}, ${dayLabel(b.day)} ${R.hm(list[0].start_min)}`, text);
  }
}

async function eveningDigests(tomorrow) {
  const { rows: artists } = await pool.query('SELECT id, name, email FROM artists WHERE email IS NOT NULL AND notify_digest');
  for (const a of artists) {
    const { rows } = await pool.query(
      `SELECT b.ref, b.name, b.phone, b.mode, b.lat, b.lng, b.distance_km, b.makeup_total, b.deposit_total, i.service, i.start_min, i.end_min
       FROM booking_items i JOIN bookings b ON b.id = i.booking_id
       WHERE i.artist_id = $1 AND i.day = $2 AND b.status = 'paid' ORDER BY i.start_min`, [a.id, tomorrow]);
    if (!rows.length || !(await claim('artist_digest', `${a.id}:${tomorrow}`, a.email))) continue;
    const lines = rows.map((r) => `  ${R.hm(r.start_min)}-${R.hm(r.end_min)}  ${R.SERVICES[r.service].label} - ${r.name} (${r.phone})\n      ${where(r)}`).join('\n');
    const text = [`Hi ${a.name},`, '', `Your schedule for tomorrow, ${dayLabel(tomorrow)} (${rows.length} appointment${rows.length === 1 ? '' : 's'}):`, '', lines, '',
      `Team page: ${siteUrl()}/team`].join('\n');
    await notify.sendEmail(a.email, `Tomorrow: ${rows.length} appointment${rows.length === 1 ? '' : 's'} (${dayLabel(tomorrow)})`, text);
  }
}

async function soonReminders(today, nowMin) {
  const { rows } = await pool.query(
    `SELECT b.ref, b.name, b.phone, b.mode, b.lat, b.lng, b.distance_km, i.service, i.start_min, i.end_min, a.id AS artist_id, a.name AS artist, a.email
     FROM booking_items i JOIN bookings b ON b.id = i.booking_id JOIN artists a ON a.id = i.artist_id
     WHERE i.day = $1 AND b.status = 'paid' AND a.email IS NOT NULL AND a.notify_soon
       AND i.start_min > $2 AND i.start_min <= $2 + $3 ORDER BY i.start_min`, [today, nowMin, SOON_MINUTES]);
  const seen = new Set();
  for (const r of rows) {
    const key = `${r.ref}:${r.artist_id}`;
    if (seen.has(key)) continue; // one reminder per artist per booking, for their first person
    seen.add(key);
    if (!(await claim('artist_soon', key, r.email))) continue;
    const text = [`Hi ${r.artist},`, '', `Reminder: ${R.SERVICES[r.service].label} for ${r.name} at ${R.hm(r.start_min)} today.`,
      `Phone: ${r.phone}`, `Where: ${where(r)}`, '', `Team page: ${siteUrl()}/team`].join('\n');
    await notify.sendEmail(r.email, `At ${R.hm(r.start_min)}: ${r.name}`, text);
  }
}

async function clientReminders(tomorrow) {
  const { rows } = await pool.query(
    `SELECT b.*, (SELECT min(start_min) FROM booking_items WHERE booking_id = b.id) AS first_min
     FROM bookings b WHERE b.day = $1 AND b.status = 'paid'`, [tomorrow]);
  for (const b of rows) {
    if (!(await claim('client_daybefore', b.ref, b.email))) continue;
    const first = b.name.trim().split(/\s+/)[0];
    const place = b.mode === 'house' ? 'We will come to you (house call).' : 'At our studio: House 14, Malindi Street, opposite Selena Trust School.';
    const text = [`Hi ${first},`, '', `This is a reminder of your KM Beauty Co appointment tomorrow, ${dayLabel(tomorrow)}, at ${R.hm(b.first_min)}.`, place, '',
      `Balance to pay on the day: K${b.makeup_total - b.deposit_total}. Booking ref: ${b.ref}.`, '',
      b.mode === 'house' ? 'Please be ready with a clean, moisturised face.' : 'Please come with a clean, moisturised face. If you arrive 30 minutes late, the slot is forfeited.',
      'Need to change anything? WhatsApp us on 076 948 1325.'].join('\n');
    await notify.sendEmail(b.email, `Reminder: your appointment tomorrow at ${R.hm(b.first_min)}`, text);
    await notify.sendWhatsapp(b.phone, process.env.WHATSAPP_TEMPLATE_REMINDER || 'booking_reminder',
      [first, `${dayLabel(tomorrow)}, ${R.hm(b.first_min)}`, b.mode === 'house' ? 'House call' : 'Studio, House 14, Malindi Street', `K${b.makeup_total - b.deposit_total}`, b.ref], text);
  }
}

async function runReminders() {
  const { day, min } = lusakaNow();
  const hour = Number(process.env.REMINDER_HOUR || 18);
  await soonReminders(day, min);
  if (min >= hour * 60) {
    const tomorrow = addDays(day, 1);
    await eveningDigests(tomorrow);
    await clientReminders(tomorrow);
  }
}

module.exports = { notifyNewBooking, runReminders, lusakaNow };
