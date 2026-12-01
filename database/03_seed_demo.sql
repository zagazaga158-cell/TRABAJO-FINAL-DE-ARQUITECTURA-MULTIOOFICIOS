-- ==============================================================================
-- TrabajaYa Perú — Datos de Demostración (SOLO DESARROLLO LOCAL)
-- ⚠️ ADVERTENCIA DE SEGURIDAD: NO EJECUTAR EN PRODUCCIÓN (Render).
-- Este archivo contiene cuentas de demostración con hashes ficticios reservadas
-- únicamente para entornos locales de desarrollo o laboratorio académico.
-- Para producción utilice exclusivamente `database/03_seed_production.sql`
-- (o `database/03_seed_data.sql`, que contiene solo el catálogo seguro).
-- ==============================================================================

-- Requiere haber ejecutado previamente `01_schema.sql` y `03_seed_production.sql`.

-- 1. Cuentas de demostración (SOLO entorno local; hashes ficticios no válidos para producción)
INSERT INTO users (
  id, permiso, tipo_usuario, estado_cuenta, tipo_documento, dni, nombre_completo,
  telefono_whatsapp, email, password_hash, region, provincia, distrito, direccion,
  especialidad_principal, estado_verificacion_media
) VALUES
  ('ADM-001', 'ADMIN', 'AMBOS', 'ACTIVO', 'DNI', '28201144', 'Admin Demo Local',
   '966 000 100', 'admin.demo@conectaoficios.pe', 'LOCAL_DEMO_HASH_DO_NOT_USE_IN_PROD',
   'Lima', 'Lima', 'Miraflores', 'Av. Pardo 620 - Miraflores, Lima',
   'Administración Demo Local', 'VERIFICADO'),
  ('USR-002', 'USUARIO', 'OFERTANTE_OFICIO', 'ACTIVO', 'DNI', '41829304', 'Técnico Demo Local',
   '966 784 210', 'tecnico.demo@conectaoficios.pe', 'LOCAL_DEMO_HASH_DO_NOT_USE_IN_PROD',
   'Lima', 'Lima', 'Miraflores', 'Calle Schell 340 - Miraflores, Lima',
   'Electricidad Residencial e Industrial', 'VERIFICADO'),
  ('USR-018', 'USUARIO', 'CLIENTE_HOGAR', 'ACTIVO', 'DNI', '28401928', 'Cliente Demo Local',
   '999 456 789', 'cliente.demo@conectaoficios.pe', 'LOCAL_DEMO_HASH_DO_NOT_USE_IN_PROD',
   'Lima', 'Lima', 'Lince', 'Av. Petit Thouars 2450 - Lince, Lima',
   'Cliente Residencial', 'VERIFICADO')
ON CONFLICT (id) DO NOTHING;

-- 2. Servicio demostrativo de catálogo (SOLO entorno local)
INSERT INTO services (
  id, autor_usuario_id, oficio, titulo, descripcion, tecnico_nombre, tecnico_dni, tecnico_telefono,
  tecnico_email, institucion_certificadora, codigo_certificado, precio_base, turnos_libres,
  calificacion, num_resenas, experiencia_anos, region, provincia, distrito,
  estado_publicacion, plan_id, destacado, sello_verificado_pro, monto_pagado_plan
) VALUES
  ('SRV-E01', 'USR-002', 'ELECTRICIDAD',
   'Instalación de Pozos a Tierra y Medición Certificada con Telurómetro',
   'Diagnóstico y ejecución de pozo a tierra, tableros con llaves termomagnéticas y diferenciales bajo norma CNE.',
   'Técnico Demo Local', '41829304', '966 784 210', 'tecnico.demo@conectaoficios.pe',
   'SENATI', 'SEN-EL-2024-8821', 140.00, 6, 4.90, 42, 9,
   'Lima', 'Lima', 'Miraflores', 'APROBADO', 'PRO', TRUE, TRUE, 59.90)
ON CONFLICT (id) DO NOTHING;
