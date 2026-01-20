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

export async function getTemplates(clientId: number, chainType?: ChainType, quizId?: number | null): Promise<ChainTemplate[]> {
  let sql = `SELECT * FROM chain_templates WHERE client_id = ?`;
  const params: any[] = [clientId];

  if (chainType) {
    sql += ` AND chain_type = ?`;
    params.push(chainType);
  }

  if (quizId !== undefined) {
    if (quizId === null) {
      sql += ` AND quiz_id IS NULL`;
    } else {
      sql += ` AND quiz_id = ?`;
      params.push(quizId);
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

export async function createTemplate(params: CreateTemplateParams): Promise<number> {
  const [result] = await db.execute(
    `INSERT INTO chain_templates (client_id, chain_type, quiz_id, step, delay_minutes, subject, html, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
    [
      params.clientId,
      params.chainType,
      params.quizId ?? null,
      params.step,
      params.delayMinutes ?? 1440,
      params.subject,
      params.html,
    ]
  );
  return (result as any).insertId;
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
  // Сначала отменяем связанные pending jobs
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
  const { clientId, userUuid, email, quizId, name, templateData } = params;
  const now = new Date();

  // 1. Проверяем настройки
  let settings = await getChainSettings(clientId);
  if (!settings) {
    // Создаём дефолтные настройки
    await createOrUpdateSettings(clientId, {});
    settings = await getChainSettings(clientId);
  }

  if (!settings?.enabled) {
    log.info(`Chain disabled for client=${clientId}`);
    return { status: 'disabled' };
  }

  const windowExpiresAt = new Date(now.getTime() + settings.merge_window_minutes * 60 * 1000);

  // 2. Ищем активное окно (pending job с не истёкшим merge_window)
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

    // Считаем уникальные квизы за окно
    const [countRows] = await db.execute(
      `SELECT COUNT(DISTINCT quiz_id) as cnt FROM chain_jobs 
       WHERE user_uuid = ? 
         AND client_id = ?
         AND root_quiz_id = ?
         AND status = 'pending'`,
      [userUuid, clientId, rootQuizId]
    );
    let quizCount = ((countRows as any[])[0]?.cnt || 0) + 1; // +1 за текущий

    if (quizCount >= settings.min_quizzes_for_general) {
      // ПЕРЕКЛЮЧАЕМСЯ НА GENERAL
      await cancelPendingJobs(userUuid, clientId, rootQuizId);
      await startGeneralChain({
        clientId,
        userUuid,
        email,
        rootQuizId,
        quizCount,
        windowExpiresAt,
        name,
        templateData,
        settings,
      });
      log.info(`Chain merged to GENERAL | user=${userUuid} | count=${quizCount}`);
      return { status: 'merged_to_general', quizCount };
    } else {
      // Продлеваем окно, остаёмся в PERSONAL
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
    // Новая PERSONAL цепочка
    const created = await startPersonalChain({
      clientId,
      userUuid,
      email,
      quizId,
      windowExpiresAt,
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
  name?: string;
  templateData?: Record<string, any>;
  settings: ChainSettings;
}): Promise<boolean> {
  const { clientId, userUuid, email, quizId, windowExpiresAt, name, templateData, settings } = params;

  // Ищем PERSONAL шаблоны для этого quizId
  const templates = await getTemplates(clientId, 'PERSONAL', quizId);

  if (templates.length === 0) {
    log.warn(`No PERSONAL templates for client=${clientId}, quiz=${quizId} → trying GENERAL`);
    // Fallback на GENERAL
    return startGeneralChain({
      clientId,
      userUuid,
      email,
      rootQuizId: quizId,
      quizCount: 1,
      windowExpiresAt,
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
  name?: string;
  templateData?: Record<string, any>;
  settings: ChainSettings;
}): Promise<boolean> {
  const { clientId, userUuid, email, rootQuizId, quizCount, windowExpiresAt, name, templateData, settings } = params;

  // Ищем GENERAL шаблоны (quiz_id = NULL)
  const templates = await getTemplates(clientId, 'GENERAL', null);

  if (templates.length === 0) {
    log.warn(`No GENERAL templates for client=${clientId}`);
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
    const tmpl = activeTemplates[i];

    // Задержка: берём из шаблона или из дефолтных настроек
    const delayMinutes = tmpl.delay_minutes || settings.default_delays[i] || settings.default_delays[settings.default_delays.length - 1];
    const scheduledAt = new Date(now + delayMinutes * 60 * 1000);

    // Данные для шаблона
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
        i === 0 ? rootQuizId : null, // только первый job хранит root для merge window
        quizCount,
        JSON.stringify(data),
        scheduledAt,
        i === 0 ? windowExpiresAt : null, // только первый job имеет merge window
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

export async function getClientByDomainAndApp(domain: string, app?: string | null): Promise<{ id: number; from_email: string; from_name: string } | null> {
  let sql = `SELECT id, from_email, from_name FROM clients WHERE domain = ? AND active = 1`;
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
