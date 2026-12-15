import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { Roles, UsuarioActual } from '../auth/decoradores';
import type { UsuarioSesion } from '../auth/sesion';
import { ApiException } from '../comun/api-exception';
import { Entrada, IdRutaPipe, cuerpoComoObjeto, textoQuery } from '../comun/entrada';
import { mbStrlen, phpTrim } from '../reglas/php';
import { turnosFechaValida } from '../reglas/turnos.reglas';
import { fechaHoy } from '../reglas/zona-horaria';
import { TurnosRepository } from './turnos.repository';

/** Largo máximo de las notas médicas de un turno (la columna TEXT admite bastante más). */
export const NOTAS_MAXIMO = 5000;
/** Largo máximo de las indicaciones para el paciente. */
export const INDICACIONES_MAXIMO = 5000;
/** Estados en los que el médico puede escribir, editar o borrar las indicaciones para el paciente. */
export const ESTADOS_CON_INDICACIONES = ['en_curso', 'atendido'] as const;
/** Largo máximo del texto de búsqueda de pacientes del médico (igual que GET /api/pacientes). */
export const BUSQUEDA_MAXIMO = 80;
/** Cantidad máxima de pacientes que devuelve la búsqueda del médico. */
export const RESULTADOS_BUSQUEDA = 20;

/**
 * Turnos propios del médico y del paciente: las mismas consultas que panel/medico.php y
 * panel/paciente.php. El médico o paciente sale siempre de la sesión, nunca del pedido.
 * El médico además escribe las notas de sus turnos (privadas) y las indicaciones para el paciente,
 * y ve el historial de sus pacientes con él. El paciente lee solo las indicaciones de sus turnos atendidos.
 */
@Controller()
export class MisTurnosController {
  constructor(private readonly turnos: TurnosRepository) {}

  /** GET /api/medico/agenda?fecha=YYYY-MM-DD — turnos del día del médico de la sesión (por defecto, hoy). */
  @Roles('medico')
  @Get('medico/agenda')
  async agenda(@UsuarioActual() usuario: UsuarioSesion, @Query() query: Entrada) {
    const fecha = textoQuery(query, 'fecha') || fechaHoy();
    if (!turnosFechaValida(fecha)) {
      throw new ApiException(400, 'FECHA_INVALIDA', 'La fecha no es válida. Formato esperado: YYYY-MM-DD.', { fecha: 'invalida' });
    }
    const idMedico = await this.turnos.idMedicoDeUsuario(usuario.id_usuario);
    if (idMedico === null) {
      throw new ApiException(404, 'PERFIL_NO_ENCONTRADO', 'No se encontró el perfil del médico.');
    }

    return { fecha, turnos: await this.turnos.agendaDelMedico(idMedico, fecha) };
  }

  /**
   * PATCH /api/medico/turnos/:id/notas — {notas_medicas}. Solo en turnos del médico de la sesión
   * (panel/medico.php). Un texto vacío borra las notas. Un turno de otro médico responde 404,
   * igual que uno inexistente, para no revelar qué turnos existen.
   */
  @Roles('medico')
  @Patch('medico/turnos/:id/notas')
  async guardarNotas(@UsuarioActual() usuario: UsuarioSesion, @Param('id', IdRutaPipe) idTurno: number, @Body() cuerpo: unknown) {
    const notas = textoLibre(cuerpoComoObjeto(cuerpo).notas_medicas, 'notas_medicas', 'Las notas', NOTAS_MAXIMO);
    const idMedico = await this.exigirMedico(usuario);
    const encontrado = (await this.turnos.guardarNotas(idTurno, idMedico, notas)) > 0 || (await this.turnoDelMedico(idTurno, idMedico));
    if (!encontrado) {
      throw new ApiException(404, 'TURNO_NO_ENCONTRADO', 'Turno no encontrado.');
    }

    return { id_turno: idTurno, notas_medicas: notas };
  }

  /**
   * PATCH /api/medico/turnos/:id/indicaciones — {indicaciones_paciente}. Texto para el paciente
   * (medicación, cuidados, controles), aparte de las notas privadas. Solo en turnos del médico de la
   * sesión (otro médico o inexistente: 404) y solo En curso o Atendido (si no, 409). Vacío las borra.
   */
  @Roles('medico')
  @Patch('medico/turnos/:id/indicaciones')
  async guardarIndicaciones(@UsuarioActual() usuario: UsuarioSesion, @Param('id', IdRutaPipe) idTurno: number, @Body() cuerpo: unknown) {
    const indicaciones = textoLibre(cuerpoComoObjeto(cuerpo).indicaciones_paciente, 'indicaciones_paciente', 'Las indicaciones', INDICACIONES_MAXIMO);
    const idMedico = await this.exigirMedico(usuario);
    this.exigirEstadoConIndicaciones(await this.turnos.estadoDeTurnoDelMedico(idTurno, idMedico));
    if ((await this.turnos.guardarIndicaciones(idTurno, idMedico, ESTADOS_CON_INDICACIONES, indicaciones)) === 0) {
      // Sin cambios en el texto o el estado cambió mientras tanto: se vuelve a comprobar
      this.exigirEstadoConIndicaciones(await this.turnos.estadoDeTurnoDelMedico(idTurno, idMedico));
    }

    return { id_turno: idTurno, indicaciones_paciente: indicaciones };
  }

  /**
   * GET /api/medico/pacientes?buscar=texto — pacientes del médico de la sesión (con al menos un
   * turno con él), por nombre, apellido o DNI. Hasta 20 resultados. Son los mismos pacientes cuyo
   * historial puede abrir: los de otros médicos no aparecen.
   */
  @Roles('medico')
  @Get('medico/pacientes')
  async buscarPacientes(@UsuarioActual() usuario: UsuarioSesion, @Query() query: Entrada) {
    const texto = phpTrim(textoQuery(query, 'buscar') ?? '');
    if (mbStrlen(texto) > BUSQUEDA_MAXIMO) {
      throw new ApiException(400, 'BUSQUEDA_INVALIDA', 'La búsqueda es demasiado larga.');
    }
    const idMedico = await this.exigirMedico(usuario);

    return { pacientes: await this.turnos.buscarPacientesDelMedico(idMedico, texto, RESULTADOS_BUSQUEDA) };
  }

  /**
   * GET /api/medico/pacientes/:id/historial — turnos de ese paciente con el médico de la sesión,
   * con sus notas. No incluye turnos con otros médicos. Si el médico nunca lo atendió, 404.
   */
  @Roles('medico')
  @Get('medico/pacientes/:id/historial')
  async historial(@UsuarioActual() usuario: UsuarioSesion, @Param('id', IdRutaPipe) idPaciente: number) {
    const idMedico = await this.exigirMedico(usuario);
    const turnos = await this.turnos.historialConMedico(idMedico, idPaciente);
    const paciente = turnos.length > 0 ? await this.turnos.pacienteResumen(idPaciente) : null;
    if (!paciente) {
      throw new ApiException(404, 'PACIENTE_NO_ENCONTRADO', 'No hay turnos de ese paciente en tu agenda.');
    }

    return { paciente, turnos };
  }

  private async exigirMedico(usuario: UsuarioSesion): Promise<number> {
    const idMedico = await this.turnos.idMedicoDeUsuario(usuario.id_usuario);
    if (idMedico === null) {
      throw new ApiException(404, 'PERFIL_NO_ENCONTRADO', 'No se encontró el perfil del médico.');
    }

    return idMedico;
  }

  private exigirEstadoConIndicaciones(estado: string | null): void {
    if (estado === null) {
      throw new ApiException(404, 'TURNO_NO_ENCONTRADO', 'Turno no encontrado.');
    }
    if (!(ESTADOS_CON_INDICACIONES as readonly string[]).includes(estado)) {
      throw new ApiException(409, 'INDICACIONES_NO_PERMITIDAS', 'Las indicaciones para el paciente solo se pueden cargar en turnos En curso o Atendidos.');
    }
  }

  /** Sin cambios en las notas, UPDATE puede informar 0 filas: se confirma que el turno sea de ese médico. */
  private turnoDelMedico(idTurno: number, idMedico: number): Promise<boolean> {
    return this.turnos.esTurnoDelMedico(idTurno, idMedico);
  }

  /** GET /api/paciente/turnos — todos los turnos del paciente de la sesión. */
  @Roles('paciente')
  @Get('paciente/turnos')
  async misTurnos(@UsuarioActual() usuario: UsuarioSesion) {
    const idPaciente = await this.turnos.idPacienteDeUsuario(usuario.id_usuario);
    if (idPaciente === null) {
      throw new ApiException(404, 'PERFIL_NO_ENCONTRADO', 'No se encontró el perfil del paciente.');
    }

    return { turnos: await this.turnos.turnosDelPaciente(idPaciente) };
  }
}

/** Texto libre opcional (notas o indicaciones): string o null, sin espacios en los extremos, con largo máximo. Vacío es null. */
function textoLibre(valor: unknown, campo: string, nombre: string, maximo: number): string | null {
  // Sin el campo (undefined) también es 400, igual que antes en las notas: borrar exige enviar "" o null
  if (valor !== null && typeof valor !== 'string') {
    throw new ApiException(400, 'DATOS_INVALIDOS', `${nombre} deben ser un texto.`, { [campo]: 'invalido' });
  }
  const texto = phpTrim(valor ?? '');
  if (mbStrlen(texto) > maximo) {
    throw new ApiException(400, 'DATOS_INVALIDOS', `${nombre} no pueden superar los ${maximo} caracteres.`, { [campo]: 'demasiado_largo' });
  }

  return texto === '' ? null : texto;
}
