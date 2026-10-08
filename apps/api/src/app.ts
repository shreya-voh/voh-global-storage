import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import type { AppDeps } from "./deps";
import { NotFoundError } from "./lib/errors";
import { errorHandler } from "./middleware/errorHandler";
import { internalAuth } from "./middleware/internalAuth";
import { requestId } from "./middleware/requestId";
import { requireSession } from "./middleware/requireSession";
import { archiveRouter } from "./routes/archive";
import { authRouter } from "./routes/auth";
import { downloadsRouter } from "./routes/downloads";
import { filesRouter } from "./routes/files";
import { foldersRouter } from "./routes/folders";
import { healthRouter } from "./routes/health";
import { meRouter } from "./routes/me";
import { summaryRouter } from "./routes/summary";
import { uploadsRouter } from "./routes/uploads";

/**
 * The app is built separately from the server so tests can mount it with supertest
 * without opening a port (same layout as VOH-Work-Assistant).
 */
export function createApp(deps: AppDeps): Express {
  const { env, prisma } = deps;
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", 1); // behind Nginx on the EC2 server
  app.use(helmet());
  // File bytes never go through this API, so a small body limit is correct.
  app.use(express.json({ limit: "1mb" }));
  app.use(requestId);

  // Health first: an unready service must still be able to say so, without a credential.
  app.use(healthRouter(deps));

  // Server-to-server routes. No CORS on purpose: internalAuth rejects anything with an Origin header.
  const internal = express.Router();
  internal.use(internalAuth(env.VOH_INTERNAL_SECRETS));
  internal.use(authRouter(deps));
  app.use("/internal/v1", internal);

  // Browser-facing API (called by the Next server with the user's session token).
  app.use("/api", cors({ origin: env.CORS_ALLOWED_ORIGINS, credentials: true }));
  const api = express.Router();
  api.use(requireSession(prisma, env.JWT_SECRET));
  api.use(meRouter(deps));
  api.use(foldersRouter(deps));
  api.use(filesRouter(deps));
  api.use(uploadsRouter(deps));
  api.use(downloadsRouter(deps));
  api.use(archiveRouter(deps));
  api.use(summaryRouter(deps));
  app.use("/api/v1", api);

  app.use((_req, _res, next) => next(new NotFoundError("Route")));
  app.use(errorHandler);
  return app;
}
