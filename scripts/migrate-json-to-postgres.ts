import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import type { Pool, PoolClient } from 'pg';
import {
  formatPeruDateTime,
  formatPeruTime,
  type CulqiTransactionRecord,
  type DispatchLogEntry,
  type ServerChatMessage,
  type ServerConversation
} from '../server/domain/entities';
import {
  checkDatabaseConnection,
  closePostgresPool,
  createPostgresPool,
  withTransaction
} from '../server/infrastructure/persistence/postgresPool';

/**
 * Herramienta Idempotente de Migración JSON -> PostgreSQL (Fase 6)
 *
 * - Lee `.data/chat-store.json`, `.data/culqi-transactions.json` y `.data/dispatch-log.json`
 *   en modo estrictamente solo-lectura (nunca modifica ni elimina archivos JSON).
 * - Preserva los identificadores originales y datos financieros sin alterarlos.
 * - Ejecuta dentro de una transacción SQL con ROLLBACK automático ante fallos.
 * - Es 100% idempotente (`ON CONFLICT ... DO NOTHING`) para poder re-ejecutarse sin duplicar.
 * - Nunca imprime credenciales, tokens, tarjetas ni datos personales (PII).
 */

export interface EntityMigrationReport {
  fileExists: boolean;
  malformedFile: boolean;
  source: number;
  inserted: number;
  skipped: number;
  failed: number;
  rejectionReasons: Record<string, number>;
}

export interface MigrationSummary {
  dryRun: boolean;
  rolledBack: boolean;
  conversations: EntityMigrationReport;
  messages: EntityMigrationReport;
  culqiTransactions: EntityMigrationReport;
  dispatchLogs: EntityMigrationReport;
}

export interface MigrationOptions {
  dataDir: string;
  dryRun?: boolean;
}

interface JsonBackupReadResult {
  exists: boolean;
  malformed: boolean;
  records: unknown[];
}

function createEmptyReport(fileExists = false, malformedFile = false): EntityMigrationReport {
  return {
    fileExists,
    malformedFile,
    source: 0,
    inserted: 0,
    skipped: 0,
    failed: 0,
    rejectionReasons: {}
  };
}

function recordRejection(report: EntityMigrationReport, reason: string): void {
  report.failed += 1;
  report.rejectionReasons[reason] = (report.rejectionReasons[reason] || 0) + 1;
}

export function readJsonBackupFile(filePath: string): JsonBackupReadResult {
  if (!fs.existsSync(filePath)) {
    return { exists: false, malformed: false, records: [] };
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    if (!raw.trim()) {
      return { exists: true, malformed: true, records: [] };
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { exists: true, malformed: true, records: [] };
    }
    return { exists: true, malformed: false, records: parsed };
  } catch {
    return { exists: true, malformed: true, records: [] };
  }
}

function asNonEmptyString(value: unknown, maxLength?: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function asOptionalString(value: unknown, maxLength?: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function asValidEpochMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const asNum = Number(value);
    if (Number.isFinite(asNum) && asNum > 0) return Math.round(asNum);
    const asDate = Date.parse(value);
    if (Number.isFinite(asDate) && asDate > 0) return Math.round(asDate);
  }
  return null;
}

function validateConversation(
  raw: unknown
): { ok: true; value: ServerConversation; rawMessages: unknown[] } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'invalid_object' };
  }
  const obj = raw as Record<string, unknown>;
  const id = asNonEmptyString(obj.id, 120);
  const servicioTitulo = asNonEmptyString(obj.servicioTitulo, 200);
  const clienteNombre = asNonEmptyString(obj.clienteNombre, 180);
  const trabajadorNombre = asNonEmptyString(obj.trabajadorNombre, 180);
  const updatedAt = asValidEpochMs(obj.updatedAt);

  if (!id) return { ok: false, reason: 'missing_id' };
  if (!servicioTitulo || !clienteNombre || !trabajadorNombre) {
    return { ok: false, reason: 'missing_required_fields' };
  }
  if (updatedAt === null) {
    return { ok: false, reason: 'invalid_updated_at' };
  }

  const rawMessages = Array.isArray(obj.messages) ? obj.messages : [];
  const trabajadorTelefono =
    typeof obj.trabajadorTelefono === 'string' ? obj.trabajadorTelefono.trim().slice(0, 25) : '';

  const value: ServerConversation = {
    id,
    ordenId: asOptionalString(obj.ordenId, 40) ?? undefined,
    imprevistoId: asOptionalString(obj.imprevistoId, 40) ?? undefined,
    servicioTitulo,
    clienteId: asOptionalString(obj.clienteId, 40) ?? undefined,
    clienteNombre,
    clienteDni: asOptionalString(obj.clienteDni, 20) ?? undefined,
    clienteTelefono: asOptionalString(obj.clienteTelefono, 25) ?? undefined,
    trabajadorId: asOptionalString(obj.trabajadorId, 40) ?? undefined,
    trabajadorNombre,
    trabajadorDni: asOptionalString(obj.trabajadorDni, 20) ?? undefined,
    trabajadorTelefono,
    trabajadorAvatar: asOptionalString(obj.trabajadorAvatar) ?? undefined,
    trabajadorInstitucion: asOptionalString(obj.trabajadorInstitucion, 160) ?? undefined,
    updatedAt,
    messages: []
  };

  return { ok: true, value, rawMessages };
}

function validateMessage(
  raw: unknown,
  parentConversationId: string
): { ok: true; value: ServerChatMessage } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'invalid_object' };
  }
  const obj = raw as Record<string, unknown>;
  const id = asNonEmptyString(obj.id, 80);
  const conversationId = asNonEmptyString(obj.conversationId, 120) || parentConversationId;
  const senderId = asNonEmptyString(obj.senderId, 40);
  const senderName = asNonEmptyString(obj.senderName, 180);
  const senderRole = obj.senderRole;
  const text = asNonEmptyString(obj.text);
  const createdAt = asValidEpochMs(obj.createdAt);

  if (!id) return { ok: false, reason: 'missing_id' };
  if (!conversationId) return { ok: false, reason: 'missing_conversation_id' };
  if (conversationId !== parentConversationId) {
    return { ok: false, reason: 'mismatched_conversation_id' };
  }
  if (!senderId || !senderName) return { ok: false, reason: 'missing_sender_fields' };
  if (senderRole !== 'cliente' && senderRole !== 'trabajador' && senderRole !== 'sistema') {
    return { ok: false, reason: 'invalid_sender_role' };
  }
  if (!text) return { ok: false, reason: 'empty_text' };
  if (createdAt === null) return { ok: false, reason: 'invalid_created_at' };

  const timestamp = asOptionalString(obj.timestamp) || formatPeruTime();

  return {
    ok: true,
    value: {
      id,
      conversationId,
      senderId,
      senderName,
      senderRole,
      text,
      timestamp,
      createdAt
    }
  };
}

function validateCulqiTransaction(
  raw: unknown
): { ok: true; value: CulqiTransactionRecord } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'invalid_object' };
  }
  const obj = raw as Record<string, unknown>;
  const id = asNonEmptyString(obj.id, 40);
  const chargeId = asNonEmptyString(obj.chargeId, 80);
  const tokenId = asNonEmptyString(obj.tokenId, 100);
  const authorizationCode = asNonEmptyString(obj.authorizationCode, 60);
  const referenceCode = asNonEmptyString(obj.referenceCode, 60);
  const description = asNonEmptyString(obj.description, 120);
  const email = asNonEmptyString(obj.email, 160);
  const amountCentimos =
    typeof obj.amountCentimos === 'number' && Number.isInteger(obj.amountCentimos)
      ? obj.amountCentimos
      : null;

  if (!id || !chargeId || !tokenId || !authorizationCode || !referenceCode || !description || !email) {
    return { ok: false, reason: 'missing_required_fields' };
  }
  if (amountCentimos === null || amountCentimos < 100) {
    return { ok: false, reason: 'invalid_amount_centimos' };
  }
  if (obj.currency !== 'PEN') {
    return { ok: false, reason: 'invalid_currency' };
  }
  if (obj.method !== 'TARJETA' && obj.method !== 'YAPE_PLIN') {
    return { ok: false, reason: 'invalid_method' };
  }
  if (
    obj.concepto !== 'IMPREVISTO' &&
    obj.concepto !== 'ANUNCIO' &&
    obj.concepto !== 'ORDEN_CUSTODIA'
  ) {
    return { ok: false, reason: 'invalid_concepto' };
  }
  if (obj.mode !== 'live' && obj.mode !== 'test' && obj.mode !== 'sandbox') {
    return { ok: false, reason: 'invalid_mode' };
  }
  if (obj.status !== 'PAID' && obj.status !== 'FAILED') {
    return { ok: false, reason: 'invalid_status' };
  }

  return {
    ok: true,
    value: {
      id,
      chargeId,
      tokenId,
      authorizationCode,
      referenceCode,
      amountCentimos,
      amountSoles: Number((amountCentimos / 100).toFixed(2)),
      currency: 'PEN',
      method: obj.method,
      concepto: obj.concepto,
      referenceId: asOptionalString(obj.referenceId, 60) ?? undefined,
      description,
      email,
      customerName: asOptionalString(obj.customerName, 180) ?? undefined,
      brand: asOptionalString(obj.brand, 80) ?? undefined,
      last4: asOptionalString(obj.last4, 4) ?? undefined,
      mode: obj.mode,
      status: obj.status,
      createdAt: asOptionalString(obj.createdAt) || formatPeruDateTime()
    }
  };
}

function validateChannelStatus(
  raw: unknown
): { ok: true; value: DispatchLogEntry['emailStatus'] } | { ok: false } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.sent !== 'boolean' || typeof obj.queued !== 'boolean') {
    return { ok: false };
  }
  const to = Array.isArray(obj.to)
    ? obj.to.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const detail = typeof obj.detail === 'string' ? obj.detail : '';
  return {
    ok: true,
    value: { sent: obj.sent, queued: obj.queued, to, detail }
  };
}

function validateDispatchLog(
  raw: unknown
): { ok: true; value: DispatchLogEntry } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'invalid_object' };
  }
  const obj = raw as Record<string, unknown>;
  const id = asNonEmptyString(obj.id, 40);
  const ordenId = asNonEmptyString(obj.ordenId, 40);
  const emailStatus = validateChannelStatus(obj.emailStatus);
  const whatsappStatus = validateChannelStatus(obj.whatsappStatus);

  if (!id || !ordenId) return { ok: false, reason: 'missing_required_fields' };
  if (!emailStatus.ok || !whatsappStatus.ok) return { ok: false, reason: 'invalid_channel_status' };
  if (typeof obj.chatDelivered !== 'boolean') return { ok: false, reason: 'invalid_chat_delivered' };

  return {
    ok: true,
    value: {
      id,
      ordenId,
      timestamp: asOptionalString(obj.timestamp) || formatPeruDateTime(),
      emailStatus: emailStatus.value,
      whatsappStatus: whatsappStatus.value,
      chatDelivered: obj.chatDelivered
    }
  };
}

async function hasForeignKeyConstraint(
  client: PoolClient,
  tableName: string,
  constraintName: string
): Promise<boolean> {
  const res = await client.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM pg_constraint
        WHERE conrelid = $1::regclass
          AND conname = $2
          AND contype = 'f'
     ) AS exists`,
    [tableName, constraintName]
  );
  return Boolean(res.rows[0]?.exists);
}

async function recordExistsInTable(
  client: PoolClient,
  tableName: 'orders' | 'imprevistos' | 'chat_conversations',
  id: string
): Promise<boolean> {
  const queryByTable: Record<typeof tableName, string> = {
    orders: 'SELECT 1 FROM orders WHERE id = $1 LIMIT 1',
    imprevistos: 'SELECT 1 FROM imprevistos WHERE id = $1 LIMIT 1',
    chat_conversations: 'SELECT 1 FROM chat_conversations WHERE id = $1 LIMIT 1'
  };
  const res = await client.query(queryByTable[tableName], [id]);
  return res.rows.length > 0;
}

class DryRunRollbackSignal extends Error {
  constructor() {
    super('DRY_RUN_ROLLBACK');
  }
}

export async function migrateJsonToPostgres(
  pool: Pool,
  options: MigrationOptions
): Promise<MigrationSummary> {
  const dataDir = path.resolve(options.dataDir);
  const dryRun = Boolean(options.dryRun);

  const chatFile = readJsonBackupFile(path.join(dataDir, 'chat-store.json'));
  const culqiFile = readJsonBackupFile(path.join(dataDir, 'culqi-transactions.json'));
  const dispatchFile = readJsonBackupFile(path.join(dataDir, 'dispatch-log.json'));

  const conversationsReport = createEmptyReport(chatFile.exists, chatFile.malformed);
  const messagesReport = createEmptyReport(chatFile.exists, chatFile.malformed);
  const culqiReport = createEmptyReport(culqiFile.exists, culqiFile.malformed);
  const dispatchReport = createEmptyReport(dispatchFile.exists, dispatchFile.malformed);

  if (chatFile.malformed) {
    recordRejection(conversationsReport, 'malformed_json_file');
  }
  if (culqiFile.malformed) {
    recordRejection(culqiReport, 'malformed_json_file');
  }
  if (dispatchFile.malformed) {
    recordRejection(dispatchReport, 'malformed_json_file');
  }

  let rolledBack = false;

  try {
    await withTransaction(pool, async client => {
      const hasConvOrdenFk = await hasForeignKeyConstraint(
        client,
        'chat_conversations',
        'chat_conversations_orden_id_fkey'
      );
      const hasConvImprevistoFk = await hasForeignKeyConstraint(
        client,
        'chat_conversations',
        'chat_conversations_imprevisto_id_fkey'
      );
      const hasDispatchOrdenFk = await hasForeignKeyConstraint(
        client,
        'dispatch_logs',
        'dispatch_logs_orden_id_fkey'
      );

      const validConversationIds = new Set<string>();
      const pendingMessages: Array<{ parentConversationId: string; raw: unknown }> = [];

      // 1. Conversaciones primero (padres de chat_messages)
      conversationsReport.source = chatFile.records.length;
      for (const rawConv of chatFile.records) {
        const validated = validateConversation(rawConv);
        if ('reason' in validated) {
          recordRejection(conversationsReport, validated.reason);
          continue;
        }

        const conv = validated.value;
        if (hasConvOrdenFk && conv.ordenId) {
          const orderExists = await recordExistsInTable(client, 'orders', conv.ordenId);
          if (!orderExists) {
            recordRejection(conversationsReport, 'missing_order_fk');
            continue;
          }
        }
        if (hasConvImprevistoFk && conv.imprevistoId) {
          const impExists = await recordExistsInTable(client, 'imprevistos', conv.imprevistoId);
          if (!impExists) {
            recordRejection(conversationsReport, 'missing_imprevisto_fk');
            continue;
          }
        }

        const insertConv = await client.query<{ id: string }>(
          `INSERT INTO chat_conversations (
             id,
             orden_id,
             imprevisto_id,
             servicio_titulo,
             cliente_id,
             cliente_nombre,
             cliente_dni,
             cliente_telefono,
             trabajador_id,
             trabajador_nombre,
             trabajador_dni,
             trabajador_telefono,
             trabajador_avatar,
             trabajador_institucion,
             updated_at
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, to_timestamp($15 / 1000.0)
           )
           ON CONFLICT (id) DO NOTHING
           RETURNING id`,
          [
            conv.id,
            conv.ordenId ?? null,
            conv.imprevistoId ?? null,
            conv.servicioTitulo,
            conv.clienteId ?? null,
            conv.clienteNombre,
            conv.clienteDni ?? null,
            conv.clienteTelefono ?? null,
            conv.trabajadorId ?? null,
            conv.trabajadorNombre,
            conv.trabajadorDni ?? null,
            conv.trabajadorTelefono,
            conv.trabajadorAvatar ?? null,
            conv.trabajadorInstitucion ?? null,
            conv.updatedAt
          ]
        );

        if (insertConv.rows.length > 0) {
          conversationsReport.inserted += 1;
        } else {
          conversationsReport.skipped += 1;
        }

        validConversationIds.add(conv.id);
        for (const rawMsg of validated.rawMessages) {
          pendingMessages.push({ parentConversationId: conv.id, raw: rawMsg });
        }
      }

      // 2. Mensajes de chat (dependen de chat_conversations)
      messagesReport.source = pendingMessages.length;
      for (const item of pendingMessages) {
        const validated = validateMessage(item.raw, item.parentConversationId);
        if ('reason' in validated) {
          recordRejection(messagesReport, validated.reason);
          continue;
        }

        const msg = validated.value;
        const parentExists =
          validConversationIds.has(msg.conversationId) ||
          (await recordExistsInTable(client, 'chat_conversations', msg.conversationId));
        if (!parentExists) {
          recordRejection(messagesReport, 'orphan_message_conversation');
          continue;
        }

        const insertMsg = await client.query<{ id: string }>(
          `INSERT INTO chat_messages (
             id,
             conversation_id,
             sender_id,
             sender_name,
             sender_role,
             text,
             timestamp_text,
             created_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, to_timestamp($8 / 1000.0))
           ON CONFLICT (conversation_id, id) DO NOTHING
           RETURNING id`,
          [
            msg.id,
            msg.conversationId,
            msg.senderId,
            msg.senderName,
            msg.senderRole,
            msg.text,
            msg.timestamp,
            msg.createdAt
          ]
        );

        if (insertMsg.rows.length > 0) {
          messagesReport.inserted += 1;
        } else {
          messagesReport.skipped += 1;
        }
      }

      // 3. Transacciones Culqi (sin insertar columna generada amount_soles)
      culqiReport.source = culqiFile.records.length;
      for (const rawTx of culqiFile.records) {
        const validated = validateCulqiTransaction(rawTx);
        if ('reason' in validated) {
          recordRejection(culqiReport, validated.reason);
          continue;
        }

        const tx = validated.value;
        const insertTx = await client.query<{ id: string }>(
          `INSERT INTO culqi_transactions (
             id,
             charge_id,
             token_id,
             authorization_code,
             reference_code,
             amount_centimos,
             currency,
             method,
             concepto,
             reference_id,
             description,
             email,
             customer_name,
             brand,
             last4,
             mode,
             status,
             created_at_text
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18
           )
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [
            tx.id,
            tx.chargeId,
            tx.tokenId,
            tx.authorizationCode,
            tx.referenceCode,
            tx.amountCentimos,
            tx.currency,
            tx.method,
            tx.concepto,
            tx.referenceId ?? null,
            tx.description,
            tx.email,
            tx.customerName ?? null,
            tx.brand ?? null,
            tx.last4 ?? null,
            tx.mode,
            tx.status,
            tx.createdAt
          ]
        );

        if (insertTx.rows.length > 0) {
          culqiReport.inserted += 1;
        } else {
          culqiReport.skipped += 1;
        }
      }

      // 4. Registros de despacho (validando FK hacia orders si sigue activa)
      dispatchReport.source = dispatchFile.records.length;
      for (const rawLog of dispatchFile.records) {
        const validated = validateDispatchLog(rawLog);
        if ('reason' in validated) {
          recordRejection(dispatchReport, validated.reason);
          continue;
        }

        const entry = validated.value;
        if (hasDispatchOrdenFk) {
          const orderExists = await recordExistsInTable(client, 'orders', entry.ordenId);
          if (!orderExists) {
            recordRejection(dispatchReport, 'missing_order_fk');
            continue;
          }
        }

        const insertLog = await client.query<{ id: string }>(
          `INSERT INTO dispatch_logs (
             id,
             orden_id,
             email_sent,
             email_queued,
             email_detail,
             email_to,
             whatsapp_sent,
             whatsapp_queued,
             whatsapp_detail,
             whatsapp_to,
             chat_delivered,
             timestamp_text
           ) VALUES (
             $1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10::jsonb, $11, $12
           )
           ON CONFLICT (id) DO NOTHING
           RETURNING id`,
          [
            entry.id,
            entry.ordenId,
            entry.emailStatus.sent,
            entry.emailStatus.queued,
            entry.emailStatus.detail,
            JSON.stringify(entry.emailStatus.to),
            entry.whatsappStatus.sent,
            entry.whatsappStatus.queued,
            entry.whatsappStatus.detail,
            JSON.stringify(entry.whatsappStatus.to),
            entry.chatDelivered,
            entry.timestamp
          ]
        );

        if (insertLog.rows.length > 0) {
          dispatchReport.inserted += 1;
        } else {
          dispatchReport.skipped += 1;
        }
      }

      if (dryRun) {
        throw new DryRunRollbackSignal();
      }
    });
  } catch (err) {
    if (err instanceof DryRunRollbackSignal) {
      rolledBack = true;
    } else {
      throw err;
    }
  }

  return {
    dryRun,
    rolledBack,
    conversations: conversationsReport,
    messages: messagesReport,
    culqiTransactions: culqiReport,
    dispatchLogs: dispatchReport
  };
}

export function formatMigrationReport(summary: MigrationSummary): string {
  const rows = [
    { entidad: 'chat_conversations', ...summary.conversations },
    { entidad: 'chat_messages', ...summary.messages },
    { entidad: 'culqi_transactions', ...summary.culqiTransactions },
    { entidad: 'dispatch_logs', ...summary.dispatchLogs }
  ];

  const lines = [
    `=== Resumen de Migración JSON -> PostgreSQL (${summary.dryRun ? 'DRY-RUN / ROLLBACK' : 'APLICADA'}) ===`
  ];
  for (const r of rows) {
    const reasons = Object.entries(r.rejectionReasons)
      .map(([k, v]) => `${k}:${v}`)
      .join(', ');
    lines.push(
      `- ${r.entidad}: existe=${r.fileExists ? 'sí' : 'no'} | origen=${r.source} | insertados=${r.inserted} | omitidos=${r.skipped} | errores=${r.failed}${reasons ? ` (${reasons})` : ''}`
    );
  }
  return lines.join('\n');
}

async function runCli(): Promise<void> {
  dotenv.config();
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const dataDirIdx = args.indexOf('--data-dir');
  const dataDir =
    dataDirIdx >= 0 && args[dataDirIdx + 1]
      ? args[dataDirIdx + 1]
      : process.env.CONECTA_DATA_DIR || path.join(process.cwd(), '.data');

  const pool = createPostgresPool(process.env.DATABASE_URL);
  try {
    const check = await checkDatabaseConnection(pool);
    if (!check.ok) {
      throw new Error(`Conexión PostgreSQL fallida: ${check.error || 'sin detalle'}`);
    }
    const summary = await migrateJsonToPostgres(pool, { dataDir, dryRun });
    console.log(formatMigrationReport(summary));
  } finally {
    await closePostgresPool(pool);
  }
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  path.basename(process.argv[1]).startsWith('migrate-json-to-postgres');

if (isDirectExecution && process.env.JEST_WORKER_ID === undefined) {
  runCli().catch(err => {
    const msg = err instanceof Error ? err.message : 'Error inesperado en migración';
    console.error(`[Migración JSON -> PostgreSQL] Error: ${msg}`);
    process.exit(1);
  });
}
