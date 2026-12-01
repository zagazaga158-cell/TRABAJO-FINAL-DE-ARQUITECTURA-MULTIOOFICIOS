import type { Pool, PoolClient, QueryResult } from 'pg';
import { describe, expect, it } from '@jest/globals';
import {
  checkDatabaseConnection,
  closePostgresPool,
  createPostgresPool,
  withTransaction
} from '../../server/infrastructure/persistence/postgresPool';
import {
  PostgresChatRepository,
  PostgresCulqiTransactionRepository,
  PostgresDispatchLogRepository
} from '../../server/infrastructure/persistence/postgresRepositories';
import type { CulqiTransactionRecord, DispatchLogEntry } from '../../server/domain/entities';

describe('Infraestructura PostgreSQL — Pool y Repositorios parametrizados', () => {
  it('createPostgresPool exige DATABASE_URL y checkDatabaseConnection maneja éxito y fallo sin exponer secretos', async () => {
    expect(() => createPostgresPool('')).toThrow('DATABASE_URL no está configurada');

    const okPool = {
      query: async () => ({ rows: [{ ok: 1 }], rowCount: 1 })
    } as unknown as Pool;
    const okRes = await checkDatabaseConnection(okPool);
    expect(okRes.ok).toBe(true);
    expect(okRes.latencyMs).toBeGreaterThanOrEqual(0);

    const failPool = {
      query: async () => {
        const err = new Error('password authentication failed for postgres://user:supersecret@host/db') as Error & {
          code?: string;
        };
        err.code = '28P01';
        throw err;
      }
    } as unknown as Pool;
    const failRes = await checkDatabaseConnection(failPool);
    expect(failRes.ok).toBe(false);
    expect(failRes.error).toContain('28P01');
    expect(failRes.error).not.toContain('supersecret');
  });

  it('withTransaction hace COMMIT en éxito, ROLLBACK en error y siempre libera el cliente', async () => {
    const executed: string[] = [];
    let released = 0;

    const fakeClient = {
      query: async (sql: string) => {
        executed.push(sql);
        return { rows: [], rowCount: 0 } as unknown as QueryResult;
      },
      release: () => {
        released += 1;
      }
    } as unknown as PoolClient;

    const fakePool = {
      connect: async () => fakeClient,
      end: async () => {}
    } as unknown as Pool;

    const value = await withTransaction(fakePool, async () => 'OK');
    expect(value).toBe('OK');
    expect(executed).toEqual(['BEGIN', 'COMMIT']);
    expect(released).toBe(1);

    executed.length = 0;
    await expect(
      withTransaction(fakePool, async () => {
        throw new Error('fallo_interno');
      })
    ).rejects.toThrow('fallo_interno');
    expect(executed).toEqual(['BEGIN', 'ROLLBACK']);
    expect(released).toBe(2);

    await closePostgresPool(fakePool);
    await closePostgresPool(fakePool); // idempotente
  });

  it('PostgresChatRepository soporta upsertConversation, appendMessage (nuevo y duplicado), getAll y count', async () => {
    const convStore = new Map<string, Record<string, unknown>>();
    const msgStore = new Map<string, Record<string, unknown>>();

    const runQuery = async (sql: string, params: unknown[] = []): Promise<QueryResult> => {
      const q = sql.replace(/\s+/g, ' ').trim();
      if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') {
        return { rows: [], rowCount: 0 } as unknown as QueryResult;
      }
      if (q.startsWith('SELECT COUNT(*)::int AS total FROM chat_conversations')) {
        return { rows: [{ total: convStore.size }], rowCount: 1 } as unknown as QueryResult;
      }
      if (q.startsWith('SELECT id, orden_id') && q.includes('FROM chat_conversations WHERE id = $1')) {
        const row = convStore.get(String(params[0]));
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 } as unknown as QueryResult;
      }
      if (q.startsWith('SELECT id, orden_id') && q.includes('FROM chat_conversations ORDER BY')) {
        const rows = [...convStore.values()].sort(
          (a, b) => (b.updated_at as Date).getTime() - (a.updated_at as Date).getTime()
        );
        return { rows, rowCount: rows.length } as unknown as QueryResult;
      }
      if (q.startsWith('INSERT INTO chat_conversations')) {
        const row = {
          id: params[0],
          orden_id: params[1],
          imprevisto_id: params[2],
          servicio_titulo: params[3],
          cliente_id: params[4],
          cliente_nombre: params[5],
          cliente_dni: params[6],
          cliente_telefono: params[7],
          trabajador_id: params[8],
          trabajador_nombre: params[9],
          trabajador_dni: params[10],
          trabajador_telefono: params[11],
          trabajador_avatar: params[12],
          trabajador_institucion: params[13],
          updated_at: new Date(Number(params[14]))
        };
        convStore.set(String(params[0]), row);
        return { rows: [row], rowCount: 1 } as unknown as QueryResult;
      }
      if (q.startsWith('UPDATE chat_conversations SET updated_at')) {
        const row = convStore.get(String(params[0]))!;
        row.updated_at = new Date(Number(params[1]));
        return { rows: [row], rowCount: 1 } as unknown as QueryResult;
      }
      if (q.startsWith('UPDATE chat_conversations SET servicio_titulo')) {
        const row = convStore.get(String(params[0]))!;
        row.servicio_titulo = params[1];
        row.cliente_id = params[2];
        row.cliente_nombre = params[3];
        row.cliente_dni = params[4];
        row.cliente_telefono = params[5];
        row.trabajador_id = params[6];
        row.trabajador_nombre = params[7];
        row.trabajador_dni = params[8];
        row.trabajador_telefono = params[9];
        row.trabajador_avatar = params[10];
        row.trabajador_institucion = params[11];
        return { rows: [row], rowCount: 1 } as unknown as QueryResult;
      }
      if (q.startsWith('INSERT INTO chat_messages')) {
        const key = `${params[1]}::${params[0]}`;
        if (msgStore.has(key)) {
          return { rows: [], rowCount: 0 } as unknown as QueryResult;
        }
        const row = {
          id: params[0],
          conversation_id: params[1],
          sender_id: params[2],
          sender_name: params[3],
          sender_role: params[4],
          text: params[5],
          timestamp_text: params[6],
          created_at: new Date(Number(params[7]))
        };
        msgStore.set(key, row);
        return { rows: [row], rowCount: 1 } as unknown as QueryResult;
      }
      if (q.includes('FROM chat_messages WHERE conversation_id = $1 AND id = $2')) {
        const row = msgStore.get(`${params[0]}::${params[1]}`);
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 } as unknown as QueryResult;
      }
      if (q.includes('FROM chat_messages WHERE conversation_id = $1 ORDER BY')) {
        const rows = [...msgStore.values()].filter(m => m.conversation_id === params[0]);
        return { rows, rowCount: rows.length } as unknown as QueryResult;
      }
      if (q.includes('FROM chat_messages ORDER BY')) {
        const rows = [...msgStore.values()];
        return { rows, rowCount: rows.length } as unknown as QueryResult;
      }
      throw new Error(`Unhandled SQL: ${q}`);
    };

    const fakePool = {
      query: runQuery,
      connect: async () => ({ query: runQuery, release: () => {} })
    } as unknown as Pool;

    const repo = new PostgresChatRepository(fakePool);
    expect(await repo.count()).toBe(0);

    const created = await repo.upsertConversation({
      conversationId: 'ORD:1:999',
      ordenId: '1',
      servicioTitulo: 'Gasfitería',
      clienteId: 'USR-18',
      clienteNombre: 'Cliente',
      clienteTelefono: '999000111',
      trabajadorId: 'USR-2',
      trabajadorNombre: 'Técnico',
      trabajadorTelefono: '999',
      initialSystemText: 'Bienvenido'
    });
    expect(created.id).toBe('ORD:1:999');
    expect(created.messages).toHaveLength(1);
    expect(await repo.count()).toBe(1);

    const firstMsg = await repo.appendMessage({
      conversationId: 'ORD:1:999',
      messageId: 'msg-unique-1',
      senderId: 'USR-18',
      senderName: 'Cliente',
      senderRole: 'cliente',
      text: 'Hola técnico'
    });
    expect(firstMsg?.isDuplicate).toBe(false);
    expect(firstMsg?.conversation.messages).toHaveLength(2);

    const dupMsg = await repo.appendMessage({
      conversationId: 'ORD:1:999',
      messageId: 'msg-unique-1',
      senderId: 'USR-18',
      senderName: 'Cliente',
      senderRole: 'cliente',
      text: 'Hola técnico'
    });
    expect(dupMsg?.isDuplicate).toBe(true);
    expect(dupMsg?.conversation.messages).toHaveLength(2);

    expect(
      await repo.appendMessage({
        conversationId: 'NO-EXISTE',
        senderId: 'USR-18',
        senderName: 'Cliente',
        senderRole: 'cliente',
        text: 'Hola'
      })
    ).toBeNull();

    const all = await repo.getAll();
    expect(all).toHaveLength(1);
    expect(all[0].clienteTelefono).toBe('999000111');
  });

  it('PostgresCulqiTransactionRepository nunca inserta amount_soles y conserva >500 transacciones sin truncar', async () => {
    const rows: Record<string, unknown>[] = [];
    let lastInsertSql = '';

    const fakePool = {
      query: async (sql: string, params: unknown[] = []): Promise<QueryResult> => {
        const q = sql.replace(/\s+/g, ' ').trim();
        if (q.startsWith('INSERT INTO culqi_transactions')) {
          lastInsertSql = q;
          rows.unshift({
            id: params[0],
            charge_id: params[1],
            token_id: params[2],
            authorization_code: params[3],
            reference_code: params[4],
            amount_centimos: params[5],
            amount_soles: Number(params[5]) / 100,
            currency: params[6],
            method: params[7],
            concepto: params[8],
            reference_id: params[9],
            description: params[10],
            email: params[11],
            customer_name: params[12],
            brand: params[13],
            last4: params[14],
            mode: params[15],
            status: params[16],
            created_at: new Date(),
            created_at_text: params[17]
          });
          return { rows: [], rowCount: 1 } as unknown as QueryResult;
        }
        if (q.startsWith('SELECT id, charge_id')) {
          return { rows, rowCount: rows.length } as unknown as QueryResult;
        }
        throw new Error(`Unhandled SQL: ${q}`);
      }
    } as unknown as Pool;

    const repo = new PostgresCulqiTransactionRepository(fakePool);
    for (let i = 1; i <= 505; i++) {
      const tx: CulqiTransactionRecord = {
        id: `CLQ-${i}`,
        chargeId: `chr_${i}`,
        tokenId: `tkn_${i}`,
        authorizationCode: `AUT-${i}`,
        referenceCode: `REF-${i}`,
        amountCentimos: 500,
        amountSoles: 5,
        currency: 'PEN',
        method: 'YAPE_PLIN',
        concepto: 'IMPREVISTO',
        description: 'Prueba historial completo',
        email: 'test@gmail.com',
        mode: 'sandbox',
        status: 'PAID',
        createdAt: '30/11/2026'
      };
      await repo.save(tx);
    }

    expect(lastInsertSql).not.toContain('amount_soles');
    const all = await repo.findAll();
    expect(all).toHaveLength(505);
    expect(all[0].amountSoles).toBe(5);
  });

  it('PostgresDispatchLogRepository persiste y recupera destinatarios JSONB', async () => {
    const rows: Record<string, unknown>[] = [];
    const fakePool = {
      query: async (sql: string, params: unknown[] = []): Promise<QueryResult> => {
        const q = sql.replace(/\s+/g, ' ').trim();
        if (q.startsWith('INSERT INTO dispatch_logs')) {
          rows.unshift({
            id: params[0],
            orden_id: params[1],
            email_sent: params[2],
            email_queued: params[3],
            email_detail: params[4],
            email_to: JSON.parse(String(params[5])),
            whatsapp_sent: params[6],
            whatsapp_queued: params[7],
            whatsapp_detail: params[8],
            whatsapp_to: JSON.parse(String(params[9])),
            chat_delivered: params[10],
            timestamp_text: params[11],
            created_at: new Date()
          });
          return { rows: [], rowCount: 1 } as unknown as QueryResult;
        }
        if (q.startsWith('SELECT id, orden_id')) {
          return { rows, rowCount: rows.length } as unknown as QueryResult;
        }
        throw new Error(`Unhandled SQL: ${q}`);
      }
    } as unknown as Pool;

    const repo = new PostgresDispatchLogRepository(fakePool);
    const entry: DispatchLogEntry = {
      id: 'DSP-1',
      ordenId: 'PED-1',
      timestamp: '30/11/2026, 12:00',
      emailStatus: { sent: true, queued: false, to: ['a@b.pe'], detail: 'Enviado' },
      whatsappStatus: { sent: false, queued: true, to: ['999111222'], detail: 'Encolado' },
      chatDelivered: true
    };

    await repo.append(entry);
    const listed = await repo.findAll();
    expect(listed).toHaveLength(1);
    expect(listed[0].emailStatus.to).toEqual(['a@b.pe']);
    expect(listed[0].whatsappStatus.to).toEqual(['999111222']);
  });
});
