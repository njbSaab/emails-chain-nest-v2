// src/index.ts

import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import codeRouter from "./routes/code";
import verifyAndSendRouter from "./routes/verify-and-send";
import chainRouter from "./routes/chain";
import templatesRouter from "./routes/templates";
import { startScheduler } from "./lib/chain/chain.scheduler";
import { log } from "./utils/logger";

const app = new Hono();

// CORS
app.use("*", cors({
  origin: "*",
  allowHeaders: ["Content-Type", "Authorization"],
  allowMethods: ["POST", "GET", "PUT", "DELETE", "OPTIONS"],
  exposeHeaders: ["Content-Length"],
  maxAge: 600,
  credentials: true,
}));

// Logger
app.use("*", logger((msg) => log.info(msg)));

// Health check
app.get("/", (c) =>
  c.text(`
    Universal Email Service — РАБОТАЕТ!
    Время: ${new Date().toLocaleString("ru-RU")}
    
    === Базовые эндпоинты ===
    POST /api/send-code          — отправить код верификации
    POST /api/verify-and-send    — проверить код + отправить результат
    
    === Стандартные шаблоны (code/result) ===
    GET    /api/templates              — список шаблонов клиента
    GET    /api/templates/:id          — получить шаблон по ID
    POST   /api/templates              — создать шаблон
    PUT    /api/templates/:id          — обновить шаблон по ID
    PUT    /api/templates/by-client    — обновить по domain+app+type
    DELETE /api/templates/:id          — удалить шаблон
    
    === Цепочки писем ===
    POST   /api/chain/trigger    — запустить цепочку вручную
    POST   /api/chain/cancel     — отменить цепочку для юзера
    GET    /api/chain/status     — статус цепочки юзера
    
    === Шаблоны цепочек (CRUD) ===
    GET    /api/chain/templates           — список шаблонов цепочек
    GET    /api/chain/templates/:id       — получить шаблон цепочки
    POST   /api/chain/templates           — создать шаблон цепочки
    PUT    /api/chain/templates/:id       — обновить шаблон цепочки
    DELETE /api/chain/templates/:id       — удалить шаблон цепочки
    
    === Настройки цепочек ===
    GET    /api/chain/settings   — получить настройки
    PUT    /api/chain/settings   — обновить настройки
  `)
);

// Базовые роуты
app.route("/api/send-code", codeRouter);
app.route("/api/verify-and-send", verifyAndSendRouter);

// Стандартные шаблоны (code/result)
app.route("/api/templates", templatesRouter);

// Роуты цепочек
app.route("/api/chain", chainRouter);

// Запускаем scheduler для обработки отложенных писем
startScheduler();

export default {
  port: Number(process.env.PORT) || 3500,
  fetch: app.fetch,
};