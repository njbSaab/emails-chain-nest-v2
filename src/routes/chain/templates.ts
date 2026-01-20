// src/routes/chain/templates.ts

import { Hono } from "hono";
import {
  getTemplates,
  getTemplateById,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  getClientByDomainAndApp,
} from "../../lib/chain/chain.service";
import { log } from "../../utils/logger";
import type { ChainType } from "../../lib/chain/chain.types";

const router = new Hono();

/**
 * GET /api/chain/templates
 * Получить список шаблонов цепочек
 * 
 * Query:
 *   domain: string (обязательно)
 *   app?: string
 *   chainType?: 'PERSONAL' | 'GENERAL'
 *   quizId?: number (для PERSONAL)
 */
router.get("/", async (c) => {
  try {
    const domain = c.req.query("domain");
    const app = c.req.query("app");
    const chainType = c.req.query("chainType") as ChainType | undefined;
    const quizIdRaw = c.req.query("quizId");

    if (!domain) {
      return c.json({ success: false, error: "domain обязателен" }, 400);
    }

    const client = await getClientByDomainAndApp(domain, app);
    if (!client) {
      return c.json({ success: false, error: "Client не найден" }, 404);
    }

    const quizId = quizIdRaw === 'null' ? null : quizIdRaw ? Number(quizIdRaw) : undefined;

    const templates = await getTemplates(client.id, chainType, quizId);

    return c.json({
      success: true,
      clientId: client.id,
      templates,
    });

  } catch (err: any) {
    log.error(`Get templates error: ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});

/**
 * GET /api/chain/templates/:id
 * Получить шаблон по ID
 */
router.get("/:id", async (c) => {
  try {
    const id = Number(c.req.param("id"));

    const template = await getTemplateById(id);
    if (!template) {
      return c.json({ success: false, error: "Template не найден" }, 404);
    }

    return c.json({
      success: true,
      template,
    });

  } catch (err: any) {
    log.error(`Get template error: ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});

/**
 * POST /api/chain/templates
 * Создать новый шаблон
 * 
 * Body:
 * {
 *   domain: string;
 *   app?: string;
 *   chainType: 'PERSONAL' | 'GENERAL';
 *   quizId?: number;        // null для GENERAL
 *   step: number;           // порядок в цепочке
 *   delayMinutes?: number;  // задержка (по умолчанию 1440 = 24ч)
 *   subject: string;
 *   html: string;
 * }
 */
router.post("/", async (c) => {
  try {
    const body = await c.req.json();
    const { domain, app, chainType, quizId, step, delayMinutes, subject, html } = body;

    // Валидация
    if (!domain || !chainType || !step || !subject || !html) {
      return c.json({
        success: false,
        error: "domain, chainType, step, subject и html обязательны",
      }, 400);
    }

    if (!['PERSONAL', 'GENERAL'].includes(chainType)) {
      return c.json({
        success: false,
        error: "chainType должен быть PERSONAL или GENERAL",
      }, 400);
    }

    const client = await getClientByDomainAndApp(domain, app);
    if (!client) {
      return c.json({ success: false, error: "Client не найден" }, 404);
    }

    const id = await createTemplate({
      clientId: client.id,
      chainType,
      quizId: chainType === 'GENERAL' ? null : (quizId ?? null),
      step: Number(step),
      delayMinutes: delayMinutes ? Number(delayMinutes) : undefined,
      subject,
      html,
    });

    log.info(`Template created | id=${id} | ${chainType} | step=${step}`);

    return c.json({
      success: true,
      id,
      message: "Шаблон создан",
    });

  } catch (err: any) {
    // Проверяем на дубликат (unique constraint)
    if (err.code === 'ER_DUP_ENTRY') {
      return c.json({
        success: false,
        error: "Шаблон с таким step уже существует для этого chainType/quizId",
      }, 409);
    }

    log.error(`Create template error: ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});

/**
 * PUT /api/chain/templates/:id
 * Обновить шаблон
 * 
 * Body (все поля опциональные):
 * {
 *   delayMinutes?: number;
 *   subject?: string;
 *   html?: string;
 *   active?: boolean;
 * }
 */
router.put("/:id", async (c) => {
  try {
    const id = Number(c.req.param("id"));
    const body = await c.req.json();

    const template = await getTemplateById(id);
    if (!template) {
      return c.json({ success: false, error: "Template не найден" }, 404);
    }

    const updated = await updateTemplate(id, {
      delayMinutes: body.delayMinutes !== undefined ? Number(body.delayMinutes) : undefined,
      subject: body.subject,
      html: body.html,
      active: body.active,
    });

    if (!updated) {
      return c.json({ success: false, error: "Нечего обновлять" }, 400);
    }

    log.info(`Template updated | id=${id}`);

    return c.json({
      success: true,
      message: "Шаблон обновлён",
    });

  } catch (err: any) {
    log.error(`Update template error: ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});

/**
 * DELETE /api/chain/templates/:id
 * Удалить шаблон
 */
router.delete("/:id", async (c) => {
  try {
    const id = Number(c.req.param("id"));

    const template = await getTemplateById(id);
    if (!template) {
      return c.json({ success: false, error: "Template не найден" }, 404);
    }

    const deleted = await deleteTemplate(id);

    if (!deleted) {
      return c.json({ success: false, error: "Не удалось удалить" }, 500);
    }

    log.info(`Template deleted | id=${id}`);

    return c.json({
      success: true,
      message: "Шаблон удалён",
    });

  } catch (err: any) {
    log.error(`Delete template error: ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});

export default router;
