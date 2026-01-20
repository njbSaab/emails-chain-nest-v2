// src/routes/chain/settings.ts

import { Hono } from "hono";
import {
  getChainSettings,
  createOrUpdateSettings,
  getClientByDomainAndApp,
} from "../../lib/chain/chain.service";
import { log } from "../../utils/logger";

const router = new Hono();

/**
 * GET /api/chain/settings
 * Получить настройки цепочки для клиента
 * 
 * Query:
 *   domain: string
 *   app?: string
 */
router.get("/", async (c) => {
  try {
    const domain = c.req.query("domain");
    const app = c.req.query("app");

    if (!domain) {
      return c.json({ success: false, error: "domain обязателен" }, 400);
    }

    const client = await getClientByDomainAndApp(domain, app);
    if (!client) {
      return c.json({ success: false, error: "Client не найден" }, 404);
    }

    let settings = await getChainSettings(client.id);

    // Если настроек нет — возвращаем дефолты
    if (!settings) {
      settings = {
        id: 0,
        client_id: client.id,
        default_delays: [1440, 2880, 8640], // 24ч, 48ч, 144ч
        merge_window_minutes: 5,
        min_quizzes_for_general: 2,
        enabled: true,
      };
    }

    return c.json({
      success: true,
      clientId: client.id,
      settings,
    });

  } catch (err: any) {
    log.error(`Get settings error: ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});

/**
 * PUT /api/chain/settings
 * Обновить настройки цепочки
 * 
 * Body:
 * {
 *   domain: string;
 *   app?: string;
 *   defaultDelays?: number[];       // массив задержек в минутах
 *   mergeWindowMinutes?: number;    // окно объединения
 *   minQuizzesForGeneral?: number;  // мин. квизов для GENERAL
 *   enabled?: boolean;              // включить/выключить цепочки
 * }
 */
router.put("/", async (c) => {
  try {
    const body = await c.req.json();
    const { domain, app, defaultDelays, mergeWindowMinutes, minQuizzesForGeneral, enabled } = body;

    if (!domain) {
      return c.json({ success: false, error: "domain обязателен" }, 400);
    }

    const client = await getClientByDomainAndApp(domain, app);
    if (!client) {
      return c.json({ success: false, error: "Client не найден" }, 404);
    }

    // Валидация
    if (defaultDelays !== undefined) {
      if (!Array.isArray(defaultDelays) || defaultDelays.some(d => typeof d !== 'number' || d < 1)) {
        return c.json({
          success: false,
          error: "defaultDelays должен быть массивом положительных чисел (минуты)",
        }, 400);
      }
    }

    if (mergeWindowMinutes !== undefined && (typeof mergeWindowMinutes !== 'number' || mergeWindowMinutes < 1)) {
      return c.json({
        success: false,
        error: "mergeWindowMinutes должен быть положительным числом",
      }, 400);
    }

    if (minQuizzesForGeneral !== undefined && (typeof minQuizzesForGeneral !== 'number' || minQuizzesForGeneral < 1)) {
      return c.json({
        success: false,
        error: "minQuizzesForGeneral должен быть положительным числом",
      }, 400);
    }

    await createOrUpdateSettings(client.id, {
      default_delays: defaultDelays,
      merge_window_minutes: mergeWindowMinutes,
      min_quizzes_for_general: minQuizzesForGeneral,
      enabled,
    });

    log.info(`Settings updated | client=${client.id} | ${domain}${app ? ` (app: ${app})` : ''}`);

    // Возвращаем обновлённые настройки
    const settings = await getChainSettings(client.id);

    return c.json({
      success: true,
      message: "Настройки обновлены",
      settings,
    });

  } catch (err: any) {
    log.error(`Update settings error: ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});

export default router;
