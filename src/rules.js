// Business rules: prices, times, transport bands and the scheduling check.
const OPEN = 3 * 60;     // 03:00
const CLOSE = 20 * 60;   // 20:00

// [makeup price, booking fee studio, booking fee house call, minutes]
const SERVICES = {
  std:  { label: 'Bride (Standard)', price: 600, feeStudio: 100, feeHouse: 150, minutes: 105, policy: 'bridal' },
  lux:  { label: 'Bride (Luxury)',   price: 800, feeStudio: 100, feeHouse: 150, minutes: 105, policy: 'bridal' },
  maid: { label: 'Bridesmaid',       price: 350, feeStudio: 50,  feeHouse: 100, minutes: 60,  policy: 'bridesmaids' },
  ind:  { label: 'Individual',       price: 350, feeStudio: 50,  feeHouse: 100, minutes: 60,  policy: 'individual' },
};

const POLICY_FILES = {
  individual: 'KM Beauty Co Individual Makeup Policies.pdf',
  bridal: 'KM Beauty Co Bridal Makeup Policies.pdf',
  bridesmaids: 'KM Beauty Co Bridesmaids Makeup Policies.pdf',
  all: 'KM Beauty Co Booking Policies.pdf',
};

// Return trip transport fee by distance from the studio.
function transportFee(km) {
  if (km <= 5) return 150;
  if (km <= 10) return 300;
  if (km <= 15) return 450;
  return 550; // from K550 - final fee confirmed on WhatsApp
}

function hm(m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }

function cleanCounts(c = {}) {
  const out = {};
  for (const k of Object.keys(SERVICES)) {
    const n = Math.floor(Number(c[k]) || 0);
    out[k] = Math.max(0, Math.min(n, 30));
  }
  return out;
}

function people(counts) {
  const list = [];
  for (const k of ['std', 'lux', 'maid', 'ind']) for (let i = 0; i < counts[k]; i++) list.push({ service: k, minutes: SERVICES[k].minutes });
  return list;
}

// busy: { artistId: [{start, end}, ...] }. Each artist does one client at a time.
// Everyone starts from `start`, longest jobs first, each given to whichever artist is free soonest.
function plan(busy, artistIds, start, list) {
  const cur = {}; for (const a of artistIds) cur[a] = start;
  const sorted = {}; for (const a of artistIds) sorted[a] = (busy[a] || []).slice().sort((x, y) => x.start - y.start);
  const rows = []; let finish = start;
  for (const p of list.slice().sort((a, b) => b.minutes - a.minutes)) {
    let best = null;
    for (const a of artistIds) {
      let t = cur[a];
      for (const b of sorted[a]) if (t < b.end && t + p.minutes > b.start) t = b.end;
      if (best === null || t < best.t) best = { a, t };
    }
    if (best.t + p.minutes > CLOSE) return { ok: false };
    cur[best.a] = best.t + p.minutes; finish = Math.max(finish, cur[best.a]);
    rows.push({ service: p.service, artistId: best.a, start: best.t, end: best.t + p.minutes });
  }
  rows.sort((x, y) => x.start - y.start);
  // The group must be able to start at the chosen time, not hours later.
  if (rows[0].start !== start) return { ok: false };
  return { ok: true, finish, rows };
}

function suggestStart(busy, artistIds, wanted, list) {
  let best = null; let gap = Infinity;
  for (let t = OPEN; t <= CLOSE - 60; t += 30) {
    if (plan(busy, artistIds, t, list).ok && Math.abs(t - wanted) < gap) { gap = Math.abs(t - wanted); best = t; }
  }
  return best;
}

function money(counts, mode) {
  let makeup = 0; let deposit = 0; const lines = [];
  for (const k of Object.keys(SERVICES)) {
    if (!counts[k]) continue;
    const s = SERVICES[k];
    makeup += s.price * counts[k];
    deposit += (mode === 'house' ? s.feeHouse : s.feeStudio) * counts[k];
    lines.push({ service: k, label: s.label, count: counts[k], amount: s.price * counts[k] });
  }
  return { makeup, deposit, lines };
}

function haversineKm(a, b) {
  const R = 6371; const r = (d) => (d * Math.PI) / 180;
  const dLat = r(b.lat - a.lat); const dLng = r(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

module.exports = { OPEN, CLOSE, SERVICES, POLICY_FILES, transportFee, hm, cleanCounts, people, plan, suggestStart, money, haversineKm };
