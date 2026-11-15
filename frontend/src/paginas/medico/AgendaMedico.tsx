import { useId, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { misTurnos } from '../../api/servicios';
import type { EstadoTurno, TurnoAgendaMedico } from '../../api/tipos';
import { Ventana } from '../../calendario/Ventana';
import { Cargando, MensajeError, Vacio, mensajeDeError } from '../../componentes/Estados';
import { EtiquetaEstado, ResumenEstados } from '../../componentes/Turnos';
import { fechaLegible, hoyEnClinica, sumarDias } from '../../utilidades/fechas';
import { useDatos } from '../../utilidades/useDatos';

/** Mismos límites que el backend (NOTAS_MAXIMO e INDICACIONES_MAXIMO en mis-turnos.controller.ts). */
const NOTAS_MAXIMO = 5000;
const INDICACIONES_MAXIMO = 5000;
/** Estados en los que se cargan indicaciones (ESTADOS_CON_INDICACIONES del backend, que vuelve a validarlo). */
const ESTADOS_CON_INDICACIONES: readonly EstadoTurno[] = ['en_curso', 'atendido'];

type Texto = 'notas' | 'indicaciones';
const TEXTOS: Record<Texto, { titulo: string; etiqueta: string; ayuda: string; maximo: number; guardado: string }> = {
  notas: {
    titulo: 'Notas',
    etiqueta: 'Notas médicas (privadas)',
    ayuda: 'Las notas solo las ves vos: el paciente y recepción no las ven. Si dejás el texto vacío, se borran.',
    maximo: NOTAS_MAXIMO,
    guardado: 'Notas guardadas',
  },
  indicaciones: {
    titulo: 'Indicaciones para el paciente',
    etiqueta: 'Indicaciones para el paciente',
    ayuda:
      'El paciente va a leer este texto en «Mis turnos» cuando el turno esté Atendido: medicación y dosis, cuidados en casa, recomendaciones y próximos controles. No escribas acá notas internas. Si dejás el texto vacío, se borran.',
    maximo: INDICACIONES_MAXIMO,
    guardado: 'Indicaciones guardadas',
  },
};

/**
 * Agenda del día del médico de la sesión (GET /api/medico/agenda), como panel/medico.php: los
 * turnos con los datos del paciente, las notas médicas de cada turno (las escribe solo este
 * médico), las indicaciones para el paciente (En curso o Atendido) y el historial de cada paciente
 * con este médico. Las notas no las ven recepción ni el paciente; las indicaciones las lee el
 * paciente en sus turnos atendidos.
 */
export function AgendaMedico() {
  const [parametros, setParametros] = useSearchParams();
  const fecha = parametros.get('fecha') || hoyEnClinica();
  const { datos, error, cargando, recargar } = useDatos(() => misTurnos.agendaMedico(fecha), [fecha]);
  const irA = (nueva: string) => setParametros({ fecha: nueva });
  const [editando, setEditando] = useState<{ turno: TurnoAgendaMedico; tipo: Texto } | null>(null);
  const [historialDe, setHistorialDe] = useState<TurnoAgendaMedico | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  return (
    <section>
      <h1>Mi agenda · {fechaLegible(fecha)}</h1>
      <div className="tarjeta fila">
        <button type="button" className="boton boton-secundario" onClick={() => irA(sumarDias(fecha, -1))} aria-label="Día anterior">
          ←
        </button>
        <label className="campo">
          <span>Fecha</span>
          <input type="date" value={fecha} onChange={(e) => e.target.value && irA(e.target.value)} />
        </label>
        <button type="button" className="boton boton-secundario" onClick={() => irA(sumarDias(fecha, 1))} aria-label="Día siguiente">
          →
        </button>
        <button type="button" className="boton boton-secundario" onClick={() => irA(hoyEnClinica())}>
          Hoy
        </button>
      </div>

      {aviso && (
        <div className="aviso aviso-exito" role="status">
          {aviso}
        </div>
      )}
      {cargando && <Cargando />}
      {!cargando && error !== null && <MensajeError error={error} alReintentar={recargar} />}
      {!cargando && datos && datos.turnos.length === 0 && <Vacio>No tenés turnos para esta fecha.</Vacio>}
      {!cargando && datos && datos.turnos.length > 0 && (
        <>
          <ResumenEstados turnos={datos.turnos} />
          <table className="tabla">
            <thead>
              <tr>
                <th>Hora</th>
                <th>Paciente</th>
                <th>Motivo y notas</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {datos.turnos.map((t) => (
                <tr key={t.id_turno}>
                  <td data-etiqueta="Hora">
                    <strong>{t.hora}</strong>
                  </td>
                  <td data-etiqueta="Paciente">
                    {t.paciente}
                    <div className="secundario">
                      DNI {t.paciente_dni} · {t.obra_social ?? 'Sin obra social'}
                      {t.telefono && <> · Tel. {t.telefono}</>}
                    </div>
                  </td>
                  <td data-etiqueta="Motivo y notas">
                    {t.motivo_consulta}
                    {t.notas_medicas && <p className="notas secundario">Notas: {t.notas_medicas}</p>}
                    {t.indicaciones_paciente && <Indicaciones texto={t.indicaciones_paciente} />}
                  </td>
                  <td data-etiqueta="Estado">
                    <EtiquetaEstado estado={t.estado} />
                  </td>
                  <td data-etiqueta="Acciones">
                    <div className="fila">
                      <button
                        type="button"
                        className="boton boton-secundario boton-chico"
                        onClick={() => setEditando({ turno: t, tipo: 'notas' })}
                        aria-label={`Notas del turno de ${t.paciente} a las ${t.hora}`}
                      >
                        {t.notas_medicas ? 'Editar notas' : 'Agregar notas'}
                      </button>
                      {ESTADOS_CON_INDICACIONES.includes(t.estado) && (
                        <button
                          type="button"
                          className="boton boton-secundario boton-chico"
                          onClick={() => setEditando({ turno: t, tipo: 'indicaciones' })}
                          aria-label={`Indicaciones para ${t.paciente} del turno de las ${t.hora}`}
                        >
                          {t.indicaciones_paciente ? 'Editar indicaciones' : 'Agregar indicaciones'}
                        </button>
                      )}
                      <button type="button" className="boton boton-secundario boton-chico" onClick={() => setHistorialDe(t)} aria-label={`Historial de ${t.paciente}`}>
                        Historial
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {editando && (
        <VentanaTexto
          turno={editando.turno}
          tipo={editando.tipo}
          alCerrar={() => setEditando(null)}
          alGuardar={() => {
            setEditando(null);
            setAviso(`${TEXTOS[editando.tipo].guardado}: ${editando.turno.paciente} — ${editando.turno.hora}.`);
            recargar();
          }}
        />
      )}
      {historialDe && <VentanaHistorial turno={historialDe} alCerrar={() => setHistorialDe(null)} />}
    </section>
  );
}

/** Indicaciones para el paciente, con un estilo distinto del resto de la información. */
function Indicaciones({ texto }: { texto: string }) {
  return (
    <div className="indicaciones-paciente">
      <strong>Indicaciones para el paciente</strong>
      <p>{texto}</p>
    </div>
  );
}

/** Ventana para las notas privadas o las indicaciones para el paciente: cada una se guarda en su propia ruta. */
function VentanaTexto({ turno, tipo, alCerrar, alGuardar }: { turno: TurnoAgendaMedico; tipo: Texto; alCerrar: () => void; alGuardar: () => void }) {
  const idForm = useId();
  const config = TEXTOS[tipo];
  const [texto, setTexto] = useState((tipo === 'notas' ? turno.notas_medicas : turno.indicaciones_paciente) ?? '');
  const [error, setError] = useState<unknown>(null);
  const [enviando, setEnviando] = useState(false);

  const enviar = async (evento: FormEvent) => {
    evento.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      await (tipo === 'notas' ? misTurnos.guardarNotas(turno.id_turno, texto) : misTurnos.guardarIndicaciones(turno.id_turno, texto));
      alGuardar();
    } catch (e) {
      setError(e);
      setEnviando(false);
    }
  };

  return (
    <Ventana
      titulo={`${config.titulo} · ${turno.paciente} · ${turno.hora}`}
      alCerrar={alCerrar}
      pie={
        <>
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" form={idForm} className="boton boton-primario" disabled={enviando}>
            {enviando ? 'Guardando…' : tipo === 'notas' ? 'Guardar notas' : 'Guardar indicaciones'}
          </button>
        </>
      }
    >
      <form id={idForm} onSubmit={enviar}>
        {error !== null && (
          <div className="aviso aviso-error" role="alert">
            {mensajeDeError(error)}
          </div>
        )}
        <p className="secundario">Motivo: {turno.motivo_consulta}.</p>
        <p className={tipo === 'indicaciones' ? 'indicaciones-aviso' : 'secundario'}>{config.ayuda}</p>
        <label className="campo">
          <span>{config.etiqueta}</span>
          <textarea rows={8} maxLength={config.maximo} value={texto} onChange={(e) => setTexto(e.target.value)} disabled={enviando} />
        </label>
        <p className="secundario">
          {texto.length} / {config.maximo}
        </p>
      </form>
    </Ventana>
  );
}

function VentanaHistorial({ turno, alCerrar }: { turno: TurnoAgendaMedico; alCerrar: () => void }) {
  const { datos, error, cargando, recargar } = useDatos(() => misTurnos.historial(turno.id_paciente), [turno.id_paciente]);

  return (
    <Ventana
      titulo={`Historial · ${turno.paciente}`}
      alCerrar={alCerrar}
      pie={
        <button type="button" className="boton boton-secundario" onClick={alCerrar}>
          Cerrar
        </button>
      }
    >
      <p className="secundario">Solo tus turnos con este paciente, del más reciente al más antiguo.</p>
      {cargando && <Cargando />}
      {!cargando && error !== null && <MensajeError error={error} alReintentar={recargar} />}
      {!cargando && datos && (
        <table className="tabla">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Motivo y notas</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            {datos.turnos.map((h) => (
              <tr key={h.id_turno}>
                <td data-etiqueta="Fecha">
                  {fechaLegible(h.fecha)} · {h.hora}
                </td>
                <td data-etiqueta="Motivo y notas">
                  {h.motivo_consulta}
                  {h.notas_medicas && <p className="notas secundario">Notas: {h.notas_medicas}</p>}
                  {h.indicaciones_paciente && <Indicaciones texto={h.indicaciones_paciente} />}
                </td>
                <td data-etiqueta="Estado">
                  <EtiquetaEstado estado={h.estado} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Ventana>
  );
}
