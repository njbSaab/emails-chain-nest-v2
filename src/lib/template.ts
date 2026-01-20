// src/lib/template.ts
import Handlebars from "handlebars";
import { db } from "./db";
import { log } from "../utils/logger";

export async function renderTemplate(
  domain: string,
  type: "code" | "result",
  data: any,
  app?: string | null
) {
  // Сначала пробуем найти по точному совпадению app (или app IS NULL)
  let row = await findTemplate(domain, type, app);
  
  // Fallback: если app указан, но шаблон не найден — пробуем без app (дефолтный)
  if (!row && app) {
    log.info(`Fallback: шаблон для app="${app}" не найден, ищем дефолтный`);
    row = await findTemplate(domain, type, null);
  }
  
  // Fallback 2: если дефолтный не найден — берём любой для этого домена
  if (!row && !app) {
    log.info(`Fallback: дефолтный шаблон не найден, ищем любой для домена`);
    row = await findAnyTemplate(domain, type);
  }

  if (!row) {
    const context = app ? `${domain} (app: ${app})` : domain;
    log.warn(`Шаблон не найден: ${context} → ${type}`);
    throw new Error(`Шаблон не найден для: ${context} → ${type}`);
  }

  const compiledSubject = Handlebars.compile(row.subject);
  const compiledHtml = Handlebars.compile(row.html);

  return {
    fromEmail: row.from_email,
    fromName: row.from_name || undefined,
    subject: compiledSubject(data),
    html: compiledHtml({ ...data, year: new Date().getFullYear() }),
  };
}

async function findTemplate(domain: string, type: string, app: string | null | undefined) {
  let sql = `
    SELECT c.from_email, c.from_name, t.subject, t.html
    FROM clients c
    JOIN templates t ON t.client_id = c.id
    WHERE c.domain = ? AND t.type = ? AND c.active = 1
  `;
  const params: any[] = [domain, type];

  if (app) {
    sql += ` AND c.app = ?`;
    params.push(app);
  } else {
    sql += ` AND c.app IS NULL`;
  }

  sql += ` LIMIT 1`;

  const [rows] = await db.execute(sql, params);
  return (rows as any[])[0] || null;
}

async function findAnyTemplate(domain: string, type: string) {
  const sql = `
    SELECT c.from_email, c.from_name, t.subject, t.html
    FROM clients c
    JOIN templates t ON t.client_id = c.id
    WHERE c.domain = ? AND t.type = ? AND c.active = 1
    LIMIT 1
  `;
  const [rows] = await db.execute(sql, [domain, type]);
  return (rows as any[])[0] || null;
}