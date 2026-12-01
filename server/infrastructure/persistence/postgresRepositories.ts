import type { Pool, PoolClient } from 'pg';
import {
  formatPeruDateTime,
  formatPeruTime,
  normalizePhone,
  type AppendMessageInput,
  type CulqiTransactionRecord,
  type DispatchLogEntry,
  type EnsureConversationInput,
  type ServerChatMessage,
  type ServerConversation
} from '../../domain/entities';
import type {
  ChatRepository,
  CulqiTransactionRepository,
  DispatchLogRepository
} from '../../domain/ports';
import { withTransaction } from './postgresPool';

/**
 * Error de validación de longitud / esquema antes de enviar consultas a PostgreSQL.
 * Evita errores SQL 22001 (string_data_right_truncation) sin recortar silenciosamente datos.
 */
export class RepositoryValidationError extends Error {
  public readonly statusCode = 400;

  constructor(
    public readonly field: string,
    public readonly maxLength: number
  ) {
    super(`El campo "${field}" excede la longitud máxima permitida (${maxLength} caracteres).`);
    this.name = 'RepositoryValidationError';
  }
}

const CHAT_CONVERSATION_MAX_LENGTHS = {
  conversationId: 120,
  ordenId: 40,
  imprevistoId: 40,
  servicioTitulo: 200,
  clienteId: 40,
  clienteNombre: 180,
  clienteDni: 20,
  clienteTelefono: 25,
  trabajadorId: 40,
  trabajadorNombre: 180,
  trabajadorDni: 20,
  trabajadorTelefono: 25,
  trabajadorInstitucion: 160
} as const;

const CHAT_MESSAGE_MAX_LENGTHS = {
  messageId: 80,
  conversationId: 120,
  senderId: 40,
  senderName: 180,
  senderRole: 20
} as const;

function assertMaxLength(field: string, value: string | null | undefined, maxLength: number): void {
  if (typeof value === 'string' && value.length > maxLength) {
    throw new RepositoryValidationError(field, maxLength);
  }
}

function validateConversationFieldLengths(fields: {
  conversationId?: string | null;
  ordenId?: string | null;
  imprevistoId?: string | null;
  servicioTitulo?: string | null;
  clienteId?: string | null;
  clienteNombre?: string | null;
  clienteDni?: string | null;
  clienteTelefono?: string | null;
  trabajadorId?: string | null;
  trabajadorNombre?: string | null;
  trabajadorDni?: string | null;
  trabajadorTelefono?: string | null;
  trabajadorInstitucion?: string | null;
}): void {
  assertMaxLength('conversationId', fields.conversationId, CHAT_CONVERSATION_MAX_LENGTHS.conversationId);
  assertMaxLength('ordenId', fields.ordenId, CHAT_CONVERSATION_MAX_LENGTHS.ordenId);
  assertMaxLength('imprevistoId', fields.imprevistoId, CHAT_CONVERSATION_MAX_LENGTHS.imprevistoId);
  assertMaxLength('servicioTitulo', fields.servicioTitulo, CHAT_CONVERSATION_MAX_LENGTHS.servicioTitulo);
  assertMaxLength('clienteId', fields.clienteId, CHAT_CONVERSATION_MAX_LENGTHS.clienteId);
  assertMaxLength('clienteNombre', fields.clienteNombre, CHAT_CONVERSATION_MAX_LENGTHS.clienteNombre);
  assertMaxLength('clienteDni', fields.clienteDni, CHAT_CONVERSATION_MAX_LENGTHS.clienteDni);
  assertMaxLength('clienteTelefono', fields.clienteTelefono, CHAT_CONVERSATION_MAX_LENGTHS.clienteTelefono);
  assertMaxLength('trabajadorId', fields.trabajadorId, CHAT_CONVERSATION_MAX_LENGTHS.trabajadorId);
  assertMaxLength('trabajadorNombre', fields.trabajadorNombre, CHAT_CONVERSATION_MAX_LENGTHS.trabajadorNombre);
  assertMaxLength('trabajadorDni', fields.trabajadorDni, CHAT_CONVERSATION_MAX_LENGTHS.trabajadorDni);
  assertMaxLength('trabajadorTelefono', fields.trabajadorTelefono, CHAT_CONVERSATION_MAX_LENGTHS.trabajadorTelefono);
  assertMaxLength(
    'trabajadorInstitucion',
    fields.trabajadorInstitucion,
    CHAT_CONVERSATION_MAX_LENGTHS.trabajadorInstitucion
  );
}

function validateMessageFieldLengths(fields: {
  messageId?: string | null;
  conversationId?: string | null;
  senderId?: string | null;
  senderName?: string | null;
  senderRole?: string | null;
}): void {
  assertMaxLength('messageId', fields.messageId, CHAT_MESSAGE_MAX_LENGTHS.messageId);
  assertMaxLength('conversationId', fields.conversationId, CHAT_MESSAGE_MAX_LENGTHS.conversationId);
  assertMaxLength('senderId', fields.senderId, CHAT_MESSAGE_MAX_LENGTHS.senderId);
  assertMaxLength('senderName', fields.senderName, CHAT_MESSAGE_MAX_LENGTHS.senderName);
  assertMaxLength('senderRole', fields.senderRole, CHAT_MESSAGE_MAX_LENGTHS.senderRole);
}

/**
 * Regla de seguridad anti-apropiación para promoción de conversaciones de `GUEST` a usuario registrado:
 * - Solo permite promover si la conversación actual es anónima (`null` o `'GUEST'`).
 * - Nunca permite que el trabajador asignado se apropie del rol de cliente.
 * - Exige prueba verificable de identidad compartida (teléfono normalizado o DNI existente en la conversación).
 * - Si la conversación anónima no tiene teléfono ni DNI registrable, deniega la promoción (*fail-closed*).
 */
function canSafelyPromoteGuestOwner(
  existingRow: ConversationRow,
  payload: EnsureConversationInput
): boolean {
  const incomingClientId = (payload.clienteId || '').trim();
  if (!incomingClientId || incomingClientId === 'GUEST') {
    return false;
  }

  const isExistingGuest = !existingRow.cliente_id || existingRow.cliente_id === 'GUEST';
  if (!isExistingGuest) {
    return false;
  }

  if (existingRow.trabajador_id && incomingClientId === existingRow.trabajador_id) {
    return false;
  }

  const existingPhone = normalizePhone(existingRow.cliente_telefono || '');
  const incomingPhone = normalizePhone(payload.clienteTelefono || '');
  const existingDni = (existingRow.cliente_dni || '').trim();
  const incomingDni = (payload.clienteDni || '').trim();

  if (existingPhone && incomingPhone && existingPhone === incomingPhone) {
    return true;
  }

  if (existingDni && incomingDni && existingDni === incomingDni) {
    return true;
  }

  return false;
}

/**
 * Adaptadores de Persistencia PostgreSQL (Clean Architecture — Capa 3 Infraestructura)
 * Implementan exactamente los puertos de dominio (`ChatRepository`, `CulqiTransactionRepository`,
 * `DispatchLogRepository`) usando consultas parametrizadas y `Pool` compartido.
 */

interface ConversationRow {
  id: string;
  orden_id: string | null;
  imprevisto_id: string | null;
  servicio_titulo: string;
  cliente_id: string | null;
  cliente_nombre: string;
  cliente_dni: string | null;
  cliente_telefono: string | null;
  trabajador_id: string | null;
  trabajador_nombre: string;
  trabajador_dni: string | null;
  trabajador_telefono: string;
  trabajador_avatar: string | null;
  trabajador_institucion: string | null;
  updated_at: Date | string;
}

interface ChatMessageRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  sender_name: string;
  sender_role: 'cliente' | 'trabajador' | 'sistema';
  text: string;
  timestamp_text: string | null;
  created_at: Date | string;
}

interface CulqiTransactionRow {
  id: string;
  charge_id: string;
  token_id: string;
  authorization_code: string;
  reference_code: string;
  amount_centimos: number | string;
  amount_soles: number | string;
  currency: string;
  method: 'TARJETA' | 'YAPE_PLIN';
  concepto: 'IMPREVISTO' | 'ANUNCIO' | 'ORDEN_CUSTODIA';
  reference_id: string | null;
  description: string;
  email: string;
  customer_name: string | null;
  brand: string | null;
  last4: string | null;
  mode: 'live' | 'test' | 'sandbox';
  status: 'PAID' | 'FAILED';
  created_at: Date | string;
  created_at_text: string | null;
}

interface DispatchLogRow {
  id: string;
  orden_id: string;
  email_sent: boolean;
  email_queued: boolean;
  email_detail: string | null;
  email_to: unknown;
  whatsapp_sent: boolean;
  whatsapp_queued: boolean;
  whatsapp_detail: string | null;
  whatsapp_to: unknown;
  chat_delivered: boolean;
  created_at: Date | string;
  timestamp_text: string | null;
}

function toEpochMs(value: Date | string): number {
  const date = value instanceof Date ? value : new Date(value);
  const ms = date.getTime();
  return Number.isFinite(ms) ? Math.round(ms) : Date.now();
}

function formatTimeFromDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return formatPeruTime();
  return date.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });
}

function formatDateTimeFromDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return formatPeruDateTime();
  return date.toLocaleString('es-PE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function parseStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map(item => String(item)).filter(Boolean);
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(item => String(item)).filter(Boolean);
    } catch {
      return [];
    }
  }
  return [];
}

function mapMessageRow(row: ChatMessageRow): ServerChatMessage {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    senderRole: row.sender_role,
    text: row.text,
    timestamp: row.timestamp_text || formatTimeFromDate(row.created_at),
    createdAt: toEpochMs(row.created_at)
  };
}

function mapConversationRow(
  row: ConversationRow,
  messages: ServerChatMessage[]
): ServerConversation {
  const conversation: ServerConversation = {
    id: row.id,
    servicioTitulo: row.servicio_titulo,
    clienteNombre: row.cliente_nombre,
    trabajadorNombre: row.trabajador_nombre,
    trabajadorTelefono: row.trabajador_telefono,
    updatedAt: toEpochMs(row.updated_at),
    messages
  };

  if (row.orden_id !== null) conversation.ordenId = row.orden_id;
  if (row.imprevisto_id !== null) conversation.imprevistoId = row.imprevisto_id;
  if (row.cliente_id !== null) conversation.clienteId = row.cliente_id;
  if (row.cliente_dni !== null) conversation.clienteDni = row.cliente_dni;
  if (row.cliente_telefono !== null) conversation.clienteTelefono = row.cliente_telefono;
  if (row.trabajador_id !== null) conversation.trabajadorId = row.trabajador_id;
  if (row.trabajador_dni !== null) conversation.trabajadorDni = row.trabajador_dni;
  if (row.trabajador_avatar !== null) conversation.trabajadorAvatar = row.trabajador_avatar;
  if (row.trabajador_institucion !== null) {
    conversation.trabajadorInstitucion = row.trabajador_institucion;
  }

  return conversation;
}

const SELECT_CONVERSATION_COLUMNS = `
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
`;

const SELECT_MESSAGE_COLUMNS = `
  id,
  conversation_id,
  sender_id,
  sender_name,
  sender_role,
  text,
  timestamp_text,
  created_at
`;

async function fetchConversationMessages(
  client: Pool | PoolClient,
  conversationId: string
): Promise<ServerChatMessage[]> {
  const result = await client.query<ChatMessageRow>(
    `SELECT ${SELECT_MESSAGE_COLUMNS}
       FROM chat_messages
      WHERE conversation_id = $1
      ORDER BY created_at ASC, id ASC`,
    [conversationId]
  );
  return result.rows.map(mapMessageRow);
}

export class PostgresChatRepository implements ChatRepository {
  constructor(private readonly pool: Pool) {}

  async getAll(): Promise<ServerConversation[]> {
    const convResult = await this.pool.query<ConversationRow>(
      `SELECT ${SELECT_CONVERSATION_COLUMNS}
         FROM chat_conversations
        ORDER BY updated_at DESC, id ASC`
    );

    if (convResult.rows.length === 0) {
      return [];
    }

    const msgResult = await this.pool.query<ChatMessageRow>(
      `SELECT ${SELECT_MESSAGE_COLUMNS}
         FROM chat_messages
        ORDER BY created_at ASC, id ASC`
    );

    const messagesByConv = new Map<string, ServerChatMessage[]>();
    for (const row of msgResult.rows) {
      const list = messagesByConv.get(row.conversation_id) || [];
      list.push(mapMessageRow(row));
      messagesByConv.set(row.conversation_id, list);
    }

    return convResult.rows.map(row => mapConversationRow(row, messagesByConv.get(row.id) || []));
  }

  async count(): Promise<number> {
    const result = await this.pool.query<{ total: number | string }>(
      'SELECT COUNT(*)::int AS total FROM chat_conversations'
    );
    return Number(result.rows[0]?.total ?? 0);
  }

  async upsertConversation(payload: EnsureConversationInput): Promise<ServerConversation> {
    validateConversationFieldLengths(payload);

    return withTransaction(this.pool, async client => {
      const existingResult = await client.query<ConversationRow>(
        `SELECT ${SELECT_CONVERSATION_COLUMNS}
           FROM chat_conversations
          WHERE id = $1
          FOR UPDATE`,
        [payload.conversationId]
      );

      const now = Date.now();
      const existingRow = existingResult.rows[0];

      if (!existingRow) {
        const isGuestClient = !payload.clienteId || payload.clienteId === 'GUEST';
        const resolvedClienteId = isGuestClient ? 'GUEST' : payload.clienteId!;
        const resolvedClienteName = isGuestClient
          ? 'Anónimo (No registrado)'
          : payload.clienteNombre || 'Usuario Registrado';
        const resolvedClienteDni = isGuestClient ? null : payload.clienteDni ?? null;

        const insertValues = {
          conversationId: payload.conversationId,
          ordenId: payload.ordenId ?? null,
          imprevistoId: payload.imprevistoId ?? null,
          servicioTitulo: payload.servicioTitulo || 'Consulta de Servicio',
          clienteId: resolvedClienteId,
          clienteNombre: resolvedClienteName,
          clienteDni: resolvedClienteDni,
          clienteTelefono: payload.clienteTelefono ?? null,
          trabajadorId: payload.trabajadorId ?? null,
          trabajadorNombre: payload.trabajadorNombre || 'Especialista',
          trabajadorDni: payload.trabajadorDni ?? null,
          trabajadorTelefono: payload.trabajadorTelefono || '',
          trabajadorAvatar: payload.trabajadorAvatar || '👨‍🔧',
          trabajadorInstitucion: payload.trabajadorInstitucion || 'SENATI'
        };
        validateConversationFieldLengths(insertValues);

        const inserted = await client.query<ConversationRow>(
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
           RETURNING ${SELECT_CONVERSATION_COLUMNS}`,
          [
            insertValues.conversationId,
            insertValues.ordenId,
            insertValues.imprevistoId,
            insertValues.servicioTitulo,
            insertValues.clienteId,
            insertValues.clienteNombre,
            insertValues.clienteDni,
            insertValues.clienteTelefono,
            insertValues.trabajadorId,
            insertValues.trabajadorNombre,
            insertValues.trabajadorDni,
            insertValues.trabajadorTelefono,
            insertValues.trabajadorAvatar,
            insertValues.trabajadorInstitucion,
            now
          ]
        );

        const messages: ServerChatMessage[] = [];
        if (payload.initialSystemText) {
          const sysTime = formatPeruTime();
          const sysInsert = await client.query<ChatMessageRow>(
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
             RETURNING ${SELECT_MESSAGE_COLUMNS}`,
            [
              `sys-${now}`,
              payload.conversationId,
              'sistema',
              'TrabajaYa Perú',
              'sistema',
              payload.initialSystemText,
              sysTime,
              now
            ]
          );
          if (sysInsert.rows[0]) {
            messages.push(mapMessageRow(sysInsert.rows[0]));
          }
        }

        return mapConversationRow(inserted.rows[0], messages);
      }

      const promotedGuestOwner = canSafelyPromoteGuestOwner(existingRow, payload);
      const isSameRegisteredClient =
        Boolean(payload.clienteId) &&
        payload.clienteId !== 'GUEST' &&
        existingRow.cliente_id === payload.clienteId;
      const canEnrichClientFields = promotedGuestOwner || isSameRegisteredClient;

      const nextServicioTitulo = payload.servicioTitulo || existingRow.servicio_titulo;
      const nextClienteId = promotedGuestOwner ? payload.clienteId! : existingRow.cliente_id;
      const nextClienteNombre =
        canEnrichClientFields &&
        payload.clienteNombre &&
        (existingRow.cliente_nombre === 'Cliente' ||
          existingRow.cliente_nombre === 'Anónimo (No registrado)')
          ? payload.clienteNombre
          : existingRow.cliente_nombre;
      const nextClienteDni =
        canEnrichClientFields && payload.clienteDni && !existingRow.cliente_dni
          ? payload.clienteDni
          : existingRow.cliente_dni;
      const nextClienteTelefono =
        canEnrichClientFields && payload.clienteTelefono && !existingRow.cliente_telefono
          ? payload.clienteTelefono
          : existingRow.cliente_telefono;
      const nextTrabajadorId =
        payload.trabajadorId && !existingRow.trabajador_id
          ? payload.trabajadorId
          : existingRow.trabajador_id;
      const nextTrabajadorNombre = payload.trabajadorNombre || existingRow.trabajador_nombre;
      const nextTrabajadorDni =
        payload.trabajadorDni && !existingRow.trabajador_dni
          ? payload.trabajadorDni
          : existingRow.trabajador_dni;
      const nextTrabajadorTelefono = payload.trabajadorTelefono || existingRow.trabajador_telefono;
      const nextTrabajadorAvatar = payload.trabajadorAvatar || existingRow.trabajador_avatar;
      const nextTrabajadorInstitucion =
        payload.trabajadorInstitucion || existingRow.trabajador_institucion;

      validateConversationFieldLengths({
        conversationId: existingRow.id,
        servicioTitulo: nextServicioTitulo,
        clienteId: nextClienteId,
        clienteNombre: nextClienteNombre,
        clienteDni: nextClienteDni,
        clienteTelefono: nextClienteTelefono,
        trabajadorId: nextTrabajadorId,
        trabajadorNombre: nextTrabajadorNombre,
        trabajadorDni: nextTrabajadorDni,
        trabajadorTelefono: nextTrabajadorTelefono,
        trabajadorInstitucion: nextTrabajadorInstitucion
      });

      const updated = await client.query<ConversationRow>(
        `UPDATE chat_conversations
            SET servicio_titulo = $2,
                cliente_id = $3,
                cliente_nombre = $4,
                cliente_dni = $5,
                cliente_telefono = $6,
                trabajador_id = $7,
                trabajador_nombre = $8,
                trabajador_dni = $9,
                trabajador_telefono = $10,
                trabajador_avatar = $11,
                trabajador_institucion = $12
          WHERE id = $1
          RETURNING ${SELECT_CONVERSATION_COLUMNS}`,
        [
          existingRow.id,
          nextServicioTitulo,
          nextClienteId,
          nextClienteNombre,
          nextClienteDni,
          nextClienteTelefono,
          nextTrabajadorId,
          nextTrabajadorNombre,
          nextTrabajadorDni,
          nextTrabajadorTelefono,
          nextTrabajadorAvatar,
          nextTrabajadorInstitucion
        ]
      );

      const messages = await fetchConversationMessages(client, existingRow.id);
      return mapConversationRow(updated.rows[0], messages);
    });
  }

  async appendMessage(
    input: AppendMessageInput
  ): Promise<{ conversation: ServerConversation; message: ServerChatMessage; isDuplicate: boolean } | null> {
    const trimmed = input.text.trim();
    if (!trimmed) return null;

    const now = Date.now();
    const msgId = input.messageId || `msg-${now}-${Math.random().toString(36).slice(2, 7)}`;

    validateMessageFieldLengths({
      messageId: msgId,
      conversationId: input.conversationId,
      senderId: input.senderId,
      senderName: input.senderName,
      senderRole: input.senderRole
    });

    return withTransaction(this.pool, async client => {
      const convResult = await client.query<ConversationRow>(
        `SELECT ${SELECT_CONVERSATION_COLUMNS}
           FROM chat_conversations
          WHERE id = $1
          FOR UPDATE`,
        [input.conversationId]
      );

      const convRow = convResult.rows[0];
      if (!convRow) return null;

      const msgTimestamp = formatPeruTime();

      const insertResult = await client.query<ChatMessageRow>(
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
         RETURNING ${SELECT_MESSAGE_COLUMNS}`,
        [
          msgId,
          convRow.id,
          input.senderId,
          input.senderName,
          input.senderRole,
          trimmed,
          msgTimestamp,
          now
        ]
      );

      if (insertResult.rows.length === 0) {
        const existingMsgResult = await client.query<ChatMessageRow>(
          `SELECT ${SELECT_MESSAGE_COLUMNS}
             FROM chat_messages
            WHERE conversation_id = $1 AND id = $2`,
          [convRow.id, msgId]
        );
        const messages = await fetchConversationMessages(client, convRow.id);
        const duplicateMessage = existingMsgResult.rows[0]
          ? mapMessageRow(existingMsgResult.rows[0])
          : messages.find(m => m.id === msgId)!;

        return {
          conversation: mapConversationRow(convRow, messages),
          message: duplicateMessage,
          isDuplicate: true
        };
      }

      const updatedConvResult = await client.query<ConversationRow>(
        `UPDATE chat_conversations
            SET updated_at = to_timestamp($2 / 1000.0)
          WHERE id = $1
          RETURNING ${SELECT_CONVERSATION_COLUMNS}`,
        [convRow.id, now]
      );

      const messages = await fetchConversationMessages(client, convRow.id);
      return {
        conversation: mapConversationRow(updatedConvResult.rows[0], messages),
        message: mapMessageRow(insertResult.rows[0]),
        isDuplicate: false
      };
    });
  }
}

export class PostgresCulqiTransactionRepository implements CulqiTransactionRepository {
  constructor(private readonly pool: Pool) {}

  async findAll(): Promise<CulqiTransactionRecord[]> {
    // Se conserva el historial financiero completo en PostgreSQL sin recorte arbitrario.
    const result = await this.pool.query<CulqiTransactionRow>(
      `SELECT id,
              charge_id,
              token_id,
              authorization_code,
              reference_code,
              amount_centimos,
              amount_soles,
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
              created_at,
              created_at_text
         FROM culqi_transactions
        ORDER BY created_at DESC, id DESC`
    );

    return result.rows.map(row => {
      const record: CulqiTransactionRecord = {
        id: row.id,
        chargeId: row.charge_id,
        tokenId: row.token_id,
        authorizationCode: row.authorization_code,
        referenceCode: row.reference_code,
        amountCentimos: Number(row.amount_centimos),
        amountSoles: Number(row.amount_soles),
        currency: 'PEN',
        method: row.method,
        concepto: row.concepto,
        description: row.description,
        email: row.email,
        mode: row.mode,
        status: row.status,
        createdAt: row.created_at_text || formatDateTimeFromDate(row.created_at)
      };

      if (row.reference_id !== null) record.referenceId = row.reference_id;
      if (row.customer_name !== null) record.customerName = row.customer_name;
      if (row.brand !== null) record.brand = row.brand;
      if (row.last4 !== null) record.last4 = row.last4;

      return record;
    });
  }

  async save(tx: CulqiTransactionRecord): Promise<void> {
    // amount_soles es GENERATED ALWAYS AS (...) STORED; no debe incluirse en INSERT.
    // ON CONFLICT DO NOTHING absorbe conflictos tanto por PK (id) como por UNIQUE (charge_id),
    // garantizando idempotencia estricta sin duplicar cobros ni sobrescribir datos financieros existentes.
    await this.pool.query(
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
       ON CONFLICT DO NOTHING`,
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
        tx.createdAt || formatPeruDateTime()
      ]
    );
  }
}

export class PostgresDispatchLogRepository implements DispatchLogRepository {
  constructor(private readonly pool: Pool) {}

  async append(entry: DispatchLogEntry): Promise<void> {
    await this.pool.query(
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
       ON CONFLICT (id) DO NOTHING`,
      [
        entry.id,
        entry.ordenId,
        entry.emailStatus.sent,
        entry.emailStatus.queued,
        entry.emailStatus.detail,
        JSON.stringify(entry.emailStatus.to || []),
        entry.whatsappStatus.sent,
        entry.whatsappStatus.queued,
        entry.whatsappStatus.detail,
        JSON.stringify(entry.whatsappStatus.to || []),
        entry.chatDelivered,
        entry.timestamp
      ]
    );
  }

  async findAll(): Promise<DispatchLogEntry[]> {
    const result = await this.pool.query<DispatchLogRow>(
      `SELECT id,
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
              created_at,
              timestamp_text
         FROM dispatch_logs
        ORDER BY created_at DESC, id DESC`
    );

    return result.rows.map(row => ({
      id: row.id,
      ordenId: row.orden_id,
      timestamp: row.timestamp_text || formatDateTimeFromDate(row.created_at),
      emailStatus: {
        sent: row.email_sent,
        queued: row.email_queued,
        to: parseStringArray(row.email_to),
        detail: row.email_detail || ''
      },
      whatsappStatus: {
        sent: row.whatsapp_sent,
        queued: row.whatsapp_queued,
        to: parseStringArray(row.whatsapp_to),
        detail: row.whatsapp_detail || ''
      },
      chatDelivered: row.chat_delivered
    }));
  }
}
