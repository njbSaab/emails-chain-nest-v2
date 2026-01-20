// src/routes/chain/trigger.ts

import { Hono } from "hono";
import { triggerChain, getClientByDomainAndApp, cancelUserChain, getJobsByUser } from "../../lib/chain/chain.service";
import { log } from "../../utils/logger";

const router = new Hono();

/**
 * POST /api/chain/trigger
 * Запускает цепочку писем для пользователя
 * 
 * Body:
 * {
 *   domain: string;        // домен клиента
 *   app?: string;          // app флаг (опционально)
 *   userUuid: string;      // уникальный ID пользователя
 *   email: string;         // email пользователя
 *   quizId: number;        // ID квиза
 *   name?: string;         // имя пользователя
 *   templateData?: object; // дополнительные данные для шаблонов
 * }
 */
router.post("/", async (c) => {
  try {
    const body = await c.req.json();
    const { domain, app, userUuid, email, quizId, name, ...templateData } = body;

    // Валидация
    if (!domain || !userUuid || !email || !quizId) {
      return c.json({
        success: false,
        error: "domain, userUuid, email и quizId обязательны",
      }, 400);
    }

    // Получаем client
    const client = await getClientByDomainAndApp(domain, app);
    if (!client) {
      return c.json({
        success: false,
        error: `Client не найден: ${domain}${app ? ` (app: ${app})` : ''}`,
      }, 404);
    }

    // Запускаем цепочку
    const result = await triggerChain({
      clientId: client.id,
      userUuid,
      email,
      quizId: Number(quizId),
      name,
      templateData: Object.keys(templateData).length > 0 ? templateData : undefined,
    });

    log.info(`Chain trigger | ${domain} | ${email} | status=${result.status}`);

    return c.json({
      success: true,
      ...result,
    });

  } catch (err: any) {
    log.error(`Chain trigger error: ${err.message}`);
    return c.json({
      success: false,
      error: err.message || "Internal error",
    }, 500);
  }
});

/**
 * POST /api/chain/cancel
 * Отменяет все pending письма для пользователя
 * 
 * Body:
 * {
 *   domain: string;
 *   app?: string;
 *   userUuid: string;
 * }
 */
router.post("/cancel", async (c) => {
  try {
    const { domain, app, userUuid } = await c.req.json();

    if (!domain || !userUuid) {
      return c.json({
        success: false,
        error: "domain и userUuid обязательны",
      }, 400);
    }

    const client = await getClientByDomainAndApp(domain, app);
    if (!client) {
      return c.json({
        success: false,
        error: "Client не найден",
      }, 404);
    }

    const cancelled = await cancelUserChain(userUuid, client.id);

    log.info(`Chain cancelled | ${domain} | ${userUuid} | count=${cancelled}`);

    return c.json({
      success: true,
      cancelled,
    });

  } catch (err: any) {
    log.error(`Chain cancel error: ${err.message}`);
    return c.json({
      success: false,
      error: err.message,
    }, 500);
  }
});

/**
 * GET /api/chain/status
 * Получает статус цепочки для пользователя
 * 
 * Query:
 *   domain: string
 *   app?: string
 *   userUuid: string
 */
router.get("/status", async (c) => {
  try {
    const domain = c.req.query("domain");
    const app = c.req.query("app");
    const userUuid = c.req.query("userUuid");

    if (!domain || !userUuid) {
      return c.json({
        success: false,
        error: "domain и userUuid обязательны",
      }, 400);
    }

    const client = await getClientByDomainAndApp(domain, app);
    if (!client) {
      return c.json({
        success: false,
        error: "Client не найден",
      }, 404);
    }

    const jobs = await getJobsByUser(userUuid, client.id);

    const summary = {
      total: jobs.length,
      pending: jobs.filter(j => j.status === 'pending').length,
      sent: jobs.filter(j => j.status === 'sent').length,
      cancelled: jobs.filter(j => j.status === 'cancelled').length,
      failed: jobs.filter(j => j.status === 'failed').length,
    };

    return c.json({
      success: true,
      summary,
      jobs: jobs.map(j => ({
        id: j.id,
        chainType: j.chain_type,
        quizId: j.quiz_id,
        status: j.status,
        scheduledAt: j.scheduled_at,
        sentAt: j.sent_at,
      })),
    });

  } catch (err: any) {
    log.error(`Chain status error: ${err.message}`);
    return c.json({
      success: false,
      error: err.message,
    }, 500);
  }
});

export default router;
