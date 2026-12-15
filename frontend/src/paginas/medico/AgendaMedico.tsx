import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { misTurnos } from '../../api/servicios';
import type { EstadoTurno, PacienteDelMedico, TurnoAgendaMedico, TurnoHistorial } from '../../api/tipos';
import { normalizar } from '../../calendario/filtros';
import { Ventana } from '../../calendario/Ventana';
import { Cargando, MensajeError, Vacio, mensajeDeError } from '../../componentes/Estados';
import { EtiquetaEstado, ResumenEstados } from '../../componentes/Turnos';
import { textoDeBusqueda } from '../../utilidades/busqueda';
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

/** Caracteres mínimos para buscar entre todos los pacientes (con uno solo coincidirían casi todos). */
const BUSQUEDA_MINIMA = 2;
/** Espera desde la última tecla antes de buscar, para no pedir en cada letra. */
const ESPERA_BUSQUEDA_MS = 300;
/** Igual que BUSQUEDA_MAXIMO del backend (mis-turnos.controller.ts). */
const BUSQUEDA_MAXIMA = 80;

type Seccion = 'historial' | 'notas' | 'indicaciones';
const SECCIONES: { id: Seccion; texto: string }[] = [
  { id: 'historial', texto: 'Historial clínico' },
  { id: 'notas', texto: 'Notas médicas' },
  { id: 'indicaciones', texto: 'Indicaciones' },
];

/** Un paciente de la agenda del día, con sus turnos de ese día con este médico. */
interface PacienteDelDia {
  id_paciente: number;
  paciente: string;
  paciente_dni: string;
  obra_social: string | null;
  telefono: string | null;
  turnos: TurnoAgendaMedico[];
}

/** Agrupa los turnos del día por paciente, en el orden en que aparece cada uno (por hora). */
export function pacientesDelDia(turnos: TurnoAgendaMedico[]): PacienteDelDia[] {
  const porId = new Map<number, PacienteDelDia>();
  for (const t of turnos) {
    const existente = porId.get(t.id_paciente);
    if (existente) {
      existente.turnos.push(t);
    } else {
      porId.set(t.id_paciente, { id_paciente: t.id_paciente, paciente: t.paciente, paciente_dni: t.paciente_dni, obra_social: t.obra_social, telefono: t.telefono, turnos: [t] });
    }
  }

  return [...porId.values()];
}

/** Búsqueda por nombre (sin distinguir acentos), DNI (con o sin puntos) o motivo de los turnos del día. */
function coincide(p: PacienteDelDia, busqueda: string): boolean {
  const q = normalizar(textoDeBusqueda(busqueda));
  if (q === '') {
    return true;
  }

  return [p.paciente, p.paciente_dni, ...p.turnos.map((t) => t.motivo_consulta)].some((campo) => normalizar(campo).includes(q));
}

const iniciales = (nombre: string) =>
  nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte[0])
    .join('')
    .toUpperCase();

/**
 * Agenda del médico de la sesión. Arriba, un buscador entre todos sus pacientes (GET
 * /api/medico/pacientes), de cualquier fecha. A la izquierda, los pacientes del día
 * (GET /api/medico/agenda) con un filtro; a la derecha, el panel del paciente elegido con tres secciones: historial
 * clínico, notas médicas e indicaciones, todas leídas de GET /api/medico/pacientes/:id/historial,
 * que devuelve solo los turnos de ese paciente con este médico.
 *
 * Las notas son privadas del médico y las indicaciones las lee el paciente en sus turnos
 * atendidos: se muestran en secciones separadas y se guardan cada una por su propia ruta. El
 * paciente y la sección elegidos quedan en la dirección, así no se pierden al recargar o al
 * cambiar de día. El backend vuelve a comprobar en cada pedido que el paciente sea de este médico.
 */
export function AgendaMedico() {
  const [parametros, setParametros] = useSearchParams();
  const fecha = parametros.get('fecha') || hoyEnClinica();
  const valorPaciente = parametros.get('paciente') ?? '';
  const idPaciente = /^[1-9]\d{0,9}$/.test(valorPaciente) ? Number(valorPaciente) : null;
  const seccion: Seccion = SECCIONES.find((s) => s.id === parametros.get('seccion'))?.id ?? 'historial';
  const { datos, error, cargando, recargar } = useDatos(() => misTurnos.agendaMedico(fecha), [fecha]);
  const [buscar, setBuscar] = useState('');
  const panel = useRef<HTMLElement>(null);

  const cambiar = (cambios: Record<string, string | null>) =>
    setParametros((actuales) => {
      const nuevos = new URLSearchParams(actuales);
      for (const [clave, valor] of Object.entries(cambios)) {
        if (valor === null) {
          nuevos.delete(clave);
        } else {
          nuevos.set(clave, valor);
        }
      }

      return nuevos;
    });
  const irA = (nueva: string) => cambiar({ fecha: nueva });

  const pacientes = datos ? pacientesDelDia(datos.turnos) : [];
  const visibles = pacientes.filter((p) => coincide(p, buscar));
  const delDia = pacientes.find((p) => p.id_paciente === idPaciente);

  // En pantallas angostas el panel queda debajo de la lista: se lo acerca al elegir un paciente
  useEffect(() => {
    if (idPaciente !== null && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 860px)').matches) {
      panel.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, [idPaciente]);

  return (
    <section>
      <h1>Mi agenda · {fechaLegible(fecha)}</h1>
      <BuscadorPacientes alElegir={(id) => cambiar({ paciente: String(id), seccion: 'notas' })} />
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

      {!cargando && datos && datos.turnos.length > 0 && <ResumenEstados turnos={datos.turnos} />}

      <div className="medico-grilla">
        <div className="tarjeta medico-lista">
          <h2 className="medico-subtitulo">Pacientes del día</h2>
          <label className="campo medico-buscador">
            <span>Buscar paciente</span>
            <input type="search" value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Nombre, DNI o motivo" />
          </label>
          {cargando && <Cargando />}
          {!cargando && error !== null && <MensajeError error={error} alReintentar={recargar} />}
          {!cargando && datos && pacientes.length === 0 && <Vacio>No tenés turnos para esta fecha.</Vacio>}
          {!cargando && pacientes.length > 0 && visibles.length === 0 && <Vacio>Ningún paciente coincide con la búsqueda.</Vacio>}
          {!cargando && visibles.length > 0 && (
            <ul className="lista-pacientes" aria-label="Pacientes del día">
              {visibles.map((p) => (
                <li key={p.id_paciente}>
                  <button
                    type="button"
                    className="paciente-item"
                    aria-pressed={p.id_paciente === idPaciente}
                    onClick={() => cambiar({ paciente: String(p.id_paciente) })}
                  >
                    <strong>{p.paciente}</strong>
                    <span className="secundario">DNI {p.paciente_dni}</span>
                    <span className="paciente-turnos">
                      {p.turnos.map((t) => (
                        <span key={t.id_turno} className="paciente-turno">
                          <strong>{t.hora}</strong> <EtiquetaEstado estado={t.estado} />
                        </span>
                      ))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <section ref={panel} className="tarjeta panel-paciente" aria-label="Paciente seleccionado">
          {idPaciente === null ? (
            <div className="panel-vacio">
              <p>
                <strong>Seleccioná un paciente</strong> de la lista para ver su historial clínico, sus notas médicas y sus indicaciones.
              </p>
            </div>
          ) : (
            <PanelPaciente
              key={idPaciente}
              idPaciente={idPaciente}
              delDia={delDia}
              seccion={seccion}
              alCambiarSeccion={(s) => cambiar({ seccion: s })}
            />
          )}
        </section>
      </div>
    </section>
  );
}

/**
 * Buscador entre todos los pacientes del médico (los que tienen o tuvieron turnos con él), por
 * nombre, apellido o DNI. Los resultados aparecen mientras escribe; al elegir uno se abre su panel
 * en la sección de notas médicas. El backend solo devuelve pacientes de este médico.
 */
function BuscadorPacientes({ alElegir }: { alElegir: (idPaciente: number) => void }) {
  const idCampo = useId();
  const idResultados = useId();
  const [texto, setTexto] = useState('');
  const [consulta, setConsulta] = useState('');
  const buscado = textoDeBusqueda(texto);
  const corto = texto.trim() !== '' && buscado.length < BUSQUEDA_MINIMA;

  useEffect(() => {
    const espera = window.setTimeout(() => setConsulta(buscado.length >= BUSQUEDA_MINIMA ? buscado : ''), ESPERA_BUSQUEDA_MS);

    return () => window.clearTimeout(espera);
  }, [buscado]);

  // Cada respuesta lleva el texto que se buscó, así nunca se muestran resultados de una búsqueda anterior
  const { datos, error, cargando, recargar } = useDatos(
    () => (consulta === '' ? Promise.resolve(null) : misTurnos.buscarPacientes(consulta).then((r) => ({ consulta, pacientes: r.pacientes }))),
    [consulta],
  );
  const activa = buscado.length >= BUSQUEDA_MINIMA;
  const listo = activa && !cargando && consulta === buscado;
  const fallo = listo && error !== null;
  const resultados = listo && !fallo && datos?.consulta === buscado ? datos.pacientes : null;
  const buscando = activa && !fallo && resultados === null;

  const limpiar = () => {
    setTexto('');
    setConsulta('');
  };
  const elegir = (p: PacienteDelMedico) => {
    alElegir(p.id_paciente);
    limpiar();
  };

  return (
    <div className="tarjeta buscador-pacientes" role="search" aria-label="Buscar en todos mis pacientes">
      <label className="campo">
        <span>Buscar en todos mis pacientes</span>
        <input
          id={idCampo}
          type="search"
          value={texto}
          maxLength={BUSQUEDA_MAXIMA}
          autoComplete="off"
          placeholder="Nombre, apellido o DNI"
          aria-controls={idResultados}
          aria-describedby={`${idCampo}-ayuda`}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              limpiar();
            } else if (e.key === 'Enter' && resultados !== null && resultados.length > 0) {
              e.preventDefault();
              elegir(resultados[0]);
            }
          }}
        />
      </label>
      <p id={`${idCampo}-ayuda`} className="secundario buscador-ayuda">
        Encontrá a cualquier paciente que tenga o haya tenido turnos con vos, de cualquier fecha, y abrí sus notas médicas.
      </p>

      <div id={idResultados} aria-live="polite">
        {corto && <p className="secundario">Escribí al menos {BUSQUEDA_MINIMA} caracteres para buscar.</p>}
        {buscando && <Cargando texto="Buscando pacientes…" />}
        {fallo && <MensajeError error={error} alReintentar={recargar} />}
        {resultados !== null && resultados.length === 0 && (
          <Vacio>
            No encontramos pacientes tuyos que coincidan con «{texto.trim()}». Revisá cómo está escrito o probá con el DNI.
          </Vacio>
        )}
        {resultados !== null && resultados.length > 0 && (
          <>
            <p className="secundario">
              {resultados.length === 1 ? '1 paciente encontrado' : `${resultados.length} pacientes encontrados`}. Elegí uno para ver sus notas.
            </p>
            <ul className="lista-pacientes resultados-busqueda" aria-label="Resultados de la búsqueda">
              {resultados.map((p) => (
                <li key={p.id_paciente}>
                  <button type="button" className="paciente-item" onClick={() => elegir(p)}>
                    <strong>{p.paciente}</strong>
                    <span className="secundario">
                      DNI {p.paciente_dni} · {p.obra_social ?? 'Sin obra social'}
                    </span>
                    <span className="secundario">
                      Último turno: {fechaLegible(p.ultimo_turno)} · {p.cantidad_turnos === 1 ? '1 turno' : `${p.cantidad_turnos} turnos`} con vos
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Panel del paciente elegido. Las tres secciones comparten una sola consulta al historial; al
 * guardar notas o indicaciones se vuelve a leer, sin perder el paciente ni la sección.
 */
function PanelPaciente({
  idPaciente,
  delDia,
  seccion,
  alCambiarSeccion,
}: {
  idPaciente: number;
  delDia: PacienteDelDia | undefined;
  seccion: Seccion;
  alCambiarSeccion: (s: Seccion) => void;
}) {
  const { datos, error, cargando, recargar } = useDatos(() => misTurnos.historial(idPaciente), [idPaciente]);
  const [editando, setEditando] = useState<{ turno: TurnoHistorial; tipo: Texto } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const idPestanas = useId();

  const nombre = datos?.paciente.paciente ?? delDia?.paciente ?? '';
  const dni = datos?.paciente.paciente_dni ?? delDia?.paciente_dni;
  const obraSocial = datos?.paciente.obra_social ?? delDia?.obra_social ?? null;

  return (
    <>
      {nombre && (
        <div className="panel-cabecera">
          <span className="panel-avatar" aria-hidden="true">
            {iniciales(nombre)}
          </span>
          <div>
            <h2 className="medico-subtitulo">{nombre}</h2>
            <p className="secundario panel-datos">
              DNI {dni} · {obraSocial ?? 'Sin obra social'}
              {delDia?.telefono && <> · Tel. {delDia.telefono}</>}
            </p>
          </div>
        </div>
      )}

      {/* Si el backend rechaza al paciente (no es de este médico), solo se muestra el motivo */}
      {error !== null ? (
        <MensajeError error={error} alReintentar={recargar} />
      ) : (
        <>
          <div className="pestanas-panel" role="tablist" aria-label="Secciones del paciente">
            {SECCIONES.map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                id={`${idPestanas}-${s.id}`}
                aria-selected={seccion === s.id}
                aria-controls={`${idPestanas}-panel`}
                onClick={() => alCambiarSeccion(s.id)}
              >
                {s.texto}
              </button>
            ))}
          </div>

          <div role="tabpanel" id={`${idPestanas}-panel`} aria-labelledby={`${idPestanas}-${seccion}`}>
            {aviso && (
              <div className="aviso aviso-exito" role="status">
                {aviso}
              </div>
            )}
            {cargando && !datos && <Cargando />}
            {datos && seccion === 'historial' && <SeccionHistorial turnos={datos.turnos} />}
            {datos && seccion === 'notas' && <SeccionNotas turnos={datos.turnos} alEditar={(turno) => setEditando({ turno, tipo: 'notas' })} />}
            {datos && seccion === 'indicaciones' && (
              <SeccionIndicaciones turnos={datos.turnos} alEditar={(turno) => setEditando({ turno, tipo: 'indicaciones' })} />
            )}
          </div>
        </>
      )}

      {editando && (
        <VentanaTexto
          turno={editando.turno}
          paciente={nombre}
          tipo={editando.tipo}
          alCerrar={() => setEditando(null)}
          alGuardar={() => {
            setEditando(null);
            setAviso(`${TEXTOS[editando.tipo].guardado}: turno del ${fechaLegible(editando.turno.fecha)} a las ${editando.turno.hora}.`);
            recargar();
          }}
        />
      )}
    </>
  );
}

const fechaYHora = (t: TurnoHistorial) => `${fechaLegible(t.fecha)} · ${t.hora}`;

/** Historial clínico: los turnos de este paciente con este médico, sin el texto de notas ni de indicaciones. */
function SeccionHistorial({ turnos }: { turnos: TurnoHistorial[] }) {
  return (
    <>
      <p className="secundario">Solo tus turnos con este paciente, del más reciente al más antiguo.</p>
      <table className="tabla">
        <thead>
          <tr>
            <th>Fecha</th>
            <th>Motivo</th>
            <th>Estado</th>
          </tr>
        </thead>
        <tbody>
          {turnos.map((t) => (
            <tr key={t.id_turno}>
              <td data-etiqueta="Fecha">{fechaYHora(t)}</td>
              <td data-etiqueta="Motivo">{t.motivo_consulta}</td>
              <td data-etiqueta="Estado">
                <EtiquetaEstado estado={t.estado} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** Notas médicas privadas de cada turno. Se pueden escribir en cualquier turno propio, como hasta ahora. */
function SeccionNotas({ turnos, alEditar }: { turnos: TurnoHistorial[]; alEditar: (t: TurnoHistorial) => void }) {
  return (
    <>
      <p className="secundario">Las notas son privadas: solo las ves vos. El paciente y recepción no las ven.</p>
      <ul className="registros-turno">
        {turnos.map((t) => (
          <li key={t.id_turno} className="registro-turno">
            <div className="registro-cabecera">
              <strong>{fechaYHora(t)}</strong>
              <EtiquetaEstado estado={t.estado} />
            </div>
            <span className="secundario">Motivo: {t.motivo_consulta}</span>
            {t.notas_medicas ? <p className="notas">{t.notas_medicas}</p> : <p className="secundario">Sin notas.</p>}
            <div>
              <button type="button" className="boton boton-secundario boton-chico" onClick={() => alEditar(t)} aria-label={`Notas del turno del ${fechaYHora(t)}`}>
                {t.notas_medicas ? 'Editar notas' : 'Agregar notas'}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Indicaciones para el paciente: solo se cargan en turnos En curso o Atendidos (el backend lo vuelve a exigir). */
function SeccionIndicaciones({ turnos, alEditar }: { turnos: TurnoHistorial[]; alEditar: (t: TurnoHistorial) => void }) {
  return (
    <>
      <p className="indicaciones-aviso">El paciente lee estas indicaciones en «Mis turnos» cuando el turno está Atendido. No puede modificarlas.</p>
      <ul className="registros-turno">
        {turnos.map((t) => {
          const editable = ESTADOS_CON_INDICACIONES.includes(t.estado);

          return (
            <li key={t.id_turno} className="registro-turno">
              <div className="registro-cabecera">
                <strong>{fechaYHora(t)}</strong>
                <EtiquetaEstado estado={t.estado} />
              </div>
              <span className="secundario">Motivo: {t.motivo_consulta}</span>
              {t.indicaciones_paciente ? <Indicaciones texto={t.indicaciones_paciente} /> : <p className="secundario">Sin indicaciones.</p>}
              <div>
                {editable ? (
                  <button
                    type="button"
                    className="boton boton-secundario boton-chico"
                    onClick={() => alEditar(t)}
                    aria-label={`Indicaciones del turno del ${fechaYHora(t)}`}
                  >
                    {t.indicaciones_paciente ? 'Editar indicaciones' : 'Agregar indicaciones'}
                  </button>
                ) : (
                  <span className="secundario">Se cargan cuando el turno está En curso o Atendido.</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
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
function VentanaTexto({
  turno,
  paciente,
  tipo,
  alCerrar,
  alGuardar,
}: {
  turno: TurnoHistorial;
  paciente: string;
  tipo: Texto;
  alCerrar: () => void;
  alGuardar: () => void;
}) {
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
      titulo={`${config.titulo} · ${paciente} · ${fechaYHora(turno)}`}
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
