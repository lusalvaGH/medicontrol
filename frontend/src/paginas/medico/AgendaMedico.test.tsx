import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { ErrorApi } from '../../api/cliente';
import { misTurnos } from '../../api/servicios';
import type { PacienteDelMedico, TurnoAgendaMedico, TurnoHistorial } from '../../api/tipos';
import { AgendaMedico, pacientesDelDia } from './AgendaMedico';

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
  telefono: '341 555-0101',
  ...extra,
});

const historialDe = (turnos: Partial<TurnoHistorial>[]) => ({
  paciente: { id_paciente: 3, paciente: 'Ana Paz', paciente_dni: '30111222', obra_social: 'OSDE' },
  turnos: turnos.map(
    (t, i): TurnoHistorial => ({
      id_turno: 7 + i,
      fecha: '2026-11-20',
      hora: '10:00',
      estado: 'confirmado',
      motivo_consulta: 'Control',
      notas_medicas: null,
      indicaciones_paciente: null,
      ...t,
    }),
  ),
});

function montar(ruta = '/medico/agenda?fecha=2026-11-20') {
  render(
    <MemoryRouter initialEntries={[ruta]}>
      <AgendaMedico />
    </MemoryRouter>,
  );
}

const pestana = (nombre: string) => screen.getByRole('tab', { name: nombre });
const panel = () => screen.getByRole('region', { name: 'Paciente seleccionado' });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Agenda del médico: pacientes del día y panel del paciente', () => {
  it('el total no cuenta los cancelados', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({
      fecha: '2026-11-20',
      turnos: [turno(), turno({ id_turno: 8, hora: '11:00', estado: 'cancelado', id_paciente: 4, paciente: 'Juan Sosa' })],
    });
    montar();
    const resumen = await screen.findByLabelText('Turnos por estado');
    expect(resumen.textContent).toContain('Total: 1');
    expect(resumen.textContent).toContain('Cancelado: 1');
  });

  it('sin paciente elegido pide seleccionar uno y no consulta ningún historial', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [turno()] });
    const historial = vi.spyOn(misTurnos, 'historial');
    montar();
    await screen.findByRole('button', { name: /Ana Paz/ });
    expect(within(panel()).getByText(/Seleccioná un paciente/)).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(historial).not.toHaveBeenCalled();
  });

  it('agrupa por paciente: dos turnos del mismo paciente forman una sola entrada', () => {
    const lista = pacientesDelDia([
      turno(),
      turno({ id_turno: 8, hora: '15:00', estado: 'pendiente' }),
      turno({ id_turno: 9, hora: '11:00', id_paciente: 4, paciente: 'Juan Sosa' }),
    ]);
    expect(lista.map((p) => [p.paciente, p.turnos.map((t) => t.hora)])).toEqual([
      ['Ana Paz', ['10:00', '15:00']],
      ['Juan Sosa', ['11:00']],
    ]);
  });

  it('el buscador filtra por nombre sin acentos y por DNI con puntos', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({
      fecha: '2026-11-20',
      turnos: [turno(), turno({ id_turno: 9, hora: '11:00', id_paciente: 4, paciente: 'Martín Sosa', paciente_dni: '28999111' })],
    });
    montar();
    await screen.findByRole('button', { name: /Ana Paz/ });
    const buscador = screen.getByLabelText('Buscar paciente');
    fireEvent.change(buscador, { target: { value: 'martin' } });
    expect(screen.queryByRole('button', { name: /Ana Paz/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Martín Sosa/ })).toBeTruthy();
    fireEvent.change(buscador, { target: { value: '30.111.222' } });
    expect(screen.getByRole('button', { name: /Ana Paz/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Martín Sosa/ })).toBeNull();
    fireEvent.change(buscador, { target: { value: 'nadie' } });
    expect(screen.getByText('Ningún paciente coincide con la búsqueda.')).toBeTruthy();
  });

  it('al elegir un paciente muestra sus datos y las tres secciones; el historial no muestra notas ni indicaciones', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [turno()] });
    const historial = vi
      .spyOn(misTurnos, 'historial')
      .mockResolvedValue(historialDe([{ motivo_consulta: 'Primera consulta', estado: 'atendido', notas_medicas: 'Interna.', indicaciones_paciente: 'Reposo 48 h.' }]));
    montar();
    fireEvent.click(await screen.findByRole('button', { name: /Ana Paz/ }));

    expect(await within(panel()).findByText('Primera consulta')).toBeTruthy();
    expect(within(panel()).getByRole('heading', { name: 'Ana Paz' })).toBeTruthy();
    expect(within(panel()).getByText(/DNI 30111222 · OSDE · Tel\. 341 555-0101/)).toBeTruthy();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Historial clínico', 'Notas médicas', 'Indicaciones']);
    expect(pestana('Historial clínico').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: /Ana Paz/ }).getAttribute('aria-pressed')).toBe('true');
    // El historial clínico no mezcla los textos de las otras secciones
    expect(within(panel()).queryByText('Interna.')).toBeNull();
    expect(within(panel()).queryByText('Reposo 48 h.')).toBeNull();
    expect(historial).toHaveBeenCalledWith(3);
  });

  it('cambiar de sección conserva el paciente y no vuelve a consultar el historial', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [turno()] });
    const historial = vi
      .spyOn(misTurnos, 'historial')
      .mockResolvedValue(historialDe([{ estado: 'atendido', notas_medicas: 'Interna.', indicaciones_paciente: 'Reposo 48 h.' }]));
    montar('/medico/agenda?fecha=2026-11-20&paciente=3');
    await within(panel()).findByRole('heading', { name: 'Ana Paz' });

    fireEvent.click(pestana('Notas médicas'));
    expect(await within(panel()).findByText('Interna.')).toBeTruthy();
    expect(within(panel()).queryByText('Reposo 48 h.')).toBeNull();

    fireEvent.click(pestana('Indicaciones'));
    expect(await within(panel()).findByText('Reposo 48 h.')).toBeTruthy();
    expect(within(panel()).queryByText('Interna.')).toBeNull();
    expect(within(panel()).getByRole('heading', { name: 'Ana Paz' })).toBeTruthy();
    expect(historial).toHaveBeenCalledTimes(1);
  });

  it('notas médicas: se guardan por su propia ruta y el panel se actualiza sin perder el paciente', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [turno()] });
    const historial = vi.spyOn(misTurnos, 'historial').mockResolvedValue(historialDe([{ estado: 'confirmado' }]));
    const notas = vi.spyOn(misTurnos, 'guardarNotas').mockResolvedValue({ id_turno: 7, notas_medicas: 'Presión normal.' });
    const indicaciones = vi.spyOn(misTurnos, 'guardarIndicaciones');
    montar('/medico/agenda?fecha=2026-11-20&paciente=3&seccion=notas');

    fireEvent.click(await screen.findByRole('button', { name: /^Notas del turno del/ }));
    const ventana = await screen.findByRole('dialog');
    expect(within(ventana).getByText(/solo las ves vos/)).toBeTruthy();
    fireEvent.change(within(ventana).getByLabelText('Notas médicas (privadas)'), { target: { value: 'Presión normal.' } });
    fireEvent.click(within(ventana).getByRole('button', { name: 'Guardar notas' }));

    await waitFor(() => expect(screen.getByText(/Notas guardadas: turno del/)).toBeTruthy());
    expect(notas).toHaveBeenCalledWith(7, 'Presión normal.');
    expect(indicaciones).not.toHaveBeenCalled();
    expect(historial).toHaveBeenCalledTimes(2);
    expect(pestana('Notas médicas').getAttribute('aria-selected')).toBe('true');
    expect(within(panel()).getByRole('heading', { name: 'Ana Paz' })).toBeTruthy();
  });

  it('indicaciones: solo en turnos En curso o Atendidos, por su propia ruta y con el aviso para el paciente', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [turno()] });
    vi.spyOn(misTurnos, 'historial').mockResolvedValue(
      historialDe([
        { id_turno: 7, estado: 'atendido', indicaciones_paciente: 'Ibuprofeno 400 mg.' },
        { id_turno: 8, estado: 'pendiente', fecha: '2026-11-27', hora: '09:00' },
      ]),
    );
    const notas = vi.spyOn(misTurnos, 'guardarNotas');
    const guardar = vi.spyOn(misTurnos, 'guardarIndicaciones').mockResolvedValue({ id_turno: 7, indicaciones_paciente: 'Control en 2 semanas.' });
    montar('/medico/agenda?fecha=2026-11-20&paciente=3&seccion=indicaciones');

    expect(await within(panel()).findByText('Ibuprofeno 400 mg.')).toBeTruthy();
    expect(within(panel()).getByText(/El paciente lee estas indicaciones/)).toBeTruthy();
    // El turno pendiente no ofrece cargar indicaciones
    expect(within(panel()).getAllByRole('button', { name: /^Indicaciones del turno del/ })).toHaveLength(1);
    expect(within(panel()).getByText('Se cargan cuando el turno está En curso o Atendido.')).toBeTruthy();

    fireEvent.click(within(panel()).getByRole('button', { name: /^Indicaciones del turno del/ }));
    const ventana = await screen.findByRole('dialog');
    const campo = within(ventana).getByLabelText('Indicaciones para el paciente') as HTMLTextAreaElement;
    expect(campo.value).toBe('Ibuprofeno 400 mg.');
    fireEvent.change(campo, { target: { value: 'Control en 2 semanas.' } });
    fireEvent.click(within(ventana).getByRole('button', { name: 'Guardar indicaciones' }));

    await waitFor(() => expect(screen.getByText(/Indicaciones guardadas: turno del/)).toBeTruthy());
    expect(guardar).toHaveBeenCalledWith(7, 'Control en 2 semanas.');
    expect(notas).not.toHaveBeenCalled();
  });

  it('un paciente que no es de este médico muestra el rechazo del backend y ningún dato', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [turno()] });
    vi.spyOn(misTurnos, 'historial').mockRejectedValue(new ErrorApi(404, 'PACIENTE_NO_ENCONTRADO', 'No hay turnos de ese paciente en tu agenda.'));
    montar('/medico/agenda?fecha=2026-11-20&paciente=99');
    expect(await within(panel()).findByText('No hay turnos de ese paciente en tu agenda.')).toBeTruthy();
    expect(within(panel()).queryByRole('heading')).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
  });
});

describe('Agenda del médico: buscador entre todos sus pacientes', () => {
  const encontrado = (extra: Partial<PacienteDelMedico> = {}): PacienteDelMedico => ({
    id_paciente: 12,
    paciente: 'Laura Pérez',
    paciente_dni: '27444555',
    obra_social: null,
    ultimo_turno: '2026-10-02',
    cantidad_turnos: 3,
    ...extra,
  });
  const buscador = () => screen.getByLabelText('Buscar en todos mis pacientes', { selector: 'input' });
  const resultados = () => screen.queryByRole('list', { name: 'Resultados de la búsqueda' });

  it('busca mientras se escribe y muestra datos claros de cada paciente', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [] });
    const buscar = vi.spyOn(misTurnos, 'buscarPacientes').mockResolvedValue({ pacientes: [encontrado()] });
    montar();
    fireEvent.change(buscador(), { target: { value: 'pérez' } });

    const lista = await screen.findByRole('list', { name: 'Resultados de la búsqueda' });
    expect(within(lista).getByText('Laura Pérez')).toBeTruthy();
    expect(within(lista).getByText('DNI 27444555 · Sin obra social')).toBeTruthy();
    expect(within(lista).getByText(/Último turno: .* 02\/10\/2026 · 3 turnos con vos/)).toBeTruthy();
    expect(screen.getByText(/1 paciente encontrado/)).toBeTruthy();
    // Se pide una sola vez, cuando el médico deja de escribir
    expect(buscar).toHaveBeenCalledTimes(1);
    expect(buscar).toHaveBeenCalledWith('pérez');
  });

  it('busca por DNI escrito con puntos', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [] });
    const buscar = vi.spyOn(misTurnos, 'buscarPacientes').mockResolvedValue({ pacientes: [encontrado()] });
    montar();
    fireEvent.change(buscador(), { target: { value: '27.444.555' } });
    await screen.findByRole('list', { name: 'Resultados de la búsqueda' });
    expect(buscar).toHaveBeenCalledWith('27444555');
  });

  it('al elegir un paciente que no está en la agenda del día abre su panel en las notas médicas', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [turno()] });
    vi.spyOn(misTurnos, 'buscarPacientes').mockResolvedValue({ pacientes: [encontrado()] });
    const historial = vi.spyOn(misTurnos, 'historial').mockResolvedValue({
      paciente: { id_paciente: 12, paciente: 'Laura Pérez', paciente_dni: '27444555', obra_social: null },
      turnos: historialDe([{ fecha: '2026-10-02', estado: 'atendido', notas_medicas: 'Control de presión: normal.' }]).turnos,
    });
    montar();
    fireEvent.change(buscador(), { target: { value: 'laura' } });
    fireEvent.click(await screen.findByRole('button', { name: /Laura Pérez/ }));

    expect(await within(panel()).findByText('Control de presión: normal.')).toBeTruthy();
    expect(within(panel()).getByRole('heading', { name: 'Laura Pérez' })).toBeTruthy();
    expect(pestana('Notas médicas').getAttribute('aria-selected')).toBe('true');
    expect(historial).toHaveBeenCalledWith(12);
    // La búsqueda se limpia y la lista del día sigue igual
    expect((buscador() as HTMLInputElement).value).toBe('');
    expect(resultados()).toBeNull();
    expect(screen.getByRole('button', { name: /Ana Paz/ })).toBeTruthy();
  });

  it('Enter abre el primer resultado', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [] });
    vi.spyOn(misTurnos, 'buscarPacientes').mockResolvedValue({ pacientes: [encontrado(), encontrado({ id_paciente: 13, paciente: 'Luis Pérez' })] });
    const historial = vi.spyOn(misTurnos, 'historial').mockResolvedValue(historialDe([{}]));
    montar();
    fireEvent.change(buscador(), { target: { value: 'pérez' } });
    await screen.findByRole('list', { name: 'Resultados de la búsqueda' });
    fireEvent.keyDown(buscador(), { key: 'Enter' });
    await waitFor(() => expect(historial).toHaveBeenCalledWith(12));
  });

  it('sin resultados muestra un mensaje claro', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [] });
    vi.spyOn(misTurnos, 'buscarPacientes').mockResolvedValue({ pacientes: [] });
    montar();
    fireEvent.change(buscador(), { target: { value: 'Zárate' } });
    expect(await screen.findByText(/No encontramos pacientes tuyos que coincidan con «Zárate»/)).toBeTruthy();
    expect(resultados()).toBeNull();
  });

  it('con un solo carácter no busca y pide escribir más', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [] });
    const buscar = vi.spyOn(misTurnos, 'buscarPacientes');
    montar();
    fireEvent.change(buscador(), { target: { value: 'a' } });
    expect(screen.getByText('Escribí al menos 2 caracteres para buscar.')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 400));
    expect(buscar).not.toHaveBeenCalled();
  });

  it('Escape borra la búsqueda y oculta los resultados', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [] });
    vi.spyOn(misTurnos, 'buscarPacientes').mockResolvedValue({ pacientes: [encontrado()] });
    montar();
    fireEvent.change(buscador(), { target: { value: 'laura' } });
    await screen.findByRole('list', { name: 'Resultados de la búsqueda' });
    fireEvent.keyDown(buscador(), { key: 'Escape' });
    expect((buscador() as HTMLInputElement).value).toBe('');
    expect(resultados()).toBeNull();
  });

  it('si la búsqueda falla muestra el error con la opción de reintentar', async () => {
    vi.spyOn(misTurnos, 'agendaMedico').mockResolvedValue({ fecha: '2026-11-20', turnos: [] });
    vi.spyOn(misTurnos, 'buscarPacientes').mockRejectedValue(new ErrorApi(400, 'BUSQUEDA_INVALIDA', 'La búsqueda es demasiado larga.'));
    montar();
    fireEvent.change(buscador(), { target: { value: 'laura' } });
    expect(await screen.findByText('La búsqueda es demasiado larga.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
  });
});
