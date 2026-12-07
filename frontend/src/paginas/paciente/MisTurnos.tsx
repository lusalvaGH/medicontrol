import { useState } from 'react';
import { misTurnos } from '../../api/servicios';
import type { TurnoPaciente } from '../../api/tipos';
import { fechaCompleta } from '../../calendario/fechas';
import { Ventana } from '../../calendario/Ventana';
import { Cargando, MensajeError, Vacio } from '../../componentes/Estados';
import { EtiquetaEstado } from '../../componentes/Turnos';
import { ahoraEnClinica, fechaLegible } from '../../utilidades/fechas';
import { useDatos } from '../../utilidades/useDatos';

/** Separa los turnos que todavía no pasaron (en la hora de la clínica) de los anteriores. */
export function separarTurnos(turnos: TurnoPaciente[], ahora = ahoraEnClinica()) {
  const proximos = turnos.filter((t) => `${t.fecha} ${t.hora}` >= ahora && t.estado !== 'cancelado' && t.estado !== 'atendido');
  const anteriores = turnos.filter((t) => !proximos.includes(t)).reverse();

  return { proximos, anteriores };
}

/**
 * Turnos del paciente de la sesión (GET /api/paciente/turnos). Solo lectura. La tabla muestra fecha,
 * hora, médico y estado; el motivo y las indicaciones del médico (solo en turnos atendidos) están en
 * «Ver detalle», en letra grande, para no repetirlos. Las notas médicas privadas nunca llegan acá.
 */
export function MisTurnos() {
  const { datos, error, cargando, recargar } = useDatos(() => misTurnos.delPaciente(), []);
  const { proximos, anteriores } = datos ? separarTurnos(datos.turnos) : { proximos: [], anteriores: [] };

  return (
    <section>
      <h1>Mis turnos</h1>
      {cargando && <Cargando />}
      {!cargando && error !== null && <MensajeError error={error} alReintentar={recargar} />}
      {!cargando && datos && (
        <>
          <h2>Próximos</h2>
          {proximos.length === 0 ? <Vacio>No tenés turnos próximos.</Vacio> : <ListaTurnos turnos={proximos} />}
          <h2 style={{ marginTop: '1.25rem' }}>Anteriores y cancelados</h2>
          {anteriores.length === 0 ? <Vacio>No hay turnos anteriores.</Vacio> : <ListaTurnos turnos={anteriores} />}
        </>
      )}
    </section>
  );
}

function ListaTurnos({ turnos }: { turnos: TurnoPaciente[] }) {
  const [detalle, setDetalle] = useState<TurnoPaciente | null>(null);

  return (
    <>
      <table className="tabla">
        <thead>
          <tr>
            <th>Fecha</th>
            <th>Hora</th>
            <th>Médico</th>
            <th>Estado</th>
            <th>
              <span className="oculto-visual">Detalle</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {turnos.map((t) => (
            <tr key={t.id_turno}>
              <td data-etiqueta="Fecha">{fechaLegible(t.fecha)}</td>
              <td data-etiqueta="Hora">{t.hora}</td>
              <td data-etiqueta="Médico">
                {t.medico_nombre} {t.medico_apellido}
                <div className="secundario">{t.medico_especialidad}</div>
              </td>
              <td data-etiqueta="Estado">
                <EtiquetaEstado estado={t.estado} />
              </td>
              <td data-etiqueta="Detalle">
                <button
                  type="button"
                  className="boton boton-secundario boton-chico"
                  onClick={() => setDetalle(t)}
                  aria-label={`Ver detalle del turno del ${fechaLegible(t.fecha)} a las ${t.hora}`}
                >
                  Ver detalle
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {detalle && <DetalleTurno turno={detalle} alCerrar={() => setDetalle(null)} />}
    </>
  );
}

/**
 * Detalle de un turno para el paciente, con las indicaciones en letra grande y de solo lectura.
 * Las indicaciones solo llegan en turnos atendidos (el backend las omite en los demás estados).
 */
function DetalleTurno({ turno: t, alCerrar }: { turno: TurnoPaciente; alCerrar: () => void }) {
  const indicaciones = t.estado === 'atendido' ? t.indicaciones_paciente : null;
  let sinIndicaciones = 'Las indicaciones de tu médico aparecen acá cuando el turno está Atendido.';
  if (t.estado === 'atendido') {
    sinIndicaciones = 'Tu médico todavía no cargó indicaciones para este turno.';
  } else if (t.estado === 'cancelado') {
    sinIndicaciones = 'Este turno fue cancelado: no tiene indicaciones.';
  }

  return (
    <Ventana
      titulo="Detalle del turno"
      angosta
      alCerrar={alCerrar}
      pie={
        <button type="button" className="boton boton-primario" onClick={alCerrar}>
          Volver
        </button>
      }
    >
      <dl className="detalle-turno-paciente">
        <dt>Fecha y hora</dt>
        <dd>
          {fechaCompleta(t.fecha)} — {t.hora}
        </dd>
        <dt>Médico</dt>
        <dd>
          {t.medico_nombre} {t.medico_apellido} <span className="secundario">· {t.medico_especialidad}</span>
        </dd>
        <dt>Motivo</dt>
        <dd>{t.motivo_consulta}</dd>
        <dt>Estado</dt>
        <dd>
          <EtiquetaEstado estado={t.estado} />
        </dd>
      </dl>
      {indicaciones ? (
        <div className="indicaciones-paciente indicaciones-grande">
          <strong>Indicaciones del médico</strong>
          <p>{indicaciones}</p>
        </div>
      ) : (
        <p className="indicaciones-aviso">{sinIndicaciones}</p>
      )}
    </Ventana>
  );
}
