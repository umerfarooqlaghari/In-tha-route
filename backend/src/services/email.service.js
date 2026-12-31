/**
 * Sends email through Resend (https://resend.com), with one HTTPS call.
 *
 * Without RESEND_API_KEY nothing is sent: in development the email is written to the server
 * log instead (so the flow can be tried locally); in production only a warning is logged.
 * Under test, sent emails are kept in `outbox` for the tests to read.
 */
const RESEND_URL = 'https://api.resend.com/emails';

const outbox = [];

// Resend's shared test sender only delivers to the Resend account's own email address; set
// EMAIL_FROM to an address on a domain verified in Resend before going live.
const from = () => process.env.EMAIL_FROM || 'In Tha Route <onboarding@resend.dev>';

async function send({ to, subject, text, html }) {
  if (process.env.NODE_ENV === 'test') {
    outbox.push({ to, subject, text, html });
    return;
  }
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (process.env.NODE_ENV === 'production') {
      console.warn(`Email not sent (RESEND_API_KEY is not set): "${subject}"`);
    } else {
      console.log(`[email, not sent: RESEND_API_KEY is not set]\nTo: ${to}\nSubject: ${subject}\n\n${text}\n`);
    }
    return;
  }
  const res = await fetch(RESEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: from(), to: [to], subject, text, html }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Resend answered ${res.status}: ${body.slice(0, 300)}`);
  }
}

module.exports = { send, outbox };
