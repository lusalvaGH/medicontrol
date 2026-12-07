import { INestApplication } from '@nestjs/common';
import { compareSync } from 'bcryptjs';
import type { Pool } from 'mysql2/promise';
import request from 'supertest';
import { POOL_DB } from '../src/database/database.module';
import { fechaHoy, instanteEnZona } from '../src/reglas/zona-horaria';
import { UsuariosService } from '../src/usuarios/usuarios.service';
import { DOMINIO_TEMPORAL, UsuarioTemporal, UsuariosTemporales, checksumBase, crearApp } from './helpers/app-prueba';
import { Agente, conToken, login, sesionIniciada, sinDatosSensibles, sumarDias } from './helpers/sesion-prueba';

/**
 * Etapa 4: Configuración de Recepción (los mismos casos que tests/usuarios_gestion_test.php).
 * Corre contra medicontrol_test con usuarios y turnos temporales que se borran al terminar.
 */
const CLAVE = 'Inicial2026';
const PROVISORIA = 'Provisoria2026';

describe('Gestión de usuarios (Configuración de Recepción)', () => {
  let app: INestApplication;
  let pool: Pool;
  let tmp: UsuariosTemporales;
  let huellaAntes: string;

  let recep: UsuarioTemporal;
  let otraRecep: UsuarioTemporal;
  let medico: UsuarioTemporal;
  let paciente: UsuarioTemporal;
  let agRecep: Agente;
  let agMedico: Agente;
  let agPaciente: Agente;

  const valido = (extra: Record<string, unknown> = {}) => ({
    nombre: 'Ana María',
    apellido: "D'Alessandro",
    dni: '94.111.222',
    email: 'Ana.Alta' + DOMINIO_TEMPORAL,
    contrasena: PROVISORIA,
    contrasena_confirmacion: PROVISORIA,
    ...extra,
  });
  const listar = (query: Record<string, string>) => agRecep.get('/api/usuarios').query(query);
  const ids = (r: request.Response): number[] => (r.body.data?.usuarios ?? []).map((u: { id_usuario: number }) => u.id_usuario);
  const roles = (r: request.Response): string[] => [...new Set<string>((r.body.data?.usuarios ?? []).map((u: { rol: string }) => u.rol))];

  beforeAll(async () => {
    app = await crearApp();
    pool = app.get<Pool>(POOL_DB);
    tmp = UsuariosTemporales.de(app);
    await tmp.borrarTodos(); // restos de una ejecución anterior interrumpida
    huellaAntes = await checksumBase(pool);

    recep = await tmp.crearUsuario('recepcionista', CLAVE, { nombre: 'Persona', apellido: 'Temporal' });
    otraRecep = await tmp.crearUsuario('recepcionista', CLAVE, { nombre: 'Persona', apellido: 'Temporal' });
    medico = await tmp.crearUsuario('medico', CLAVE, { nombre: 'Persona', apellido: 'Temporal', especialidad: 'Especialidad Única Prueba' });
    paciente = await tmp.crearUsuario('paciente', CLAVE, { nombre: 'Persona', apellido: 'Temporal' });
    agRecep = await sesionIniciada(app, recep.email, CLAVE);
    agMedico = await sesionIniciada(app, medico.email, CLAVE);
    agPaciente = await sesionIniciada(app, paciente.email, CLAVE);
  });

  afterAll(async () => {
    await tmp?.borrarTodos();
    if (pool) {
      expect(await tmp.cantidad()).toBe(0);
      expect(await tmp.cantidadTurnos()).toBe(0);
      expect(await checksumBase(pool)).toBe(huellaAntes);
    }
    await app?.close();
  });

  describe('permisos y CSRF', () => {
    const rutas = (): [string, string][] => [
      ['GET', '/api/usuarios'],
      ['POST', '/api/usuarios'],
      ['GET', `/api/usuarios/${paciente.id}`],
      ['PATCH', `/api/usuarios/${paciente.id}`],
      ['POST', `/api/usuarios/${paciente.id}/baja`],
      ['POST', `/api/usuarios/${paciente.id}/reactivacion`],
      ['POST', `/api/usuarios/${paciente.id}/eliminacion`],
      ['POST', `/api/usuarios/${paciente.id}/contrasena-provisoria`],
    ];
    const pedir = async (agente: Agente | null, metodo: string, ruta: string, token = true) => {
      const cliente = agente ?? request(app.getHttpServer());
      const m = metodo.toLowerCase() as 'get' | 'post' | 'patch';
      if (metodo === 'GET' || !agente || !token) {
        return cliente[m](ruta).send({});
      }

      return conToken(agente, m as 'post' | 'patch', ruta, {});
    };

    it('sin sesión responde 401 en todas las rutas', async () => {
      for (const [metodo, ruta] of rutas()) {
        const r = await pedir(null, metodo, ruta);
        expect([metodo, ruta, r.status]).toEqual([metodo, ruta, 401]);
      }
    });

    it('médico y paciente reciben 403 SIN_PERMISO, aun con token CSRF', async () => {
      for (const agente of [agMedico, agPaciente]) {
        for (const [metodo, ruta] of rutas()) {
          const r = await pedir(agente, metodo, ruta);
          expect([metodo, ruta, r.status, r.body.error?.codigo]).toEqual([metodo, ruta, 403, 'SIN_PERMISO']);
        }
      }
    });

    it('recepción sin token CSRF recibe 403 CSRF_INVALIDO en las escrituras', async () => {
      for (const [metodo, ruta] of rutas().filter(([m]) => m !== 'GET')) {
        const r = await pedir(agRecep, metodo, ruta, false);
        expect([metodo, ruta, r.status, r.body.error?.codigo]).toEqual([metodo, ruta, 403, 'CSRF_INVALIDO']);
      }
    });

    it('DELETE no existe: no hay borrado físico por la API (405)', async () => {
      const r = await conToken(agRecep, 'delete', `/api/usuarios/${paciente.id}`);
      expect(r.status).toBe(405);
      expect(r.body).toEqual({ ok: false, error: { codigo: 'METODO_NO_PERMITIDO', mensaje: 'Método no permitido para esta ruta.' } });
      expect((await request(app.getHttpServer()).delete(`/api/usuarios/${paciente.id}`)).status).toBe(405);
    });

    it('un id que no es número no es una ruta (404), como {id} en PHP', async () => {
      for (const ruta of ['/api/usuarios/abc', '/api/usuarios/-1', '/api/usuarios/1.5', '/api/usuarios/1/baja/x']) {
        const r = await agRecep.get(ruta);
        expect([ruta, r.status, r.body.error?.codigo]).toEqual([ruta, 404, 'RUTA_NO_ENCONTRADA']);
      }
    });
  });

  describe('listado y detalle', () => {
    it('Personal lista médicos y recepcionistas, sin pacientes ni datos sensibles', async () => {
      const r = await listar({ tipo: 'personal', buscar: 'Persona Temporal' });
      expect(r.status).toBe(200);
      expect(ids(r)).toEqual(expect.arrayContaining([medico.id, otraRecep.id, recep.id]));
      expect(roles(r)).not.toContain('paciente');
      expect(sinDatosSensibles(r.body, CLAVE)).toBe(true);
      const fila = (id: number) => r.body.data.usuarios.find((u: { id_usuario: number }) => u.id_usuario === id);
      expect(fila(medico.id).gestionable).toBe(true);
      expect(fila(otraRecep.id).gestionable).toBe(false);
      expect(Object.keys(fila(medico.id))).toEqual([
        'id_usuario', 'nombre', 'apellido', 'dni', 'email', 'rol', 'estado', 'especialidad', 'matricula', 'obra_social', 'telefono', 'gestionable',
      ]);
      expect(r.body.data).toMatchObject({ pagina: 1, por_pagina: 10 });
      expect(r.body.data.especialidades).toContain('Especialidad Única Prueba');
    });

    it('Pacientes: busca por DNI y por correo, y no incluye personal', async () => {
      const r = await listar({ tipo: 'pacientes', buscar: paciente.dni });
      expect(ids(r)).toEqual([paciente.id]);
      expect(roles(r)).toEqual(['paciente']);
      expect(ids(await listar({ tipo: 'pacientes', buscar: paciente.email }))).toEqual([paciente.id]);
    });

    it('Personal: busca por especialidad', async () => {
      expect(ids(await listar({ tipo: 'personal', buscar: 'Especialidad Única Prueba' }))).toEqual([medico.id]);
    });

    it('% y comillas en la búsqueda se toman como texto', async () => {
      expect((await listar({ tipo: 'pacientes', buscar: '%' })).body.data.total).toBe(0);
      expect((await listar({ tipo: 'pacientes', buscar: "' OR 1=1 -- " })).body.data.total).toBe(0);
    });

    it('parámetros inválidos responden 400 DATOS_INVALIDOS', async () => {
      const casos: Record<string, string>[] = [{ tipo: 'otros' }, { estado: 'borrado' }, { pagina: '0' }, { pagina: 'abc' }, { pagina: '1234567' }, { buscar: 'a'.repeat(81) }];
      for (const q of casos) {
        const r = await listar(q);
        expect([q, r.status, r.body.error?.codigo]).toEqual([q, 400, 'DATOS_INVALIDOS']);
      }
    });

    it('la búsqueda de 80 caracteres se acepta (el límite cuenta caracteres, no bytes)', async () => {
      expect((await listar({ buscar: 'ñ'.repeat(80) })).status).toBe(200);
    });

    it('paginación de a 10, sin superposición', async () => {
      for (let i = 0; i < 12; i++) {
        await tmp.crearUsuario('paciente', CLAVE, { apellido: 'Paginado' });
      }
      const p1 = await listar({ tipo: 'pacientes', buscar: 'Paginado', pagina: '1' });
      const p2 = await listar({ tipo: 'pacientes', buscar: 'Paginado', pagina: '2' });
      expect(p1.body.data).toMatchObject({ total: 12, paginas: 2 });
      expect(ids(p1)).toHaveLength(10);
      expect(ids(p2)).toHaveLength(2);
      expect(ids(p1).filter((id) => ids(p2).includes(id))).toEqual([]);
      const p9 = await listar({ tipo: 'pacientes', buscar: 'Paginado', pagina: '9' });
      expect(p9.status).toBe(200);
      expect(ids(p9)).toEqual([]);
    });

    it('detalle con datos de perfil y sin datos sensibles; otro recepcionista se puede consultar', async () => {
      const r = await agRecep.get(`/api/usuarios/${paciente.id}`);
      expect(r.status).toBe(200);
      expect(r.body.data.usuario).toHaveProperty('direccion');
      expect(r.body.data.usuario).toHaveProperty('fecha_nacimiento');
      expect(sinDatosSensibles(r.body)).toBe(true);
      expect((await agRecep.get(`/api/usuarios/${otraRecep.id}`)).status).toBe(200);
      const no = await agRecep.get('/api/usuarios/999999');
      expect([no.status, no.body.error.codigo]).toEqual([404, 'USUARIO_NO_ENCONTRADO']);
    });
  });

  describe('altas', () => {
    let cuantosAntes: number;

    it('recepción no puede dar de alta pacientes (403): se registran solos desde /api/registro', async () => {
      const antes = await tmp.cantidad();
      const r = await conToken(agRecep, 'post', '/api/usuarios', valido({ rol: 'paciente' }));
      expect([r.status, r.body.error.codigo]).toEqual([403, 'SIN_PERMISO']);
      expect(r.body.error.mensaje).toContain('pantalla de registro');
      expect(await tmp.cantidad()).toBe(antes);
    });

    it('alta de médico: 201, datos normalizados, rol y estado fijos, contraseña con bcrypt $2y$', async () => {
      const r = await conToken(
        agRecep,
        'post',
        '/api/usuarios',
        valido({ rol: 'medico', estado: 'inactivo', id_usuario: 1, contrasena_hash: 'x', especialidad: 'Dermatología', matricula: 'MN-1234' }),
      );
      expect(r.status).toBe(201);
      expect(sinDatosSensibles(r.body, PROVISORIA)).toBe(true);
      const id = r.body.data.usuario.id_usuario;
      expect(id).not.toBe(1);
      const fila = await tmp.fila(id);
      expect(fila).toMatchObject({ rol: 'medico', estado: 'activo', especialidad: 'Dermatología', matricula: 'MN-1234', dni: '94111222', email: 'ana.alta' + DOMINIO_TEMPORAL });
      expect(String(fila.contrasena).startsWith('$2y$10$')).toBe(true);
      expect(compareSync(PROVISORIA, fila.contrasena)).toBe(true);
      // La contraseña del alta la eligió recepción: el médico la cambia al entrar
      expect(fila.debe_cambiar_contrasena).toBe(1);
      expect(r.body.data.usuario.gestionable).toBe(true);
      cuantosAntes = await tmp.cantidad();
    });

    it('el médico creado puede iniciar sesión con su contraseña', async () => {
      expect((await login(request.agent(app.getHttpServer()), 'ana.alta' + DOMINIO_TEMPORAL, PROVISORIA)).status).toBe(200);
    });

    it('el alta del médico queda en la auditoría: quién, a quién, con qué rol y sin contraseña', async () => {
      const [filas] = await pool.query<any[]>(
        'SELECT a.* FROM auditoria_usuarios a JOIN usuarios u ON u.id_usuario = a.id_usuario_afectado WHERE u.email = ?',
        ['ana.alta' + DOMINIO_TEMPORAL],
      );
      expect(filas).toHaveLength(1);
      expect(filas[0]).toMatchObject({ accion: 'alta_usuario', id_actor: recep.id, rol_asignado: 'medico' });
      // Copia de los datos de la cuenta (migración 005), nunca la contraseña
      expect(Object.keys(filas[0]).sort()).toEqual(['accion', 'afectado_dni', 'afectado_email', 'afectado_nombre', 'creado_en', 'id_actor', 'id_auditoria', 'id_usuario_afectado', 'rol_asignado']);
      expect(filas[0]).toMatchObject({ afectado_nombre: "Ana María D'Alessandro", afectado_dni: '94111222', afectado_email: 'ana.alta' + DOMINIO_TEMPORAL });
    });

    it('alta de recepcionista: 201, sin perfil de médico ni paciente, contraseña provisoria y auditada', async () => {
      const r = await conToken(
        agRecep,
        'post',
        '/api/usuarios',
        valido({ rol: 'recepcionista', dni: '94111224', email: 'Rita.Recep' + DOMINIO_TEMPORAL, especialidad: 'Ignorada', matricula: 'MN-9', telefono: '1', estado: 'inactivo' }),
      );
      expect(r.status).toBe(201);
      expect(sinDatosSensibles(r.body, PROVISORIA)).toBe(true);
      const id = r.body.data.usuario.id_usuario;
      // Recepción no gestiona a otros recepcionistas: solo los consulta
      expect(r.body.data.usuario).toMatchObject({ rol: 'recepcionista', estado: 'activo', gestionable: false });
      const fila = await tmp.fila(id);
      expect(fila).toMatchObject({ rol: 'recepcionista', estado: 'activo', debe_cambiar_contrasena: 1, especialidad: null, matricula: null, telefono: null, obra_social: null });
      expect(compareSync(PROVISORIA, fila.contrasena)).toBe(true);
      const [perfiles] = await pool.query<any[]>('SELECT (SELECT COUNT(*) FROM medicos WHERE id_usuario = ?) + (SELECT COUNT(*) FROM pacientes WHERE id_usuario = ?) AS n', [id, id]);
      expect(Number(perfiles[0].n)).toBe(0);
      const [auditoria] = await pool.query<any[]>('SELECT accion, id_actor, rol_asignado FROM auditoria_usuarios WHERE id_usuario_afectado = ?', [id]);
      expect(auditoria).toEqual([{ accion: 'alta_usuario', id_actor: recep.id, rol_asignado: 'recepcionista' }]);
      cuantosAntes += 1;
    });

    it('la recepcionista nueva entra, pero hasta cambiar la contraseña no puede usar la gestión', async () => {
      const ag = request.agent(app.getHttpServer());
      expect((await login(ag, 'rita.recep' + DOMINIO_TEMPORAL, PROVISORIA)).status).toBe(200);
      const r = await ag.get('/api/usuarios').query({ tipo: 'personal' });
      expect([r.status, r.body.error.codigo]).toEqual([403, 'CAMBIO_CONTRASENA_REQUERIDO']);
    });

    it('el rol debe ser de personal válido (400)', async () => {
      for (const rol of ['administrador', ['medico'], ['paciente'], ['recepcionista'], 'Recepcionista', undefined]) {
        const r2 = await conToken(agRecep, 'post', '/api/usuarios', valido({ rol, dni: '94111225', email: 'x2' + DOMINIO_TEMPORAL }));
        expect([rol, r2.status, r2.body.error.campos?.rol]).toEqual([rol, 400, 'Elegí un tipo de usuario válido.']);
      }
    });

    it.each([
      ['sin especialidad', { rol: 'medico', dni: '94111227', email: 'x4' + DOMINIO_TEMPORAL }, 'especialidad'],
      ['DNI con letras', { rol: 'medico', especialidad: 'Prueba', matricula: 'MN-1', dni: '12AB3456', email: 'x5' + DOMINIO_TEMPORAL }, 'dni'],
      ['correo inválido', { rol: 'medico', especialidad: 'Prueba', matricula: 'MN-1', dni: '94111228', email: 'no-es-correo' }, 'email'],
      ['nombre con números', { rol: 'medico', especialidad: 'Prueba', matricula: 'MN-1', dni: '94111229', email: 'x6' + DOMINIO_TEMPORAL, nombre: 'Ana99' }, 'nombre'],
      ['contraseña corta', { rol: 'medico', especialidad: 'Prueba', matricula: 'MN-1', dni: '94111232', email: 'x9' + DOMINIO_TEMPORAL, contrasena: 'Ab1', contrasena_confirmacion: 'Ab1' }, 'contrasena'],
      ['contraseñas distintas', { rol: 'medico', especialidad: 'Prueba', matricula: 'MN-1', dni: '94111233', email: 'x10' + DOMINIO_TEMPORAL, contrasena_confirmacion: 'Otra2026xx' }, 'contrasena_confirmacion'],
      ['matrícula inválida', { rol: 'medico', dni: '94111234', email: 'x11' + DOMINIO_TEMPORAL, especialidad: 'Prueba', matricula: '<script>' }, 'matricula'],
      ['sin matrícula', { rol: 'medico', dni: '94111236', email: 'x13' + DOMINIO_TEMPORAL, especialidad: 'Prueba' }, 'matricula'],
    ])('alta con %s: 400 marcando el campo', async (_nombre, extra, campo) => {
      const r = await conToken(agRecep, 'post', '/api/usuarios', valido(extra));
      expect(r.status).toBe(400);
      expect(r.body.error.codigo).toBe('DATOS_INVALIDOS');
      expect(r.body.error.campos).toHaveProperty(campo);
    });

    it('correo o DNI duplicados: 409 marcando el campo, sin distinguir mayúsculas', async () => {
      const r = await conToken(agRecep, 'post', '/api/usuarios', valido({ rol: 'medico', especialidad: 'Prueba', matricula: 'MN-1', dni: '94111235', email: 'ANA.ALTA' + DOMINIO_TEMPORAL }));
      expect([r.status, r.body.error.codigo, r.body.error.campos]).toEqual([409, 'DATO_DUPLICADO', { email: 'Ese correo ya está registrado.' }]);
      const r2 = await conToken(agRecep, 'post', '/api/usuarios', valido({ rol: 'medico', dni: '94111222', email: 'x12' + DOMINIO_TEMPORAL, especialidad: 'Prueba', matricula: 'MN-1' }));
      expect([r2.status, r2.body.error.campos]).toEqual([409, { dni: 'Ese DNI ya está registrado.' }]);
    });

    it('dos altas simultáneas con el mismo correo crean un solo usuario', async () => {
      const datos = valido({ rol: 'medico', especialidad: 'Prueba', matricula: 'MN-1', dni: '94111240', email: 'simultaneo' + DOMINIO_TEMPORAL });
      const respuestas = await Promise.all([1, 2, 3].map((i) => conToken(agRecep, 'post', '/api/usuarios', { ...datos, dni: `9411124${i}` })));
      expect(respuestas.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      const [filas] = await pool.query<any[]>('SELECT COUNT(*) AS n FROM usuarios WHERE email = ?', ['simultaneo' + DOMINIO_TEMPORAL]);
      expect(Number(filas[0].n)).toBe(1);
      cuantosAntes += 1;
    });

    it('una cuenta existente no se convierte en personal: el correo o DNI de un paciente da 409 y el paciente sigue igual', async () => {
      const antes = await tmp.fila(paciente.id);
      for (const rol of ['medico', 'recepcionista']) {
        const r = await conToken(agRecep, 'post', '/api/usuarios', valido({ rol, especialidad: 'Prueba', matricula: 'MN-1', dni: paciente.dni, email: paciente.email }));
        expect([rol, r.status, r.body.error.codigo]).toEqual([rol, 409, 'DATO_DUPLICADO']);
      }
      expect(await tmp.fila(paciente.id)).toEqual(antes);
    });

    it('los envíos rechazados no crearon usuarios ni registros de auditoría', async () => {
      expect(await tmp.cantidad()).toBe(cuantosAntes);
      // Altas aceptadas en este bloque: Ana (médica), Rita (recepcionista) y una de las simultáneas
      const [filas] = await pool.query<any[]>('SELECT rol_asignado, COUNT(*) AS n FROM auditoria_usuarios WHERE id_actor = ? GROUP BY rol_asignado ORDER BY rol_asignado', [recep.id]);
      expect(filas.map((f) => [f.rol_asignado, Number(f.n)])).toEqual([['recepcionista', 1], ['medico', 2]]);
    });
  });

  describe('modificación', () => {
    const datosPaciente = {
      nombre: 'Lucía', apellido: 'Cambiada', dni: '94.222.333', email: 'Lucia.Mod' + DOMINIO_TEMPORAL,
      telefono: '+54 342 111-2222', direccion: 'San Martín 100', fecha_nacimiento: '1990-05-20', genero: 'Femenino', obra_social: 'IAPOS',
    };
    const datosMedico = () => ({ nombre: 'Carlos', apellido: 'Modificado', dni: medico.dni, email: medico.email, especialidad: 'Neurología', matricula: 'MP 77' });

    it('modifica datos personales y de perfil; la contraseña y el estado enviados se ignoran', async () => {
      const hashAntes = (await tmp.fila(paciente.id)).contrasena;
      const r = await conToken(agRecep, 'patch', `/api/usuarios/${paciente.id}`, { ...datosPaciente, contrasena: 'Hackeada2026', estado: 'inactivo' });
      expect(r.status).toBe(200);
      expect(sinDatosSensibles(r.body)).toBe(true);
      const fila = await tmp.fila(paciente.id);
      expect(fila).toMatchObject({ nombre: 'Lucía', dni: '94222333', email: 'lucia.mod' + DOMINIO_TEMPORAL, telefono: '+54 342 111-2222', obra_social: 'IAPOS', fecha_nacimiento: '1990-05-20', genero: 'Femenino', estado: 'activo' });
      expect(fila.contrasena).toBe(hashAntes);
      expect(r.body.data.usuario).toMatchObject({ nombre: 'Lucía', direccion: 'San Martín 100' });
      expect((await conToken(agRecep, 'patch', `/api/usuarios/${paciente.id}`, datosPaciente)).status).toBe(200);
    });

    it('vaciar los datos opcionales del paciente los deja en NULL y la obra social en Particular', async () => {
      const r = await conToken(agRecep, 'patch', `/api/usuarios/${paciente.id}`, { ...datosPaciente, telefono: '', direccion: '', fecha_nacimiento: '', genero: '', obra_social: '' });
      expect(r.status).toBe(200);
      expect(await tmp.fila(paciente.id)).toMatchObject({ telefono: null, direccion: null, fecha_nacimiento: null, genero: null, obra_social: 'Particular' });
    });

    it('modifica médico: datos y perfil', async () => {
      const r = await conToken(agRecep, 'patch', `/api/usuarios/${medico.id}`, datosMedico());
      expect(r.status).toBe(200);
      expect(await tmp.fila(medico.id)).toMatchObject({ apellido: 'Modificado', especialidad: 'Neurología', matricula: 'MP 77' });
    });

    it('no se puede cambiar el rol; enviar el mismo rol se acepta', async () => {
      for (const rol of ['recepcionista', 'paciente', 'administrador', '', null, ['medico']]) {
        const r = await conToken(agRecep, 'patch', `/api/usuarios/${medico.id}`, { ...datosMedico(), rol });
        expect([rol, r.status, r.body.error?.codigo]).toEqual([rol, 403, 'CAMBIO_ROL_NO_PERMITIDO']);
      }
      expect((await conToken(agRecep, 'patch', `/api/usuarios/${medico.id}`, { ...datosMedico(), rol: 'medico' })).status).toBe(200);
      expect((await tmp.fila(medico.id)).rol).toBe('medico');
    });

    it('correo o DNI de otro usuario: 409; datos inválidos: 400; inexistente: 404', async () => {
      const r = await conToken(agRecep, 'patch', `/api/usuarios/${medico.id}`, { ...datosMedico(), email: 'lucia.mod' + DOMINIO_TEMPORAL });
      expect([r.status, Object.keys(r.body.error.campos)]).toEqual([409, ['email']]);
      const r2 = await conToken(agRecep, 'patch', `/api/usuarios/${medico.id}`, { ...datosMedico(), dni: '94222333' });
      expect([r2.status, Object.keys(r2.body.error.campos)]).toEqual([409, ['dni']]);
      expect((await conToken(agRecep, 'patch', `/api/usuarios/${medico.id}`, { ...datosMedico(), especialidad: '' })).status).toBe(400);
      expect((await conToken(agRecep, 'patch', `/api/usuarios/${medico.id}`, { ...datosMedico(), matricula: '' })).status).toBe(400);
      expect((await conToken(agRecep, 'patch', '/api/usuarios/999999', datosMedico())).status).toBe(404);
    });

    it('no se puede modificar a otro recepcionista ni a sí mismo desde la gestión', async () => {
      const apellido = (await tmp.fila(otraRecep.id)).apellido;
      for (const u of [otraRecep, recep]) {
        const r = await conToken(agRecep, 'patch', `/api/usuarios/${u.id}`, { nombre: 'Persona', apellido: 'Atacado', dni: u.dni, email: u.email });
        expect([r.status, r.body.error.codigo]).toEqual([403, 'SIN_PERMISO']);
      }
      expect((await tmp.fila(otraRecep.id)).apellido).toBe(apellido);
    });
  });

  describe('bajas y reactivaciones', () => {
    it('nadie puede darse de baja a sí mismo; otro recepcionista no se da de baja ni se reactiva', async () => {
      const r = await conToken(agRecep, 'post', `/api/usuarios/${recep.id}/baja`);
      expect([r.status, r.body.error.codigo]).toEqual([403, 'BAJA_PROPIA_NO_PERMITIDA']);
      expect((await conToken(agRecep, 'post', `/api/usuarios/${otraRecep.id}/baja`)).status).toBe(403);
      expect((await conToken(agRecep, 'post', `/api/usuarios/${otraRecep.id}/reactivacion`)).status).toBe(403);
      expect((await conToken(agRecep, 'post', '/api/usuarios/999999/baja')).status).toBe(404);
      expect((await tmp.fila(otraRecep.id)).estado).toBe('activo');
    });

    for (const rol of ['medico', 'paciente'] as const) {
      it(`${rol}: los turnos futuros o en curso impiden la baja; los pasados, cancelados y atendidos no`, async () => {
        const hoy = fechaHoy();
        const manana = sumarDias(hoy, 1);
        const ayer = sumarDias(hoy, -1);
        const otroMedico = await tmp.crearUsuario('medico', CLAVE);
        const otroPaciente = await tmp.crearUsuario('paciente', CLAVE);
        const sujeto = await tmp.crearUsuario(rol, CLAVE);
        const [tPac, tMed] = rol === 'medico' ? [otroPaciente, sujeto] : [sujeto, otroMedico];
        const agSujeto = await sesionIniciada(app, sujeto.email, CLAVE);
        const baja = () => conToken(agRecep, 'post', `/api/usuarios/${sujeto.id}/baja`);

        const historial = [
          await tmp.agregarTurno(tPac, tMed, ayer, '09:00:00', 'confirmado'),
          await tmp.agregarTurno(tPac, tMed, manana, '09:00:00', 'cancelado'),
          await tmp.agregarTurno(tPac, tMed, manana, '09:30:00', 'atendido'),
        ];

        for (const estado of ['pendiente', 'confirmado', 'en_curso']) {
          const turno = await tmp.agregarTurno(tPac, tMed, manana, '10:00:00', estado);
          const r = await baja();
          expect([estado, r.status, r.body.error?.codigo]).toEqual([estado, 409, 'TURNOS_SIN_RESOLVER']);
          expect(r.body.error.mensaje).toBe(`${rol === 'medico' ? 'El médico' : 'El paciente'} tiene 1 turno(s) futuro(s) o en curso. Cancelalos o resolvelos desde la agenda antes de dar la baja.`);
          expect((await tmp.fila(sujeto.id)).estado).toBe('activo');
          await tmp.borrarTurno(turno);
        }
        const enCursoViejo = await tmp.agregarTurno(tPac, tMed, ayer, '10:00:00', 'en_curso');
        expect((await baja()).status).toBe(409);
        await tmp.borrarTurno(enCursoViejo);

        const r = await baja();
        expect(r.status).toBe(200);
        expect(r.body.data.usuario.estado).toBe('inactivo');
        expect((await tmp.fila(sujeto.id)).estado).toBe('inactivo');
        const [conservados] = await pool.query<any[]>('SELECT COUNT(*) AS n FROM turnos WHERE id_turno IN (?)', [historial]);
        expect(Number(conservados[0].n)).toBe(3);
        expect((await baja()).body.error.codigo).toBe('YA_INACTIVO');

        // Con la baja pierde el acceso: la sesión abierta se cierra y no puede volver a entrar
        const me = await agSujeto.get('/api/auth/me');
        expect([me.status, me.body.error.codigo]).toEqual([401, 'SESION_INVALIDA']);
        expect((await login(request.agent(app.getHttpServer()), sujeto.email, CLAVE)).status).toBe(401);

        const tipo = rol === 'medico' ? 'personal' : 'pacientes';
        expect(ids(await listar({ tipo, estado: 'inactivo', buscar: sujeto.dni }))).toEqual([sujeto.id]);
        expect(ids(await listar({ tipo, estado: 'activo', buscar: sujeto.dni }))).toEqual([]);

        const re = await conToken(agRecep, 'post', `/api/usuarios/${sujeto.id}/reactivacion`);
        expect([re.status, re.body.data?.usuario.estado]).toEqual([200, 'activo']);
        expect((await conToken(agRecep, 'post', `/api/usuarios/${sujeto.id}/reactivacion`)).body.error.codigo).toBe('YA_ACTIVO');
        expect((await login(request.agent(app.getHttpServer()), sujeto.email, CLAVE)).status).toBe(200);
      });
    }

    it('turnos del mismo día: cuenta la hora de la clínica, con el borde exacto (reloj fijo)', async () => {
      // Instante fijo en la zona de la clínica: no depende del horario real de ejecución
      const servicio = app.get(UsuariosService);
      const real = servicio.reloj;
      let ahora = instanteEnZona(2030, 6, 15, 12, 0, 0);
      servicio.reloj = () => ahora.getTime();
      try {
        const sujeto = await tmp.crearUsuario('paciente', CLAVE);
        const otroMedico = await tmp.crearUsuario('medico', CLAVE);
        const baja = () => conToken(agRecep, 'post', `/api/usuarios/${sujeto.id}/baja`);
        const sinResolver = async () => (await baja()).body.error?.mensaje.match(/tiene (\d+) turno/)?.[1];

        await tmp.agregarTurno(sujeto, otroMedico, '2030-06-15', '11:59:59', 'pendiente'); // un segundo antes: ya pasó
        await tmp.agregarTurno(sujeto, otroMedico, '2030-06-15', '12:00:00', 'pendiente'); // a la hora exacta: todavía cuenta
        await tmp.agregarTurno(sujeto, otroMedico, '2030-06-15', '12:00:01', 'confirmado');
        await tmp.agregarTurno(sujeto, otroMedico, '2030-06-15', '23:59:59', 'pendiente');
        expect(await sinResolver()).toBe('3');

        // En el último segundo del día solo cuenta el turno de esa misma hora
        ahora = instanteEnZona(2030, 6, 15, 23, 59, 59);
        expect(await sinResolver()).toBe('1');
        expect((await tmp.fila(sujeto.id)).estado).toBe('activo');

        // Al día siguiente ningún turno pendiente o confirmado del 15 impide la baja
        ahora = instanteEnZona(2030, 6, 16, 0, 0, 0);
        const r = await baja();
        expect([r.status, r.body.data?.usuario.estado]).toEqual([200, 'inactivo']);
      } finally {
        servicio.reloj = real;
      }
    });
  });

  describe('eliminación de médicos (migración 005)', () => {
    const eliminar = (ag: Agente, id: number) => conToken(ag, 'post', `/api/usuarios/${id}/eliminacion`);
    const existe = async (id: number) => {
      const [filas] = await pool.query<any[]>('SELECT (SELECT COUNT(*) FROM usuarios WHERE id_usuario = ?) AS u, (SELECT COUNT(*) FROM medicos WHERE id_usuario = ?) AS m', [id, id]);

      return [Number(filas[0].u), Number(filas[0].m)];
    };

    it('un médico activo no se elimina: primero hay que darlo de baja (409)', async () => {
      const m = await tmp.crearUsuario('medico', CLAVE);
      const r = await eliminar(agRecep, m.id);
      expect([r.status, r.body.error.codigo]).toEqual([409, 'BAJA_REQUERIDA']);
      expect(await existe(m.id)).toEqual([1, 1]);
    });

    it('un médico dado de baja con turnos (de cualquier estado) no se elimina y conserva su historial', async () => {
      const m = await tmp.crearUsuario('medico', CLAVE, { estado: 'inactivo' });
      const p = await tmp.crearUsuario('paciente', CLAVE);
      const turno = await tmp.agregarTurno(p, m, '2020-01-15', '10:00:00', 'cancelado');
      const r = await eliminar(agRecep, m.id);
      expect([r.status, r.body.error.codigo]).toEqual([409, 'TIENE_TURNOS']);
      expect(r.body.error.mensaje).toContain('historial');
      expect(await existe(m.id)).toEqual([1, 1]);
      const [filas] = await pool.query<any[]>('SELECT COUNT(*) AS n FROM turnos WHERE id_turno = ?', [turno]);
      expect(Number(filas[0].n)).toBe(1);
      const [aud] = await pool.query<any[]>("SELECT COUNT(*) AS n FROM auditoria_usuarios WHERE accion = 'eliminacion_usuario' AND afectado_email = ?", [m.email]);
      expect(Number(aud[0].n)).toBe(0);
    });

    it('un médico creado desde Configuración, dado de baja y sin turnos, se elimina y queda en la auditoría', async () => {
      const alta = await conToken(agRecep, 'post', '/api/usuarios', valido({ rol: 'medico', especialidad: 'Prueba', matricula: 'MN-1', dni: '94111260', email: 'borrable' + DOMINIO_TEMPORAL }));
      expect(alta.status).toBe(201);
      const id = alta.body.data.usuario.id_usuario;
      expect((await conToken(agRecep, 'post', `/api/usuarios/${id}/baja`)).status).toBe(200);

      const r = await eliminar(agRecep, id);
      expect([r.status, r.body.data]).toEqual([200, { eliminado: true }]);
      expect(await existe(id)).toEqual([0, 0]);
      expect((await agRecep.get(`/api/usuarios/${id}`)).status).toBe(404);
      // La auditoría sobrevive: la cuenta queda NULL y se conserva la copia de sus datos, sin contraseña
      const [filas] = await pool.query<any[]>(
        "SELECT accion, id_actor, id_usuario_afectado, rol_asignado, afectado_nombre, afectado_dni, afectado_email FROM auditoria_usuarios WHERE afectado_email = ? ORDER BY id_auditoria",
        ['borrable' + DOMINIO_TEMPORAL],
      );
      expect(filas).toEqual([
        { accion: 'alta_usuario', id_actor: recep.id, id_usuario_afectado: null, rol_asignado: 'medico', afectado_nombre: "Ana María D'Alessandro", afectado_dni: '94111260', afectado_email: 'borrable' + DOMINIO_TEMPORAL },
        { accion: 'eliminacion_usuario', id_actor: recep.id, id_usuario_afectado: null, rol_asignado: 'medico', afectado_nombre: "Ana María D'Alessandro", afectado_dni: '94111260', afectado_email: 'borrable' + DOMINIO_TEMPORAL },
      ]);
      const [columnas] = await pool.query<any[]>("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'auditoria_usuarios' AND column_name LIKE '%contrasena%'");
      expect(Number(columnas[0].n)).toBe(0);
      // Una segunda vez: ya no existe
      expect((await eliminar(agRecep, id)).status).toBe(404);
    });

    it('pacientes, recepcionistas y la propia cuenta nunca se eliminan; un inexistente da 404', async () => {
      const p = await tmp.crearUsuario('paciente', CLAVE, { estado: 'inactivo' });
      const otra = await tmp.crearUsuario('recepcionista', CLAVE, { estado: 'inactivo' });
      for (const u of [p, otra]) {
        const r = await eliminar(agRecep, u.id);
        expect([u.rol, r.status, r.body.error.codigo]).toEqual([u.rol, 403, 'SIN_PERMISO']);
      }
      expect((await eliminar(agRecep, recep.id)).body.error.mensaje).toBe('No podés eliminar tu propia cuenta.');
      expect((await eliminar(agRecep, 999999)).status).toBe(404);
      expect(await existe(p.id)).toEqual([1, 0]);
      expect(await existe(otra.id)).toEqual([1, 0]);
    });

    it('médico y paciente no pueden eliminar cuentas (403) y sin CSRF tampoco', async () => {
      const m = await tmp.crearUsuario('medico', CLAVE, { estado: 'inactivo' });
      for (const ag of [agMedico, agPaciente]) {
        expect((await eliminar(ag, m.id)).body.error.codigo).toBe('SIN_PERMISO');
      }
      const sinToken = await agRecep.post(`/api/usuarios/${m.id}/eliminacion`).send({});
      expect([sinToken.status, sinToken.body.error.codigo]).toEqual([403, 'CSRF_INVALIDO']);
      expect(await existe(m.id)).toEqual([1, 1]);
    });
  });

  describe('contraseña provisoria', () => {
    it('valida la política y la confirmación sin cambiar la contraseña', async () => {
      const sujeto = await tmp.crearUsuario('paciente', CLAVE);
      const ruta = `/api/usuarios/${sujeto.id}/contrasena-provisoria`;
      const hashAntes = (await tmp.fila(sujeto.id)).contrasena;
      const r = await conToken(agRecep, 'post', ruta, { contrasena: 'Ab1', contrasena_confirmacion: 'Ab1' });
      expect([r.status, r.body.error.codigo, Object.keys(r.body.error.campos)]).toEqual([422, 'CONTRASENA_NO_VALIDA', ['contrasena']]);
      const r2 = await conToken(agRecep, 'post', ruta, { contrasena: PROVISORIA, contrasena_confirmacion: 'Otra2026xx' });
      expect([r2.status, Object.keys(r2.body.error.campos)]).toEqual([422, ['contrasena_confirmacion']]);
      expect((await conToken(agRecep, 'post', ruta, {})).status).toBe(422);
      expect((await tmp.fila(sujeto.id)).contrasena).toBe(hashAntes);
    });

    it('asigna la provisoria con bcrypt y cierra las sesiones abiertas de ese usuario', async () => {
      const sujeto = await tmp.crearUsuario('medico', CLAVE);
      const agSujeto = await sesionIniciada(app, sujeto.email, CLAVE);
      const r = await conToken(agRecep, 'post', `/api/usuarios/${sujeto.id}/contrasena-provisoria`, { contrasena: PROVISORIA, contrasena_confirmacion: PROVISORIA });
      expect([r.status, r.body]).toEqual([200, { ok: true, data: { actualizada: true } }]);
      const hash = (await tmp.fila(sujeto.id)).contrasena;
      expect(hash.startsWith('$2y$10$')).toBe(true);
      expect(compareSync(PROVISORIA, hash)).toBe(true);
      expect((await agSujeto.get('/api/auth/me')).status).toBe(401);
      expect((await login(request.agent(app.getHttpServer()), sujeto.email, CLAVE)).status).toBe(401);
      // Entra con la provisoria, pero tiene que cambiarla antes de usar el sistema (migración 002)
      expect((await tmp.fila(sujeto.id)).debe_cambiar_contrasena).toBe(1);
      const agProvisoria = request.agent(app.getHttpServer());
      const entrada = await login(agProvisoria, sujeto.email, PROVISORIA);
      expect([entrada.status, entrada.body.data.usuario.debe_cambiar_contrasena]).toEqual([200, true]);
      expect((await agProvisoria.get('/api/medico/agenda')).body.error.codigo).toBe('CAMBIO_CONTRASENA_REQUERIDO');
    });

    it('no se aplica a sí mismo, a otro recepcionista ni a un usuario inexistente', async () => {
      const cuerpo = { contrasena: PROVISORIA, contrasena_confirmacion: PROVISORIA };
      const propia = await conToken(agRecep, 'post', `/api/usuarios/${recep.id}/contrasena-provisoria`, cuerpo);
      expect([propia.status, propia.body.error.mensaje]).toEqual([403, 'Tu propia contraseña se cambia desde Mi cuenta.']);
      expect((await conToken(agRecep, 'post', `/api/usuarios/${otraRecep.id}/contrasena-provisoria`, cuerpo)).status).toBe(403);
      expect((await conToken(agRecep, 'post', '/api/usuarios/999999/contrasena-provisoria', cuerpo)).status).toBe(404);
      expect(compareSync(CLAVE, (await tmp.fila(otraRecep.id)).contrasena)).toBe(true);
    });
  });
});
