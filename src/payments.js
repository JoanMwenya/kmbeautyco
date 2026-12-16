// Mobile money payments.
// PAYMENT_MODE=mock : no real money. Payment "succeeds" a few seconds after the client taps Pay.
// PAYMENT_MODE=live : plug in your provider here (one that supports MTN MoMo, Airtel Money and Zamtel Kwacha).
//   1. requestPayment() should ask the provider to send a payment prompt to the client's phone.
//   2. The provider then calls POST /api/payments/webhook when the client approves.
//      Check the provider's signature there, then call markPaid(ref, providerRef).

async function requestPayment({ booking, provider, payPhone, markPaid }) {
  const mode = process.env.PAYMENT_MODE || 'mock';
  if (mode === 'mock') {
    setTimeout(() => markPaid(booking.ref, 'MOCK-' + Date.now()).catch((e) => console.error(e)), 3000);
    return { status: 'prompt_sent' };
  }
  throw new Error('Live payments are not set up yet. Set PAYMENT_MODE=mock in .env, or add your provider in src/payments.js.');
}

module.exports = { requestPayment };
