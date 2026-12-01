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
  PostgresDispatchLogRepository,
  RepositoryValidationError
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

  it('PostgresChatRepository valida longitudes VARCHAR antes de INSERT/UPDATE sin recortar silenciosamente', async () => {
    let executedQueries = 0;
    const convStore = new Map<string, Record<string, unknown>>();

    const runQuery = async (sql: string, params: unknown[] = []): Promise<QueryResult> => {
      executedQueries += 1;
      const q = sql.replace(/\s+/g, ' ').trim();
      if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') {
        return { rows: [], rowCount: 0 } as unknown as QueryResult;
      }
      if (q.startsWith('SELECT id, orden_id') && q.includes('FROM chat_conversations WHERE id = $1')) {
        const row = convStore.get(String(params[0]));
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 } as unknown as QueryResult;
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
      throw new Error(`Unexpected SQL: ${q}`);
    };

    const fakePool = {
      query: runQuery,
      connect: async () => ({ query: runQuery, release: () => {} })
    } as unknown as Pool;

    const repo = new PostgresChatRepository(fakePool);

    // 1. Exceso en INSERT (servicioTitulo > 200) -> rechazado antes de tocar PostgreSQL
    await expect(
      repo.upsertConversation({
        conversationId: 'ORD:LEN-1',
        servicioTitulo: 'A'.repeat(201),
        trabajadorTelefono: '999111222'
      })
    ).rejects.toThrow(RepositoryValidationError);
    expect(executedQueries).toBe(0);

    // 2. Exceso en teléfono (> 25) -> rechazado antes de tocar PostgreSQL
    await expect(
      repo.upsertConversation({
        conversationId: 'ORD:LEN-2',
        servicioTitulo: 'Gasfitería',
        trabajadorTelefono: '9'.repeat(26)
      })
    ).rejects.toMatchObject({ statusCode: 400, field: 'trabajadorTelefono', maxLength: 25 });
    expect(executedQueries).toBe(0);

    // 3. Crear conversación válida y rechazar UPDATE con trabajadorNombre > 180
    await repo.upsertConversation({
      conversationId: 'ORD:LEN-OK',
      servicioTitulo: 'Electricidad',
      trabajadorNombre: 'Técnico Válido',
      trabajadorTelefono: '999111222'
    });
    const queriesAfterInsert = executedQueries;
    await expect(
      repo.upsertConversation({
        conversationId: 'ORD:LEN-OK',
        trabajadorNombre: 'T'.repeat(181)
      })
    ).rejects.toMatchObject({ statusCode: 400, field: 'trabajadorNombre', maxLength: 180 });
    expect(executedQueries).toBe(queriesAfterInsert);

    // 4. Exceso en appendMessage (senderName > 180 y messageId > 80) -> rechazado antes de BD
    await expect(
      repo.appendMessage({
        conversationId: 'ORD:LEN-OK',
        senderId: 'USR-1',
        senderName: 'N'.repeat(181),
        senderRole: 'cliente',
        text: 'Mensaje válido'
      })
    ).rejects.toMatchObject({ statusCode: 400, field: 'senderName', maxLength: 180 });

    await expect(
      repo.appendMessage({
        conversationId: 'ORD:LEN-OK',
        messageId: 'm'.repeat(81),
        senderId: 'USR-1',
        senderName: 'Cliente',
        senderRole: 'cliente',
        text: 'Mensaje válido'
      })
    ).rejects.toMatchObject({ statusCode: 400, field: 'messageId', maxLength: 80 });
    expect(executedQueries).toBe(queriesAfterInsert);
  });

  it('PostgresChatRepository promueve GUEST solo con prueba de propiedad y bloquea apropiación', async () => {
    const convStore = new Map<string, Record<string, unknown>>();

    const runQuery = async (sql: string, params: unknown[] = []): Promise<QueryResult> => {
      const q = sql.replace(/\s+/g, ' ').trim();
      if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') {
        return { rows: [], rowCount: 0 } as unknown as QueryResult;
      }
      if (q.startsWith('SELECT id, orden_id') && q.includes('FROM chat_conversations WHERE id = $1')) {
        const row = convStore.get(String(params[0]));
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 } as unknown as QueryResult;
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
      if (q.includes('FROM chat_messages WHERE conversation_id = $1 ORDER BY')) {
        return { rows: [], rowCount: 0 } as unknown as QueryResult;
      }
      throw new Error(`Unexpected SQL: ${q}`);
    };

    const fakePool = {
      query: runQuery,
      connect: async () => ({ query: runQuery, release: () => {} })
    } as unknown as Pool;

    const repo = new PostgresChatRepository(fakePool);

    // Caso 1: Conversación GUEST con teléfono verificable
    await repo.upsertConversation({
      conversationId: 'ORD:GUEST-1',
      servicioTitulo: 'Plomería',
      clienteId: 'GUEST',
      clienteTelefono: '999888777',
      trabajadorId: 'USR-002',
      trabajadorNombre: 'Técnico',
      trabajadorTelefono: '986864822'
    });

    // Intento de apropiación con teléfono distinto -> BLOQUEADO
    const hijackWrongPhone = await repo.upsertConversation({
      conversationId: 'ORD:GUEST-1',
      clienteId: 'USR-ATACANTE',
      clienteNombre: 'Atacante',
      clienteDni: '00000001',
      clienteTelefono: '900111222'
    });
    expect(hijackWrongPhone.clienteId).toBe('GUEST');
    expect(hijackWrongPhone.clienteNombre).toBe('Anónimo (No registrado)');
    expect(hijackWrongPhone.clienteDni).toBeUndefined();

    // Intento de apropiación por parte del trabajador asignado -> BLOQUEADO
    const hijackByWorker = await repo.upsertConversation({
      conversationId: 'ORD:GUEST-1',
      clienteId: 'USR-002',
      clienteNombre: 'Trabajador Suplantando',
      clienteTelefono: '999888777'
    });
    expect(hijackByWorker.clienteId).toBe('GUEST');
    expect(hijackByWorker.clienteNombre).toBe('Anónimo (No registrado)');

    // Promoción legítima con teléfono normalizado coincidente (+51) -> PERMITIDA
    const promoted = await repo.upsertConversation({
      conversationId: 'ORD:GUEST-1',
      clienteId: 'USR-018',
      clienteNombre: 'Cliente Verificado',
      clienteDni: '28401928',
      clienteTelefono: '+51 999-888-777'
    });
    expect(promoted.clienteId).toBe('USR-018');
    expect(promoted.clienteNombre).toBe('Cliente Verificado');
    expect(promoted.clienteDni).toBe('28401928');

    // Una vez registrada a USR-018, otro usuario NO puede apropiarse ni con el mismo teléfono
    const hijackRegistered = await repo.upsertConversation({
      conversationId: 'ORD:GUEST-1',
      clienteId: 'USR-ATACANTE',
      clienteNombre: 'Otro Usuario',
      clienteDni: '99999999',
      clienteTelefono: '999888777'
    });
    expect(hijackRegistered.clienteId).toBe('USR-018');
    expect(hijackRegistered.clienteNombre).toBe('Cliente Verificado');
    expect(hijackRegistered.clienteDni).toBe('28401928');

    // Caso 2: Conversación GUEST sin teléfono ni DNI -> fail-closed (ni siquiera en 2 pasos)
    await repo.upsertConversation({
      conversationId: 'ORD:GUEST-NO-PHONE',
      servicioTitulo: 'Cerrajería',
      clienteId: 'GUEST',
      trabajadorId: 'USR-002',
      trabajadorNombre: 'Técnico',
      trabajadorTelefono: '986864822'
    });

    const step1 = await repo.upsertConversation({
      conversationId: 'ORD:GUEST-NO-PHONE',
      clienteId: 'USR-ATACANTE',
      clienteNombre: 'Atacante',
      clienteTelefono: '900111222'
    });
    expect(step1.clienteId).toBe('GUEST');
    expect(step1.clienteTelefono).toBeUndefined();

    const step2 = await repo.upsertConversation({
      conversationId: 'ORD:GUEST-NO-PHONE',
      clienteId: 'USR-ATACANTE',
      clienteNombre: 'Atacante',
      clienteTelefono: '900111222'
    });
    expect(step2.clienteId).toBe('GUEST');
    expect(step2.clienteNombre).toBe('Anónimo (No registrado)');
  });

  it('PostgresCulqiTransactionRepository resuelve conflictos por id y por charge_id UNIQUE sin sobrescribir datos financieros y conserva >500 filas', async () => {
    const rows: Record<string, unknown>[] = [];
    const seenIds = new Set<string>();
    const seenChargeIds = new Set<string>();
    let lastInsertSql = '';

    const fakePool = {
      query: async (sql: string, params: unknown[] = []): Promise<QueryResult> => {
        const q = sql.replace(/\s+/g, ' ').trim();
        if (q.startsWith('INSERT INTO culqi_transactions')) {
          lastInsertSql = q;
          const id = String(params[0]);
          const chargeId = String(params[1]);
          if (seenIds.has(id) || seenChargeIds.has(chargeId)) {
            // Simula ON CONFLICT DO NOTHING (ni duplica ni sobrescribe)
            return { rows: [], rowCount: 0 } as unknown as QueryResult;
          }
          seenIds.add(id);
          seenChargeIds.add(chargeId);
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

    // Reintento con mismo id y monto alterado -> idempotente, NO sobrescribe
    await repo.save({
      id: 'CLQ-1',
      chargeId: 'chr_otro_999',
      tokenId: 'tkn_alterado',
      authorizationCode: 'AUT-X',
      referenceCode: 'REF-X',
      amountCentimos: 99999,
      amountSoles: 999.99,
      currency: 'PEN',
      method: 'TARJETA',
      concepto: 'ANUNCIO',
      description: 'Intento sobrescritura por id',
      email: 'otro@gmail.com',
      mode: 'sandbox',
      status: 'FAILED',
      createdAt: '30/11/2026'
    });

    // Reintento con distinto id pero MISMO charge_id UNIQUE -> idempotente, NO duplica ni sobrescribe
    await repo.save({
      id: 'CLQ-DUPLICADO-CHARGE',
      chargeId: 'chr_1',
      tokenId: 'tkn_alterado_2',
      authorizationCode: 'AUT-Y',
      referenceCode: 'REF-Y',
      amountCentimos: 88888,
      amountSoles: 888.88,
      currency: 'PEN',
      method: 'TARJETA',
      concepto: 'ANUNCIO',
      description: 'Intento duplicado por charge_id',
      email: 'otro2@gmail.com',
      mode: 'sandbox',
      status: 'FAILED',
      createdAt: '30/11/2026'
    });

    expect(lastInsertSql).not.toContain('amount_soles');
    expect(lastInsertSql).toContain('ON CONFLICT DO NOTHING');
    expect(lastInsertSql).not.toContain('ON CONFLICT (id)');

    const all = await repo.findAll();
    expect(all).toHaveLength(505);
    const originalTx = all.find(t => t.id === 'CLQ-1')!;
    expect(originalTx.chargeId).toBe('chr_1');
    expect(originalTx.amountCentimos).toBe(500);
    expect(originalTx.amountSoles).toBe(5);
    expect(originalTx.status).toBe('PAID');
    expect(all.some(t => t.id === 'CLQ-DUPLICADO-CHARGE')).toBe(false);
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
