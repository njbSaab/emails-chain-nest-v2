// src/lib/chain/chain.scheduler.ts

import Handlebars from "handlebars";
import { db } from "../db";
import { sendBrevoEmail } from "../brevo";
import { log } from "../../utils/logger";

const BATCH_SIZE = 50;
const POLL_INTERVAL_MS = 60_000; // 1 минута

let isRunning = false;

export async function processScheduledEmails(): Promise<number> {
  if (isRunning) {
    log.warn('Scheduler already running, skipping...');
    return 0;
  }

  isRunning = true;
  let processed = 0;

  try {
    const now = new Date();

    // Берём готовые к отправке jobs
    const [rows] = await db.execute(
      `SELECT 
         j.id,
         j.email,
         j.template_data,
         j.attempts,
         t.subject,
         t.html,
         c.from_email,
         c.from_name
       FROM chain_jobs j
       JOIN chain_templates t ON t.id = j.template_id
       JOIN clients c ON c.id = j.client_id
       WHERE j.status = 'pending'
         AND j.scheduled_at <= ?
       ORDER BY j.scheduled_at ASC
       LIMIT ?`,
      [now, BATCH_SIZE]
    );

    const jobs = rows as any[];

    if (jobs.length === 0) {
      return 0;
    }

    log.info(`Scheduler: processing ${jobs.length} jobs...`);

    for (const job of jobs) {
      try {
        // Парсим данные для шаблона
        let data: Record<string, any> = {};
        try {
          data = JSON.parse(job.template_data || '{}');
        } catch {
          data = {};
        }

        // Добавляем год для футера
        data.year = new Date().getFullYear();

        // Компилируем шаблоны
        const compiledSubject = Handlebars.compile(job.subject || '');
        const compiledHtml = Handlebars.compile(job.html || '');

        const subject = compiledSubject(data);
        const html = compiledHtml(data);

        // Отправляем
        await sendBrevoEmail({
          to: job.email,
          fromEmail: job.from_email,
          fromName: job.from_name || undefined,
          subject,
          html,
        });

        // Помечаем как отправленный
        await db.execute(
          `UPDATE chain_jobs 
           SET status = 'sent', sent_at = NOW(), attempts = attempts + 1
           WHERE id = ?`,
          [job.id]
        );

        processed++;
        log.info(`Job ${job.id} sent to ${job.email}`);

      } catch (err: any) {
        // Увеличиваем счётчик попыток
        const newAttempts = (job.attempts || 0) + 1;
        const maxAttempts = 5;

        if (newAttempts >= maxAttempts) {
          // Помечаем как failed
          await db.execute(
            `UPDATE chain_jobs 
             SET status = 'failed', attempts = ?, error_message = ?
             WHERE id = ?`,
            [newAttempts, err.message || 'Unknown error', job.id]
          );
          log.error(`Job ${job.id} FAILED after ${newAttempts} attempts: ${err.message}`);
        } else {
          // Откладываем на 5 минут
          const retryAt = new Date(Date.now() + 5 * 60 * 1000);
          await db.execute(
            `UPDATE chain_jobs 
             SET scheduled_at = ?, attempts = ?, error_message = ?
             WHERE id = ?`,
            [retryAt, newAttempts, err.message || 'Unknown error', job.id]
          );
          log.warn(`Job ${job.id} retry ${newAttempts}/${maxAttempts}, next at ${retryAt.toISOString()}`);
        }
      }
    }

    return processed;

  } catch (err: any) {
    log.error(`Scheduler error: ${err.message}`);
    return processed;
  } finally {
    isRunning = false;
  }
}

// Запуск scheduler'а
let intervalId: ReturnType<typeof setInterval> | null = null;

export function startScheduler(): void {
  if (intervalId) {
    log.warn('Scheduler already started');
    return;
  }

  log.info(`Chain scheduler started (interval: ${POLL_INTERVAL_MS / 1000}s)`);

  // Первый запуск сразу
  processScheduledEmails();

  // Затем по интервалу
  intervalId = setInterval(processScheduledEmails, POLL_INTERVAL_MS);

  // Регистрируем shutdown handler
  const { onShutdown } = require('../shutdown');
  onShutdown(() => {
    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
      log.info('Chain scheduler stopped');
    }
  });
}

export function stopScheduler(): void {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
    log.info('Chain scheduler stopped');
  }
}