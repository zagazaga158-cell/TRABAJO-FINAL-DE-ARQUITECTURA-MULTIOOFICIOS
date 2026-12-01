-- ==============================================================================
-- TrabajaYa Perú — Seed Seguro para Producción (Idempotente)
-- Contiene EXCLUSIVAMENTE datos de catálogo indispensables:
--   1. Lista blanca inicial de dominios de correo permitidos (`allowed_emails`).
--   2. Planes comerciales de publicación (`publication_plans`).
--
-- SEGURIDAD:
--   - NO crea administradores ni usuarios con hashes de contraseña ficticios.
--   - NO inserta datos personales (nombres, DNIs, teléfonos, correos personales).
--   - NO ejecuta DELETE ni TRUNCATE sobre tablas existentes.
--   - El administrador productivo debe aprovisionarse mediante flujo seguro en
--     backend con hash criptográfico real (argon2id / bcrypt).
-- ==============================================================================

-- 1. Lista blanca inicial de dominios de correo permitidos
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
