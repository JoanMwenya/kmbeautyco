// KM Beauty Co booking flow
const $ = (id) => document.getElementById(id);
const S = { step: 1, time: null, mode: null, lat: null, lng: null, counts: { std: 0, lux: 0, maid: 0, ind: 0 }, quote: null, ref: null, prov: 'MTN MoMo', cfg: null };
const NAMES = ['Your details', 'Date & time', 'Location', 'Services', 'Summary', 'Payment'];
const PHONE_RE = /^(\+?260|0)?[79]\d{8}$/;
const K = (n) => 'K' + Number(n).toLocaleString('en-US');
const hm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, body, method) {
  const res = await fetch(path, body ? { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}
function showErr(msg) { $('err').textContent = msg || ''; $('err').hidden = !msg; }
function dateLabel() { const d = new Date($('date').value + 'T00:00:00'); return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }); }

function go(step) {
  S.step = step; showErr('');
  document.querySelectorAll('[data-step]').forEach((el) => { el.hidden = Number(el.dataset.step) !== step; });
  document.querySelectorAll('.bar li').forEach((li, i) => li.classList.toggle('on', i < step));
  $('stepLabel').textContent = step > 6 ? 'Done' : `Step ${step} of 6 · ${NAMES[step - 1]}`;
  $('back').hidden = step === 1 || step > 6; $('nav').hidden = step > 6;
  $('next').textContent = { 2: 'Confirm time', 4: 'Check & continue', 5: 'Continue to payment', 6: 'Pay ' + K(S.quote ? S.quote.payNow : 0) }[step] || 'Continue';
  if (step === 2) loadSlots();
  if (step === 3 && S.mode === 'house') initMap();
  if (step === 4) { renderServices(); refreshQuote(); }
  if (step === 5) renderSummary();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---- Step 2: availability ----
async function loadSlots() {
  const box = $('slots'); box.innerHTML = '<p class="muted">Checking availability…</p>';
  try {
    const { slots } = await api('/api/availability?date=' + $('date').value);
    box.innerHTML = '';
    for (const s of slots) {
      const t = s.hour * 60; const b = document.createElement('button');
      b.type = 'button'; b.className = 'slot' + (S.time === t ? ' on' : '') + (s.free.length ? '' : ' full');
      b.disabled = !s.free.length; b.setAttribute('aria-pressed', S.time === t);
      b.innerHTML = `<b>${s.label}</b><small>${s.free.length === 2 ? 'Both artists free' : s.free.length === 1 ? '1 artist free' : 'Full'}</small>`;
      b.onclick = () => { S.time = t; $('timeMsg').textContent = `${s.label} is available. You'll check your full group in step 4.`; $('timeMsg').hidden = false; loadSlots(); };
      box.appendChild(b);
    }
  } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}

// ---- Step 3: location ----
let map; let marker;
function setPin(lat, lng) {
  S.lat = lat; S.lng = lng;
  if (map) { if (!marker) marker = new google.maps.Marker({ map }); marker.setPosition({ lat, lng }); }
  $('distBox').hidden = false; $('distBox').textContent = 'Working out the distance…';
  api('/api/quote', { date: $('date').value, start: S.time, mode: 'house', lat, lng, counts: {} }).then((q) => {
    $('distBox').innerHTML = `About <strong>${q.distanceKm} km</strong> from the studio${q.distanceMethod === 'road' ? ' by road' : ''}. Transport there and back: <strong>${q.farNote ? 'from K550' : K(q.transportFee)}</strong>`
      + (q.farNote ? '<br>Over 15 km: we’ll confirm the final transport fee with you on WhatsApp.' : '');
  }).catch((e) => { $('distBox').textContent = e.message; });
}
function initMap() {
  if (map || !S.cfg.mapsKey) { if (!S.cfg.mapsKey) $('mapHint').textContent = 'Share your location so we can work out the transport fee'; return; }
  window.initMapCb = () => {
    $('map').hidden = false;
    map = new google.maps.Map($('map'), { center: S.cfg.studio, zoom: 12, streetViewControl: false, mapTypeControl: false });
    new google.maps.Marker({ map, position: S.cfg.studio, title: 'KM Beauty Co studio', label: 'KM' });
    map.addListener('click', (e) => setPin(e.latLng.lat(), e.latLng.lng()));
    if (S.lat !== null) setPin(S.lat, S.lng);
  };
  const s = document.createElement('script');
  s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(S.cfg.mapsKey)}&callback=initMapCb&loading=async`;
  s.async = true; document.head.appendChild(s);
}
document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
  S.mode = b.dataset.mode;
  document.querySelectorAll('[data-mode]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
  $('houseBox').hidden = S.mode !== 'house'; showErr('');
  if (S.mode === 'house') initMap();
}));
$('locBtn').addEventListener('click', () => {
  if (!navigator.geolocation) return showErr('Your browser can’t share your location. Please tap the map instead.');
  $('locBtn').textContent = 'Finding you…';
  navigator.geolocation.getCurrentPosition((p) => {
    $('locBtn').textContent = 'Use my current location';
    setPin(p.coords.latitude, p.coords.longitude); if (map) map.panTo({ lat: p.coords.latitude, lng: p.coords.longitude });
  }, () => { $('locBtn').textContent = 'Use my current location'; showErr('We couldn’t get your location. Please allow location access or tap the map.'); });
});

// ---- Step 4: services ----
const SVC = [['std', 'Bride – Standard', '1 hr 45 min'], ['lux', 'Bride – Luxury', '1 hr 45 min'], ['maid', 'Bridesmaid', '1 hr'], ['ind', 'Individual', '1 hr']];
function renderServices() {
  const house = S.mode === 'house';
  $('svcIntro').textContent = `Add everyone for ${dateLabel()}, starting ${hm(S.time)}. Booking fees shown are for a ${house ? 'house call' : 'studio booking'}.`;
  $('svcList').innerHTML = '';
  for (const [k, label, time] of SVC) {
    const s = S.cfg.services[k]; const row = document.createElement('div'); row.className = 'svc';
    row.innerHTML = `<div><b>${label} · ${K(s.price)}</b><small>${time} · ${K(house ? s.feeHouse : s.feeStudio)} booking fee</small></div>
      <div class="count"><button type="button" class="round" aria-label="Remove one ${label}" ${S.counts[k] ? '' : 'disabled'}>−</button><span aria-live="polite">${S.counts[k]}</span><button type="button" class="round plus" aria-label="Add one ${label}">+</button></div>`;
    const [dec, inc] = row.querySelectorAll('button');
    dec.onclick = () => { S.counts[k] = Math.max(0, S.counts[k] - 1); renderServices(); refreshQuote(); };
    inc.onclick = () => { S.counts[k] += 1; renderServices(); refreshQuote(); };
    $('svcList').appendChild(row);
  }
}
let qTimer;
function refreshQuote() {
  clearTimeout(qTimer);
  qTimer = setTimeout(async () => {
    try {
      const q = await api('/api/quote', { date: $('date').value, start: S.time, mode: S.mode, lat: S.lat, lng: S.lng, counts: S.counts });
      S.quote = q; const box = $('fitBox'); $('suggestBtn').hidden = true;
      if (q.reason === 'empty') { box.hidden = true; return; }
      box.hidden = false;
      if (q.ok) {
        box.className = 'good';
        box.innerHTML = `<p><strong>Good news, it fits.</strong> ${q.people} ${q.people === 1 ? 'person' : 'people'}, starting ${hm(q.start)} and finishing around ${q.finishLabel}:</p>`
          + `<ul style="margin:8px 0 0;padding-left:18px;line-height:1.7">${q.schedule.map((r) => `<li>${esc(r.label)}: ${esc(r.artist)}, ${r.time}</li>`).join('')}</ul>`;
      } else {
        box.className = 'bad';
        box.innerHTML = `<strong>This won't fit at ${hm(q.start)}.</strong> ` + (q.suggestion !== null
          ? `There isn't enough free time before we close at 20:00. The closest start time that fits everyone is ${q.suggestionLabel}.`
          : `There isn't enough free time on this day for ${q.people} people. Try another date or fewer people.`);
        if (q.suggestion !== null) { $('suggestBtn').hidden = false; $('suggestBtn').textContent = `Start at ${q.suggestionLabel} instead`; $('suggestBtn').onclick = () => { S.time = q.suggestion; renderServices(); refreshQuote(); }; }
      }
    } catch (e) { showErr(e.message); }
  }, 250);
}

// ---- Step 5: summary ----
function renderSummary() {
  const q = S.quote; const where = S.mode === 'house' ? `House call, about ${q.distanceKm} km from the studio` : 'Studio, House 14, Malindi Street';
  const info = [['Name', $('name').value], ['WhatsApp', $('phone').value], ['Email', $('email').value], ['When', `${dateLabel()}, ${hm(q.start)} – about ${q.finishLabel}`], ['Where', where]];
  $('sumInfo').innerHTML = info.map(([a, b]) => `<p><span class="muted" style="font-size:14px">${a}</span><br>${esc(b)}</p>`).join('');
  $('sumLines').innerHTML = q.lines.map((l) => `<div class="row"><span>${esc(l.label)} × ${l.count}</span><span>${K(l.amount)}</span></div>`).join('')
    + `<div class="row" style="border-top:1px solid #E6D0C4;padding-top:10px"><span>Makeup total</span><strong>${K(q.makeupTotal)}</strong></div>`;
  $('sumPay').innerHTML = `<div class="row"><span>Booking fees (deposit)</span><span>${K(q.depositTotal)}</span></div>`
    + `<div class="row"><span>${S.mode === 'house' ? `Transport (${q.distanceKm} km, there and back)` : 'Transport (studio)'}</span><span>${K(q.transportFee)}</span></div>`
    + `<div class="row total"><span>Pay now</span><span>${K(q.payNow)}</span></div>`
    + `<div class="row" style="color:#3A2438"><span>Balance on the day</span><span>${K(q.balance)}</span></div>`
    + (q.farNote ? '<p style="font-size:14px">Transport over 15 km is charged at K550 now; we’ll confirm any difference on WhatsApp.</p>' : '');
}

// ---- Step 6: pay ----
document.querySelectorAll('[data-prov]').forEach((b) => b.addEventListener('click', () => {
  S.prov = b.dataset.prov;
  document.querySelectorAll('[data-prov]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
}));
async function pay() {
  if (!PHONE_RE.test($('payNum').value.replace(/[\s-]/g, ''))) return showErr('Enter the mobile money number to charge.');
  $('next').disabled = true; $('back').hidden = true; $('paying').hidden = false;
  try {
    await api(`/api/bookings/${S.ref}/pay`, { provider: S.prov, payPhone: $('payNum').value });
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const st = await api(`/api/bookings/${S.ref}`);
      if (st.status === 'paid') {
        $('doneTitle').textContent = `You're booked, ${$('name').value.trim().split(/\s+/)[0]}!`;
        $('doneText').innerHTML = `${esc(dateLabel())} at ${hm(S.quote.start)}<br>Paid ${K(S.quote.payNow)} · Balance on the day ${K(S.quote.balance)} · Ref <strong>${esc(S.ref)}</strong>`;
        return go(7);
      }
      if (st.status !== 'pending') throw new Error('This booking expired before payment. Please start again.');
    }
    throw new Error('We didn’t get the payment approval. Please try again.');
  } catch (e) { showErr(e.message); $('back').hidden = false; } finally { $('next').disabled = false; $('paying').hidden = true; }
}

// ---- Next / Back ----
$('next').addEventListener('click', async () => {
  showErr('');
  try {
    if (S.step === 1) {
      if ($('name').value.trim().length < 2) return showErr('Please enter your full name.');
      if (!PHONE_RE.test($('phone').value.replace(/[\s-]/g, ''))) return showErr('Enter a Zambian WhatsApp number, e.g. 097 123 4567.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test($('email').value.trim())) return showErr('Enter a valid email address.');
    }
    if (S.step === 2 && S.time === null) return showErr('Pick a start time.');
    if (S.step === 3) {
      if (!S.mode) return showErr('Choose studio or house call.');
      if (S.mode === 'house' && S.lat === null) return showErr('Set your location on the map or use your current location.');
    }
    if (S.step === 4) {
      const q = await api('/api/quote', { date: $('date').value, start: S.time, mode: S.mode, lat: S.lat, lng: S.lng, counts: S.counts });
      S.quote = q;
      if (q.reason === 'empty') return showErr('Add at least one person.');
      if (!q.ok) return showErr('Change the start time or number of people first.');
    }
    if (S.step === 5) {
      if (!$('agree').checked) return showErr('Please tick the box to agree to the booking policies.');
      $('next').disabled = true;
      const r = await api('/api/bookings', { name: $('name').value, phone: $('phone').value, email: $('email').value, date: $('date').value,
        start: S.time, mode: S.mode, lat: S.lat, lng: S.lng, counts: S.counts, agreed: true, marketing: $('marketing').checked });
      S.ref = r.ref; $('payAmount').textContent = K(r.payNow);
      $('holdNote').textContent = `Your time is held for ${r.holdMinutes} minutes while you pay.`;
      if (!$('payNum').value) $('payNum').value = $('phone').value;
    }
    if (S.step === 6) return await pay();
    go(S.step + 1);
  } catch (e) { showErr(e.message); } finally { $('next').disabled = false; }
});
$('back').addEventListener('click', () => go(S.step - 1));
$('date').addEventListener('change', () => { S.time = null; $('timeMsg').hidden = true; loadSlots(); });

(async () => {
  S.cfg = await api('/api/config');
  const t = new Date(); const iso = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Africa/Lusaka' });
  $('date').min = iso(t); const d = new Date(t); d.setDate(d.getDate() + 1); $('date').value = iso(d);
  go(1);
})().catch(() => showErr('Could not load the booking page. Please refresh.'));
