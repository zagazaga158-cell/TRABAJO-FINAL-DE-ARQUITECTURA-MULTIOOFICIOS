import fs from 'fs';
import path from 'path';
import { describe, expect, it } from '@jest/globals';

describe('Fase 7 — Seguridad de Seeds SQL y Migración 04', () => {
  const dbDir = path.resolve(process.cwd(), 'database');

  it('03_seed_production.sql y 03_seed_data.sql solo contienen catálogo seguro sin usuarios ni hashes demo', () => {
    for (const fileName of ['03_seed_production.sql', '03_seed_data.sql']) {
      const content = fs.readFileSync(path.join(dbDir, fileName), 'utf-8');
      const executableSql = content.replace(/--.*$/gm, '');
      expect(executableSql).toContain('INSERT INTO allowed_emails');
      expect(executableSql).toContain('INSERT INTO publication_plans');
      expect(executableSql).toContain('ON CONFLICT');
      expect(executableSql).not.toMatch(/INSERT\s+INTO\s+users/i);
      expect(executableSql).not.toMatch(/demo-placeholder/i);
      expect(executableSql).not.toMatch(/\b(DELETE\s+FROM|TRUNCATE)\b/i);
    }
  });

  it('03_seed_demo.sql advierte explícitamente que es solo para desarrollo local', () => {
    const demoSql = fs.readFileSync(path.join(dbDir, '03_seed_demo.sql'), 'utf-8');
    expect(demoSql).toContain('SOLO DESARROLLO LOCAL');
    expect(demoSql).toContain('NO EJECUTAR EN PRODUCCIÓN');
    expect(demoSql).not.toMatch(/admin123|usuario123|tecnico123|cliente123/i);
  });

  it('04_align_chat_payment_dispatch.sql incluye columnas requeridas e índices idempotentes sin tocar amount_soles', () => {
    const migSql = fs.readFileSync(
      path.join(dbDir, '04_align_chat_payment_dispatch.sql'),
      'utf-8'
    );
    expect(migSql).toContain('cliente_telefono');
    expect(migSql).toContain('cliente_dni');
    expect(migSql).toContain('trabajador_dni');
    expect(migSql).toContain('trabajador_avatar');
    expect(migSql).toContain('trabajador_institucion');
    expect(migSql).toContain('timestamp_text');
    expect(migSql).toContain('created_at_text');
    expect(migSql).toContain('email_to');
    expect(migSql).toContain('whatsapp_to');
    expect(migSql).not.toMatch(/ADD\s+COLUMN.*amount_soles/i);
  });
});
