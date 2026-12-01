-- ==============================================================================
-- TrabajaYa Perú — Datos Semilla Base de Catálogo (Idempotentes y Seguros)
-- Alineado con `database/03_seed_production.sql`.
--
-- NOTA DE SEGURIDAD (Fase 7):
--   - Se retiraron de este archivo las cuentas de demostración con hashes
--     ficticios (`$argon2id$demo-placeholder-...`) para impedir su ejecución
--     accidental en producción (Render).
--   - Las cuentas de demostración exclusivamente para desarrollo local se
--     separaron en `database/03_seed_demo.sql` (NO ejecutar en producción).
--   - Para producción, ejecutar este archivo o `database/03_seed_production.sql`.
-- ==============================================================================

-- 1. Lista blanca inicial de correos permitidos
INSERT INTO allowed_emails (regla, protected) VALUES
  ('@conectaoficios.pe', TRUE),
  ('@gmail.com', FALSE),
  ('@outlook.com', FALSE),
  ('@hotmail.com', FALSE)
ON CONFLICT (regla) DO NOTHING;

-- 2. Planes comerciales de publicación
INSERT INTO publication_plans (
  id, categoria_etiqueta, nombre, subtitulo_tag, duracion_dias, precio, precio_regular, beneficios, destacado, nivel_prioridad
) VALUES
  ('PRUEBA_7', 'PRIMERA PUBLICACIÓN PROMOCIONAL', 'Prueba Gratis de Lanzamiento', '1 sola vez · Funciones básicas', 7, 0.00, NULL,
   '["7 días gratis en tu primera publicación.","1 publicación activa con funciones limitadas.","Contacto por WhatsApp y teléfono."]'::jsonb, FALSE, 0),
  ('BASICO', 'PLAN DE ENTRADA', 'Plan Básico', 'Ideal para captar usuarios', 30, 4.90, NULL,
   '["1 publicación activa.","Perfil público del profesional.","Contacto por WhatsApp y teléfono."]'::jsonb, FALSE, 0),
  ('DESTACADO', 'PLAN INTERMEDIO', 'Plan Destacado', 'Mi recomendación principal', 180, 24.90, 29.90,
   '["Todo lo del plan Básico.","Prioridad en resultados de búsqueda.","Insignia de profesional destacado."]'::jsonb, TRUE, 1),
  ('PRO', 'PLAN PREMIUM', 'Especialista PRO', 'Mejor ahorro anual', 365, 59.90, NULL,
   '["Todo lo del plan Destacado.","Perfil PRO y sello de verificación.","Posicionamiento prioritario nacional."]'::jsonb, TRUE, 2)
ON CONFLICT (id) DO NOTHING;
