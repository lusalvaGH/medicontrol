import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { misTurnos } from '../../api/servicios';
import type { TurnoPaciente } from '../../api/tipos';
import { MisTurnos } from './MisTurnos';

const turno = (extra: Partial<TurnoPaciente>): TurnoPaciente => ({
  id_turno: 1,
  fecha: '2020-03-10',
  hora: '09:00',
  estado: 'atendido',
  motivo_consulta: 'Dolor de cabeza',
  indicaciones_paciente: null,
  medico_nombre: 'Maria',
  medico_apellido: 'Garcia',
  medico_especialidad: 'Clínica',
  ...extra,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Mis turnos: indicaciones del médico', () => {
  it('la tabla no repite el motivo ni las indicaciones: quedan solo en «Ver detalle»', async () => {
    vi.spyOn(misTurnos, 'delPaciente').mockResolvedValue({
      turnos: [
        turno({ id_turno: 1, indicaciones_paciente: 'Ibuprofeno 400 mg cada 8 h.\nControl en 2 semanas.' }),
        // Aunque llegara texto en otro estado, la pantalla no lo muestra (el backend ya lo omite)
        turno({ id_turno: 2, fecha: '2020-03-11', estado: 'cancelado', motivo_consulta: 'Control', indicaciones_paciente: 'No debería verse.' }),
        turno({ id_turno: 3, fecha: '2020-03-12', motivo_consulta: 'Chequeo' }),
      ],
    });
    render(<MisTurnos />);
    await screen.findAllByRole('button', { name: /^Ver detalle del turno/ });

    expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Fecha', 'Hora', 'Médico', 'Estado', 'Detalle']);
    for (const texto of ['Dolor de cabeza', 'Chequeo', /Ibuprofeno/, 'No debería verse.']) {
      expect(screen.queryByText(texto)).toBeNull();
    }
    expect(document.querySelectorAll('.indicaciones-paciente')).toHaveLength(0);
    // Solo lectura: sin campos de edición; los únicos botones son «Ver detalle», uno por turno
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Ver detalle', 'Ver detalle', 'Ver detalle']);
  });

  it('«Ver detalle» abre el turno con las indicaciones en letra grande y se cierra sin cambiar nada', async () => {
    vi.spyOn(misTurnos, 'delPaciente').mockResolvedValue({ turnos: [turno({ indicaciones_paciente: 'Ibuprofeno 400 mg cada 8 h.\nControl en 2 semanas.' })] });
    render(<MisTurnos />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalle del turno del mar 10/03/2020 a las 09:00' }));

    const ventana = screen.getByRole('dialog', { name: 'Detalle del turno' });
    expect(within(ventana).getByText(/Martes 10 de marzo de 2020 — 09:00/)).toBeTruthy();
    expect(within(ventana).getByText('Dolor de cabeza')).toBeTruthy();
    expect(within(ventana).getByText(/Maria Garcia/)).toBeTruthy();
    const recuadro = within(ventana).getByText(/Ibuprofeno 400 mg cada 8 h\./).closest('.indicaciones-grande');
    expect(recuadro).toBeTruthy();
    // Solo lectura también en el detalle
    expect(within(ventana).queryAllByRole('textbox')).toHaveLength(0);

    fireEvent.click(within(ventana).getByRole('button', { name: 'Volver' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['atendido sin indicaciones', { estado: 'atendido' as const }, 'Tu médico todavía no cargó indicaciones para este turno.'],
    ['cancelado (aunque llegara texto)', { estado: 'cancelado' as const, indicaciones_paciente: 'No debería verse.' }, 'Este turno fue cancelado: no tiene indicaciones.'],
    ['pendiente', { estado: 'pendiente' as const, fecha: '2099-01-05' }, 'Las indicaciones de tu médico aparecen acá cuando el turno está Atendido.'],
  ])('detalle de un turno %s explica por qué no hay indicaciones', async (_caso, extra, mensaje) => {
    vi.spyOn(misTurnos, 'delPaciente').mockResolvedValue({ turnos: [turno(extra)] });
    render(<MisTurnos />);
    fireEvent.click(await screen.findByRole('button', { name: /^Ver detalle del turno/ }));
    const ventana = screen.getByRole('dialog', { name: 'Detalle del turno' });
    expect(within(ventana).getByText(mensaje)).toBeTruthy();
    expect(within(ventana).queryByText('No debería verse.')).toBeNull();
    expect(ventana.querySelector('.indicaciones-grande')).toBeNull();
  });

  it('un texto con HTML se muestra como texto, sin interpretarlo', async () => {
    vi.spyOn(misTurnos, 'delPaciente').mockResolvedValue({ turnos: [turno({ indicaciones_paciente: '<img src=x onerror="alert(1)"> Reposo' })] });
    render(<MisTurnos />);
    fireEvent.click(await screen.findByRole('button', { name: /^Ver detalle del turno/ }));
    expect(within(screen.getByRole('dialog')).getByText('<img src=x onerror="alert(1)"> Reposo')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });
});
