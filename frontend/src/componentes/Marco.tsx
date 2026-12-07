import { useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import type { Rol } from '../api/tipos';
import { useSesion, useUsuario } from '../sesion/SesionContexto';

/** Nuevo turno no tiene ítem propio: se abre con «Registrar turno» desde la agenda o desde Pacientes. */
const enNuevoTurno = (pathname: string) => pathname.startsWith('/recepcion/turnos/nuevo');
const desdePacientes = (busqueda: URLSearchParams) => busqueda.get('origen') === 'pacientes';

/** `tambien`: otras pantallas en las que el ítem queda marcado como activo. */
const MENU: Record<Rol, { a: string; texto: string; conSubrutas?: boolean; tambien?: (pathname: string, busqueda: URLSearchParams) => boolean }[]> = {
  recepcionista: [
    // Activo en Día, Semana y Mes, y en Nuevo turno abierto desde la agenda
    { a: '/recepcion/agenda', texto: 'Agenda', conSubrutas: true, tambien: (p, b) => enNuevoTurno(p) && !desdePacientes(b) },
    // Activo también en Nuevo turno abierto desde Pacientes
    { a: '/recepcion/pacientes', texto: 'Pacientes', tambien: (p, b) => enNuevoTurno(p) && desdePacientes(b) },
    { a: '/recepcion/configuracion', texto: 'Configuración' },
    { a: '/mi-cuenta', texto: 'Mi cuenta' },
  ],
  // Como en PHP, médico y paciente tienen «Mi cuenta» para cambiar su contraseña
  medico: [
    { a: '/medico/agenda', texto: 'Mi agenda' },
    { a: '/mi-cuenta', texto: 'Mi cuenta' },
  ],
  paciente: [
    { a: '/paciente/turnos', texto: 'Mis turnos' },
    { a: '/mi-cuenta', texto: 'Mi cuenta' },
  ],
};

const NOMBRE_ROL: Record<Rol, string> = { recepcionista: 'Recepción', medico: 'Médico', paciente: 'Paciente' };

/** Encabezado con el menú del rol y el cierre de sesión, y el contenido de la pantalla. */
export function Marco() {
  const usuario = useUsuario();
  const { cerrarSesion } = useSesion();
  const navegar = useNavigate();
  const [cerrando, setCerrando] = useState(false);
  const [menuAbierto, setMenuAbierto] = useState(false);
  const { pathname, search } = useLocation();
  const busqueda = new URLSearchParams(search);

  const salir = async () => {
    setCerrando(true);
    await cerrarSesion();
    navegar('/login', { replace: true });
  };

  return (
    <div className="marco">
      <header className="encabezado">
        <div className="encabezado-fila">
          <span className="marca">MEDICONTROL</span>
          <button
            type="button"
            className="boton-menu"
            aria-expanded={menuAbierto}
            aria-controls="menu-principal"
            onClick={() => setMenuAbierto((v) => !v)}
          >
            Menú
          </button>
        </div>
        <nav id="menu-principal" className={`menu ${menuAbierto ? 'menu-abierto' : ''}`} aria-label="Principal">
          {MENU[usuario.rol].map((item) => (
            <NavLink
              key={item.a}
              to={item.a}
              end={!item.conSubrutas}
              className={({ isActive }) => (isActive || item.tambien?.(pathname, busqueda) ? 'active' : undefined)}
              onClick={() => setMenuAbierto(false)}
            >
              {item.texto}
            </NavLink>
          ))}
          <span className="usuario" title={usuario.email}>
            {usuario.nombre} {usuario.apellido} · {NOMBRE_ROL[usuario.rol]}
          </span>
          <button type="button" className="boton boton-secundario" onClick={salir} disabled={cerrando}>
            {cerrando ? 'Cerrando…' : 'Cerrar sesión'}
          </button>
        </nav>
      </header>
      <main className="contenido">
        <Outlet />
      </main>
    </div>
  );
}
