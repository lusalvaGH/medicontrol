import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { auth } from '../api/servicios';
import { RutaProtegida } from '../sesion/RutaProtegida';
import { ProveedorSesion } from '../sesion/SesionContexto';
import { Marco } from './Marco';

function montar(ruta: string) {
  vi.spyOn(auth, 'usuarioActual').mockResolvedValue({ id_usuario: 1, nombre: 'Elena', apellido: 'Martínez', email: 'operador@demo.test', rol: 'recepcionista', debe_cambiar_contrasena: false });
  render(
    <ProveedorSesion>
      <MemoryRouter initialEntries={[ruta]}>
        <Routes>
          <Route element={<RutaProtegida roles={['recepcionista']} />}>
            <Route element={<Marco />}>
              <Route path="*" element={<p>pantalla</p>} />
            </Route>
          </Route>
        </Routes>
      </MemoryRouter>
    </ProveedorSesion>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Menú de recepción', () => {
  it('no repite «Nuevo turno»: se registra desde la agenda', async () => {
    montar('/recepcion/agenda/dia');
    const menu = await screen.findByRole('navigation', { name: 'Principal' });
    expect(within(menu).getAllByRole('link').map((a) => a.textContent)).toEqual(['Agenda', 'Pacientes', 'Configuración', 'Mi cuenta']);
    expect(within(menu).getByRole('link', { name: 'Agenda' }).className).toBe('active');
  });

  it('en la pantalla de nuevo turno queda marcada «Agenda»', async () => {
    montar('/recepcion/turnos/nuevo?fecha=2030-06-14');
    const menu = await screen.findByRole('navigation', { name: 'Principal' });
    expect(within(menu).getByRole('link', { name: 'Agenda' }).className).toBe('active');
    expect(within(menu).getByRole('link', { name: 'Pacientes' }).className).not.toBe('active');
  });

  it('si el nuevo turno se abrió desde Pacientes, queda marcada «Pacientes»', async () => {
    montar('/recepcion/turnos/nuevo?dni=30111222&origen=pacientes');
    const menu = await screen.findByRole('navigation', { name: 'Principal' });
    expect(within(menu).getByRole('link', { name: 'Pacientes' }).className).toBe('active');
    expect(within(menu).getByRole('link', { name: 'Agenda' }).className).not.toBe('active');
  });
});
