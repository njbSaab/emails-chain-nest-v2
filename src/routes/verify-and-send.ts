// src/routes/verify-and-send.ts

import { Hono } from "hono";
import { redis } from "../lib/redis";
import { renderTemplate } from "../lib/template";
import { sendBrevoEmail } from "../lib/brevo";
import { triggerChain, getClientByDomainAndApp, getChainSettings } from "../lib/chain/chain.service";
import { log } from "../utils/logger";

const router = new Hono();

router.post("/", async (c) => {
  const body = await c.req.json();
  const { 
    domain, 
    email, 
    code, 
    app,
    // Данные для цепочки (опционально)
    userUuid,
    quizId,
    triggerChain: shouldTriggerChain = true,
    ...resultData 
  } = body;

  if (!domain || !email || !code) {
    return c.json({ success: false, error: "domain, email, code обязательны" }, 400);
  }

  const redisKey = `code:${domain}:${email}`;
  const storedEncrypted = await redis.get(redisKey);

  if (!storedEncrypted) {
    return c.json({ success: false, error: "Код устарел или не существует" }, 400);
  }

  const CryptoJS = await import("crypto-js");
  const decrypted = CryptoJS.AES.decrypt(storedEncrypted as string, process.env.SECRET_KEY!)
    .toString(CryptoJS.enc.Utf8);

  if (decrypted !== code.trim()) {
    return c.json({ success: false, error: "Неверный код" }, 400);
  }

  await redis.del(redisKey);

  try {
    // 1. Отправляем результат (стандартная логика — работает всегда)
    const mail = await renderTemplate(domain, "result", resultData, app);
    await sendBrevoEmail({ to: email, ...mail });

    log.info(`Результат отправлен | ${email} | ${domain} | app:${app || 'default'} | ${resultData.score}%`);

    // 2. Цепочка — ТОЛЬКО если app явно указан (не null, не undefined, не пустая строка)
    let chainResult = null;

    if (app && shouldTriggerChain && userUuid && quizId) {
      // app есть → пробуем запустить цепочку
      const client = await getClientByDomainAndApp(domain, app);
      
      if (client) {
        const settings = await getChainSettings(client.id);
        
        if (settings?.enabled !== false) {
          try {
            chainResult = await triggerChain({
              clientId: client.id,
              userUuid,
              email,
              quizId: Number(quizId),
              name: resultData.name,
              templateData: {
                score: resultData.score,
                ...resultData,
              },
            });

            log.info(`Chain triggered | ${domain} | app:${app} | ${email} | status=${chainResult.status}`);
          } catch (chainErr: any) {
            log.error(`Chain trigger failed (non-blocking): ${chainErr.message}`);
          }
        }
      }
    }

    return c.json({ 
      success: true, 
      message: "Результат отправлен!",
      chain: chainResult, // null если app не указан
    });

  } catch (err: any) {
    log.error(`Ошибка отправки результата | ${err.message}`);
    return c.json({ success: false, error: "Не удалось отправить результат" }, 500);
  }
});

export default router;
