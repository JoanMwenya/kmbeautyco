// KM Beauty Co team page
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const K = (n) => 'K' + Number(n || 0).toLocaleString('en-US');
const wa = (p) => 'https://wa.me/' + String(p).replace(/\D/g, '').replace(/^0/, '260');
const dayLabel = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
let me = null; let scope = 'upcoming'; let dayData = null;

async function api(path, body, method) {
  const res = await fetch(path, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.endsWith('/login')) { showLogin(); throw new Error(out.error || 'Please log in.'); }
  if (!res.ok) throw new Error(out.error || 'Something went wrong.');
  return out;
}
function err(msg) { $('err').textContent = msg || ''; $('err').hidden = !msg; }
function showLogin() { me = null; $('login').hidden = false; $('app').hidden = true; $('logout').hidden = true; $('who').hidden = true; }

async function boot() {
  try { me = await api('/api/team/me'); } catch { return showLogin(); }
  $('login').hidden = true; $('app').hidden = false; $('logout').hidden = false;
  $('who').hidden = false; $('who').textContent = 'Hi, ' + me.name;
  $('myEmail').textContent = me.email;
  $('nNew').checked = me.notify_new; $('nDigest').checked = me.notify_digest; $('nSoon').checked = me.notify_soon;
  show('bookings');
}

function show(tab) {
  err('');
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
  if (tab === 'bookings') loadBookings();
  if (tab === 'availability') loadDay();
  if (tab === 'clients') { $('clientDetail').hidden = true; $('clientList').hidden = false; loadClients(); }
  if (tab === 'list') api('/api/team/subscribers/count').then((r) => { $('subCount').textContent = `${r.count} client${r.count === 1 ? '' : 's'} said yes to emails when booking.`; }).catch((e) => err(e.message));
}

function bookingCard(b, showDay) {
  const where = b.mode === 'house' ? `House call, ${b.distanceKm} km${b.mapUrl ? ` · <a href="${esc(b.mapUrl)}" target="_blank" rel="noopener">Map</a>` : ''}` : 'Studio';
  return `<div class="bk">
    <div class="top"><span><strong>${b.items[0].time.split('–')[0]}</strong>${showDay ? ' · ' + esc(dayLabel(b.day)) : ''} · <button type="button" class="linkbtn" data-client="${b.clientKey}">${esc(b.name)}</button></span>
    <span class="tag ${b.status === 'paid' ? '' : 'wait'}">${b.status === 'paid' ? 'Deposit paid' : 'Awaiting payment'}</span></div>
    <span class="muted" style="font-size:14px"><a href="${wa(b.phone)}" target="_blank" rel="noopener">${esc(b.phone)}</a> · ${where} · Ref ${esc(b.ref)}</span>
    <ul style="margin:0;padding-left:18px;line-height:1.6">${b.items.map((i) => `<li>${i.time} · ${esc(i.label)} · <strong>${esc(i.artist)}</strong></li>`).join('')}</ul>
    <span style="font-size:14px">Total ${K(b.total)} · Paid ${K(b.paid)} · <strong>Balance ${K(b.balance)}</strong></span>
  </div>`;
}

async function loadBookings() {
  $('bookings').innerHTML = '<p class="muted">Loading…</p>';
  try {
    const { bookings } = await api(`/api/team/bookings?scope=${scope}&mine=${$('mine').checked ? 1 : 0}`);
    if (!bookings.length) { $('bookings').innerHTML = `<p class="muted">No ${scope} bookings.</p>`; return; }
    let html = ''; let last = '';
    for (const b of bookings) {
      if (b.day !== last) { html += `<h2 class="dayh">${esc(dayLabel(b.day))}</h2>`; last = b.day; }
      html += bookingCard(b, false);
    }
    $('bookings').innerHTML = html;
  } catch (e) { $('bookings').innerHTML = ''; err(e.message); }
}

async function loadDay() {
  try { dayData = await api('/api/team/day?date=' + $('date').value); renderDay(); } catch (e) { err(e.message); }
}
function renderDay() {
  $('artists').innerHTML = '';
  for (const a of dayData.artists) {
    const mine = a.id === dayData.me;
    const sec = document.createElement('section'); sec.className = 'card'; sec.style.gap = '14px';
    const open = a.hours.filter((h) => h.state === 'free').length;
    sec.innerHTML = `<div class="row2" style="justify-content:space-between"><h2 class="h2" style="font-size:26px">${esc(a.name)}${mine ? ' (you)' : ''}</h2>
      ${mine ? '<div class="row2"><button type="button" class="pill" data-all="on">Available all day</button><button type="button" class="pill" data-all="off">Off all day</button></div>' : ''}</div>
      <p class="muted" style="font-size:14px">${open} of 17 hours open to clients.${mine ? '' : ' Only ' + esc(a.name) + ' can change these.'}</p>
      <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:8px"></div>`;
    const grid = sec.querySelector('.grid');
    const offHours = () => a.hours.filter((h) => h.state === 'off').map((h) => h.hour);
    for (const h of a.hours) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'slot ' + (h.state === 'free' ? '' : h.state);
      b.disabled = !mine || h.state === 'booked'; b.setAttribute('aria-pressed', h.state === 'free');
      b.innerHTML = `<b style="font-size:15px">${h.label}</b><small>${h.state === 'free' ? 'Available' : h.state === 'off' ? 'Off' : 'Booked'}</small>`;
      if (mine) b.onclick = () => saveOff(h.state === 'off' ? offHours().filter((x) => x !== h.hour) : offHours().concat([h.hour]));
      grid.appendChild(b);
    }
    if (mine) {
      sec.querySelector('[data-all="on"]').onclick = () => saveOff([]);
      sec.querySelector('[data-all="off"]').onclick = () => saveOff(a.hours.filter((h) => h.state !== 'booked').map((h) => h.hour));
    }
    $('artists').appendChild(sec);
  }
}
async function saveOff(hours) {
  try { await api('/api/team/off', { date: $('date').value, hours }, 'PUT'); await loadDay(); } catch (e) { err(e.message); }
}

let qTimer;
async function loadClients() {
  try {
    const { clients } = await api('/api/team/clients?q=' + encodeURIComponent($('q').value));
    $('clients').innerHTML = clients.length ? clients.map((c) => `<div class="bk">
      <div class="top"><button type="button" class="linkbtn" data-client="${c.key}">${esc(c.name)}</button><span class="muted" style="font-size:14px">${c.bookings} booking${c.bookings === 1 ? '' : 's'} · ${K(c.spent)}</span></div>
      <span class="muted" style="font-size:14px"><a href="${wa(c.phone)}" target="_blank" rel="noopener">${esc(c.phone)}</a> · ${esc(c.email)}</span>
      <span style="font-size:14px">${c.last_visit ? 'Last visit ' + esc(dayLabel(c.last_visit)) : 'No past visits yet'}${c.next_visit ? ' · <strong>Next: ' + esc(dayLabel(c.next_visit)) + '</strong>' : ''}</span></div>`).join('')
      : '<p class="muted">No clients found.</p>';
  } catch (e) { err(e.message); }
}

async function openClient(key) {
  show('clients'); $('clientList').hidden = true; const box = $('clientDetail'); box.hidden = false; box.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const c = await api('/api/team/clients/' + key);
    const latest = c.bookings[0];
    const spent = c.bookings.reduce((s, b) => s + b.total, 0);
    box.innerHTML = `<button type="button" class="pill" id="backClients" style="align-self:flex-start">← All clients</button>
      <section class="card" style="gap:10px"><h2 class="h2">${esc(latest ? latest.name : 'Client')}</h2>
      ${latest ? `<p class="muted"><a href="${wa(latest.phone)}" target="_blank" rel="noopener">${esc(latest.phone)}</a> · ${esc(latest.email)}</p>` : ''}
      <p>${c.bookings.length} paid booking${c.bookings.length === 1 ? '' : 's'} · ${K(spent)} in total</p>
      <label class="field">Private notes (skin type, allergies, preferred looks…)<textarea class="input" id="note">${esc(c.note.note)}</textarea></label>
      <div class="row2"><button type="button" class="btn" id="saveNote">Save notes</button><span class="muted" style="font-size:13px" id="noteMeta">${c.note.by ? 'Last edited by ' + esc(c.note.by) : ''}</span></div></section>
      <h2 class="dayh">Booking history</h2>${c.bookings.map((b) => bookingCard(b, true)).join('') || '<p class="muted">No bookings.</p>'}`;
    $('backClients').onclick = () => show('clients');
    $('saveNote').onclick = async () => {
      try { await api(`/api/team/clients/${key}/note`, { note: $('note').value }, 'PUT'); $('noteMeta').textContent = 'Saved.'; } catch (e) { err(e.message); }
    };
  } catch (e) { box.innerHTML = ''; err(e.message); }
}

// Events
document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => show(b.dataset.tab)));
document.querySelectorAll('[data-scope]').forEach((b) => b.addEventListener('click', () => {
  scope = b.dataset.scope; document.querySelectorAll('[data-scope]').forEach((x) => x.setAttribute('aria-pressed', x === b));
  document.querySelectorAll('[data-scope]').forEach((x) => { x.style.background = x === b ? '#5A3A57' : ''; x.style.color = x === b ? '#F3ECE5' : ''; });
  loadBookings();
}));
document.querySelector('[data-scope="upcoming"]').style.cssText += 'background:#5A3A57;color:#F3ECE5';
$('mine').addEventListener('change', loadBookings);
document.addEventListener('click', (e) => { const k = e.target.closest('[data-client]'); if (k) openClient(k.dataset.client); });
$('date').value = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lusaka' });
$('date').addEventListener('change', loadDay);
$('q').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(loadClients, 250); });
['nNew', 'nDigest', 'nSoon'].forEach((id) => $(id).addEventListener('change', async () => {
  try {
    await api('/api/team/settings', { notify_new: $('nNew').checked, notify_digest: $('nDigest').checked, notify_soon: $('nSoon').checked }, 'PUT');
    $('setOk').hidden = false; setTimeout(() => { $('setOk').hidden = true; }, 1500);
  } catch (e) { err(e.message); }
}));
$('pwBtn').onclick = async () => {
  $('pwOk').hidden = true;
  try { await api('/api/team/password', { current: $('pwCur').value, next: $('pwNew').value }); $('pwOk').hidden = false; $('pwCur').value = ''; $('pwNew').value = ''; }
  catch (e) { err(e.message); }
};
$('loginBtn').onclick = async () => {
  $('loginErr').hidden = true;
  try { await api('/api/team/login', { email: $('email').value, password: $('pw').value }); $('pw').value = ''; boot(); }
  catch (e) { $('loginErr').textContent = e.message; $('loginErr').hidden = false; }
};
$('pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('loginBtn').click(); });
$('logout').onclick = async () => { await api('/api/team/logout', {}).catch(() => {}); showLogin(); };
boot();
