import express from 'express';
import http from 'node:http';
import cookieParser from 'cookie-parser';
import type { DatabaseSync } from 'node:sqlite';
import { loadConfig, type AppConfig } from './config.js';
import { initDatabase } from './db.js';
import {
  buildApiRateLimiter,
  buildAuthRateLimiter,
  buildCorsMiddleware,
  buildSecurityHeaders,
  requireCsrfForCookies
} from './middleware/security.js';
import { createAuthRouter } from './routes/auth.js';
import { createDevicesRouter } from './routes/devices.js';
import { attachRelayWebSocket } from './relay/wsRelay.js';

export interface MackindroServer {
  app: express.Express;
  server: http.Server;
  db: DatabaseSync;
  config: AppConfig;
  close: () => Promise<void>;
}

export function createMackindroServer(overrides?: Partial<AppConfig>): MackindroServer {
  const config = { ...loadConfig(), ...overrides };
  const db = initDatabase(config.dbPath);
  const app = express();

  app.disable('x-powered-by');
  app.use(buildSecurityHeaders());
  app.use(buildCorsMiddleware(config));
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use(requireCsrfForCookies);

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'mackindro-relay', version: '1.0.0' });
  });

  app.use('/api/v1/auth', buildAuthRateLimiter(), createAuthRouter(db, config));
  app.use('/api/v1/devices', buildApiRateLimiter(), createDevicesRouter(db, config));

  // Global error handler (no stack trace leakage)
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err.message === 'CORS origin denied') {
      res.status(403).json({ error: 'Origin not allowed' });
      return;
    }
    res.status(500).json({ error: 'Internal server error' });
  });

  const server = http.createServer(app);
  const wss = attachRelayWebSocket(server, db, config);

  return {
    app,
    server,
    db,
    config,
    close: async () => {
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    }
  };
}

// Start server when run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  const instance = createMackindroServer();
  instance.server.listen(instance.config.port, '127.0.0.1', () => {
    console.log(`Mackindro secure relay listening on http://127.0.0.1:${instance.config.port}`);
  });
}
