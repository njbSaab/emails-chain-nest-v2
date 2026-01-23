// src/routes/chain/templates.ts

import { Hono } from "hono";
import {
  getTemplates,
  getTemplatesByAppAndQuiz,
  getTemplateById,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  upsertTemplateByAppAndQuiz,
  upsertChainTemplatesByAppAndQuiz,
  getClientByDomainAndApp,
  getClientByDomain,
} from "../../lib/chain/chain.service";
import { log } from "../../utils/logger";
import type { ChainType } from "../../lib/chain/chain.types";

const router = new Hono();

/**
 * GET /api/chain/templates
 * Получить шаблоны цепочки
 * 
 * УПРОЩЁННЫЙ вариант: ищем по app + quizId
 * 
 * Query:
 *   app: string (обязательно)
 *   quizId: number (обязательно)
 *   chainType?: 'PERSONAL' | 'GENERAL'
 *   
 * Альтернативный вариант (legacy):
 *   domain: string
 *   app?: string
 *   chainType?: 'PERSONAL' | 'GENERAL'
 *   quizId?: number
 */
router.get("/", async (c) => {
  try {
    const app      = c.req.query("app");
    const quizIdRaw = c.req.query("quizId");
    const chainType = c.req.query("chainType") as ChainType | undefined;
    const domain    = c.req.query("domain");

    // ───────────────────────────────────────────────
    // 1. Современный упрощённый путь (самый приоритетный)
    // ───────────────────────────────────────────────
    if (app && quizIdRaw && quizIdRaw !== 'null') {
      const quizId = Number(quizIdRaw);
      if (isNaN(quizId)) {
        return c.json({ success: false, error: "quizId должен быть числом" }, 400);
      }

      log.info(`GET templates (modern) | app=${app} | quizId=${quizId} | chainType=${chainType || 'ALL'}`);

      const templates = await getTemplatesByAppAndQuiz(app, quizId, chainType);

      return c.json({
        success: true,
        templates,
      });
    }

    // ───────────────────────────────────────────────
    // 2. Legacy путь — требуется domain
    // ───────────────────────────────────────────────
    if (!domain) {
      return c.json({ 
        success: false, 
        error: "Для legacy-режима обязателен параметр domain" 
      }, 400);
    }

    const client = await getClientByDomain(domain);
    if (!client) {
      return c.json({ success: false, error: "Client не найден по domain" }, 404);
    }

    const quizId = quizIdRaw === 'null' || !quizIdRaw ? null : Number(quizIdRaw);
    if (quizId !== null && isNaN(quizId)) {
      return c.json({ success: false, error: "quizId должен быть числом или null" }, 400);
    }

    const templates = await getTemplates(client.id, chainType, quizId, app);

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
 * Создать шаблон (требует domain для получения client_id)
 */
router.post("/", async (c) => {
  try {
    const body = await c.req.json();
    const { domain, app, chainType, quizId, step, delayMinutes, subject, html } = body;

    if (!domain || !app || !chainType || step === undefined || !subject || !html) {
      return c.json({
        success: false,
        error: "domain, app, chainType, step, subject и html обязательны",
      }, 400);
    }

    if (!['PERSONAL', 'GENERAL'].includes(chainType)) {
      return c.json({
        success: false,
        error: "chainType должен быть PERSONAL или GENERAL",
      }, 400);
    }

    const client = await getClientByDomain(domain);
    if (!client) {
      return c.json({ success: false, error: "Client не найден" }, 404);
    }

    const id = await createTemplate({
      clientId: client.id,
      chainType,
      quizId: quizId ?? null,
      app: app || null,
      step: Number(step),
      delayMinutes: delayMinutes ? Number(delayMinutes) : undefined,
      subject,
      html,
    });

    log.info(`Template created | id=${id} | ${chainType} | step=${step} | app=${app}`);

    return c.json({
      success: true,
      id,
      message: "Шаблон создан",
    });

  } catch (err: any) {
    if (err.code === 'ER_DUP_ENTRY') {
      return c.json({
        success: false,
        error: "Шаблон с таким step уже существует",
      }, 409);
    }

    log.error(`Create template error: ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});

/**
 * PUT /api/chain/templates/by-client
 * УПРОЩЁННЫЙ upsert по app + quizId + chainType + step
 * 
 * Body:
 * {
 *   app: string;
 *   quizId: number;
 *   chainType: 'PERSONAL' | 'GENERAL';
 *   step: number;
 *   delayMinutes?: number;
 *   subject: string;
 *   html: string;
 *   domain?: string;  // Опционально, для создания новых
 * }
 */
router.put("/by-client", async (c) => {
  try {
    const body = await c.req.json();
    const { app, quizId, chainType, step, delayMinutes, subject, html, domain } = body;

    log.info(`by-client request: app=${app}, quizId=${quizId}, chainType=${chainType}, step=${step}`);

    if (!app || quizId === undefined || !chainType || step === undefined || !subject || !html) {
      return c.json({ 
        success: false, 
        error: "app, quizId, chainType, step, subject и html обязательны" 
      }, 400);
    }

    if (!['PERSONAL', 'GENERAL'].includes(chainType)) {
      return c.json({
        success: false,
        error: "chainType должен быть PERSONAL или GENERAL",
      }, 400);
    }

    // Получаем clientId если нужен для создания
    let clientId: number | undefined;
    if (domain) {
      const client = await getClientByDomain(domain);
      if (client) {
        clientId = client.id;
      }
    }

    const result = await upsertTemplateByAppAndQuiz({
      app,
      quizId: Number(quizId),
      chainType,
      step: Number(step),
      delayMinutes: delayMinutes ? Number(delayMinutes) : undefined,
      subject,
      html,
      clientId,
    });

    return c.json({
      success: true,
      action: result.action,
      id: result.id,
    });

  } catch (err: any) {
    log.error(`by-client error: ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});

/**
 * PUT /api/chain/templates/bulk
 * УПРОЩЁННЫЙ bulk upsert по app + quizId
 * 
 * Body:
 * {
 *   app: string;
 *   quizId: number;
 *   chainType: 'PERSONAL' | 'GENERAL';
 *   templates: Array<{
 *     step: number;
 *     delayMinutes?: number;
 *     subject: string;
 *     html: string;
 *   }>;
 *   domain?: string;  // Опционально, для создания новых
 * }
 */
router.put("/bulk", async (c) => {
  try {
    const body = await c.req.json();
    const { app, quizId, chainType, templates, domain } = body;

    log.info(`bulk request: app=${app}, quizId=${quizId}, chainType=${chainType}, templates=${templates?.length}`);

    if (!app || quizId === undefined || !chainType || !Array.isArray(templates) || templates.length === 0) {
      return c.json({ 
        success: false, 
        error: "app, quizId, chainType и templates[] обязательны" 
      }, 400);
    }

    if (!['PERSONAL', 'GENERAL'].includes(chainType)) {
      return c.json({
        success: false,
        error: "chainType должен быть PERSONAL или GENERAL",
      }, 400);
    }

    // Валидация каждого шаблона
    for (const t of templates) {
      if (t.step === undefined || !t.subject || !t.html) {
        return c.json({
          success: false,
          error: "Каждый шаблон должен иметь step, subject и html",
        }, 400);
      }
    }

    // Получаем clientId если нужен
    let clientId: number | undefined;
    if (domain) {
      const client = await getClientByDomain(domain);
      if (client) {
        clientId = client.id;
      }
    }

    const result = await upsertChainTemplatesByAppAndQuiz(
      app,
      Number(quizId),
      chainType,
      templates,
      clientId
    );

    log.info(`Bulk upsert done: created=${result.created}, updated=${result.updated}`);

    return c.json({
      success: true,
      created: result.created,
      updated: result.updated,
      ids: result.ids,
    });

  } catch (err: any) {
    log.error(`bulk error: ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});

/**
 * PUT /api/chain/templates/:id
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