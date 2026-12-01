import path from 'path';
import http from 'http';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import type { Pool } from 'pg';
import {
  GetServiceByIdUseCase,
  ListApprovedServicesUseCase,
  QuoteEscrowUseCase
} from './server/application/catalogUseCases';
import {
  EnsureConversationUseCase,
  ListConversationsUseCase,
  SendChatMessageUseCase
} from './server/application/chatUseCases';
import { DispatchOrderNotificationsUseCase } from './server/application/dispatchUseCases';
import {
  GetCulqiConfigUseCase,
  ListCulqiTransactionsUseCase,
  ProcessCulqiChargeUseCase
} from './server/application/paymentUseCases';
import type {
  ChatRepository,
  CulqiTransactionRepository,
  DispatchLogRepository
} from './server/domain/ports';
import { LruTtlCache } from './server/infrastructure/cache/lruTtlCache';
import { CulqiPaymentGateway } from './server/infrastructure/gateways/culqiGateway';
import { MultiChannelNotificationDispatcher } from './server/infrastructure/gateways/notificationDispatcher';
import {
  JsonChatRepository,
  JsonCulqiTransactionRepository,
  JsonDispatchLogRepository
} from './server/infrastructure/persistence/jsonRepositories';
import {
  checkDatabaseConnection,
  closePostgresPool,
  createPostgresPool
} from './server/infrastructure/persistence/postgresPool';
import {
  PostgresChatRepository,
  PostgresCulqiTransactionRepository,
  PostgresDispatchLogRepository
} from './server/infrastructure/persistence/postgresRepositories';
import { createSecurityAndRateLimitMiddleware } from './server/presentation/middleware/securityAndRateLimit';
import { createApiRouter } from './server/presentation/routes/apiRoutes';
import { ChatSocketServer } from './server/presentation/ws/chatSocketServer';

export type {
  CulqiTransactionRecord,
  ServerChatMessage,
  ServerConversation
} from './server/domain/entities';

dotenv.config();

const PRODUCTION_ALLOWED_ORIGINS = new Set([
  'https://trabajaya-ya.bid',
  'https://www.trabajaya-ya.bid',
  'https://api.trabajaya-ya.bid'
]);

const LOCAL_DEV_ORIGIN_REGEX = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  if (PRODUCTION_ALLOWED_ORIGINS.has(origin)) return true;
  if (process.env.NODE_ENV !== 'production' && LOCAL_DEV_ORIGIN_REGEX.test(origin)) {
    return true;
  }
  return false;
}

const PORT = Number(process.env.PORT || 3000);

/**
 * Composition Root (Patrón Factory + Inyección de Dependencias — Clean Architecture)
 * Ensambla las capas Dominio <- Aplicación <- Infraestructura <- Presentación.
 */
export async function createAppServer(options?: {
  dataDir?: string;
  attachFrontend?: boolean;
  pool?: Pool;
  usePostgres?: boolean;
}) {
  const activeDataDir = path.resolve(
    options?.dataDir || process.env.CONECTA_DATA_DIR || path.join(process.cwd(), '.data')
  );

  const app = express();

  app.disable('x-powered-by');

  // CORS: permitir solicitudes desde el frontend oficial de TrabajaYa Perú (y entorno local en dev/test).
  const corsOptions: cors.CorsOptions = {
    origin: (origin, callback) => {
      callback(null, isAllowedOrigin(origin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'If-None-Match'],
    exposedHeaders: ['ETag', 'X-Cache', 'X-Instance-Id', 'X-RateLimit-Limit', 'X-RateLimit-Remaining'],
    optionsSuccessStatus: 204
  };

  app.use(cors(corsOptions));
  app.options('*', cors(corsOptions));

  app.use(express.json({ limit: '2mb' }));

  app.use(
    createSecurityAndRateLimitMiddleware({
      instanceId: process.env.INSTANCE_ID || 'trabajaya-node-1',
      rateLimitMax: Number(process.env.RATE_LIMIT_MAX_REQ ?? 600),
      rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000)
    })
  );

  // Capa 3 — Infraestructura (Adaptadores concretos implementando puertos de Dominio)
  // Si se pasa `dataDir` explícito o `CONECTA_DATA_DIR` (pruebas/benchmarks/E2E aislados), se usa JSON
  // para nunca tocar PostgreSQL de producción salvo que se pase `pool` o `usePostgres: true`.
  const hasExplicitPool = Boolean(options?.pool);
  const hasExplicitDataDir = Boolean(options?.dataDir);
  const hasEnvDataDir = Boolean((process.env.CONECTA_DATA_DIR || '').trim());
  const hasDatabaseUrl = Boolean((process.env.DATABASE_URL || '').trim());
  const shouldUsePostgres =
    hasExplicitPool ||
    options?.usePostgres === true ||
    (options?.usePostgres !== false && !hasExplicitDataDir && !hasEnvDataDir && hasDatabaseUrl);

  let pgPool: Pool | null = null;
  let ownsPool = false;
  let storageBackend: 'postgresql' | 'json' = 'json';
  let chatRepo: ChatRepository;
  let culqiTxRepo: CulqiTransactionRepository;
  let dispatchLogRepo: DispatchLogRepository;

  if (shouldUsePostgres) {
    pgPool = options?.pool ?? createPostgresPool(process.env.DATABASE_URL);
    ownsPool = !options?.pool;
    const dbCheck = await checkDatabaseConnection(pgPool);
    if (!dbCheck.ok) {
      if (ownsPool) {
        await closePostgresPool(pgPool);
      }
      throw new Error(
        `No se pudo verificar la conexión inicial con PostgreSQL: ${dbCheck.error || 'error desconocido'}`
      );
    }
    storageBackend = 'postgresql';
    chatRepo = new PostgresChatRepository(pgPool);
    culqiTxRepo = new PostgresCulqiTransactionRepository(pgPool);
    dispatchLogRepo = new PostgresDispatchLogRepository(pgPool);
  } else {
    chatRepo = new JsonChatRepository(activeDataDir);
    culqiTxRepo = new JsonCulqiTransactionRepository(activeDataDir);
    dispatchLogRepo = new JsonDispatchLogRepository(activeDataDir);
  }

  const cache = new LruTtlCache(Number(process.env.CACHE_MAX_ENTRIES || 500));
  const paymentGateway = new CulqiPaymentGateway();
  const notificationDispatcher = new MultiChannelNotificationDispatcher();

  // Capa 4 — Transporte HTTP + WebSocket (/ws/chat)
  const server = http.createServer(app);
  let sendChatMessageUseCase!: SendChatMessageUseCase;
  const chatSocket = new ChatSocketServer(server, () => sendChatMessageUseCase);

  // Capa 2 — Aplicación (Casos de Uso desacoplados)
  sendChatMessageUseCase = new SendChatMessageUseCase(chatRepo, cache, chatSocket);
  const apiRouter = createApiRouter({
    cache,
    chatRepo,
    getCulqiConfig: new GetCulqiConfigUseCase(paymentGateway, cache),
    listCulqiTransactions: new ListCulqiTransactionsUseCase(culqiTxRepo, cache),
    processCulqiCharge: new ProcessCulqiChargeUseCase(paymentGateway, culqiTxRepo, cache),
    listConversations: new ListConversationsUseCase(chatRepo, cache),
    ensureConversation: new EnsureConversationUseCase(chatRepo, cache, chatSocket),
    sendChatMessage: sendChatMessageUseCase,
    dispatchOrder: new DispatchOrderNotificationsUseCase(
      chatRepo,
      dispatchLogRepo,
      notificationDispatcher,
      cache,
      chatSocket
    ),
    listApprovedServices: new ListApprovedServicesUseCase(cache),
    getServiceById: new GetServiceByIdUseCase(cache),
    quoteEscrow: new QuoteEscrowUseCase(),
    storageBackend,
    checkDatabase: pgPool ? () => checkDatabaseConnection(pgPool!) : undefined
  });

  app.use(apiRouter);

  if (options?.attachFrontend !== false) {
    if (process.env.NODE_ENV !== 'production') {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: process.env.DISABLE_HMR !== 'true'
        },
        appType: 'spa'
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      app.use(
        '/assets',
        express.static(path.join(distDir, 'assets'), {
          maxAge: '365d',
          immutable: true
        })
      );
      app.use(
        express.static(distDir, {
          maxAge: '1h',
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('index.html')) {
              res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            }
          }
        })
      );
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  // Middleware global de manejo de errores asíncronos (evita exponer credenciales o stack traces)
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const errObj = err as Error & { code?: string; statusCode?: number };
      if (errObj?.statusCode === 400 && errObj.message) {
        res.status(400).json({
          ok: false,
          error: errObj.message
        });
        return;
      }
      const codePart = errObj?.code ? ` (${errObj.code})` : '';
      console.error(`[HTTP Error]${codePart}: ${errObj?.message || 'Error interno del servidor'}`);
      res.status(500).json({
        ok: false,
        error: 'Error interno del servidor. Intenta nuevamente en unos instantes.'
      });
    }
  );

  const close = async () => {
    chatSocket.wss.clients.forEach(client => client.close(1001, 'Server shutting down'));
    await new Promise<void>(resolve => chatSocket.wss.close(() => resolve()));
    if (server.listening) {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    if (ownsPool && pgPool) {
      await closePostgresPool(pgPool);
    }
  };

  return { app, server, wss: chatSocket.wss, storageBackend, pgPool, close };
}

async function startServer() {
  const { server, storageBackend, close } = await createAppServer({ attachFrontend: true });
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`TrabajaYa Perú listo en:      http://localhost:${PORT}`);
    console.log(`Persistencia activa:          ${storageBackend}`);
    console.log(`Swagger UI (OpenAPI 3.0.3):   http://localhost:${PORT}/api-docs`);
    console.log(`Especificación OpenAPI JSON:  http://localhost:${PORT}/api/openapi.json`);
  });

  let shuttingDown = false;
  const gracefulShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[${signal}] Cerrando servidor TrabajaYa Perú ordenadamente...`);
    const forceTimer = setTimeout(() => process.exit(1), 10_000);
    forceTimer.unref();
    void close()
      .then(() => {
        clearTimeout(forceTimer);
        process.exit(0);
      })
      .catch(err => {
        console.error('[Shutdown] Error cerrando recursos:', err instanceof Error ? err.message : err);
        process.exit(1);
      });
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

if (
  process.env.JEST_WORKER_ID === undefined &&
  process.env.VITEST !== 'true' &&
  process.env.NODE_ENV !== 'test'
) {
  startServer().catch(err => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
