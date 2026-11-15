import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { misTurnos } from '../../api/servicios';
import type { TurnoAgendaMedico } from '../../api/tipos';
import { AgendaMedico } from './AgendaMedico';

const turno = (extra: Partial<TurnoAgendaMedico> = {}): TurnoAgendaMedico => ({
  id_turno: 7,
  fecha: '2026-11-20',
  hora: '10:00',
  estado: 'confirmado',
  motivo_consulta: 'Control',
  notas_medicas: null,
  indicaciones_paciente: null,
  id_paciente: 3,
  paciente: 'Ana Paz',
  paciente_dni: '30111222',
  obra_social: 'OSDE',
  telefono: null,
  ...extra,
});

function montar() {
  render(
    <MemoryRouter initialEntries={['/medico/agenda?fecha=2026-11-20']}>
      <AgendaMedico />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Agenda del médico', () => {
  it('el total no cuenta los cancelados', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [turno(), turno({ id_turno: 8, hora: '11:00', estado: 'cancelado' })] });
    montar();
    const resumen = await screen.findByLabelText('Turnos por estado');
    expect(resumen.textContent).toContain('Total: 1');
    expect(resumen.textContent).toContain('Cancelado: 1');
  });

  it('guarda las notas de un turno y vuelve a cargar la agenda', async () => {
    const agenda = vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [turno()] });
    const guardar = vi.spyOn(misTurnos, 'guardarNotas').mockResolvedValue({ id_turno: 7, notas_medicas: 'Presión normal.' });
    montar();

    fireEvent.click(await screen.findByRole('button', { name: 'Notas del turno de Ana Paz a las 10:00' }));
    const ventana = await screen.findByRole('dialog');
    fireEvent.change(within(ventana).getByLabelText('Notas médicas (privadas)'), { target: { value: 'Presión normal.' } });
    fireEvent.click(within(ventana).getByRole('button', { name: 'Guardar notas' }));

    await waitFor(() => expect(screen.getByText(/Notas guardadas: Ana Paz/)).toBeTruthy());
    expect(guardar).toHaveBeenCalledWith(7, 'Presión normal.');
    expect(agenda).toHaveBeenCalledTimes(2);
  });

  it('el historial pide solo los turnos de ese paciente con el médico', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [turno()] });
    const historial = vi.spyOn(misTurnos, 'historial').mockResolvedValue({
      paciente: { id_paciente: 3, paciente: 'Ana Paz', paciente_dni: '30111222', obra_social: 'OSDE' },
      turnos: [{ id_turno: 2, fecha: '2026-10-01', hora: '09:00', estado: 'atendido', motivo_consulta: 'Primera consulta', notas_medicas: 'Sin novedades.', indicaciones_paciente: 'Reposo 48 h.' }],
    });
    montar();

    fireEvent.click(await screen.findByRole('button', { name: 'Historial de Ana Paz' }));
    const ventana = await screen.findByRole('dialog');
    expect(await within(ventana).findByText('Primera consulta')).toBeTruthy();
    expect(within(ventana).getByText('Notas: Sin novedades.')).toBeTruthy();
    expect(within(ventana).getByText('Reposo 48 h.')).toBeTruthy();
    expect(historial).toHaveBeenCalledWith(3);
  });

  it('indicaciones: solo en turnos En curso o Atendidos, con su propia ruta y el aviso de que las lee el paciente', async () => {
    const agenda = vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({
      fecha: '2026-11-20',
      turnos: [
        turno(),
        turno({ id_turno: 8, hora: '11:00', estado: 'atendido', notas_medicas: 'Interna.', indicaciones_paciente: 'Ibuprofeno 400 mg cada 8 h.' }),
        turno({ id_turno: 9, hora: '12:00', estado: 'en_curso', paciente: 'Juan Sosa' }),
      ],
    });
    const notas = vi.spyOn(misTurnos, 'guardarNotas');
    const guardar = vi.spyOn(misTurnos, 'guardarIndicaciones').mockResolvedValue({ id_turno: 8, indicaciones_paciente: 'Control en 2 semanas.' });
    montar();

    // El turno confirmado no ofrece indicaciones; el en curso y el atendido sí
    await screen.findByRole('button', { name: 'Notas del turno de Ana Paz a las 10:00' });
    expect(screen.queryByRole('button', { name: 'Indicaciones para Ana Paz del turno de las 10:00' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Indicaciones para Juan Sosa del turno de las 12:00' }).textContent).toBe('Agregar indicaciones');
    // Notas e indicaciones se muestran separadas
    expect(screen.getByText('Notas: Interna.')).toBeTruthy();
    expect(screen.getByText('Ibuprofeno 400 mg cada 8 h.').closest('.indicaciones-paciente')).toBeTruthy();

    const boton = screen.getByRole('button', { name: 'Indicaciones para Ana Paz del turno de las 11:00' });
    expect(boton.textContent).toBe('Editar indicaciones');
    fireEvent.click(boton);
    const ventana = await screen.findByRole('dialog');
    expect(within(ventana).getByText(/El paciente va a leer este texto/)).toBeTruthy();
    const campo = within(ventana).getByLabelText('Indicaciones para el paciente') as HTMLTextAreaElement;
    expect(campo.value).toBe('Ibuprofeno 400 mg cada 8 h.');
    fireEvent.change(campo, { target: { value: 'Control en 2 semanas.' } });
    fireEvent.click(within(ventana).getByRole('button', { name: 'Guardar indicaciones' }));

    await waitFor(() => expect(screen.getByText(/Indicaciones guardadas: Ana Paz — 11:00/)).toBeTruthy());
    expect(guardar).toHaveBeenCalledWith(8, 'Control en 2 semanas.');
    expect(notas).not.toHaveBeenCalled();
    expect(agenda).toHaveBeenCalledTimes(2);
  });

  it('las notas se guardan por su ruta sin tocar las indicaciones', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [turno({ estado: 'atendido', indicaciones_paciente: 'Reposo.' })] });
    const notas = vi.spyOn(misTurnos, 'guardarNotas').mockResolvedValue({ id_turno: 7, notas_medicas: 'Interna.' });
    const indicaciones = vi.spyOn(misTurnos, 'guardarIndicaciones');
    montar();
    fireEvent.click(await screen.findByRole('button', { name: 'Notas del turno de Ana Paz a las 10:00' }));
    const ventana = await screen.findByRole('dialog');
    expect((within(ventana).getByLabelText('Notas médicas (privadas)') as HTMLTextAreaElement).value).toBe('');
    fireEvent.change(within(ventana).getByLabelText('Notas médicas (privadas)'), { target: { value: 'Interna.' } });
    fireEvent.click(within(ventana).getByRole('button', { name: 'Guardar notas' }));
    await waitFor(() => expect(notas).toHaveBeenCalledWith(7, 'Interna.'));
    expect(indicaciones).not.toHaveBeenCalled();
  });
});
