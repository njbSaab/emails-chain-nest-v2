// src/lib/chain/chain.service.ts

import Handlebars from "handlebars";
import { db } from "../db";
import { log } from "../../utils/logger";
import type {
  ChainType,
  ChainSettings,
  ChainTemplate,
  ChainJob,
  TriggerChainParams,
  CreateTemplateParams,
  UpdateTemplateParams,
  UpsertTemplateParams,
} from "./chain.types";

// ==================== SETTINGS ====================

export async function getChainSettings(clientId: number): Promise<ChainSettings | null> {
  const [rows] = await db.execute(
    `SELECT * FROM chain_settings WHERE client_id = ? LIMIT 1`,
    [clientId]
  );
  const row = (rows as any[])[0];
  if (!row) return null;

  return {
    ...row,
    default_delays: JSON.parse(row.default_delays || '[1440, 2880, 8640]'),
    enabled: Boolean(row.enabled),
  };
}

export async function createOrUpdateSettings(
  clientId: number,
  data: Partial<Omit<ChainSettings, 'id' | 'client_id'>>
): Promise<void> {
  const existing = await getChainSettings(clientId);

  if (existing) {
    const updates: string[] = [];
    const params: any[] = [];

    if (data.default_delays !== undefined) {
      updates.push('default_delays = ?');
      params.push(JSON.stringify(data.default_delays));
    }
    if (data.merge_window_minutes !== undefined) {
      updates.push('merge_window_minutes = ?');
      params.push(data.merge_window_minutes);
    }
    if (data.min_quizzes_for_general !== undefined) {
      updates.push('min_quizzes_for_general = ?');
      params.push(data.min_quizzes_for_general);
    }
    if (data.enabled !== undefined) {
      updates.push('enabled = ?');
      params.push(data.enabled ? 1 : 0);
    }

    if (updates.length > 0) {
      params.push(clientId);
      await db.execute(
        `UPDATE chain_settings SET ${updates.join(', ')} WHERE client_id = ?`,
        params
      );
    }
  } else {
    await db.execute(
      `INSERT INTO chain_settings (client_id, default_delays, merge_window_minutes, min_quizzes_for_general, enabled)
       VALUES (?, ?, ?, ?, ?)`,
      [
        clientId,
        JSON.stringify(data.default_delays || [1440, 2880, 8640]),
        data.merge_window_minutes ?? 5,
        data.min_quizzes_for_general ?? 2,
        data.enabled !== false ? 1 : 0,
      ]
    );
  }
}

// ==================== TEMPLATES CRUD ====================

/**
 * Получить шаблоны с фильтрацией по app
 */
export async function getTemplates(
  clientId: number, 
  chainType?: ChainType, 
  quizId?: number | null,
  app?: string | null  // NEW
): Promise<ChainTemplate[]> {
  let sql = `SELECT * FROM chain_templates WHERE client_id = ?`;
  const params: any[] = [clientId];

  if (chainType) {
    sql += ` AND chain_type = ?`;
    params.push(chainType);
  }

  // Фильтр по quiz_id
  if (quizId !== undefined) {
    if (quizId === null) {
      sql += ` AND quiz_id IS NULL`;
    } else {
      sql += ` AND quiz_id = ?`;
      params.push(quizId);
    }
  }

  // NEW: Фильтр по app
  if (app !== undefined) {
    if (app === null || app === '') {
      sql += ` AND (app IS NULL OR app = '')`;
    } else {
      sql += ` AND LOWER(TRIM(app)) = ?`;
      params.push(app.trim().toLowerCase());
    }
  }

  sql += ` ORDER BY chain_type, quiz_id, step`;

  const [rows] = await db.execute(sql, params);
  return (rows as any[]).map(row => ({
    ...row,
    active: Boolean(row.active),
  }));
}

export async function getTemplateById(id: number): Promise<ChainTemplate | null> {
  const [rows] = await db.execute(
    `SELECT * FROM chain_templates WHERE id = ? LIMIT 1`,
    [id]
  );
  const row = (rows as any[])[0];
  return row ? { ...row, active: Boolean(row.active) } : null;
}

/**
 * Создать шаблон с app
 */
export async function createTemplate(params: CreateTemplateParams): Promise<number> {
  const [result] = await db.execute(
    `INSERT INTO chain_templates (client_id, chain_type, quiz_id, app, step, delay_minutes, subject, html, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [
      params.clientId,
      params.chainType,
      params.quizId ?? null,
      params.app ?? null,  // NEW
      params.step,
      params.delayMinutes ?? 1440,
      params.subject,
      params.html,
    ]
  );
  return (result as any).insertId;
}

/**
 * NEW: Upsert шаблон по client_id + quiz_id + app + chainType + step
 */
export async function upsertTemplate(params: UpsertTemplateParams): Promise<{ action: 'created' | 'updated'; id: number }> {
  const { clientId, chainType, quizId, app, step, delayMinutes, subject, html } = params;
  
  // Нормализуем app
  const normalizedApp = (app || '').trim().toLowerCase();
  
  // Ищем существующий шаблон
  let searchSql: string;
  let searchParams: any[];
  
  if (quizId === null) {
    // GENERAL шаблон (quiz_id IS NULL)
    if (!normalizedApp) {
      searchSql = `
        SELECT id FROM chain_templates 
        WHERE client_id = ? 
          AND chain_type = ?
          AND quiz_id IS NULL 
          AND (app IS NULL OR app = '')
          AND step = ?
        LIMIT 1
      `;
      searchParams = [clientId, chainType, step];
    } else {
      searchSql = `
        SELECT id FROM chain_templates 
        WHERE client_id = ? 
          AND chain_type = ?
          AND quiz_id IS NULL 
          AND LOWER(TRIM(app)) = ?
          AND step = ?
        LIMIT 1
      `;
      searchParams = [clientId, chainType, normalizedApp, step];
    }
  } else {
    // PERSONAL шаблон (quiz_id = число)
    if (!normalizedApp) {
      searchSql = `
        SELECT id FROM chain_templates 
        WHERE client_id = ? 
          AND chain_type = ?
          AND quiz_id = ? 
          AND (app IS NULL OR app = '')
          AND step = ?
        LIMIT 1
      `;
      searchParams = [clientId, chainType, quizId, step];
    } else {
      searchSql = `
        SELECT id FROM chain_templates 
        WHERE client_id = ? 
          AND chain_type = ?
          AND quiz_id = ? 
          AND LOWER(TRIM(app)) = ?
          AND step = ?
        LIMIT 1
      `;
      searchParams = [clientId, chainType, quizId, normalizedApp, step];
    }
  }

  log.info(`Upsert search: ${searchSql}`);
  log.info(`Upsert params: ${JSON.stringify(searchParams)}`);

  const [existing] = await db.execute(searchSql, searchParams);
  
  if ((existing as any[]).length === 0) {
    // Создаём новый
    const [result] = await db.execute(
      `INSERT INTO chain_templates (client_id, chain_type, quiz_id, app, step, delay_minutes, subject, html, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [clientId, chainType, quizId, app || null, step, delayMinutes ?? 1440, subject, html]
    );
    
    const newId = (result as any).insertId;
    log.info(`CREATED chain template id=${newId}`);
    
    return { action: 'created', id: newId };
  }
  
  // Обновляем существующий
  const templateId = (existing as any[])[0].id;
  
  await db.execute(
    `UPDATE chain_templates 
     SET delay_minutes = ?, subject = ?, html = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [delayMinutes ?? 1440, subject, html, templateId]
  );
  
  log.info(`UPDATED chain template id=${templateId}`);
  
  return { action: 'updated', id: templateId };
}

/**
 * NEW: Bulk upsert всей цепочки (несколько steps за раз)
 */
export async function upsertChainTemplates(
  clientId: number,
  chainType: ChainType,
  quizId: number | null,
  app: string | null,
  templates: Array<{
    step: number;
    delayMinutes?: number;
    subject: string;
    html: string;
  }>
): Promise<{ created: number; updated: number; ids: number[] }> {
  let created = 0;
  let updated = 0;
  const ids: number[] = [];

  for (const tmpl of templates) {
    const result = await upsertTemplate({
      clientId,
      chainType,
      quizId,
      app,
      step: tmpl.step,
      delayMinutes: tmpl.delayMinutes,
      subject: tmpl.subject,
      html: tmpl.html,
    });
    
    if (result.action === 'created') created++;
    else updated++;
    
    ids.push(result.id);
  }

  return { created, updated, ids };
}

export async function updateTemplate(id: number, params: UpdateTemplateParams): Promise<boolean> {
  const updates: string[] = [];
  const values: any[] = [];

  if (params.delayMinutes !== undefined) {
    updates.push('delay_minutes = ?');
    values.push(params.delayMinutes);
  }
  if (params.subject !== undefined) {
    updates.push('subject = ?');
    values.push(params.subject);
  }
  if (params.html !== undefined) {
    updates.push('html = ?');
    values.push(params.html);
  }
  if (params.active !== undefined) {
    updates.push('active = ?');
    values.push(params.active ? 1 : 0);
  }

  if (updates.length === 0) return false;

  updates.push('updated_at = CURRENT_TIMESTAMP');
  values.push(id);

  const [result] = await db.execute(
    `UPDATE chain_templates SET ${updates.join(', ')} WHERE id = ?`,
    values
  );
  return (result as any).affectedRows > 0;
}

export async function deleteTemplate(id: number): Promise<boolean> {
  await db.execute(
    `UPDATE chain_jobs SET status = 'cancelled' WHERE template_id = ? AND status = 'pending'`,
    [id]
  );

  const [result] = await db.execute(
    `DELETE FROM chain_templates WHERE id = ?`,
    [id]
  );
  return (result as any).affectedRows > 0;
}

// ==================== CHAIN TRIGGER LOGIC ====================

export async function triggerChain(params: TriggerChainParams): Promise<{
  status: 'new_personal' | 'merged_to_general' | 'extended_personal' | 'disabled' | 'no_templates';
  quizId?: number;
  quizCount?: number;
}> {
  const { clientId, userUuid, email, quizId, app, name, templateData } = params;  // app added
  const now = new Date();

  let settings = await getChainSettings(clientId);
  if (!settings) {
    await createOrUpdateSettings(clientId, {});
    settings = await getChainSettings(clientId);
  }

  if (!settings?.enabled) {
    log.info(`Chain disabled for client=${clientId}`);
    return { status: 'disabled' };
  }

  const windowExpiresAt = new Date(now.getTime() + settings.merge_window_minutes * 60 * 1000);

  const [activeWindowRows] = await db.execute(
    `SELECT * FROM chain_jobs 
     WHERE user_uuid = ? 
       AND client_id = ?
       AND merge_window_expires_at > ?
       AND status = 'pending'
       AND root_quiz_id IS NOT NULL
     ORDER BY id DESC LIMIT 1`,
    [userUuid, clientId, now]
  );
  const activeWindow = (activeWindowRows as ChainJob[])[0];

  if (activeWindow) {
    const rootQuizId = activeWindow.root_quiz_id!;

    const [countRows] = await db.execute(
      `SELECT COUNT(DISTINCT quiz_id) as cnt FROM chain_jobs 
       WHERE user_uuid = ? 
         AND client_id = ?
         AND root_quiz_id = ?
         AND status = 'pending'`,
      [userUuid, clientId, rootQuizId]
    );
    let quizCount = ((countRows as any[])[0]?.cnt || 0) + 1;

    if (quizCount >= settings.min_quizzes_for_general) {
      await cancelPendingJobs(userUuid, clientId, rootQuizId);
      await startGeneralChain({
        clientId,
        userUuid,
        email,
        rootQuizId,
        quizCount,
        windowExpiresAt,
        app,  // NEW
        name,
        templateData,
        settings,
      });
      log.info(`Chain merged to GENERAL | user=${userUuid} | count=${quizCount}`);
      return { status: 'merged_to_general', quizCount };
    } else {
      await db.execute(
        `UPDATE chain_jobs 
         SET merge_window_expires_at = ?
         WHERE user_uuid = ? AND client_id = ? AND root_quiz_id = ? AND status = 'pending' AND merge_window_expires_at IS NOT NULL`,
        [windowExpiresAt, userUuid, clientId, rootQuizId]
      );
      log.info(`Chain extended PERSONAL | user=${userUuid} | count=${quizCount}`);
      return { status: 'extended_personal', quizCount };
    }
  } else {
    const created = await startPersonalChain({
      clientId,
      userUuid,
      email,
      quizId,
      windowExpiresAt,
      app,  // NEW
      name,
      templateData,
      settings,
    });

    if (!created) {
      return { status: 'no_templates', quizId };
    }

    log.info(`Chain started PERSONAL | user=${userUuid} | quizId=${quizId}`);
    return { status: 'new_personal', quizId };
  }
}

async function startPersonalChain(params: {
  clientId: number;
  userUuid: string;
  email: string;
  quizId: number;
  windowExpiresAt: Date;
  app?: string;  // NEW
  name?: string;
  templateData?: Record<string, any>;
  settings: ChainSettings;
}): Promise<boolean> {
  const { clientId, userUuid, email, quizId, windowExpiresAt, app, name, templateData, settings } = params;

  // Ищем PERSONAL шаблоны для этого quizId И app
  const templates = await getTemplates(clientId, 'PERSONAL', quizId, app);

  if (templates.length === 0) {
    log.warn(`No PERSONAL templates for client=${clientId}, quiz=${quizId}, app=${app} → trying GENERAL`);
    return startGeneralChain({
      clientId,
      userUuid,
      email,
      rootQuizId: quizId,
      quizCount: 1,
      windowExpiresAt,
      app,
      name,
      templateData,
      settings,
    });
  }

  await createChainJobs({
    clientId,
    userUuid,
    email,
    templates,
    chainType: 'PERSONAL',
    quizId,
    rootQuizId: quizId,
    quizCount: 1,
    windowExpiresAt,
    name,
    templateData,
    settings,
  });

  return true;
}

async function startGeneralChain(params: {
  clientId: number;
  userUuid: string;
  email: string;
  rootQuizId: number;
  quizCount: number;
  windowExpiresAt: Date;
  app?: string;  // NEW
  name?: string;
  templateData?: Record<string, any>;
  settings: ChainSettings;
}): Promise<boolean> {
  const { clientId, userUuid, email, rootQuizId, quizCount, windowExpiresAt, app, name, templateData, settings } = params;

  // Ищем GENERAL шаблоны (quiz_id = NULL) для данного app
  const templates = await getTemplates(clientId, 'GENERAL', null, app);

  if (templates.length === 0) {
    log.warn(`No GENERAL templates for client=${clientId}, app=${app}`);
    return false;
  }

  await createChainJobs({
    clientId,
    userUuid,
    email,
    templates,
    chainType: 'GENERAL',
    quizId: null,
    rootQuizId,
    quizCount,
    windowExpiresAt,
    name,
    templateData,
    settings,
  });

  return true;
}

async function createChainJobs(params: {
  clientId: number;
  userUuid: string;
  email: string;
  templates: ChainTemplate[];
  chainType: ChainType;
  quizId: number | null;
  rootQuizId: number;
  quizCount: number;
  windowExpiresAt: Date;
  name?: string;
  templateData?: Record<string, any>;
  settings: ChainSettings;
}): Promise<void> {
  const {
    clientId,
    userUuid,
    email,
    templates,
    chainType,
    quizId,
    rootQuizId,
    quizCount,
    windowExpiresAt,
    name,
    templateData,
    settings,
  } = params;

  const now = Date.now();
  const activeTemplates = templates.filter(t => t.active);

  for (let i = 0; i < activeTemplates.length; i++) {
    const tmpl = activeTemplates[i]!;

    const defaultDelay = settings.default_delays[i] ?? settings.default_delays[settings.default_delays.length - 1] ?? 1440;
    const delayMinutes = tmpl.delay_minutes || defaultDelay;
    const scheduledAt = new Date(now + delayMinutes * 60 * 1000);

    const data = {
      name: name || 'друг',
      quizCount,
      quizId,
      ...templateData,
    };

    await db.execute(
      `INSERT INTO chain_jobs 
       (client_id, user_uuid, email, template_id, chain_type, quiz_id, root_quiz_id, quiz_count, template_data, scheduled_at, status, merge_window_expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [
        clientId,
        userUuid,
        email,
        tmpl.id,
        chainType,
        quizId,
        i === 0 ? rootQuizId : null,
        quizCount,
        JSON.stringify(data),
        scheduledAt,
        i === 0 ? windowExpiresAt : null,
      ]
    );

    log.info(`Job created | ${chainType} step=${tmpl.step} | +${delayMinutes}min | user=${userUuid}`);
  }
}

async function cancelPendingJobs(userUuid: string, clientId: number, rootQuizId: number): Promise<void> {
  const [result] = await db.execute(
    `UPDATE chain_jobs 
     SET status = 'cancelled'
     WHERE user_uuid = ? AND client_id = ? AND root_quiz_id = ? AND status = 'pending'`,
    [userUuid, clientId, rootQuizId]
  );
  log.info(`Cancelled ${(result as any).affectedRows} pending jobs for user=${userUuid}`);
}

// ==================== JOBS MANAGEMENT ====================

export async function getJobsByUser(userUuid: string, clientId: number): Promise<ChainJob[]> {
  const [rows] = await db.execute(
    `SELECT * FROM chain_jobs WHERE user_uuid = ? AND client_id = ? ORDER BY scheduled_at DESC`,
    [userUuid, clientId]
  );
  return rows as ChainJob[];
}

export async function cancelUserChain(userUuid: string, clientId: number): Promise<number> {
  const [result] = await db.execute(
    `UPDATE chain_jobs SET status = 'cancelled' WHERE user_uuid = ? AND client_id = ? AND status = 'pending'`,
    [userUuid, clientId]
  );
  return (result as any).affectedRows;
}

// ==================== HELPERS ====================

export async function getClientByDomainAndApp(domain: string, app?: string | null): Promise<{ id: number; from_email: string; from_name: string; app: string | null } | null> {
  let sql = `SELECT id, from_email, from_name, app FROM clients WHERE domain = ? AND active = 1`;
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

// NEW: Получить клиента только по domain (без учёта app)
export async function getClientByDomain(domain: string): Promise<{ id: number; from_email: string; from_name: string; app: string | null } | null> {
  const [rows] = await db.execute(
    `SELECT id, from_email, from_name, app FROM clients WHERE domain = ? AND active = 1 LIMIT 1`,
    [domain]
  );
  return (rows as any[])[0] || null;
}


// ==================== TEMPLATES CRUD ====================

/**
 * УПРОЩЁННЫЙ: Получить шаблоны по app + quizId (без client_id)
 */
export async function getTemplatesByAppAndQuiz(
  app: string,
  quizId: number,
  chainType?: ChainType
): Promise<ChainTemplate[]> {
  const normalizedApp = (app || '').trim().toLowerCase();
  
  let sql = `SELECT * FROM chain_templates WHERE LOWER(TRIM(app)) = ? AND quiz_id = ?`;
  const params: any[] = [normalizedApp, quizId];

  if (chainType) {
    sql += ` AND chain_type = ?`;
    params.push(chainType);
  }

  sql += ` ORDER BY chain_type, step`;

  console.log('getTemplatesByAppAndQuiz SQL:', sql);
  console.log('getTemplatesByAppAndQuiz params:', params);

  const [rows] = await db.execute(sql, params);
  return (rows as any[]).map(row => ({
    ...row,
    active: Boolean(row.active),
  }));
}

/**
 * УПРОЩЁННЫЙ: Upsert шаблон по app + quizId + chainType + step
 */
export async function upsertTemplateByAppAndQuiz(params: {
  app: string;
  quizId: number;
  chainType: ChainType;
  step: number;
  delayMinutes?: number;
  subject: string;
  html: string;
  clientId?: number;  // Опционально, для создания новых
}): Promise<{ action: 'created' | 'updated'; id: number }> {
  const { app, quizId, chainType, step, delayMinutes, subject, html, clientId } = params;
  
  const normalizedApp = (app || '').trim().toLowerCase();
  
  // Ищем существующий шаблон
  const searchSql = `
    SELECT id, client_id FROM chain_templates 
    WHERE LOWER(TRIM(app)) = ? 
      AND quiz_id = ?
      AND chain_type = ?
      AND step = ?
    LIMIT 1
  `;
  const searchParams = [normalizedApp, quizId, chainType, step];

  log.info(`Upsert search SQL: ${searchSql}`);
  log.info(`Upsert search params: ${JSON.stringify(searchParams)}`);

  const [existing] = await db.execute(searchSql, searchParams);
  
  if ((existing as any[]).length === 0) {
    // Создаём новый — нужен client_id
    if (!clientId) {
      throw new Error('clientId обязателен для создания нового шаблона');
    }
    
    const [result] = await db.execute(
      `INSERT INTO chain_templates (client_id, chain_type, quiz_id, app, step, delay_minutes, subject, html, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [clientId, chainType, quizId, app, step, delayMinutes ?? 1440, subject, html]
    );
    
    const newId = (result as any).insertId;
    log.info(`CREATED chain template id=${newId} | app=${app} | quizId=${quizId}`);
    
    return { action: 'created', id: newId };
  }
  
  // Обновляем существующий
  const templateId = (existing as any[])[0].id;
  
  await db.execute(
    `UPDATE chain_templates 
     SET delay_minutes = ?, subject = ?, html = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [delayMinutes ?? 1440, subject, html, templateId]
  );
  
  log.info(`UPDATED chain template id=${templateId} | app=${app} | quizId=${quizId}`);
  
  return { action: 'updated', id: templateId };
}

/**
 * УПРОЩЁННЫЙ: Bulk upsert по app + quizId
 */
export async function upsertChainTemplatesByAppAndQuiz(
  app: string,
  quizId: number,
  chainType: ChainType,
  templates: Array<{
    step: number;
    delayMinutes?: number;
    subject: string;
    html: string;
  }>,
  clientId?: number
): Promise<{ created: number; updated: number; ids: number[] }> {
  let created = 0;
  let updated = 0;
  const ids: number[] = [];

  let resolvedClientId = clientId;

  if (!resolvedClientId) {
    const existing = await getTemplatesByAppAndQuiz(app, quizId);
    if (existing.length > 0) {
      resolvedClientId = existing[0].client_id;
    } else {
      throw new Error('Не удалось определить client_id: нет существующих шаблонов и clientId не передан');
    }
  }

  for (const tmpl of templates) {
    const result = await upsertTemplateByAppAndQuiz({
      app,
      quizId,
      chainType,
      step: tmpl.step,
      delayMinutes: tmpl.delayMinutes,
      subject: tmpl.subject,
      html: tmpl.html,
      clientId: resolvedClientId,
    });

    if (result.action === 'created') created++;
    else updated++;

    ids.push(result.id);
  }

  return { created, updated, ids };
}