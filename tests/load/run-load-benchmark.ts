import { fork } from 'child_process';
import fs from 'fs';
import http from 'http';
import type net from 'net';
import os from 'os';
import path from 'path';
import { performance } from 'perf_hooks';
import { fileURLToPath } from 'url';

/**
 * Ejecutor Local Progresivo hasta 2,000 Usuarios Virtuales Concurrentes
 * Espejo ejecutable de tests/load/stress-2000vu.k6.js sobre el servidor real (server.ts).
 * Mide métricas REALES de:
 *  - Tiempo hasta cabeceras HTTP (TTFB: avg, p50, p95, p99, max)
 *  - Tiempo de descarga del cuerpo (bodyDownload: avg, p95, max)
 *  - Tiempo total hasta descarga completa del contenido (avg, p50, p95, p99, max)
 *  - Concurrencia real de sockets/conexiones TCP simultáneas (maxSockets configurado y pico observado)
 *  - Contabilización exacta de solicitudes, éxitos, errores HTTP y errores de red (sin doble conteo)
 * Guarda evidencia auditable en docs/evidencias/load-2000vu-results.json.
 */

interface HttpTimingResult {
  statusCode: number;
  headersMs: number;
  bodyDownloadMs: number;
  totalDurationMs: number;
  bytesRead: number;
}

interface ScenarioResult {
  name: string;
  virtualUsers: number;
  maxSockets: number;
  peakAgentSockets: number;
  peakServerConnections: number;
  peakInFlightRequests: number;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  httpErrors: number;
  networkErrors: number;
  networkErrorCodes: Record<string, number>;
  errorRatePct: number;
  durationSec: number;
  rps: number;
  ttfbAvgMs: number;
  ttfbP50Ms: number;
  ttfbP95Ms: number;
  ttfbP99Ms: number;
  ttfbMaxMs: number;
  bodyAvgMs: number;
  bodyP95Ms: number;
  bodyMaxMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  totalBytesRead: number;
  rssMb: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return Number((sum / values.length).toFixed(2));
}

function httpRequest(
  agent: http.Agent,
  port: number,
  reqPath: string,
  method: 'GET' | 'POST' = 'GET',
  body?: string,
  onSocketAssigned?: (socket: net.Socket) => void
): Promise<HttpTimingResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finishResolve = (result: HttpTimingResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const start = performance.now();
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        agent,
        headers: body
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(body)
            }
          : undefined
      },
      res => {
        const headersAt = performance.now();
        const headersMs = headersAt - start;
        let bytesRead = 0;

        res.on('data', (chunk: Buffer | string) => {
          bytesRead += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;
        });

        res.on('aborted', () => {
          finishReject(new Error('response aborted before completion'));
        });

        res.on('error', err => {
          finishReject(err);
        });

        res.on('end', () => {
          const endAt = performance.now();
          const totalDurationMs = endAt - start;
          const bodyDownloadMs = Math.max(0, endAt - headersAt);
          finishResolve({
            statusCode: res.statusCode || 0,
            headersMs,
            bodyDownloadMs,
            totalDurationMs,
            bytesRead
          });
        });
      }
    );

    if (onSocketAssigned) {
      req.on('socket', onSocketAssigned);
    }

    req.setTimeout(15_000, () => {
      req.destroy(new Error('timeout'));
    });
    req.on('error', err => {
      finishReject(err);
    });
    if (body) req.write(body);
    req.end();
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getErrorCode(err: unknown): string {
  if (err && typeof err === 'object') {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code.length > 0) return code;
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.length > 0) return msg;
  }
  return 'UNKNOWN';
}

async function runProgressiveStage(
  name: string,
  port: number,
  virtualUsers: number,
  iterationsPerVu: number,
  includeWrites: boolean,
  getServerStageStats: () => Promise<{ peakServerConnections: number; serverRssMb: number }>,
  resetServerPeak: () => Promise<void>
): Promise<ScenarioResult> {
  // Cada VU mantiene su propia conexión HTTP keep-alive dedicada (modelo 1:1 equivalente a k6),
  // permitiendo hasta `virtualUsers` conexiones HTTP simultáneas reales (ej. 2,000 en pico máximo).
  const maxSockets = virtualUsers;
  const vuAgents = Array.from(
    { length: virtualUsers },
    () =>
      new http.Agent({
        keepAlive: true,
        keepAliveMsecs: 30_000,
        maxSockets: 1,
        maxFreeSockets: 1
      })
  );

  await resetServerPeak();

  const ttfbLatencies: number[] = [];
  const bodyLatencies: number[] = [];
  const totalLatencies: number[] = [];
  let totalRequests = 0;
  let failed = 0;
  let httpErrors = 0;
  let networkErrors = 0;
  const networkErrorCodes: Record<string, number> = {};
  let totalBytesRead = 0;
  let activeAgentSockets = 0;
  let peakAgentSockets = 0;
  const trackedClientSockets = new WeakSet<net.Socket>();
  let inFlightRequests = 0;
  let peakInFlightRequests = 0;

  const trackClientSocket = (socket: net.Socket) => {
    if (trackedClientSockets.has(socket)) return;
    trackedClientSockets.add(socket);
    activeAgentSockets += 1;
    if (activeAgentSockets > peakAgentSockets) {
      peakAgentSockets = activeAgentSockets;
    }
    socket.once('close', () => {
      activeAgentSockets = Math.max(0, activeAgentSockets - 1);
    });
  };

  const quoteBody = JSON.stringify({ precioBase: 100, cantidadTurnos: 2 });

  const executeRequest = async (
    agent: http.Agent,
    reqPath: string,
    method: 'GET' | 'POST',
    body: string | undefined,
    isSuccessStatus: (statusCode: number) => boolean
  ) => {
    totalRequests += 1;
    inFlightRequests += 1;
    if (inFlightRequests > peakInFlightRequests) {
      peakInFlightRequests = inFlightRequests;
    }

    try {
      const res = await httpRequest(agent, port, reqPath, method, body, trackClientSocket);
      ttfbLatencies.push(res.headersMs);
      bodyLatencies.push(res.bodyDownloadMs);
      totalLatencies.push(res.totalDurationMs);
      totalBytesRead += res.bytesRead;
      if (!isSuccessStatus(res.statusCode)) {
        failed += 1;
        httpErrors += 1;
      }
    } catch (err) {
      failed += 1;
      networkErrors += 1;
      const code = getErrorCode(err);
      networkErrorCodes[code] = (networkErrorCodes[code] || 0) + 1;
    } finally {
      inFlightRequests = Math.max(0, inFlightRequests - 1);
    }
  };

  try {
    // Fase 1: Apertura progresiva de las N conexiones keep-alive en lotes de 50
    // para respetar el backlog SYN de Windows sin limitar el número total de conexiones simultáneas.
    const handshakeBatchSize = 50;
    for (let start = 0; start < virtualUsers; start += handshakeBatchSize) {
      const end = Math.min(virtualUsers, start + handshakeBatchSize);
      await Promise.all(
        Array.from({ length: end - start }, (_, idx) => {
          const vuIndex = start + idx;
          return httpRequest(vuAgents[vuIndex], port, '/api/health', 'GET', undefined, trackClientSocket).catch(
            () => undefined
          );
        })
      );
    }

    // Fase 2: Carga simultánea con los N sockets ya abiertos (concurrencia real de N conexiones HTTP)
    // Think-time por defecto de 1,000 ms (1 solicitud/s por VU conectado, configurable vía LOAD_THINK_TIME_MS)
    const thinkTimeMs = Math.max(0, Number(process.env.LOAD_THINK_TIME_MS ?? 1000));
    const t0 = performance.now();

    const worker = async (vuId: number) => {
      const agent = vuAgents[vuId - 1];
      const endpoints = [
        '/api/health',
        '/api/services?oficio=GASFITERIA',
        '/api/payments/culqi/config',
        '/api/chat/conversations?role=ADMIN'
      ];

      // Distribuir el arranque inicial de los VUs dentro de la ventana de think-time (patrón realista de k6)
      if (thinkTimeMs > 0) {
        const staggerMs = Math.floor(((vuId - 1) / Math.max(1, virtualUsers)) * thinkTimeMs);
        if (staggerMs > 0) {
          await sleep(staggerMs);
        }
      }

      for (let iter = 0; iter < iterationsPerVu; iter++) {
        const target = endpoints[(vuId + iter) % endpoints.length];
        await executeRequest(agent, target, 'GET', undefined, code => code >= 200 && code < 400);

        if (includeWrites && vuId % 10 === 0 && iter === 0) {
          await executeRequest(agent, '/api/escrow/quote', 'POST', quoteBody, code => code === 200);
        }

        if (thinkTimeMs > 0 && iter < iterationsPerVu - 1) {
          await sleep(thinkTimeMs);
        }
      }
    };

    await Promise.all(Array.from({ length: virtualUsers }, (_, i) => worker(i + 1)));
    const { peakServerConnections, serverRssMb } = await getServerStageStats();
    const durationSec = Number(((performance.now() - t0) / 1000).toFixed(2));

    const sortedTtfb = [...ttfbLatencies].sort((a, b) => a - b);
    const sortedBody = [...bodyLatencies].sort((a, b) => a - b);
    const sortedTotal = [...totalLatencies].sort((a, b) => a - b);
    const successfulRequests = totalRequests - failed;
    const errorRatePct = Number(((failed / Math.max(1, totalRequests)) * 100).toFixed(2));
    const rssMb = serverRssMb;

    return {
      name,
      virtualUsers,
      maxSockets,
      peakAgentSockets,
      peakServerConnections,
      peakInFlightRequests,
      totalRequests,
      successfulRequests,
      failedRequests: failed,
      httpErrors,
      networkErrors,
      networkErrorCodes,
      errorRatePct,
      durationSec,
      rps: Number((totalRequests / Math.max(0.01, durationSec)).toFixed(1)),
      ttfbAvgMs: average(sortedTtfb),
      ttfbP50Ms: percentile(sortedTtfb, 50),
      ttfbP95Ms: percentile(sortedTtfb, 95),
      ttfbP99Ms: percentile(sortedTtfb, 99),
      ttfbMaxMs: Number((sortedTtfb[sortedTtfb.length - 1] || 0).toFixed(2)),
      bodyAvgMs: average(sortedBody),
      bodyP95Ms: percentile(sortedBody, 95),
      bodyMaxMs: Number((sortedBody[sortedBody.length - 1] || 0).toFixed(2)),
      avgMs: average(sortedTotal),
      p50Ms: percentile(sortedTotal, 50),
      p95Ms: percentile(sortedTotal, 95),
      p99Ms: percentile(sortedTotal, 99),
      maxMs: Number((sortedTotal[sortedTotal.length - 1] || 0).toFixed(2)),
      totalBytesRead,
      rssMb
    };
  } finally {
    for (const ag of vuAgents) {
      ag.destroy();
    }
    // Dar un breve respiro para liberar sockets TCP antes de iniciar la siguiente etapa
    await sleep(100);
  }
}

type ServerIpcMessage =
  | { type: 'ready'; port: number }
  | { type: 'peak-reset' }
  | { type: 'stats'; peakServerConnections: number; serverRssMb: number }
  | { type: 'closed' };

async function runServerChild() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trabajaya-load-2000-'));
  process.env.RATE_LIMIT_MAX_REQ = '0';
  process.env.NODE_ENV = 'test';

  const { createAppServer } = await import('../../server');
  const { server, wss } = await createAppServer({ dataDir: tmpDir, attachFrontend: false });
  server.maxConnections = 4096;
  server.keepAliveTimeout = 30_000;
  server.headersTimeout = 35_000;

  let activeServerConnections = 0;
  let peakServerConnections = 0;
  server.on('connection', socket => {
    activeServerConnections += 1;
    if (activeServerConnections > peakServerConnections) {
      peakServerConnections = activeServerConnections;
    }
    socket.once('close', () => {
      activeServerConnections = Math.max(0, activeServerConnections - 1);
    });
  });

  await new Promise<void>(resolve =>
    server.listen({ port: 0, host: '127.0.0.1', backlog: 4096 }, () => resolve())
  );
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  process.on('message', async (msg: { type?: string }) => {
    if (msg?.type === 'reset-peak') {
      peakServerConnections = activeServerConnections;
      process.send?.({ type: 'peak-reset' });
    } else if (msg?.type === 'get-stats') {
      const serverRssMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));
      process.send?.({ type: 'stats', peakServerConnections, serverRssMb });
    } else if (msg?.type === 'shutdown') {
      wss.clients.forEach(c => c.terminate());
      await new Promise<void>(resolve => wss.close(() => resolve()));
      await new Promise<void>(resolve => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
      process.send?.({ type: 'closed' });
      process.exit(0);
    }
  });

  process.send?.({ type: 'ready', port });
}

async function main() {
  if (process.argv.includes('--server-child')) {
    await runServerChild();
    return;
  }

  // Aislamos el servidor en su propio proceso Node.js (como en producción / k6)
  // para que el generador de 2,000 VUs no compita por el mismo event loop del servidor.
  const scriptPath = fileURLToPath(import.meta.url);
  const serverProc = fork(scriptPath, ['--server-child'], {
    execArgv: process.execArgv,
    env: { ...process.env, RATE_LIMIT_MAX_REQ: '0', NODE_ENV: 'test' },
    stdio: ['inherit', 'inherit', 'inherit', 'ipc']
  });

  const waitForMessage = <T extends ServerIpcMessage['type']>(
    expectedType: T
  ): Promise<Extract<ServerIpcMessage, { type: T }>> =>
    new Promise((resolve, reject) => {
      const onMessage = (msg: ServerIpcMessage) => {
        if (msg?.type === expectedType) {
          serverProc.off('message', onMessage);
          serverProc.off('exit', onExit);
          resolve(msg as Extract<ServerIpcMessage, { type: T }>);
        }
      };
      const onExit = (code: number | null) => {
        serverProc.off('message', onMessage);
        reject(new Error(`Server child exited unexpectedly with code ${code}`));
      };
      serverProc.on('message', onMessage);
      serverProc.once('exit', onExit);
    });

  const readyMsg = await waitForMessage('ready');
  const port = readyMsg.port;

  const resetServerPeak = async () => {
    const p = waitForMessage('peak-reset');
    serverProc.send({ type: 'reset-peak' });
    await p;
  };

  const getServerStageStats = async () => {
    const p = waitForMessage('stats');
    serverProc.send({ type: 'get-stats' });
    const res = await p;
    return {
      peakServerConnections: res.peakServerConnections,
      serverRssMb: res.serverRssMb
    };
  };

  try {
    const results: ScenarioResult[] = [];
    // Rampa progresiva real hasta 2,000 usuarios virtuales y hasta 2,000 conexiones HTTP simultáneas
    results.push(
      await runProgressiveStage(
        '1. Smoke (10 VUs)',
        port,
        10,
        5,
        true,
        getServerStageStats,
        resetServerPeak
      )
    );
    results.push(
      await runProgressiveStage(
        '2. Carga Base (100 VUs)',
        port,
        100,
        4,
        true,
        getServerStageStats,
        resetServerPeak
      )
    );
    results.push(
      await runProgressiveStage(
        '3. Carga Media (500 VUs)',
        port,
        500,
        3,
        true,
        getServerStageStats,
        resetServerPeak
      )
    );
    results.push(
      await runProgressiveStage(
        '4. Alta Demanda (1,000 VUs)',
        port,
        1000,
        3,
        true,
        getServerStageStats,
        resetServerPeak
      )
    );
    results.push(
      await runProgressiveStage(
        '5. Estrés Severo (1,500 VUs)',
        port,
        1500,
        3,
        true,
        getServerStageStats,
        resetServerPeak
      )
    );
    results.push(
      await runProgressiveStage(
        '6. Pico Máximo (2,000 VUs)',
        port,
        2000,
        3,
        true,
        getServerStageStats,
        resetServerPeak
      )
    );

    const cacheStatsRes = await fetch(`http://127.0.0.1:${port}/api/cache/stats`);
    const cacheStats = await cacheStatsRes.json();

    console.log('\n=== RESULTADOS REALES — SIMULACIÓN PROGRESIVA HASTA 2,000 VUs (TrabajaYa Perú) ===');
    console.table(
      results.map(r => ({
        Etapa: r.name,
        VUs: r.virtualUsers,
        MaxSockets: r.maxSockets,
        PicoServerConn: r.peakServerConnections,
        PicoInFlight: r.peakInFlightRequests,
        TotalReq: r.totalRequests,
        Fallos: `${r.failedRequests} (HTTP:${r.httpErrors}/Net:${r.networkErrors})`,
        ErrorPct: `${r.errorRatePct}%`,
        RPS: r.rps,
        'TTFB p95 (ms)': r.ttfbP95Ms,
        'Body p95 (ms)': r.bodyP95Ms,
        'Total p95 (ms)': r.p95Ms,
        'Total p99 (ms)': r.p99Ms,
        'Server RSS (MB)': r.rssMb
      }))
    );
    console.log('=== MÉTRICAS FINALES DE CACHÉ (/api/cache/stats) ===');
    console.log(JSON.stringify(cacheStats, null, 2));

    const evidenceDir = path.resolve(process.cwd(), 'docs', 'evidencias');
    fs.mkdirSync(evidenceDir, { recursive: true });
    const evidenceFile = path.join(evidenceDir, 'load-2000vu-results.json');
    fs.writeFileSync(
      evidenceFile,
      JSON.stringify(
        {
          executedAt: new Date().toISOString(),
          nodeVersion: process.version,
          platform: process.platform,
          processIsolation: 'separate-server-process',
          maxVirtualUsers: 2000,
          thinkTimeMs: Math.max(0, Number(process.env.LOAD_THINK_TIME_MS ?? 1000)),
          socketPolicy: '1:1 per-VU keep-alive (maxSockets = virtualUsers)',
          thresholds: {
            maxErrorRatePct: 2,
            maxP95Ms: 500,
            maxP99Ms: 1200
          },
          stages: results,
          cacheStats
        },
        null,
        2
      ),
      'utf-8'
    );
    console.log(`Evidencia guardada en: ${evidenceFile}`);

    const peakPassed = results.every(
      r => r.errorRatePct < 2 && r.p95Ms < 500 && r.p99Ms < 1200
    );
    if (!peakPassed) {
      console.error(
        'Alguno de los umbrales de calidad (error < 2%, p95 < 500ms, p99 < 1200ms) no se cumplió.'
      );
      process.exitCode = 1;
    } else {
      console.log(
        '✓ TODOS LOS ESCENARIOS PROGRESIVOS (10 -> 2,000 VUs Y CONEXIONES SIMULTÁNEAS REALES) APROBADOS.'
      );
    }
  } finally {
    if (serverProc.connected) {
      const closedPromise = waitForMessage('closed').catch(() => undefined);
      serverProc.send({ type: 'shutdown' });
      await Promise.race([closedPromise, sleep(3000)]);
    }
    if (!serverProc.killed) {
      serverProc.kill();
    }
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
