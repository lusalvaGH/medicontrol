import { cleanup, render, screen, within } from '@testing-library/react';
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
  it('se muestran debajo del motivo, solo en turnos atendidos y sin controles para editar', async () => {
    vi.spyOn(misTurnos, 'delPaciente').mockResolvedValue({
      turnos: [
        turno({ id_turno: 1, indicaciones_paciente: 'Ibuprofeno 400 mg cada 8 h.\nControl en 2 semanas.' }),
        // Aunque llegara texto en otro estado, la pantalla no lo muestra (el backend ya lo omite)
        turno({ id_turno: 2, fecha: '2020-03-11', estado: 'cancelado', motivo_consulta: 'Control', indicaciones_paciente: 'No debería verse.' }),
        turno({ id_turno: 3, fecha: '2020-03-12', motivo_consulta: 'Chequeo' }),
      ],
    });
    render(<MisTurnos />);

    const texto = await screen.findByText(/Ibuprofeno 400 mg cada 8 h\./);
    const recuadro = texto.closest('.indicaciones-paciente') as HTMLElement;
    expect(recuadro).toBeTruthy();
    expect(within(recuadro).getByText('Indicaciones del médico')).toBeTruthy();
    // Va en la misma celda que el motivo
    expect(recuadro.closest('td')?.textContent).toContain('Dolor de cabeza');
    expect(screen.queryByText('No debería verse.')).toBeNull();
    // Un turno atendido sin indicaciones no muestra el recuadro
    expect(document.querySelectorAll('.indicaciones-paciente')).toHaveLength(1);
    // Solo lectura: la pantalla no tiene campos ni botones de edición
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('un texto con HTML se muestra como texto, sin interpretarlo', async () => {
    vi.spyOn(misTurnos, 'delPaciente').mockResolvedValue({ turnos: [turno({ indicaciones_paciente: '<img src=x onerror="alert(1)"> Reposo' })] });
    render(<MisTurnos />);
    expect(await screen.findByText('<img src=x onerror="alert(1)"> Reposo')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });
});
