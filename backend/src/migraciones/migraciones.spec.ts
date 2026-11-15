import { esBaseDePrueba, motivoBaseNoPermitida } from './bases';
import { VERSION_ESQUEMA_REQUERIDA, carpetaMigraciones, huellaSql, leerMigraciones, planificar, sentencias } from './migraciones';

describe('migraciones versionadas', () => {
  const archivos = leerMigraciones(carpetaMigraciones());

  it('las migraciones del repositorio son consecutivas y el código pide la última versión', () => {
    expect(archivos.map((m) => m.version)).toEqual(archivos.map((_, i) => i + 1));
    expect(VERSION_ESQUEMA_REQUERIDA).toBe(archivos.length);
    expect(archivos.map((m) => m.archivo)).toEqual(['001_turnos_liberar_cancelados.sql', '002_usuarios_cambio_contrasena.sql', '003_auditoria_usuarios.sql', '004_turnos_indicaciones_paciente.sql', '005_auditoria_eliminaciones.sql']);
  });

  it('cada migración se puede repetir: solo usa ALTER TABLE o CREATE TABLE IF NOT EXISTS y no borra datos', () => {
    for (const m of archivos) {
      for (const s of sentencias(m.sql)) {
        expect(s).toMatch(/^(ALTER TABLE \w+|CREATE TABLE IF NOT EXISTS \w+)/);
        // «ON UPDATE CASCADE» de una clave foránea no modifica datos; un «UPDATE tabla SET» sí
        expect(s).not.toMatch(/\b(DROP TABLE|DROP DATABASE|TRUNCATE|DELETE FROM)\b|\bUPDATE\s+\w+\s+SET\b/i);
        for (const accion of s.match(/\b(ADD COLUMN|ADD UNIQUE KEY|ADD KEY|DROP INDEX|DROP COLUMN)\b[^,;]*/g) ?? []) {
          expect(accion).toMatch(/IF (NOT )?EXISTS/);
        }
      }
    }
  });

  it('la 001 crea los índices nuevos antes de quitar el anterior (la clave foránea nunca queda sin índice)', () => {
    const partes = sentencias(archivos[0].sql);
    const agrega = partes.findIndex((s) => s.includes('uk_medico_horario_activo'));
    const quita = partes.findIndex((s) => s.includes('DROP INDEX IF EXISTS uk_medico_fecha_hora'));
    expect(agrega).toBeGreaterThanOrEqual(0);
    expect(quita).toBeGreaterThan(agrega);
  });

  it('la 005 quita la clave foránea antes de cambiar la columna y la vuelve a crear con ON DELETE SET NULL', () => {
    const partes = sentencias(archivos[4].sql);
    const quita = partes.findIndex((s) => s.includes('DROP FOREIGN KEY IF EXISTS fk_auditoria_afectado'));
    const cambia = partes.findIndex((s) => s.includes('MODIFY COLUMN id_usuario_afectado INT NULL'));
    const crea = partes.findIndex((s) => /ADD CONSTRAINT fk_auditoria_afectado FOREIGN KEY IF NOT EXISTS[\s\S]*ON DELETE SET NULL/.test(s));
    expect([quita >= 0, cambia > quita, crea > cambia]).toEqual([true, true, true]);
  });

  it('la huella no cambia con los saltos de línea de Windows ni con BOM', () => {
    expect(huellaSql('ALTER TABLE x;\r\nSELECT 1;\r\n')).toBe(huellaSql('ALTER TABLE x;\nSELECT 1;\n'));
    expect(huellaSql('﻿SELECT 1;')).toBe(huellaSql('SELECT 1;'));
    expect(huellaSql('SELECT 1;')).not.toBe(huellaSql('SELECT 2;'));
  });

  it('planifica las pendientes y detecta migraciones editadas o desconocidas', () => {
    const [m1] = archivos;
    const versiones = archivos.map((m) => m.version);
    const aplicadas = archivos.map((m) => ({ version: m.version, nombre: m.nombre, huella: m.huella }));
    expect(planificar(archivos, []).pendientes.map((m) => m.version)).toEqual(versiones);
    expect(planificar(archivos, [aplicadas[0]]).pendientes.map((m) => m.version)).toEqual(versiones.slice(1));
    const editada = planificar(archivos, [{ version: 1, nombre: m1.nombre, huella: 'otra' }]);
    expect(editada.modificadas).toEqual([{ version: 1, nombre: m1.nombre }]);
    const futura = archivos.length + 1;
    const nueva = planificar(archivos, [...aplicadas, { version: futura, nombre: 'futura', huella: 'x' }]);
    expect(nueva.pendientes).toEqual([]);
    expect(nueva.desconocidas.map((m) => m.version)).toEqual([futura]);
  });

  it('separa sentencias respetando comentarios y comillas', () => {
    expect(sentencias("-- comentario; con punto y coma\nSELECT 'a;b';\n/* bloque; */ SELECT `c;d`;\nSELECT 1")).toEqual(["SELECT 'a;b'", 'SELECT `c;d`', 'SELECT 1']);
  });
});

describe('bases que pueden modificar las herramientas', () => {
  it.each(['medicontrol_db', 'medicontrol_test', 'medicontrol_demo'])('%s está protegida', (base) => {
    expect(motivoBaseNoPermitida(base)).toContain('protegida');
  });

  it.each(['medicontrol_local', 'medicontrol_produccion', 'medicontrol_ensayo_1', 'medicontrol_test_ci'])('%s está permitida', (base) => {
    expect(motivoBaseNoPermitida(base)).toBeNull();
  });

  it.each(['', 'otra', 'medicontrol', 'medicontrol_db_copia', 'medicontrol_test_', 'medicontrol_ensayo_X'])('«%s» no está permitida', (base) => {
    expect(motivoBaseNoPermitida(base)).not.toBeNull();
  });

  it('solo las medicontrol_test_<sufijo> son bases de prueba', () => {
    expect(esBaseDePrueba('medicontrol_test_ci')).toBe(true);
    expect(esBaseDePrueba('medicontrol_test')).toBe(false);
    expect(esBaseDePrueba('medicontrol_local')).toBe(false);
  });
});
