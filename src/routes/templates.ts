// src/routes/templates.ts
// CRUD для стандартных шаблонов (code, result) из таблицы templates

import { Hono } from "hono";
import { db } from "../lib/db";
import { log } from "../utils/logger";

const router = new Hono();

// ==================== HELPERS ====================

async function getClientByDomainAndApp(domain: string, app?: string | null) {
  let sql = `SELECT id, domain, from_email, from_name, app FROM clients WHERE domain = ? AND active = 1`;
  const params: any[] = [domain];

  if (app) {
    sql += ` AND app = ?`;
    params.push(app);
  } else {
    sql += ` AND app IS NULL`;
  }

  sql += ` LIMIT 1`;

  const [rows] = await db.execute(sql, params);
  return (rows as any[])[0] || null;
}

// ==================== GET TEMPLATES ====================

/**
 * GET /api/templates
 * Получить список шаблонов для клиента (и опционально для конкретного квиза)
 * 
 * Query:
 *   domain: string (обязательно)
 *   app?: string
 *   type?: 'code' | 'result'
 *   quiz_id?: number - числовой ID квиза из таблицы quizzes
 */
router.get("/", async (c) => {
  try {
    const domain = c.req.query("domain");
    const app = c.req.query("app");
    const type = c.req.query("type");
    const quizId = c.req.query("quiz_id"); // Теперь это числовой ID

    if (!domain) {
      return c.json({ success: false, error: "domain обязателен" }, 400);
    }

    const client = await getClientByDomainAndApp(domain, app);
    if (!client) {
      return c.json({ success: false, error: "Client не найден" }, 404);
    }

    // Строим запрос
    let sql = `SELECT id, client_id, quiz_id, app, type, subject, html FROM templates WHERE client_id = ?`;
    const params: any[] = [client.id];

    if (quizId) {
      sql += ` AND quiz_id = ?`;
      params.push(Number(quizId));
    } else {
      sql += ` AND quiz_id IS NULL`;
    }

    if (type) {
      sql += ` AND type = ?`;
      params.push(type);
    }

    sql += ` ORDER BY type`;

    const [rows] = await db.execute(sql, params);

    return c.json({
      success: true,
      client: {
        id: client.id,
        domain: client.domain,
        app: client.app,
        fromEmail: client.from_email,
        fromName: client.from_name,
      },
      templates: rows,
    });

  } catch (err: any) {
    log.error(`Get templates error: ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});

// ==================== BULK UPDATE BY DOMAIN/QUIZ ====================

/**
 * PUT /api/templates/by-client
 * Обновить шаблон по domain + app + quiz_id + type (upsert)
 * 
 * Body:
 * {
 *   domain: string;
 *   app?: string;
 *   quiz_id?: string;  // NEW: если указан, обновит шаблон для конкретного квиза
 *   type: 'code' | 'result';
 *   subject?: string;
 *   html?: string;
 * }
 */
// ==================== BULK UPDATE BY DOMAIN/QUIZ ====================
/**
 * PUT /api/templates/by-client
 * Обновить или создать шаблон строго по client_id + quiz_id + app + type (upsert)
 */
router.put("/by-client", async (c) => {
  try {
    const body = await c.req.json();
    const { domain, app, quiz_id, type, subject, html } = body;

    log.info(`by-client request: domain=${domain}, app=${app}, quiz_id=${quiz_id}, type=${type}`);

    if (!domain || !type || quiz_id === undefined) {
      return c.json({ success: false, error: "domain, type и quiz_id обязательны" }, 400);
    }

    // Находим клиента ТОЛЬКО по domain (app не проверяем здесь)
    const client = await getClientByDomain(domain);
    if (!client) {
      log.error(`Client not found by domain: ${domain}`);
      return c.json({ success: false, error: "Клиент не найден по domain" }, 404);
    }

    log.info(`Found client: id=${client.id}, app_in_db=${client.app || 'NULL'}`);

    // Сравниваем шаблон СТРОГО по quiz_id + app + type + client_id
    // app приводим к trim и lower для надёжности
    const normalizedApp = (app || '').trim().toLowerCase();

    const searchSql = `
      SELECT id FROM templates 
      WHERE client_id = ? 
        AND quiz_id = ? 
        AND LOWER(TRIM(app)) = ? 
        AND type = ?
      LIMIT 1
    `;
    const searchParams = [client.id, quiz_id, normalizedApp, type];

    log.info(`Search template SQL: ${searchSql}`);
    log.info(`Search params: ${JSON.stringify(searchParams)}`);

    const [existing] = await db.execute(searchSql, searchParams);
    const foundCount = (existing as any[]).length;

    log.info(`Found templates count: ${foundCount}`);

    if (foundCount === 0) {
      // Создаём новый
      if (!subject || !html) {
        return c.json({ success: false, error: "Для создания нужны subject и html" }, 400);
      }

      const [result] = await db.execute(
        `INSERT INTO templates (client_id, quiz_id, app, type, subject, html) 
         VALUES (?, ?, ?, ?, ?, ?)`,
        [client.id, quiz_id, app || null, type, subject, html]  // сохраняем app как есть
      );

      const newId = (result as any).insertId;
      log.info(`CREATED template id=${newId}`);

      return c.json({ success: true, action: 'created', id: newId });
    }

    // Обновляем
    const templateId = (existing as any[])[0].id;

    const updates: string[] = [];
    const values: any[] = [];

    if (subject !== undefined) {
      updates.push('subject = ?');
      values.push(subject);
    }
    if (html !== undefined) {
      updates.push('html = ?');
      values.push(html);
    }

    if (updates.length === 0) {
      return c.json({ success: true, message: "Нечего обновлять", id: templateId });
    }

    values.push(templateId);

    await db.execute(`UPDATE templates SET ${updates.join(', ')} WHERE id = ?`, values);

    log.info(`UPDATED template id=${templateId}`);

    return c.json({ success: true, action: 'updated', id: templateId });

  } catch (err: any) {
    log.error(`by-client error: ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});


/**
 * GET /api/templates/:id
 * Получить шаблон по ID
 */
router.get("/:id", async (c) => {
  try {
    const id = Number(c.req.param("id"));

    const [rows] = await db.execute(
      `SELECT t.*, c.domain, c.app, c.from_email, c.from_name 
       FROM templates t 
       JOIN clients c ON c.id = t.client_id 
       WHERE t.id = ?`,
      [id]
    );

    const template = (rows as any[])[0];
    if (!template) {
      return c.json({ success: false, error: "Template не найден" }, 404);
    }

    return c.json({
      success: true,
      template: {
        id: template.id,
        clientId: template.client_id,
        quizId: template.quiz_id,
        app: template.app,
        type: template.type,
        subject: template.subject,
        html: template.html,
      },
      client: {
        domain: template.domain,
        app: template.app,
        fromEmail: template.from_email,
        fromName: template.from_name,
      },
    });

  } catch (err: any) {
    log.error(`Get template error: ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});

// ==================== CREATE TEMPLATE ====================

/**
 * POST /api/templates
 * Создать новый шаблон
 * 
 * Body:
 * {
 *   domain: string;
 *   app?: string;
 *   quiz_id?: string;  // NEW: привязка к конкретному квизу
 *   type: 'code' | 'result';
 *   subject: string;
 *   html: string;
 * }
 */
router.post("/", async (c) => {
  try {
    const body = await c.req.json();
    const { domain, app, quiz_id, type, subject, html } = body;

    // Валидация
    if (!domain || !type || !subject || !html) {
      return c.json({
        success: false,
        error: "domain, type, subject и html обязательны",
      }, 400);
    }

    if (!['code', 'result'].includes(type)) {
      return c.json({
        success: false,
        error: "type должен быть 'code' или 'result'",
      }, 400);
    }

    const client = await getClientByDomainAndApp(domain, app);
    if (!client) {
      return c.json({ success: false, error: "Client не найден" }, 404);
    }

    // Проверяем, нет ли уже шаблона этого типа для данного квиза/клиента
    let checkSql = `SELECT id FROM templates WHERE client_id = ? AND type = ?`;
    const checkParams: any[] = [client.id, type];

    if (quiz_id) {
      checkSql += ` AND quiz_id = ?`;
      checkParams.push(quiz_id);
      
      if (app) {
        checkSql += ` AND app = ?`;
        checkParams.push(app);
      } else {
        checkSql += ` AND app IS NULL`;
      }
    } else {
      checkSql += ` AND quiz_id IS NULL`;
    }

    const [existing] = await db.execute(checkSql, checkParams);

    if ((existing as any[]).length > 0) {
      return c.json({
        success: false,
        error: `Шаблон типа '${type}' уже существует${quiz_id ? ' для этого квиза' : ' для этого клиента'}. Используйте PUT для обновления.`,
      }, 409);
    }

    const [result] = await db.execute(
      `INSERT INTO templates (client_id, quiz_id, app, type, subject, html) VALUES (?, ?, ?, ?, ?, ?)`,
      [client.id, quiz_id || null, app || null, type, subject, html]
    );

    const insertId = (result as any).insertId;

    log.info(`Template created | id=${insertId} | client=${client.id} | quiz_id=${quiz_id || 'null'} | type=${type}`);

    return c.json({
      success: true,
      id: insertId,
      message: "Шаблон создан",
    });

  } catch (err: any) {
    log.error(`Create template error: ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});


async function getClientByDomain(domain: string) {  // ← упрощённая версия без app
  const sql = `SELECT id, domain, from_email, from_name, app 
               FROM clients 
               WHERE domain = ? AND active = 1 
               LIMIT 1`;
  
  const [rows] = await db.execute(sql, [domain]);
  return (rows as any[])[0] || null;
}

// ==================== UPDATE TEMPLATE ====================

/**
 * PUT /api/templates/:id
 * Обновить шаблон
 * 
 * Body (все поля опциональные):
 * {
 *   subject?: string;
 *   html?: string;
 * }
 */
router.put("/:id", async (c) => {
  try {
    const id = Number(c.req.param("id"));
    const body = await c.req.json();

    // Проверяем существование
    const [rows] = await db.execute(
      `SELECT id FROM templates WHERE id = ?`,
      [id]
    );

    if ((rows as any[]).length === 0) {
      return c.json({ success: false, error: "Template не найден" }, 404);
    }

    const updates: string[] = [];
    const values: any[] = [];

    if (body.subject !== undefined) {
      updates.push('subject = ?');
      values.push(body.subject);
    }

    if (body.html !== undefined) {
      updates.push('html = ?');
      values.push(body.html);
    }

    if (updates.length === 0) {
      return c.json({ success: false, error: "Нечего обновлять" }, 400);
    }

    values.push(id);

    await db.execute(
      `UPDATE templates SET ${updates.join(', ')} WHERE id = ?`,
      values
    );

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

// ==================== DELETE TEMPLATE ====================

/**
 * DELETE /api/templates/:id
 * Удалить шаблон
 */
router.delete("/:id", async (c) => {
  try {
    const id = Number(c.req.param("id"));

    const [rows] = await db.execute(
      `SELECT id FROM templates WHERE id = ?`,
      [id]
    );

    if ((rows as any[]).length === 0) {
      return c.json({ success: false, error: "Template не найден" }, 404);
    }

    await db.execute(`DELETE FROM templates WHERE id = ?`, [id]);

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