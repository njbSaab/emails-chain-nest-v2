import { Hono } from "hono";
import CryptoJS from "crypto-js";
import { renderTemplate } from "../lib/template";
import { sendBrevoEmail } from "../lib/brevo";
import { log } from "../utils/logger";
import { redis } from "../lib/redis";

const router = new Hono();

router.post("/", async (c) => {
  const { domain, email, app } = await c.req.json();

  if (!domain || !email) {
    return c.json({ success: false, error: "domain и email обязательны" }, 400);
  }

  // Нормализуем app: null/undefined → undefined для дефолтного поведения
  const normalizedApp = app || undefined;

  log.info(`Запрос кода | ${email} | ${domain} | app: ${normalizedApp || 'default'}`);

  try {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const encrypted = CryptoJS.AES.encrypt(code, process.env.SECRET_KEY!).toString();

    const mail = await renderTemplate(domain, "code", { code }, normalizedApp);

    await sendBrevoEmail({ to: email, ...mail });
    await redis.set(`code:${domain}:${email}`, encrypted, { ex: 600 });

    return c.json({ success: true });
  } catch (err: any) {
    log.error(`send-code ошибка | ${domain} | ${email} | app:${normalizedApp || 'default'} | ${err.message}`);
    return c.json({ success: false, error: "Не удалось отправить" }, 500);
  }
});

export default router;