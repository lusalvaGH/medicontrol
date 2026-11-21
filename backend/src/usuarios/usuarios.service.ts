import { Injectable } from '@nestjs/common';
import { hashContrasena } from '../auth/sesion';
import { ApiException } from '../comun/api-exception';
import type { Entrada } from '../comun/entrada';
import { mbStrlen } from '../reglas/php';
import {
  DatosPerfilMedico,
  DatosPerfilPaciente,
  DatosPersona,
  Validacion,
  validarContrasena,
  validarPerfilMedico,
  validarPerfilPaciente,
  validarPersona,
} from '../reglas/personas.validador';
import { fechaHoy, horaAhora } from '../reglas/zona-horaria';
import { FilaUsuario, UsuariosRepository } from './usuarios.repository';

export const POR_PAGINA = 10;
const ROLES_GESTIONABLES = ['medico', 'paciente'] as const;
type RolGestionable = (typeof ROLES_GESTIONABLES)[number];
const ROLES_POR_TIPO: Record<string, readonly string[]> = { personal: ['medico', 'recepcionista'], pacientes: ['paciente'] };

type Datos = DatosPersona & Partial<DatosPerfilPaciente> & Partial<DatosPerfilMedico> & { contrasena?: string };
export type UsuarioPresentado = FilaUsuario & { gestionable: boolean };

function esGestionable(rol: string): rol is RolGestionable {
  return (ROLES_GESTIONABLES as readonly string[]).includes(rol);
}

/** Error de MariaDB por un valor único repetido (ER_DUP_ENTRY). */
function esDuplicado(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { errno?: unknown }).errno === 1062;
}

const duplicadoConcurrente = (): ApiException => new ApiException(409, 'DATO_DUPLICADO', 'El correo o el DNI ya pertenecen a otro usuario.');

/** Mensaje único del registro público para correo o DNI ya registrados: no revela cuál de los dos existe (RegistroPacientesService::MENSAJE_DUPLICADO). */
export const MENSAJE_REGISTRO_DUPLICADO = 'No se pudo crear la cuenta con esos datos. Si ya tenés una cuenta, iniciá sesión.';
const registroDuplicado = (): ApiException => new ApiException(409, 'REGISTRO_NO_DISPONIBLE', MENSAJE_REGISTRO_DUPLICADO);

/**
 * Gestión de usuarios desde Configuración de Recepción (migrada de UsuariosService.php).
 * Recepción gestiona pacientes y médicos, da de alta personal nuevo y solo consulta a otros recepcionistas.
 * Nunca se cambia un rol ni se borra un registro: las bajas son lógicas.
 */
@Injectable()
export class UsuariosService {
  /** Reloj en milisegundos; las pruebas lo fijan para no depender del horario real de ejecución. */
  reloj: () => number = Date.now;

  constructor(private readonly usuarios: UsuariosRepository) {}

  async listar(tipo: string, buscar: string, estado: string, pagina: number) {
    const roles = Object.hasOwn(ROLES_POR_TIPO, tipo) ? ROLES_POR_TIPO[tipo] : undefined;
    if (!roles) {
      throw new ApiException(400, 'DATOS_INVALIDOS', 'El tipo de listado no es válido.', { tipo: 'invalido' });
    }
    if (!['todos', 'activo', 'inactivo'].includes(estado)) {
      throw new ApiException(400, 'DATOS_INVALIDOS', 'El filtro de estado no es válido.', { estado: 'invalido' });
    }
    if (mbStrlen(buscar) > 80) {
      throw new ApiException(400, 'DATOS_INVALIDOS', 'La búsqueda es demasiado larga.', { buscar: 'demasiado_largo' });
    }

    const resultado = await this.usuarios.listar(roles, buscar, estado === 'todos' ? null : estado, POR_PAGINA, (pagina - 1) * POR_PAGINA);

    return {
      usuarios: resultado.filas.map(presentar),
      total: resultado.total,
      pagina,
      por_pagina: POR_PAGINA,
      paginas: Math.max(1, Math.ceil(resultado.total / POR_PAGINA)),
      especialidades: await this.usuarios.especialidades(),
    };
  }

  async detalle(idUsuario: number): Promise<UsuarioPresentado> {
    return presentar(await this.exigirUsuario(idUsuario));
  }

  /**
   * Alta de personal desde Configuración de Recepción: médicos y recepcionistas, siempre como cuentas
   * nuevas. Los pacientes crean su propia cuenta en el registro público (registrarPaciente) y recepción
   * los busca por DNI. Una cuenta existente nunca cambia de rol, así que un paciente no pasa a ser personal.
   * La contraseña inicial es provisoria y el alta queda en la auditoría, en la misma transacción.
   */
  async crear(entrada: Entrada, idActor: number, ahora = new Date(this.reloj())): Promise<UsuarioPresentado> {
    const rol = typeof entrada.rol === 'string' ? entrada.rol : '';
    if (rol === 'paciente') {
      throw new ApiException(403, 'SIN_PERMISO', 'Los pacientes crean su cuenta desde la pantalla de registro. Buscalos por DNI en Pacientes.');
    }
    if (rol !== 'medico' && rol !== 'recepcionista') {
      throw new ApiException(400, 'DATOS_INVALIDOS', 'Elegí un tipo de usuario válido.', { rol: 'Elegí un tipo de usuario válido.' });
    }

    const datos = validar(rol, entrada, fechaHoy(ahora), true);
    await this.exigirSinDuplicados(datos);

    const hash = await hashContrasena(datos.contrasena as string);
    const idUsuario = await this.enTransaccion(async (db) => {
      // La contraseña del alta la eligió recepción: la cuenta nueva la cambia al entrar por primera vez
      const id = await this.usuarios.insertar(db, datos, rol, hash, true);
      if (rol === 'medico') {
        await this.usuarios.insertarPerfilMedico(db, id, datos as DatosPerfilMedico);
      }
      await this.usuarios.registrarAuditoria(db, 'alta_usuario', idActor, id, rol, datos);

      return id;
    });

    return this.detalle(idUsuario);
  }

  /**
   * Registro público de pacientes (register.php y RegistroPacientesService.php). El rol es siempre
   * "paciente": nunca se toma del formulario. Las validaciones son las mismas del alta por recepción.
   * Si el correo o el DNI ya existen responde un mensaje genérico, sin indicar cuál de los dos.
   */
  async registrarPaciente(entrada: Entrada, ahora = new Date(this.reloj())): Promise<void> {
    const datos = validar('paciente', entrada, fechaHoy(ahora), true);
    if ((await this.usuarios.datosDuplicados(datos.email, datos.dni)).length > 0) {
      throw registroDuplicado();
    }

    const hash = await hashContrasena(datos.contrasena as string);
    try {
      await this.enTransaccion(async (db) => {
        const id = await this.usuarios.insertar(db, datos, 'paciente', hash);
        await this.usuarios.insertarPerfilPaciente(db, id, datos as DatosPerfilPaciente);
      });
    } catch (error) {
      // Dos envíos simultáneos con el mismo correo o DNI: la restricción única deja pasar uno solo
      throw error instanceof ApiException && error.codigo === 'DATO_DUPLICADO' ? registroDuplicado() : error;
    }
  }

  async modificar(idUsuario: number, entrada: Entrada, ahora = new Date(this.reloj())): Promise<UsuarioPresentado> {
    const usuario = await this.exigirGestionable(idUsuario);
    if (Object.hasOwn(entrada, 'rol') && entrada.rol !== usuario.rol) {
      throw new ApiException(403, 'CAMBIO_ROL_NO_PERMITIDO', 'El rol de un usuario no se puede cambiar.');
    }

    const datos = validar(usuario.rol as RolGestionable, entrada, fechaHoy(ahora), false);
    await this.exigirSinDuplicados(datos, idUsuario);

    await this.enTransaccion(async (db) => {
      await this.usuarios.actualizarPersona(db, idUsuario, datos);
      if (usuario.rol === 'medico') {
        await this.usuarios.actualizarPerfilMedico(db, idUsuario, datos as DatosPerfilMedico);
      } else {
        await this.usuarios.actualizarPerfilPaciente(db, idUsuario, datos as DatosPerfilPaciente);
      }
    });

    return this.detalle(idUsuario);
  }

  async darDeBaja(idUsuario: number, idActor: number, ahora = new Date(this.reloj())): Promise<UsuarioPresentado> {
    if (idUsuario === idActor) {
      throw new ApiException(403, 'BAJA_PROPIA_NO_PERMITIDA', 'No podés darte de baja a vos mismo.');
    }
    const usuario = await this.exigirGestionable(idUsuario);
    if (usuario.estado === 'inactivo') {
      throw new ApiException(409, 'YA_INACTIVO', 'El usuario ya está dado de baja.');
    }

    const sinResolver = await this.usuarios.contarSinResolverDeUsuario(idUsuario, usuario.rol, fechaHoy(ahora), horaAhora(ahora));
    if (sinResolver > 0) {
      const persona = usuario.rol === 'medico' ? 'El médico' : 'El paciente';
      throw new ApiException(
        409,
        'TURNOS_SIN_RESOLVER',
        `${persona} tiene ${sinResolver} turno(s) futuro(s) o en curso. Cancelalos o resolvelos desde la agenda antes de dar la baja.`,
      );
    }

    if ((await this.usuarios.cambiarEstado(idUsuario, 'inactivo', 'activo')) === 0) {
      throw new ApiException(409, 'USUARIO_MODIFICADO', 'El usuario cambió mientras se guardaba. Recargá el listado e intentá de nuevo.');
    }

    return this.detalle(idUsuario);
  }

  async reactivar(idUsuario: number): Promise<UsuarioPresentado> {
    const usuario = await this.exigirGestionable(idUsuario);
    if (usuario.estado === 'activo') {
      throw new ApiException(409, 'YA_ACTIVO', 'El usuario ya está activo.');
    }
    if ((await this.usuarios.cambiarEstado(idUsuario, 'activo', 'inactivo')) === 0) {
      throw new ApiException(409, 'USUARIO_MODIFICADO', 'El usuario cambió mientras se guardaba. Recargá el listado e intentá de nuevo.');
    }

    return this.detalle(idUsuario);
  }

  /**
   * Eliminación definitiva de la cuenta de un médico. Solo si ya está dado de baja y nunca tuvo turnos
   * (de ningún estado): así no se pierde historial clínico. Pacientes y recepcionistas no se eliminan.
   * La auditoría guarda quién lo hizo y una copia del nombre, DNI y correo, en la misma transacción.
   */
  async eliminar(idUsuario: number, idActor: number): Promise<void> {
    if (idUsuario === idActor) {
      throw new ApiException(403, 'SIN_PERMISO', 'No podés eliminar tu propia cuenta.');
    }
    const usuario = await this.exigirUsuario(idUsuario);
    exigirEliminable(usuario.rol, usuario.estado);

    await this.enTransaccion(async (db) => {
      // Se vuelve a comprobar con la fila bloqueada: nadie la reactiva ni le da turnos en el medio
      const actual = await this.usuarios.bloquearParaEliminar(db, idUsuario);
      if (!actual) {
        throw new ApiException(404, 'USUARIO_NO_ENCONTRADO', 'Usuario no encontrado.');
      }
      exigirEliminable(actual.rol, actual.estado);
      if ((await this.usuarios.contarTurnosDeMedico(db, idUsuario)) > 0) {
        throw conTurnos();
      }

      await this.usuarios.registrarAuditoria(db, 'eliminacion_usuario', idActor, idUsuario, actual.rol, usuario);
      try {
        await this.usuarios.eliminar(db, idUsuario);
      } catch (error) {
        // ER_ROW_IS_REFERENCED_2: un turno que llegó en el último momento lo frena la clave foránea
        throw esReferenciado(error) ? conTurnos() : error;
      }
    });
  }

  /** Asigna una contraseña provisoria. La huella de sesión cierra las sesiones abiertas de ese usuario. */
  async restablecerContrasena(idUsuario: number, idActor: number, entrada: Entrada): Promise<void> {
    if (idUsuario === idActor) {
      throw new ApiException(403, 'SIN_PERMISO', 'Tu propia contraseña se cambia desde Mi cuenta.');
    }
    await this.exigirGestionable(idUsuario);

    const validacion = validarContrasena(entrada);
    if (Object.keys(validacion.errores).length > 0) {
      throw new ApiException(422, 'CONTRASENA_NO_VALIDA', 'Revisá la contraseña provisoria.', validacion.errores);
    }
    await this.usuarios.establecerContrasena(idUsuario, await hashContrasena(validacion.datos.contrasena));
  }

  private async exigirSinDuplicados(datos: Datos, exceptoUsuario: number | null = null): Promise<void> {
    const campos: Record<string, string> = {};
    for (const campo of await this.usuarios.datosDuplicados(datos.email, datos.dni, exceptoUsuario)) {
      campos[campo] = campo === 'email' ? 'Ese correo ya está registrado.' : 'Ese DNI ya está registrado.';
    }
    if (Object.keys(campos).length > 0) {
      throw new ApiException(409, 'DATO_DUPLICADO', 'Hay datos que ya pertenecen a otro usuario.', campos);
    }
  }

  /** Transacción: si algo falla se deshace todo. Dos envíos simultáneos con el mismo dato los frena la restricción única. */
  private async enTransaccion<T>(trabajo: (db: Awaited<ReturnType<UsuariosRepository['conexion']>>) => Promise<T>): Promise<T> {
    const db = await this.usuarios.conexion();
    try {
      await db.beginTransaction();
      const resultado = await trabajo(db);
      await db.commit();

      return resultado;
    } catch (error) {
      await db.rollback();
      throw esDuplicado(error) ? duplicadoConcurrente() : error;
    } finally {
      db.release();
    }
  }

  private async exigirUsuario(idUsuario: number): Promise<FilaUsuario> {
    const usuario = await this.usuarios.detalle(idUsuario);
    if (!usuario) {
      throw new ApiException(404, 'USUARIO_NO_ENCONTRADO', 'Usuario no encontrado.');
    }

    return usuario;
  }

  private async exigirGestionable(idUsuario: number): Promise<FilaUsuario> {
    const usuario = await this.exigirUsuario(idUsuario);
    if (!esGestionable(usuario.rol)) {
      throw new ApiException(403, 'SIN_PERMISO', 'Recepción solo puede consultar a otros recepcionistas.');
    }

    return usuario;
  }
}

/** Solo médicos dados de baja: los pacientes y los recepcionistas nunca se eliminan desde la gestión. */
function exigirEliminable(rol: string, estado: string): void {
  if (rol !== 'medico') {
    throw new ApiException(403, 'SIN_PERMISO', 'Solo se pueden eliminar cuentas de médicos.');
  }
  if (estado !== 'inactivo') {
    throw new ApiException(409, 'BAJA_REQUERIDA', 'Primero hay que dar de baja la cuenta. Después se puede eliminar.');
  }
}

const conTurnos = (): ApiException =>
  new ApiException(409, 'TIENE_TURNOS', 'El médico tiene turnos en su historial: su cuenta no se puede eliminar para no perder ese historial. Queda dada de baja.');

/** Error de MariaDB al borrar una fila que otra tabla todavía usa (ER_ROW_IS_REFERENCED_2). */
function esReferenciado(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { errno?: unknown }).errno === 1451;
}

/** Valida persona, perfil del rol (recepción no tiene) y, en las altas, la contraseña. Mismo orden de errores que PHP. */
function validar(rol: RolGestionable | 'recepcionista', entrada: Entrada, hoy: string, conContrasena: boolean): Datos {
  const partes: Validacion<object>[] = [validarPersona(entrada)];
  if (rol !== 'recepcionista') {
    partes.push(rol === 'medico' ? validarPerfilMedico(entrada) : validarPerfilPaciente(entrada, hoy));
  }
  if (conContrasena) {
    partes.push(validarContrasena(entrada));
  }

  const datos = {} as Datos;
  const errores: Record<string, string> = {};
  for (const parte of partes) {
    Object.assign(datos, parte.datos);
    for (const [campo, mensaje] of Object.entries(parte.errores)) {
      errores[campo] ??= mensaje;
    }
  }
  if (Object.keys(errores).length > 0) {
    throw new ApiException(400, 'DATOS_INVALIDOS', 'Revisá los campos marcados.', errores);
  }

  return datos;
}

function presentar(fila: FilaUsuario): UsuarioPresentado {
  return { ...fila, id_usuario: Number(fila.id_usuario), gestionable: esGestionable(fila.rol) };
}
