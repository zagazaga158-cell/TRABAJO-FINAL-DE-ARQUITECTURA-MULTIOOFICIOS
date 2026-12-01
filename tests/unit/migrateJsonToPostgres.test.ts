import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Pool, PoolClient, QueryResult } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import {
  formatMigrationReport,
  migrateJsonToPostgres,
  readJsonBackupFile
} from '../../scripts/migrate-json-to-postgres';

interface InMemoryDbState {
  conversations: Map<string, Record<string, unknown>>;
  messages: Map<string, Record<string, unknown>>;
  culqiTransactions: Map<string, Record<string, unknown>>;
  culqiChargeIds: Set<string>;
  dispatchLogs: Map<string, Record<string, unknown>>;
  orders: Set<string>;
  imprevistos: Set<string>;
  activeConstraints: Set<string>;
}

function cloneState(state: InMemoryDbState): InMemoryDbState {
  return {
    conversations: new Map(state.conversations),
    messages: new Map(state.messages),
    culqiTransactions: new Map(state.culqiTransactions),
    culqiChargeIds: new Set(state.culqiChargeIds),
    dispatchLogs: new Map(state.dispatchLogs),
    orders: new Set(state.orders),
    imprevistos: new Set(state.imprevistos),
    activeConstraints: new Set(state.activeConstraints)
  };
}

function createTransactionalMockPool(options?: {
  activeConstraints?: string[];
  existingOrders?: string[];
  failOnQueryMatch?: string;
}) {
  let committed: InMemoryDbState = {
    conversations: new Map(),
    messages: new Map(),
    culqiTransactions: new Map(),
    culqiChargeIds: new Set(),
    dispatchLogs: new Map(),
    orders: new Set(options?.existingOrders || []),
    imprevistos: new Set(),
    activeConstraints: new Set(options?.activeConstraints || [])
  };

  let rollbackCount = 0;
  let commitCount = 0;
  let releasedClients = 0;

  const createClient = (): PoolClient => {
    let working: InMemoryDbState | null = null;
    const current = () => working ?? committed;

    const client = {
      query: async (sql: string, params: unknown[] = []): Promise<QueryResult> => {
        const normalized = sql.replace(/\s+/g, ' ').trim();

        if (options?.failOnQueryMatch && normalized.includes(options.failOnQueryMatch)) {
          throw new Error('simulated_db_failure');
        }

        if (normalized === 'BEGIN') {
          working = cloneState(committed);
          return { rows: [], rowCount: 0 } as unknown as QueryResult;
        }
        if (normalized === 'COMMIT') {
          if (working) {
            committed = working;
            working = null;
          }
          commitCount += 1;
          return { rows: [], rowCount: 0 } as unknown as QueryResult;
        }
        if (normalized === 'ROLLBACK') {
          working = null;
          rollbackCount += 1;
          return { rows: [], rowCount: 0 } as unknown as QueryResult;
        }

        const db = current();

        if (normalized.includes('FROM pg_constraint')) {
          const conname = String(params[1] || '');
          return {
            rows: [{ exists: db.activeConstraints.has(conname) }],
            rowCount: 1
          } as unknown as QueryResult;
        }

        if (normalized.startsWith('SELECT 1 FROM orders WHERE id = $1')) {
          const exists = db.orders.has(String(params[0]));
          return { rows: exists ? [{ '?column?': 1 }] : [], rowCount: exists ? 1 : 0 } as unknown as QueryResult;
        }

        if (normalized.startsWith('SELECT 1 FROM imprevistos WHERE id = $1')) {
          const exists = db.imprevistos.has(String(params[0]));
          return { rows: exists ? [{ '?column?': 1 }] : [], rowCount: exists ? 1 : 0 } as unknown as QueryResult;
        }

        if (normalized.startsWith('SELECT 1 FROM chat_conversations WHERE id = $1')) {
          const exists = db.conversations.has(String(params[0]));
          return { rows: exists ? [{ '?column?': 1 }] : [], rowCount: exists ? 1 : 0 } as unknown as QueryResult;
        }

        if (normalized.startsWith('INSERT INTO chat_conversations')) {
          const id = String(params[0]);
          if (db.conversations.has(id)) {
            return { rows: [], rowCount: 0 } as unknown as QueryResult;
          }
          db.conversations.set(id, { id, ordenId: params[1], servicioTitulo: params[3] });
          return { rows: [{ id }], rowCount: 1 } as unknown as QueryResult;
        }

        if (normalized.startsWith('INSERT INTO chat_messages')) {
          const id = String(params[0]);
          const convId = String(params[1]);
          const key = `${convId}::${id}`;
          if (db.messages.has(key)) {
            return { rows: [], rowCount: 0 } as unknown as QueryResult;
          }
          db.messages.set(key, { id, convId, text: params[5] });
          return { rows: [{ id }], rowCount: 1 } as unknown as QueryResult;
        }

        if (normalized.startsWith('INSERT INTO culqi_transactions')) {
          expect(normalized).not.toContain('amount_soles');
          const id = String(params[0]);
          const chargeId = String(params[1]);
          if (db.culqiTransactions.has(id) || db.culqiChargeIds.has(chargeId)) {
            return { rows: [], rowCount: 0 } as unknown as QueryResult;
          }
          db.culqiTransactions.set(id, { id, chargeId, amountCentimos: params[5] });
          db.culqiChargeIds.add(chargeId);
          return { rows: [{ id }], rowCount: 1 } as unknown as QueryResult;
        }

        if (normalized.startsWith('INSERT INTO dispatch_logs')) {
          const id = String(params[0]);
          if (db.dispatchLogs.has(id)) {
            return { rows: [], rowCount: 0 } as unknown as QueryResult;
          }
          db.dispatchLogs.set(id, { id, ordenId: params[1], emailTo: params[5], whatsappTo: params[9] });
          return { rows: [{ id }], rowCount: 1 } as unknown as QueryResult;
        }

        throw new Error(`Unexpected SQL in mock pool: ${normalized}`);
      },
      release: () => {
        releasedClients += 1;
      }
    };

    return client as unknown as PoolClient;
  };

  const pool = {
    connect: async () => createClient()
  } as unknown as Pool;

  return {
    pool,
    getState: () => committed,
    getStats: () => ({ commitCount, rollbackCount, releasedClients })
  };
}

describe('Fase 6 — Migración Idempotente JSON -> PostgreSQL', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trabajaya-migrate-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function writeSampleBackups(dir: string) {
    const chatData = [
      {
        id: 'ORD:PED-100:999111222',
        ordenId: 'PED-100',
        servicioTitulo: 'Gasfitería Urgente',
        clienteId: 'USR-018',
        clienteNombre: 'Cliente Prueba',
        clienteDni: '12345678',
        clienteTelefono: '999000111',
        trabajadorId: 'USR-002',
        trabajadorNombre: 'Técnico Prueba',
        trabajadorDni: '87654321',
        trabajadorTelefono: '999111222',
        trabajadorAvatar: '👨‍🔧',
        trabajadorInstitucion: 'SENATI',
        updatedAt: 1764000000000,
        messages: [
          {
            id: 'sys-1',
            conversationId: 'ORD:PED-100:999111222',
            senderId: 'sistema',
            senderName: 'TrabajaYa Perú',
            senderRole: 'sistema',
            text: 'Inicio del chat',
            timestamp: '10:00',
            createdAt: 1764000000000
          },
          {
            id: 'msg-1',
            conversationId: 'ORD:PED-100:999111222',
            senderId: 'USR-018',
            senderName: 'Cliente Prueba',
            senderRole: 'cliente',
            text: 'Confirmo servicio',
            timestamp: '10:05',
            createdAt: 1764000300000
          }
        ]
      }
    ];

    const culqiData = [
      {
        id: 'CLQ-TEST-1',
        chargeId: 'chr_test_001',
        tokenId: 'tkn_secret_never_log',
        authorizationCode: 'AUT-100',
        referenceCode: 'REF-100',
        amountCentimos: 500,
        amountSoles: 5,
        currency: 'PEN',
        method: 'YAPE_PLIN',
        concepto: 'IMPREVISTO',
        referenceId: 'IMP-1',
        description: 'Publicación imprevisto',
        email: 'prueba@gmail.com',
        customerName: 'Cliente Prueba',
        brand: 'Yape',
        last4: '4242',
        mode: 'sandbox',
        status: 'PAID',
        createdAt: '30/11/2026, 10:00'
      }
    ];

    const dispatchData = [
      {
        id: 'DSP-100',
        ordenId: 'PED-100',
        timestamp: '30/11/2026, 10:00',
        emailStatus: {
          sent: false,
          queued: true,
          to: ['tecnico@gmail.com'],
          detail: 'Encolado'
        },
        whatsappStatus: {
          sent: false,
          queued: true,
          to: ['999111222'],
          detail: 'Encolado'
        },
        chatDelivered: true
      }
    ];

    fs.writeFileSync(path.join(dir, 'chat-store.json'), JSON.stringify(chatData, null, 2));
    fs.writeFileSync(path.join(dir, 'culqi-transactions.json'), JSON.stringify(culqiData, null, 2));
    fs.writeFileSync(path.join(dir, 'dispatch-log.json'), JSON.stringify(dispatchData, null, 2));
  }

  it('migra todos los registros preservando IDs y es 100% idempotente al re-ejecutarse sin alterar los JSON', async () => {
    writeSampleBackups(tmpDir);
    const chatRawBefore = fs.readFileSync(path.join(tmpDir, 'chat-store.json'), 'utf-8');
    const culqiRawBefore = fs.readFileSync(path.join(tmpDir, 'culqi-transactions.json'), 'utf-8');
    const dispatchRawBefore = fs.readFileSync(path.join(tmpDir, 'dispatch-log.json'), 'utf-8');

    const mock = createTransactionalMockPool();

    const first = await migrateJsonToPostgres(mock.pool, { dataDir: tmpDir });
    expect(first.rolledBack).toBe(false);
    expect(first.conversations).toMatchObject({ source: 1, inserted: 1, skipped: 0, failed: 0 });
    expect(first.messages).toMatchObject({ source: 2, inserted: 2, skipped: 0, failed: 0 });
    expect(first.culqiTransactions).toMatchObject({ source: 1, inserted: 1, skipped: 0, failed: 0 });
    expect(first.dispatchLogs).toMatchObject({ source: 1, inserted: 1, skipped: 0, failed: 0 });
    expect(mock.getState().conversations.has('ORD:PED-100:999111222')).toBe(true);
    expect(mock.getState().culqiTransactions.has('CLQ-TEST-1')).toBe(true);
    expect(mock.getState().dispatchLogs.has('DSP-100')).toBe(true);

    // Segunda ejecución: debe omitir todos los registros ya existentes sin duplicar
    const second = await migrateJsonToPostgres(mock.pool, { dataDir: tmpDir });
    expect(second.conversations).toMatchObject({ source: 1, inserted: 0, skipped: 1, failed: 0 });
    expect(second.messages).toMatchObject({ source: 2, inserted: 0, skipped: 2, failed: 0 });
    expect(second.culqiTransactions).toMatchObject({ source: 1, inserted: 0, skipped: 1, failed: 0 });
    expect(second.dispatchLogs).toMatchObject({ source: 1, inserted: 0, skipped: 1, failed: 0 });

    // Confirmar que los archivos JSON no fueron modificados ni eliminados
    expect(fs.readFileSync(path.join(tmpDir, 'chat-store.json'), 'utf-8')).toBe(chatRawBefore);
    expect(fs.readFileSync(path.join(tmpDir, 'culqi-transactions.json'), 'utf-8')).toBe(culqiRawBefore);
    expect(fs.readFileSync(path.join(tmpDir, 'dispatch-log.json'), 'utf-8')).toBe(dispatchRawBefore);

    // Reporte legible sin exponer PII ni secretos financieros
    const report = formatMigrationReport(first);
    expect(report).toContain('chat_conversations');
    expect(report).not.toContain('tkn_secret_never_log');
    expect(report).not.toContain('12345678');
    expect(report).not.toContain('prueba@gmail.com');
    expect(report).not.toContain('4242');
  });

  it('ejecuta ROLLBACK y libera el cliente si ocurre un error SQL durante la migración', async () => {
    writeSampleBackups(tmpDir);
    const mock = createTransactionalMockPool({
      failOnQueryMatch: 'INSERT INTO culqi_transactions'
    });

    await expect(migrateJsonToPostgres(mock.pool, { dataDir: tmpDir })).rejects.toThrow(
      'simulated_db_failure'
    );

    expect(mock.getStats().rollbackCount).toBe(1);
    expect(mock.getStats().commitCount).toBe(0);
    expect(mock.getStats().releasedClients).toBe(1);
    expect(mock.getState().conversations.size).toBe(0);
    expect(mock.getState().messages.size).toBe(0);
    expect(mock.getState().culqiTransactions.size).toBe(0);
  });

  it('soporta modo dryRun ejecutando validaciones y revirtiendo con ROLLBACK sin persistir', async () => {
    writeSampleBackups(tmpDir);
    const mock = createTransactionalMockPool();

    const summary = await migrateJsonToPostgres(mock.pool, { dataDir: tmpDir, dryRun: true });
    expect(summary.dryRun).toBe(true);
    expect(summary.rolledBack).toBe(true);
    expect(summary.conversations.inserted).toBe(1);
    expect(mock.getState().conversations.size).toBe(0);
    expect(mock.getStats().rollbackCount).toBe(1);
    expect(mock.getStats().releasedClients).toBe(1);
  });

  it('maneja archivos JSON inexistentes sin lanzar errores', async () => {
    const emptyRead = readJsonBackupFile(path.join(tmpDir, 'no-existe.json'));
    expect(emptyRead).toEqual({ exists: false, malformed: false, records: [] });

    const mock = createTransactionalMockPool();
    const summary = await migrateJsonToPostgres(mock.pool, { dataDir: tmpDir });
    expect(summary.conversations).toMatchObject({ fileExists: false, source: 0, inserted: 0, failed: 0 });
    expect(summary.culqiTransactions).toMatchObject({ fileExists: false, source: 0, inserted: 0, failed: 0 });
    expect(summary.dispatchLogs).toMatchObject({ fileExists: false, source: 0, inserted: 0, failed: 0 });
  });

  it('detecta archivos JSON malformados, registros inválidos y duplicados dentro del mismo archivo', async () => {
    fs.writeFileSync(path.join(tmpDir, 'chat-store.json'), '{ esto no es json');
    fs.writeFileSync(
      path.join(tmpDir, 'culqi-transactions.json'),
      JSON.stringify([
        {
          id: 'CLQ-DUP',
          chargeId: 'chr_dup',
          tokenId: 'tkn_1',
          authorizationCode: 'A1',
          referenceCode: 'R1',
          amountCentimos: 500,
          currency: 'PEN',
          method: 'YAPE_PLIN',
          concepto: 'IMPREVISTO',
          description: 'Válido',
          email: 'a@b.pe',
          mode: 'sandbox',
          status: 'PAID'
        },
        {
          id: 'CLQ-DUP',
          chargeId: 'chr_dup',
          tokenId: 'tkn_1',
          authorizationCode: 'A1',
          referenceCode: 'R1',
          amountCentimos: 500,
          currency: 'PEN',
          method: 'YAPE_PLIN',
          concepto: 'IMPREVISTO',
          description: 'Duplicado exacto',
          email: 'a@b.pe',
          mode: 'sandbox',
          status: 'PAID'
        },
        {
          id: 'CLQ-BAD-AMOUNT',
          chargeId: 'chr_bad',
          tokenId: 'tkn_2',
          authorizationCode: 'A2',
          referenceCode: 'R2',
          amountCentimos: 50,
          currency: 'PEN',
          method: 'YAPE_PLIN',
          concepto: 'IMPREVISTO',
          description: 'Monto inválido',
          email: 'a@b.pe',
          mode: 'sandbox',
          status: 'PAID'
        }
      ])
    );
    fs.writeFileSync(path.join(tmpDir, 'dispatch-log.json'), JSON.stringify({ notAnArray: true }));

    const mock = createTransactionalMockPool();
    const summary = await migrateJsonToPostgres(mock.pool, { dataDir: tmpDir });

    expect(summary.conversations.malformedFile).toBe(true);
    expect(summary.conversations.rejectionReasons.malformed_json_file).toBe(1);

    expect(summary.culqiTransactions).toMatchObject({
      source: 3,
      inserted: 1,
      skipped: 1,
      failed: 1
    });
    expect(summary.culqiTransactions.rejectionReasons.invalid_amount_centimos).toBe(1);

    expect(summary.dispatchLogs.malformedFile).toBe(true);
    expect(summary.dispatchLogs.rejectionReasons.malformed_json_file).toBe(1);
  });

  it('valida relaciones de claves foráneas activas y mensajes con conversationId inconsistente', async () => {
    fs.writeFileSync(
      path.join(tmpDir, 'chat-store.json'),
      JSON.stringify([
        {
          id: 'CONV-1',
          ordenId: 'PED-EXISTE',
          servicioTitulo: 'Electricidad',
          clienteNombre: 'Cliente',
          trabajadorNombre: 'Técnico',
          trabajadorTelefono: '999111222',
          updatedAt: 1764000000000,
          messages: [
            {
              id: 'm-bad-parent',
              conversationId: 'OTRA-CONV',
              senderId: 'USR-1',
              senderName: 'Cliente',
              senderRole: 'cliente',
              text: 'Huérfano',
              createdAt: 1764000001000
            }
          ]
        }
      ])
    );
    fs.writeFileSync(
      path.join(tmpDir, 'dispatch-log.json'),
      JSON.stringify([
        {
          id: 'DSP-OK',
          ordenId: 'PED-EXISTE',
          timestamp: '30/11/2026',
          emailStatus: { sent: false, queued: true, to: [], detail: '' },
          whatsappStatus: { sent: false, queued: true, to: [], detail: '' },
          chatDelivered: true
        },
        {
          id: 'DSP-ORPHAN',
          ordenId: 'PED-NO-EXISTE',
          timestamp: '30/11/2026',
          emailStatus: { sent: false, queued: true, to: [], detail: '' },
          whatsappStatus: { sent: false, queued: true, to: [], detail: '' },
          chatDelivered: true
        }
      ])
    );

    const mock = createTransactionalMockPool({
      activeConstraints: ['chat_conversations_orden_id_fkey', 'dispatch_logs_orden_id_fkey'],
      existingOrders: ['PED-EXISTE']
    });

    const summary = await migrateJsonToPostgres(mock.pool, { dataDir: tmpDir });
    expect(summary.conversations).toMatchObject({ source: 1, inserted: 1, failed: 0 });
    expect(summary.messages).toMatchObject({ source: 1, inserted: 0, failed: 1 });
    expect(summary.messages.rejectionReasons.mismatched_conversation_id).toBe(1);
    expect(summary.dispatchLogs).toMatchObject({ source: 2, inserted: 1, failed: 1 });
    expect(summary.dispatchLogs.rejectionReasons.missing_order_fk).toBe(1);
  });
});
