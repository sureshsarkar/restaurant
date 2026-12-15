import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

let transporter;
export const outbox = []; // captured in dev/test when SMTP is not configured

function getTransporter() {
  if (transporter) return transporter;
  transporter = env.SMTP_HOST
    ? nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_PORT === 465,
        auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
      })
    : nodemailer.createTransport({ jsonTransport: true });
  return transporter;
}

export async function sendMail({ to, subject, text, html, attachments }) {
  const info = await getTransporter().sendMail({ from: env.MAIL_FROM, to, subject, text, html, attachments });
  if (!env.SMTP_HOST) {
    outbox.push({ to, subject, text, html });
    if (outbox.length > 50) outbox.shift();
    if (!env.isTest) logger.info({ to, subject, text }, 'Email (SMTP not configured - logged only)');
  }
  return info;
}
