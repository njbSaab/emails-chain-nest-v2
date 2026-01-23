import { Hono } from "hono";
import { redis } from "../lib/redis";
import { renderTemplate } from "../lib/template";
import { sendBrevoEmail } from "../lib/brevo";
import { triggerChain, getClientByDomainAndApp, getChainSettings } from "../lib/chain/chain.service";
import { log } from "../utils/logger";

const router = new Hono();

router.post("/", async (c) => {
  const body = await c.req.json();
  log.info(`=== verify-and-send REQUEST ===`);
  log.info(`Body: ${JSON.stringify(body)}`);

  const { 
    domain, 
    email, 
    code, 
    app,
    userUuid,
    quizId,
    triggerChain: shouldTriggerChain = true,
    ...resultData 
  } = body;

  // Нормализация
  const normalizedApp = app || null;
  const normalizedQuizId = quizId ? Number(quizId) : null;

  log.info(`Normalized: domain=${domain}, app=${normalizedApp}, quizId=${normalizedQuizId}`);
  log.info(`resultData: ${JSON.stringify(resultData)}`);

  if (!domain || !email || !code) {
    return c.json({ success: false, error: "domain, email, code обязательны" }, 400);
  }

  // Проверка кода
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
    // Отправляем результат — передаём app и quizId
    const mail = await renderTemplate(domain, "result", resultData, normalizedApp, normalizedQuizId);
    await sendBrevoEmail({ to: email, ...mail });

    log.info(`Результат отправлен | ${email} | ${domain} | app:${normalizedApp || 'NULL'} | quizId:${normalizedQuizId || 'NULL'}`);

    // Цепочка — только если есть app + userUuid + quizId
    let chainResult = null;

    if (normalizedApp && shouldTriggerChain && userUuid && normalizedQuizId) {
      const client = await getClientByDomainAndApp(domain, normalizedApp);
      
      if (client) {
        const settings = await getChainSettings(client.id);
        
        if (settings?.enabled !== false) {
          try {
            chainResult = await triggerChain({
              clientId: client.id,
              userUuid,
              email,
              quizId: normalizedQuizId,
              name: resultData.name,
              templateData: {
                score: resultData.score,
                ...resultData,
              },
            });

            log.info(`Chain triggered | ${domain} | app:${normalizedApp} | ${email} | status=${chainResult.status}`);
          } catch (chainErr: any) {
            log.error(`Chain trigger failed: ${chainErr.message}`);
          }
        }
      }
    }

    return c.json({ 
      success: true, 
      message: "Результат отправлен!",
      chain: chainResult,
    });

  } catch (err: any) {
    log.error(`Ошибка отправки результата | ${err.message}`);
    return c.json({ success: false, error: err.message }, 500);
  }
});

export default router;