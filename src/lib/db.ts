// src/lib/db.ts — РАБОЧАЯ ВЕРСИЯ БЕЗ DRIZZLE (рекомендую навсегда)

import mysql from "mysql2/promise";
import { log } from "../utils/logger";

if (!process.env.DATABASE_URL) {
  log.error("DATABASE_URL не найден в .env");
  process.exit(1);
}

export const db = mysql.createPool(process.env.DATABASE_URL);

