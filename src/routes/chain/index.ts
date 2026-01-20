// src/routes/chain/index.ts

import { Hono } from "hono";
import triggerRouter from "./trigger";
import templatesRouter from "./templates";
import settingsRouter from "./settings";

const chainRouter = new Hono();

// /api/chain/trigger, /api/chain/cancel, /api/chain/status
chainRouter.route("/", triggerRouter);

// /api/chain/templates
chainRouter.route("/templates", templatesRouter);

// /api/chain/settings
chainRouter.route("/settings", settingsRouter);

export default chainRouter;
