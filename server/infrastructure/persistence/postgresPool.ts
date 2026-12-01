import { Pool, type PoolClient, type PoolConfig } from 'pg';

/**
 * Capa de Infraestructura — Pool Centralizado de PostgreSQL (Clean Architecture Capa 3)
 *
 * - Lee únicamente `DATABASE_URL` desde variables de entorno (nunca credenciales hardcodeadas).
 * - Reutiliza un único `Pool` con límites seguros para Render PostgreSQL.
 * - Maneja errores de clientes inactivos sin tumbar el proceso ni exponer secretos en logs.
 */

export interface DatabaseHealthCheckResult {
  ok: boolean;
  latencyMs: number;
  error?: string;
}

let sharedPool: Pool | null = null;
const closedPools = new WeakSet<Pool>();

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function resolveSslConfig(connectionString: string): PoolConfig['ssl'] {
  const envSslMode = (process.env.PGSSLMODE || '').trim().toLowerCase();
  if (envSslMode === 'disable') return false;
  if (envSslMode === 'require' || envSslMode === 'verify-ca' || envSslMode === 'verify-full') {
    return { rejectUnauthorized: envSslMode !== 'require' };
  }

  try {
    const parsed = new URL(connectionString);
    const sslModeParam = (parsed.searchParams.get('sslmode') || '').trim().toLowerCase();
    if (sslModeParam === 'disable') return false;
    if (sslModeParam === 'require') return { rejectUnauthorized: false };
    if (sslModeParam === 'verify-full' || sslModeParam === 'verify-ca') {
      return { rejectUnauthorized: true };
    }

    // Las conexiones externas de Render (*.render.com) requieren TLS;
    // las conexiones internas de Render (red privada en la misma región) y localhost no lo exigen.
    if (parsed.hostname.endsWith('.render.com')) {
      return { rejectUnauthorized: false };
    }
  } catch {
    // Si la URL no puede parsearse con URL(), delegar al comportamiento por defecto de pg
  }

  return undefined;
}

export function createPostgresPool(
  connectionString: string | undefined = process.env.DATABASE_URL,
  overrides?: Partial<PoolConfig>
): Pool {
  const cleanUrl = (connectionString || '').trim();
  if (!cleanUrl) {
    throw new Error('DATABASE_URL no está configurada para inicializar el pool de PostgreSQL.');
  }

  const config: PoolConfig = {
    connectionString: cleanUrl,
    max: parsePositiveInt(process.env.PG_POOL_MAX, 10),
    idleTimeoutMillis: parsePositiveInt(process.env.PG_IDLE_TIMEOUT_MS, 30_000),
    connectionTimeoutMillis: parsePositiveInt(process.env.PG_CONNECTION_TIMEOUT_MS, 10_000),
    ssl: resolveSslConfig(cleanUrl),
    ...overrides
  };

  const pool = new Pool(config);

  pool.on('error', err => {
    const pgErr = err as Error & { code?: string };
    const codePart = pgErr.code ? ` (${pgErr.code})` : '';
    console.error(`[PostgreSQL Pool] Error en conexión inactiva${codePart}: ${pgErr.message}`);
  });

  return pool;
}

export function getSharedPostgresPool(): Pool {
  if (!sharedPool) {
    sharedPool = createPostgresPool(process.env.DATABASE_URL);
  }
  return sharedPool;
}

export async function checkDatabaseConnection(pool: Pool): Promise<DatabaseHealthCheckResult> {
  const start = Date.now();
  try {
    await pool.query('SELECT 1 AS ok');
    return {
      ok: true,
      latencyMs: Math.max(0, Date.now() - start)
    };
  } catch (err) {
    const pgErr = err as Error & { code?: string };
    return {
      ok: false,
      latencyMs: Math.max(0, Date.now() - start),
      error: pgErr.code ? `Error PostgreSQL (${pgErr.code})` : 'No se pudo conectar con PostgreSQL'
    };
  }
}

export async function withTransaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignorar fallo secundario en rollback si la conexión ya se cerró
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function closePostgresPool(pool?: Pool | null): Promise<void> {
  const target = pool ?? sharedPool;
  if (!target || closedPools.has(target)) return;

  closedPools.add(target);
  if (target === sharedPool) {
    sharedPool = null;
  }

  await target.end();
}
