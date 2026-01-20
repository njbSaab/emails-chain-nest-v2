// src/lib/shutdown.ts
// Централизованный graceful shutdown

import { log } from "../utils/logger";

type ShutdownHandler = () => void | Promise<void>;

const handlers: ShutdownHandler[] = [];
let isShuttingDown = false;

/**
 * Регистрирует функцию для вызова при shutdown
 */
export function onShutdown(handler: ShutdownHandler): void {
  handlers.push(handler);
}

/**
 * Запускает graceful shutdown
 */
async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) {
    log.warn(`Повторный ${signal} — принудительный выход`);
    process.exit(1);
  }

  isShuttingDown = true;
  log.info(`${signal}: начинаем graceful shutdown...`);

  // Выполняем все handlers
  for (const handler of handlers) {
    try {
      await handler();
    } catch (err: any) {
      log.error(`Shutdown handler error: ${err.message}`);
    }
  }

  log.info("Shutdown завершён");
  process.exit(0);
}

// Регистрируем обработчики сигналов ОДИН раз
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));