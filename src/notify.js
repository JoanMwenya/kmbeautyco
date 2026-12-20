// Sends booking receipts and policy PDFs by WhatsApp (Meta Cloud API) and email (SMTP).
// Anything that can't be sent because it isn't set up yet is written to the outbox/ folder instead.
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const { POLICY_FILES } = require('./rules');

const POLICY_DIR = path.join(__dirname, '..', 'public', 'docs');
const OUTBOX = path.join(__dirname, '..', 'outbox');

function toIntl(phone) {
  const d = String(phone).replace(/\D/g, '');
  if (d.startsWith('260')) return d;
  if (d.startsWith('0')) return '260' + d.slice(1);
  return '260' + d;
}

function saveToOutbox(kind, to, text, files) {
  fs.mkdirSync(OUTBOX, { recursive: true });
  const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${kind}.txt`;
  fs.writeFileSync(path.join(OUTBOX, name), `TO: ${to}\nATTACHMENTS: ${files.join(', ') || 'none'}\n\n${text}\n`);
  console.log(`[outbox] ${kind} to ${to} saved as outbox/${name}`);
}

async function whatsappTemplate(to, template, bodyParams, pdfFile) {
  const token = process.env.WHATSAPP_TOKEN; const phoneId = process.env.WHATSAPP_PHONE_ID;
  const publicUrl = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
  if (!token || !phoneId || !publicUrl) return false;
  const components = [];
  if (pdfFile) components.push({ type: 'header', parameters: [{ type: 'document', document: { link: `${publicUrl}/docs/${encodeURIComponent(pdfFile)}`, filename: pdfFile } }] });
  if (bodyParams.length) components.push({ type: 'body', parameters: bodyParams.map((t) => ({ type: 'text', text: String(t) })) });
  const res = await fetch(`https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || 'v21.0'}/${phoneId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: toIntl(to), type: 'template',
      template: { name: template, language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'en' }, components } }),
  });
  if (!res.ok) throw new Error('WhatsApp send failed: ' + (await res.text()));
  return true;
}

let transport = null;
function mailer() {
  if (!process.env.SMTP_HOST) return null;
  if (!transport) transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: Number(process.env.SMTP_PORT) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  return transport;
}

async function email(to, subject, text, files) {
  const m = mailer(); if (!m) return false;
  await m.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text,
    attachments: files.map((f) => ({ filename: f, path: path.join(POLICY_DIR, f) })) });
  return true;
}

// Sends via WhatsApp and email; falls back to the outbox for each channel that isn't set up or fails.
async function deliver({ phone, emailTo, subject, text, files, template, params, whatsappPdf }) {
  if (phone) {
    try { if (!(await whatsappTemplate(phone, template, params, whatsappPdf))) saveToOutbox('whatsapp', phone, text, whatsappPdf ? [whatsappPdf] : []); }
    catch (e) { console.error(e.message); saveToOutbox('whatsapp-FAILED', phone, text, whatsappPdf ? [whatsappPdf] : []); }
  }
  if (emailTo) {
    try { if (!(await email(emailTo, subject, text, files))) saveToOutbox('email', emailTo, text, files); }
    catch (e) { console.error('Email failed:', e.message); saveToOutbox('email-FAILED', emailTo, text, files); }
  }
}

async function sendConfirmation(b, lines) {
  const kinds = [...new Set(lines.map((l) => l.policy))];
  const files = kinds.map((k) => POLICY_FILES[k]);
  const whatsappPdf = files.length === 1 ? files[0] : POLICY_FILES.all;
  const first = b.name.trim().split(/\s+/)[0];
  const services = lines.map((l) => `${l.label} x ${l.count}`).join(', ');
  const where = b.mode === 'house' ? `House call (about ${b.distance_km} km from the studio)` : 'Studio, House 14, Malindi Street';
  const text = [
    'KM Beauty Co - Booking confirmed',
    `Hi ${first}, your booking is confirmed.`,
    `Date: ${b.dateLabel}, ${b.timeLabel} (finishing about ${b.finishLabel})`,
    `Where: ${where}`,
    `Services: ${services}`,
    `Paid: K${b.pay_now} via ${b.provider}. Balance on the day: K${b.makeup_total - b.deposit_total}`,
    `Reference: ${b.ref}`,
    'The policies for your booking are attached. Questions? WhatsApp us on 076 948 1325 or email kmbeautyco7@gmail.com.',
  ].join('\n');
  await deliver({ phone: b.phone, emailTo: b.email, subject: `Booking confirmed - ${b.ref}`, text, files,
    template: process.env.WHATSAPP_TEMPLATE_BOOKING || 'booking_confirmed',
    params: [first, `${b.dateLabel}, ${b.timeLabel}`, where, services, `K${b.pay_now}`, `K${b.makeup_total - b.deposit_total}`, b.ref],
    whatsappPdf });
}

async function sendPolicies(phone, emailTo) {
  const text = 'Hi! Here are the KM Beauty Co booking policies (PDF attached). Questions? WhatsApp us on 076 948 1325 or email kmbeautyco7@gmail.com.';
  await deliver({ phone: phone || null, emailTo, subject: 'KM Beauty Co booking policies', text, files: [POLICY_FILES.all],
    template: process.env.WHATSAPP_TEMPLATE_POLICIES || 'booking_policies', params: [], whatsappPdf: POLICY_FILES.all });
}

// Plain email with outbox fallback, for artist notifications and reminders.
async function sendEmail(to, subject, text, files = []) {
  if (!to) return;
  try { if (!(await email(to, subject, text, files))) saveToOutbox('email', to, `${subject}\n\n${text}`, files); }
  catch (e) { console.error('Email failed:', e.message); saveToOutbox('email-FAILED', to, `${subject}\n\n${text}`, files); }
}

// WhatsApp template with outbox fallback (template must be approved by Meta first).
async function sendWhatsapp(phone, template, params, text) {
  if (!phone) return;
  try { if (!(await whatsappTemplate(phone, template, params, null))) saveToOutbox('whatsapp', phone, text, []); }
  catch (e) { console.error(e.message); saveToOutbox('whatsapp-FAILED', phone, text, []); }
}

module.exports = { sendConfirmation, sendPolicies, sendEmail, sendWhatsapp, toIntl };
