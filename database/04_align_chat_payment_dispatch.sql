
-- ============================================================
-- TrabajaYa Perú
-- Migración 04: Alineación de chat, pagos Culqi y despacho con
-- las entidades TypeScript (compatible con PostgreSQL 16 y 18).
-- Ejecutar después de 01_schema.sql (100% idempotente).
-- ============================================================

-- 1. Columnas adicionales en chat_conversations (participantes y RBAC)
ALTER TABLE chat_conversations
  ADD COLUMN IF NOT EXISTS cliente_dni VARCHAR(20),
  ADD COLUMN IF NOT EXISTS cliente_telefono VARCHAR(25),
  ADD COLUMN IF NOT EXISTS trabajador_dni VARCHAR(20),
  ADD COLUMN IF NOT EXISTS trabajador_avatar TEXT,
  ADD COLUMN IF NOT EXISTS trabajador_institucion VARCHAR(160);

-- 2. Conservar el texto de hora/fecha original en chat_messages
ALTER TABLE chat_messages
  ADD COLUMN IF NOT EXISTS timestamp_text TEXT;

-- 3. Columnas adicionales y fecha formateada en culqi_transactions
-- Nota: amount_soles es columna GENERATED ALWAYS STORED; nunca se inserta manualmente.
ALTER TABLE culqi_transactions
  ADD COLUMN IF NOT EXISTS customer_name VARCHAR(180),
  ADD COLUMN IF NOT EXISTS brand VARCHAR(80),
  ADD COLUMN IF NOT EXISTS last4 VARCHAR(4),
  ADD COLUMN IF NOT EXISTS created_at_text TEXT;

-- 4. Destinatarios y fecha formateada en dispatch_logs
ALTER TABLE dispatch_logs
  ADD COLUMN IF NOT EXISTS timestamp_text TEXT,
  ADD COLUMN IF NOT EXISTS email_to JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS whatsapp_to JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 5. Tratamiento temporal de las 3 claves foráneas hacia orders / imprevistos
-- Mientras orders e imprevistos se creen desde el frontend antes de su migración propia a PostgreSQL,
-- se desacoplan estas 3 FKs para permitir el chat en tiempo real, el despacho de órdenes y la
-- importación histórica sin errores 23503 (foreign_key_violation).
-- Se mantiene intacta la FK estricta chat_messages(conversation_id) -> chat_conversations(id).
-- Al migrar orders e imprevistos a PostgreSQL en una fase futura, se podrán reactivar las FKs
-- con NOT VALID + VALIDATE CONSTRAINT tras reconciliar registros existentes.
ALTER TABLE chat_conversations
  DROP CONSTRAINT IF EXISTS chat_conversations_orden_id_fkey,
  DROP CONSTRAINT IF EXISTS chat_conversations_imprevisto_id_fkey;

ALTER TABLE dispatch_logs
  DROP CONSTRAINT IF EXISTS dispatch_logs_orden_id_fkey;

-- 6. Índices para consultas frecuentes de chat, pagos y despacho
CREATE INDEX IF NOT EXISTS idx_chat_messages_created_at
  ON chat_messages (created_at);

CREATE INDEX IF NOT EXISTS idx_chat_messages_conv_created_at
  ON chat_messages (conversation_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_chat_conversations_updated_at
  ON chat_conversations (updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_chat_conversations_orden_id
  ON chat_conversations (orden_id)
  WHERE orden_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chat_conversations_imprevisto_id
  ON chat_conversations (imprevisto_id)
  WHERE imprevisto_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_culqi_transactions_created_at
  ON culqi_transactions (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_dispatch_logs_orden_id
  ON dispatch_logs (orden_id);

CREATE INDEX IF NOT EXISTS idx_dispatch_logs_created_at
  ON dispatch_logs (created_at DESC);
