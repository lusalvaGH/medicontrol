/**
 * Tipos de las respuestas de la API NestJS (backend/src). Reflejan el contrato actual:
 * {ok: true, data} o {ok: false, error: {codigo, mensaje, campos?}}.
 */

export type Rol = 'recepcionista' | 'medico' | 'paciente';

export interface UsuarioSesion {
  id_usuario: number;
  nombre: string;
  apellido: string;
  email: string;
  rol: Rol;
  /** Contraseña provisoria: hasta cambiarla, el backend solo deja usar «Mi cuenta». */
  debe_cambiar_contrasena: boolean;
}

/** Datos propios de «Mi cuenta» (GET /api/cuenta). Los de perfil dependen del rol. */
export interface DatosCuenta {
  nombre: string;
  apellido: string;
  dni: string;
  email: string;
  rol: Rol;
  especialidad?: string | null;
  matricula?: string | null;
  telefono?: string | null;
  direccion?: string | null;
  fecha_nacimiento?: string | null;
  genero?: string | null;
  obra_social?: string | null;
}

/** Turno del historial de un paciente con el médico de la sesión. */
export interface TurnoHistorial {
  id_turno: number;
  fecha: string;
  hora: string;
  estado: EstadoTurno;
  motivo_consulta: string;
  notas_medicas: string | null;
  indicaciones_paciente: string | null;
}

export interface ErrorRespuesta {
  codigo: string;
  mensaje: string;
  campos?: Record<string, string>;
}

export type EstadoTurno = 'pendiente' | 'confirmado' | 'en_curso' | 'atendido' | 'cancelado';

/** Turno tal como lo ve recepción (sin notas médicas). */
export interface Turno {
  id_turno: number;
  fecha: string;
  hora: string;
  estado: EstadoTurno;
  motivo_consulta: string;
  id_paciente: number;
  paciente: string;
  paciente_dni: string;
  obra_social: string | null;
  id_medico: number;
  medico: string;
  especialidad: string;
}

export interface TurnoAgendaMedico {
  id_turno: number;
  fecha: string;
  hora: string;
  estado: EstadoTurno;
  motivo_consulta: string;
  /** Privadas del médico: nunca se muestran al paciente. */
  notas_medicas: string | null;
  /** Las lee el paciente en «Mis turnos» cuando el turno está atendido. */
  indicaciones_paciente: string | null;
  id_paciente: number;
  paciente: string;
  paciente_dni: string;
  obra_social: string | null;
  telefono: string | null;
}

/** Un paciente del médico de la sesión en la búsqueda (GET /api/medico/pacientes). */
export interface PacienteDelMedico {
  id_paciente: number;
  paciente: string;
  paciente_dni: string;
  obra_social: string | null;
  /** Fecha (YYYY-MM-DD) del turno más reciente de ese paciente con este médico. */
  ultimo_turno: string;
  cantidad_turnos: number;
}

export interface TurnoPaciente {
  id_turno: number;
  fecha: string;
  hora: string;
  estado: EstadoTurno;
  motivo_consulta: string;
  /** Solo en turnos atendidos (en los demás, null). Nunca incluye las notas médicas. */
  indicaciones_paciente: string | null;
  medico_nombre: string;
  medico_apellido: string;
  medico_especialidad: string;
}

/** Un día del resumen mensual (GET /api/turnos/resumen). */
export type ConteoDia = Record<'total' | EstadoTurno, number>;

export interface Horario {
  hora: string;
  estado: 'libre' | 'ocupado' | 'pasado';
}

export interface MedicoCatalogo {
  id_medico: number;
  nombre: string;
  apellido: string;
  especialidad: string;
}

export interface PacienteCatalogo {
  id_paciente: number;
  nombre: string;
  apellido: string;
  dni: string;
  obra_social: string | null;
}

/** Roles que recepción puede dar a una cuenta nueva desde Configuración. */
export type RolPersonal = 'medico' | 'recepcionista';

export interface UsuarioGestion {
  id_usuario: number;
  nombre: string;
  apellido: string;
  dni: string;
  email: string;
  rol: Rol;
  estado: 'activo' | 'inactivo';
  especialidad: string | null;
  matricula: string | null;
  obra_social: string | null;
  telefono: string | null;
  /** Solo en el detalle (GET /api/usuarios/:id). */
  direccion?: string | null;
  fecha_nacimiento?: string | null;
  genero?: string | null;
  gestionable: boolean;
}

export interface ListadoUsuarios {
  usuarios: UsuarioGestion[];
  total: number;
  pagina: number;
  por_pagina: number;
  paginas: number;
  especialidades: string[];
}
