// src/lib/template.ts
import Handlebars from "handlebars";
import { db } from "./db";
import { log } from "../utils/logger";

export async function renderTemplate(
  domain: string,
  type: "code" | "result",
  data: any,
  app?: string | null,
  quizId?: number | string | null
) {
  const normalizedApp = app || null;
  const normalizedQuizId = quizId ? Number(quizId) : null;
  
  log.info(`renderTemplate: domain=${domain}, type=${type}, app=${normalizedApp}, quizId=${normalizedQuizId}`);

  // Для code — НЕ передаём quizId (он не нужен)
  // Для result — передаём quizId
  const row = type === "code" 
    ? await findTemplateForCode(domain, normalizedApp)
    : await findTemplateForResult(domain, normalizedApp, normalizedQuizId);

  if (!row) {
    const context = type === "code"
      ? `domain=${domain}, app=${normalizedApp}, type=code`
      : `domain=${domain}, app=${normalizedApp}, quizId=${normalizedQuizId}, type=result`;
    log.warn(`Шаблон не найден: ${context}`);
    throw new Error(`Шаблон не найден: ${context}`);
  }

  log.info(`Найден шаблон: id=${row.template_id}`);

  const compiledSubject = Handlebars.compile(row.subject);
  const compiledHtml = Handlebars.compile(row.html);

  return {
    fromEmail: row.from_email,
    fromName: row.from_name || undefined,
    subject: compiledSubject(data),
    html: compiledHtml({ ...data, year: new Date().getFullYear() }),
  };
}

/**
 * Поиск шаблона CODE
 * - Без app → c.app IS NULL, t.app IS NULL
 * - С app → c.app = app, t.app = app
 * - quiz_id НЕ учитывается
 */
async function findTemplateForCode(domain: string, app: string | null) {
  let sql = `
    SELECT 
      c.from_email, 
      c.from_name,
      t.id as template_id,
      t.subject, 
      t.html
    FROM clients c
    JOIN templates t ON t.client_id = c.id
    WHERE c.domain = ? 
      AND t.type = 'code' 
      AND c.active = 1
  `;
  const params: any[] = [domain];

  if (app) {
    sql += ` AND c.app = ? AND t.app = ?`;
    params.push(app, app);
  } else {
    // ★ Учитываем и NULL, и пустую строку ★
    sql += ` AND (c.app IS NULL OR c.app = '') AND (t.app IS NULL OR t.app = '')`;
  }

  sql += ` LIMIT 1`;

  log.info(`findTemplateForCode SQL: ${sql.replace(/\s+/g, ' ').trim()}`);
  log.info(`findTemplateForCode params: ${JSON.stringify(params)}`);

  const [rows] = await db.execute(sql, params);
  const result = (rows as any[])[0] || null;
  
  log.info(`findTemplateForCode rows count: ${(rows as any[]).length}`);
  log.info(result ? `FOUND: template_id=${result.template_id}` : `NOT FOUND`);

  return result;
}

async function findTemplateForResult(domain: string, app: string | null, quizId: number | null) {
  let sql = `
    SELECT 
      c.from_email, 
      c.from_name,
      t.id as template_id,
      t.subject, 
      t.html
    FROM clients c
    JOIN templates t ON t.client_id = c.id
    WHERE c.domain = ? 
      AND t.type = 'result' 
      AND c.active = 1
  `;
  const params: any[] = [domain];

  // Фильтр по APP
  if (app) {
    sql += ` AND c.app = ? AND t.app = ?`;
    params.push(app, app);
  } else {
    // ★ Учитываем и NULL, и пустую строку ★
    sql += ` AND (c.app IS NULL OR c.app = '') AND (t.app IS NULL OR t.app = '')`;
  }

  // Фильтр по QUIZ_ID
  if (quizId) {
    sql += ` AND t.quiz_id = ?`;
    params.push(quizId);
  } else {
    sql += ` AND t.quiz_id IS NULL`;
  }

  sql += ` LIMIT 1`;

  log.info(`findTemplateForResult: domain=${domain}, app=${app}, quizId=${quizId}`);

  const [rows] = await db.execute(sql, params);
  const result = (rows as any[])[0] || null;
  
  log.info(result ? `FOUND: template_id=${result.template_id}` : `NOT FOUND`);

  return result;
}
