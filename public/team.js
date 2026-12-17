// Team page: Kaunda and Mambwe set the hours they can't work.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let token = sessionStorage.getItem('kmTeam') || '';
let data = null;

async function api(path, body, method) {
  const res = await fetch(path, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', 'x-team-token': token }, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/team/login') { logout(); throw new Error('Please log in again.'); }
  if (!res.ok) throw new Error(out.error || 'Something went wrong.');
  return out;
}
function logout() { token = ''; sessionStorage.removeItem('kmTeam'); $('panel').hidden = true; $('login').hidden = false; $('logout').hidden = true; }
function showPanel() { $('login').hidden = true; $('panel').hidden = false; $('logout').hidden = false; load(); }

async function load() {
  $('err').hidden = true;
  $('subDownload').href = '/api/team/subscribers.csv?token=' + encodeURIComponent(token);
  api('/api/team/subscribers/count').then((r) => { $('subCount').textContent = `${r.count} client${r.count === 1 ? '' : 's'} said yes to emails when booking.`; }).catch(() => {});
  try { data = await api('/api/team/day?date=' + $('date').value); render(); }
  catch (e) { $('err').textContent = e.message; $('err').hidden = false; }
}

function render() {
  $('artists').innerHTML = '';
  for (const a of data.artists) {
    const sec = document.createElement('section'); sec.className = 'card'; sec.style.gap = '14px';
    const open = a.hours.filter((h) => h.state === 'free').length;
    sec.innerHTML = `<div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between"><h2 class="h2" style="font-size:26px">${esc(a.name)}</h2>
      <div style="display:flex;gap:8px"><button type="button" class="pill" data-all="on">Available all day</button><button type="button" class="pill" data-all="off">Off all day</button></div></div>
      <p class="muted" style="font-size:14px">${open} of 17 hours open to clients.</p><div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:8px"></div>`;
    const grid = sec.querySelector('.grid');
    const offHours = () => a.hours.filter((h) => h.state === 'off').map((h) => h.hour);
    for (const h of a.hours) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'slot ' + (h.state === 'free' ? '' : h.state);
      b.disabled = h.state === 'booked'; b.setAttribute('aria-pressed', h.state === 'free');
      b.innerHTML = `<b style="font-size:15px">${h.label}</b><small>${h.state === 'free' ? 'Available' : h.state === 'off' ? 'Off' : 'Booked'}</small>`;
      b.onclick = () => save(a.id, h.state === 'off' ? offHours().filter((x) => x !== h.hour) : offHours().concat([h.hour]));
      grid.appendChild(b);
    }
    sec.querySelector('[data-all="on"]').onclick = () => save(a.id, []);
    sec.querySelector('[data-all="off"]').onclick = () => save(a.id, a.hours.filter((h) => h.state !== 'booked').map((h) => h.hour));
    $('artists').appendChild(sec);
  }
  $('bookings').innerHTML = data.bookings.length
    ? data.bookings.map((b) => `<div class="row" style="flex-wrap:wrap;border-bottom:1px solid #E6D0C4;padding:10px 0;font-size:15px">
        <span><strong>${b.time}</strong> · ${esc(b.label)} · ${esc(b.artist)}</span>
        <span>${esc(b.name)} · <a href="https://wa.me/${esc(b.phone.replace(/^0/, '260').replace(/^\+/, ''))}">${esc(b.phone)}</a> · ${b.mode === 'house' ? `House call ${b.distance_km} km` : 'Studio'} · ${b.status === 'paid' ? 'Paid' : 'Awaiting payment'} · ${esc(b.ref)}</span></div>`).join('')
    : '<p class="muted">No bookings yet.</p>';
}

async function save(artistId, hours) {
  try { await api('/api/team/off', { date: $('date').value, artistId, hours }, 'PUT'); await load(); }
  catch (e) { $('err').textContent = e.message; $('err').hidden = false; }
}

$('loginBtn').onclick = async () => {
  $('loginErr').hidden = true;
  try { const r = await api('/api/team/login', { password: $('pw').value }); token = r.token; sessionStorage.setItem('kmTeam', token); showPanel(); }
  catch (e) { $('loginErr').textContent = e.message; $('loginErr').hidden = false; }
};
$('pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('loginBtn').click(); });
$('logout').onclick = logout;
$('date').value = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lusaka' });
$('date').addEventListener('change', load);
if (token) showPanel();
