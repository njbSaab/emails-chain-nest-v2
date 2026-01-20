// src/lib/brevo.ts

import nodemailer from "nodemailer";
import { log } from "../utils/logger";
import { onShutdown } from "./shutdown";

// Проверка .env
if (!process.env.BREVO_SMTP_KEY) {
  throw new Error("BREVO_SMTP_KEY обязателен в .env");
}

const transporter = nodemailer.createTransport({
  host: "smtp-relay.brevo.com",
  port: 587,
  secure: false,
  auth: {
    user: "7a6950002@smtp-brevo.com",
    pass: process.env.BREVO_SMTP_KEY!,
  },
  pool: true,
  maxConnections: 10,
  maxMessages: 1000,
  rateLimit: false,
  tls: {
    rejectUnauthorized: false,
  },
  connectionTimeout: 60_000,
  greetingTimeout: 30_000,
  socketTimeout: 120_000,
  debug: process.env.NODE_ENV === "development",
});

// Регистрируем shutdown handler
onShutdown(() => {
  log.info("Закрываем SMTP пул...");
  transporter.close();
});

// Retry-утилита
async function sendWithRetry(mailOptions: nodemailer.SendMailOptions, context: string) {
  let lastError: any;
  const maxRetries = 6;

  for (let i = 1; i <= maxRetries; i++) {
    try {
      const info = await transporter.sendMail(mailOptions);
      log.info(`Письмо отправлено | ${context} | ID: ${info.messageId}`);
      return info;
    } catch (err: any) {
      lastError = err;
      log.warn(`[RETRY ${i}/${maxRetries}] ${context} → ${err.message || err.code}`);

      if (i < maxRetries) {
        const delay = i >= 5 ? 60_000 : i === 4 ? 30_000 : 2000 * i;
        await new Promise(r => setTimeout(r, delay));
      }
    }
  }

  log.error(`ОТПРАВКА ПРОВАЛЕНА | ${context}`);
  throw lastError;
}

// Публичная функция
export async function sendBrevoEmail({
  to,
  fromEmail,
  fromName,
  subject,
  html,
}: {
  to: string;
  fromEmail: string;
  fromName?: string;
  subject: string;
  html: string;
}) {
  const mailOptions = {
    from: fromName ? `"${fromName}" <${fromEmail}>` : fromEmail,
    to,
    subject,
    html,
    headers: {
      "X-Mailin-custom": "universal-email-service|2025",
    },
  };

  return sendWithRetry(mailOptions, `${to} | ${subject.slice(0, 30)}`);
}