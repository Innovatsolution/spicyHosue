import nodemailer from 'nodemailer';
import { config } from '../config.js';

const mailer = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null;
export const outbox = []; // filled only while testing

// Connect your SMS or WhatsApp company here. channel is "SMS" or "WhatsApp".
export async function sendMessage({ channel, phone, message, kind }) {
  if (process.env.NODE_ENV === 'test') { outbox.push({ channel, to: phone, message, kind }); return; }
  if (config.messageProvider === 'console') { console.log(`[${channel} to +91 ${phone}] ${message}`); return; }
  const res = await fetch(config.webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(config.webhookToken && { authorization: `Bearer ${config.webhookToken}` }) },
    body: JSON.stringify({ channel, to: `+91${phone}`, message, kind }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`The message provider answered ${res.status}`);
}

export async function sendEmail({ to, subject, text }) {
  if (process.env.NODE_ENV === 'test') { outbox.push({ channel: 'Email', to, message: text }); return; }
  if (!mailer) { console.log(`[Email to ${to}] ${subject}: ${text}`); return; }
  await mailer.sendMail({ from: config.mailFrom, to, subject, text });
}
