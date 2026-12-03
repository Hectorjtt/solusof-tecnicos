import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { ChecklistField } from './ChecklistField'
import { FotoSlot } from './FotoSlot'
import { MultiEmailInput } from './MultiEmailInput'
import { CasillaCorreosTruper } from './CasillaCorreosTruper'
import { CHECKLIST_STEPS, OTROS_DATOS_GROUPS, accesoriosLabel } from '../wizard/fieldsConfig'
import { getSignedUrl, getSignedDownloadUrl, subirArchivo } from '../lib/storage'
import { supabase } from '../lib/supabaseClient'
import { firmaDesdeFoto } from '../lib/firmaImagen'
import { buscarCorreosClientes, conCorreoInterno, listTecnicos, sinCorreosDeCliente, tieneCorreosTruper } from '../lib/servicios'
import { listarClientesWialon } from '../lib/wialon'
import { AutocompleteInput } from './AutocompleteInput'
import { TIPO_SERVICIO_LABEL, TIPO_PAQUETE_LABEL, TIPOS_PAQUETE, MODELOS_GPS, modeloGpsLabel, CAUSAS_DES, causaRevDe, COORDINO_OPCIONES, llevaImeiDesinstalar } from '../lib/estado'
import { useServicioWizard } from '../wizard/ServicioWizardContext'
import { GenericChecklistStep } from '../wizard/steps/GenericChecklistStep'
import { AccesoriosStep } from '../wizard/steps/AccesoriosStep'
import { AccesoriosNuevosStep } from '../wizard/steps/AccesoriosNuevosStep'
import { AccesoriosRevisadosStep } from '../wizard/steps/AccesoriosRevisadosStep'
import { AccesoriosDesinstaladosStep } from '../wizard/steps/AccesoriosDesinstaladosStep'
import { OtrosDatosStep } from '../wizard/steps/OtrosDatosStep'
import { BotonEscanearImei } from './EscanerImei'
import { VerificarEquipo } from './VerificarEquipo'
import { HistorialUnidad } from './HistorialUnidad'
import { LigaSeguimiento } from './LigaSeguimiento'
import { notificar } from '../lib/push'

const TIPO_UNIDAD_LABEL = {
  particular: 'Particular',
  transporte: 'Transporte',
  carga: 'Carga',
  maquinaria: 'Maquinaria',
}

function formatFecha(iso) {
  if (!iso) return null
  return new Date(iso).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })
}

// input[type=datetime-local] necesita "YYYY-MM-DDTHH:mm" en hora local (sin
// zona) -- convierte desde/hacia el ISO (con zona) que se guarda en la base.
function isoToDatetimeLocal(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function DatoRow({ label, value }) {
  return (
    <div className="row-between" style={{ padding: '6px 4px', borderBottom: '1px solid var(--border)' }}>
      <span className="muted text-sm">{label}</span>
      <strong>{value || value === 0 ? value : '—'}</strong>
    </div>
  )
}

/** Igual que DatoRow, pero si `editable` es true se muestra como campo de
 * captura en vez de solo lectura (usado por el admin para corregir datos del
 * cliente/vehículo mientras el servicio no esté "aprobado"). */
function DatoCampo({ label, value, editable, onChange, escanear = false }) {
  if (!editable) return <DatoRow label={label} value={value} />
  const input = <input type="text" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
  return (
    <div className="field">
      <label>{label}</label>
      {escanear ? (
        <div className="input-con-boton">
          {input}
          <BotonEscanearImei onImei={onChange}>📷</BotonEscanearImei>
        </div>
      ) : (
        input
      )}
    </div>
  )
}

/** "Cliente" al editar: mismo autocompletado con la lista de Wialon que en
 * Nuevo servicio. Al elegir un cliente ya conocido, si el servicio no tiene
 * correos, llena los que ya se le conocen (onCorreos). */
function DatoCliente({ value, editable, onChange, onCorreos, correosVacios }) {
  const [clientes, setClientes] = useState([])
  const [correosClientes, setCorreosClientes] = useState(new Map())
  useEffect(() => {
    if (!editable) return
    listarClientesWialon().then(setClientes)
    buscarCorreosClientes()
      .then(setCorreosClientes)
      .catch(() => {})
  }, [editable])
  if (!editable) return <DatoRow label="Cliente" value={value} />
  return (
    <div className="field">
      <label htmlFor="resumen_cliente">Cliente</label>
      <AutocompleteInput
        id="resumen_cliente"
        value={value ?? ''}
        options={clientes}
        onChange={(v) => {
          onChange(v)
          const conocidos = correosClientes.get(v.trim().toLowerCase())
          if (conocidos?.length && correosVacios) onCorreos(conCorreoInterno(conocidos))
        }}
      />
    </div>
  )
}

/** Igual que DatoCampo, pero como input[type=datetime-local] (día y hora). */
function DatoFechaHora({ label, value, editable, onChange }) {
  if (!editable) return <DatoRow label={label} value={formatFecha(value)} />
  return (
    <div className="field">
      <label>{label}</label>
      <input
        type="datetime-local"
        value={isoToDatetimeLocal(value)}
        onChange={(e) => onChange(e.target.value ? new Date(e.target.value).toISOString() : null)}
      />
    </div>
  )
}

/** Igual que DatoCampo, pero como <select> con opciones fijas (ej. Modelo GPS).
 * `options` acepta strings simples (value === label, ej. MODELOS_GPS) o
 * objetos { value, label } cuando difieren (ej. COORDINO_OPCIONES, donde el
 * value va sin acentos para calzar exacto con lo que espera OS). */
function DatoSelect({ label, value, options, editable, onChange }) {
  const normalizadas = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o))
  // Un valor guardado que ya no está en la lista (p. ej. una reinstalación
  // vieja con una causa de revisión) se sigue mostrando en vez de quedar en blanco.
  if (value && !normalizadas.some((o) => o.value === value)) normalizadas.push({ value, label: value })
  if (!editable) {
    const actual = normalizadas.find((o) => o.value === value)
    return <DatoRow label={label} value={actual ? actual.label : value} />
  }
  return (
    <div className="field">
      <label>{label}</label>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">Selecciona…</option>
        {normalizadas.map((opcion) => (
          <option key={opcion.value} value={opcion.value}>
            {opcion.label}
          </option>
        ))}
      </select>
    </div>
  )
}

/** Uno o varios correos del cliente. En modo lectura los junta con coma;
 * en modo edición usa MultiEmailInput (con su propio botón de "+ agregar"). */
function DatoCorreos({ label, value, editable, onChange }) {
  if (!editable) return <DatoRow label={label} value={(value ?? []).filter(Boolean).join(', ')} />
  return (
    <div className="field">
      <label>{label}</label>
      <MultiEmailInput value={value ?? ['']} onChange={onChange} />
      <CasillaCorreosTruper value={value} onChange={onChange} />
    </div>
  )
}

function DatoTipoUnidad({ tipoUnidad, tipoUnidadOtra, tipoUnidadLabel, editable, onChangeTipo, onChangeOtra }) {
  if (!editable) return <DatoRow label="Tipo de unidad" value={tipoUnidadLabel} />
  return (
    <div className="field">
      <label>Tipo de unidad</label>
      <div className="radio-row">
        {Object.entries(TIPO_UNIDAD_LABEL).map(([value, label]) => (
          <label key={value}>
            <input
              type="radio"
              name="tipo_unidad_resumen"
              checked={tipoUnidad === value}
              onChange={() => onChangeTipo(value)}
            />
            {label}
          </label>
        ))}
        <label>
          <input
            type="radio"
            name="tipo_unidad_resumen"
            checked={tipoUnidad === 'otra'}
            onChange={() => onChangeTipo('otra')}
          />
          Otra
        </label>
      </div>
      {tipoUnidad === 'otra' && (
        <input
          type="text"
          placeholder="Especifica"
          style={{ marginTop: 8 }}
          value={tipoUnidadOtra ?? ''}
          onChange={(e) => onChangeOtra(e.target.value)}
        />
      )}
    </div>
  )
}

function DatoTipoPaquete({ tipoPaquete, tipoPaqueteOtro, editable, onChangeTipo, onChangeOtro }) {
  const label = tipoPaquete === 'otro' ? tipoPaqueteOtro || 'Otro' : TIPO_PAQUETE_LABEL[tipoPaquete]
  if (!editable) return <DatoRow label="Tipo" value={label} />
  return (
    <div className="field">
      <label>Tipo</label>
      <select value={tipoPaquete ?? ''} onChange={(e) => onChangeTipo(e.target.value)}>
        <option value="">Selecciona…</option>
        {TIPOS_PAQUETE.map((t) => (
          <option key={t.value} value={t.value}>
            {t.label}
          </option>
        ))}
      </select>
      {tipoPaquete === 'otro' && (
        <input
          type="text"
          placeholder="Especifica"
          style={{ marginTop: 8 }}
          value={tipoPaqueteOtro ?? ''}
          onChange={(e) => onChangeOtro(e.target.value)}
        />
      )}
    </div>
  )
}

/** Solo admin: sube una foto de la firma y la guarda como si se hubiera
 * firmado con el dedo (mismo color, fondo transparente, misma proporción). */
function SubirFotoFirma({ servicioId, quien, patchServicioLocal }) {
  const [subiendo, setSubiendo] = useState(false)
  const [error, setError] = useState('')
  async function onFile(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError('')
    setSubiendo(true)
    try {
      const blob = await firmaDesdeFoto(file)
      const path = `servicios/${servicioId}/firma_${quien}_${Date.now()}.png`
      await subirArchivo(path, blob)
      const ahora = new Date().toISOString()
      const patch = { [`firma_${quien}_storage_path`]: path, [`firma_${quien}_en`]: ahora }
      const { error: err } = await supabase.from('servicios').update(patch).eq('id', servicioId)
      if (err) throw err
      patchServicioLocal(patch)
    } catch (err) {
      setError(err.message ?? 'No se pudo guardar la firma.')
    } finally {
      setSubiendo(false)
    }
  }
  return (
    <div style={{ marginTop: 8 }}>
      <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
        {subiendo ? 'Subiendo…' : 'Subir foto de la firma'}
        <input type="file" accept="image/*" hidden disabled={subiendo} onChange={onFile} />
      </label>
      {error && <p className="field-error">{error}</p>}
    </div>
  )
}

function FirmaImg({ path, alt }) {
  const [url, setUrl] = useState(null)
  useEffect(() => {
    let active = true
    if (path) getSignedUrl(path).then((u) => active && setUrl(u))
    return () => {
      active = false
    }
  }, [path])
  if (!path) return <p className="muted">Sin firma.</p>
  if (!url) return <div className="spinner" />
  return (
    <img
      src={url}
      alt={alt}
      style={{ maxWidth: 320, border: '1px solid var(--border)', borderRadius: 8, background: '#fff' }}
    />
  )
}

/** onOpen es opcional: si se pasa (viene con foto ya con storage_path), la
 * miniatura se vuelve clicable y abre FotoLightbox en grande. */
function FotoThumb({ foto, onOpen }) {
  const [url, setUrl] = useState(null)
  useEffect(() => {
    let active = true
    if (foto.storage_path) getSignedUrl(foto.storage_path).then((u) => active && setUrl(u))
    return () => {
      active = false
    }
  }, [foto.storage_path])
  const clicable = Boolean(onOpen && foto.storage_path)
  return (
    <div
      className="foto-slot has-photo"
      style={{ cursor: clicable ? 'pointer' : 'default' }}
      onClick={clicable ? () => onOpen(foto) : undefined}
      role={clicable ? 'button' : undefined}
      tabIndex={clicable ? 0 : undefined}
    >
      <div className="foto-slot-media">
        {url ? (
          <img src={url} alt={foto.etiqueta} />
        ) : (
          <span className="foto-slot-label">{foto.storage_path ? 'Cargando…' : 'Sin foto'}</span>
        )}
      </div>
      <span className="foto-slot-caption">{foto.etiqueta}</span>
    </div>
  )
}

/** Vista en grande de una foto (clic sobre una FotoThumb), con botón para
 * descargarla. La URL de descarga se pide aparte de la de mostrar porque
 * lleva la opción "download" de Supabase (Content-Disposition: attachment)
 * -- si se usara esa misma URL en el <img>, el navegador la descargaría en
 * vez de mostrarla. */
function FotoLightbox({ foto, onClose }) {
  const [url, setUrl] = useState(null)
  const [downloadUrl, setDownloadUrl] = useState(null)

  useEffect(() => {
    let active = true
    getSignedUrl(foto.storage_path).then((u) => active && setUrl(u))
    const nombreArchivo = `${(foto.etiqueta || foto.accesorio_key || 'foto').replace(/[^a-z0-9]+/gi, '_')}.jpg`
    getSignedDownloadUrl(foto.storage_path, nombreArchivo).then((u) => active && setDownloadUrl(u))
    return () => {
      active = false
    }
  }, [foto.storage_path])

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.8)',
        zIndex: 1000,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', maxWidth: '100%', maxHeight: '100%' }}
      >
        {url ? (
          <img src={url} alt={foto.etiqueta} style={{ maxWidth: '100%', maxHeight: '80vh', borderRadius: 8 }} />
        ) : (
          <div className="spinner" />
        )}
        <div className="row" style={{ marginTop: 14, gap: 10 }}>
          <span style={{ color: '#fff' }}>{foto.etiqueta}</span>
          <a
            className="btn btn-primary"
            href={downloadUrl || undefined}
            aria-disabled={!downloadUrl}
            onClick={(e) => {
              if (!downloadUrl) e.preventDefault()
            }}
          >
            Descargar
          </a>
          <button type="button" className="btn" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  )
}

/** Checklist editable para la revisión del admin: reusa los mismos pasos del
 * wizard del técnico (y su autoguardado ya probado) en vez de duplicar lógica. */
function ChecklistEditable() {
  const { servicio } = useServicioWizard()
  return (
    <>
      {CHECKLIST_STEPS.filter((s) => s.fields).map((step) => (
        <div key={step.key}>
          <div className="wizard-step-title">{step.label}</div>
          <GenericChecklistStep step={step} />
        </div>
      ))}
      {servicio?.tipo_servicio === 'revision' && (
        <>
          <div className="wizard-step-title">Accesorios revisados</div>
          <AccesoriosRevisadosStep />
        </>
      )}
      {servicio?.tipo_servicio === 'desinstalacion_instalacion' && (
        <>
          <div className="wizard-step-title">Accesorios desinstalados</div>
          <AccesoriosDesinstaladosStep />
        </>
      )}
      <div className="wizard-step-title">{accesoriosLabel(servicio)}</div>
      <AccesoriosStep />
      <div className="wizard-step-title">Accesorios nuevos</div>
      <AccesoriosNuevosStep />
      <OtrosDatosStep />
    </>
  )
}

/** Último mosaico de la cuadrícula de evidencias (solo para el admin): crea
 * un recuadro de foto con el nombre que se le escriba, sin tener que dar de
 * alta un accesorio para que aparezca. */
function AgregarFotoTile({ onAgregar }) {
  const [nombre, setNombre] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')

  async function agregar() {
    const etiqueta = nombre.trim()
    if (!etiqueta || guardando) return
    setGuardando(true)
    setError('')
    try {
      await onAgregar(etiqueta)
      setNombre('')
    } catch (err) {
      setError(err.message ?? 'No se pudo agregar.')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="foto-slot foto-slot-nueva">
      <div className="foto-slot-media">
        <span aria-hidden style={{ fontSize: 24, lineHeight: 1 }}>
          ＋
        </span>
        <input
          type="text"
          value={nombre}
          placeholder="Nombre de la foto"
          onChange={(e) => setNombre(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              agregar()
            }
          }}
        />
        <button
          type="button"
          className="btn btn-primary"
          style={{ minHeight: 30, padding: '4px 12px', fontSize: '0.75rem' }}
          disabled={!nombre.trim() || guardando}
          onClick={agregar}
        >
          {guardando ? 'Agregando…' : 'Agregar'}
        </button>
      </div>
      <span className="foto-slot-caption" style={error ? { color: 'var(--danger)' } : undefined}>
        {error || 'Añadir nueva foto'}
      </span>
    </div>
  )
}

/** Modelo de GPS con salida "Otro": mismo patrón que DatoTipoPaquete. */
function DatoModeloGps({ gpsTipo, gpsTipoOtro, editable, onChangeTipo, onChangeOtro }) {
  const label = modeloGpsLabel({ gps_tipo: gpsTipo, gps_tipo_otro: gpsTipoOtro })
  if (!editable) return <DatoRow label="Modelo GPS" value={label} />
  return (
    <div className="field">
      <label>Modelo GPS</label>
      <select value={gpsTipo ?? ''} onChange={(e) => onChangeTipo(e.target.value)}>
        <option value="">Selecciona…</option>
        {MODELOS_GPS.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      {gpsTipo === 'Otro' && (
        <input
          type="text"
          placeholder="Escribe el modelo"
          style={{ marginTop: 8 }}
          value={gpsTipoOtro ?? ''}
          onChange={(e) => onChangeOtro(e.target.value)}
        />
      )}
    </div>
  )
}

function DatoTecnico({ tecnicoId, tecnicoNombre, tecnicos, editable, onChange }) {
  if (!editable) return <DatoRow label="Técnico instalador" value={tecnicoNombre} />
  return (
    <div className="field">
      <label htmlFor="tecnico_reasignar">Técnico instalador</label>
      <select id="tecnico_reasignar" value={tecnicoId ?? ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">Selecciona…</option>
        {tecnicos.map((t) => (
          <option key={t.id} value={t.id}>
            {t.nombre}
          </option>
        ))}
      </select>
    </div>
  )
}

/** Resumen de un servicio completo. Lo usan tanto la revisión del admin como
 * la vista del técnico una vez que el servicio ya se cerró. Siempre se monta
 * dentro de un <ServicioWizardProvider> (el mismo que usa el wizard del
 * técnico), así que checklist/accesorios/fotos vienen del contexto en vivo
 * (con realtime) en vez de una copia que se puede desactualizar.
 *
 * `checklistEditable` (solo admin, mientras el servicio está "finalizado")
 * permite corregir checklist/accesorios/otros datos antes de aprobar.
 * `fotosEditable` (solo admin, mientras el servicio no esté "aprobado")
 * permite cargar fotos de galería o quitarlas para que no salgan en el
 * reporte — el técnico ya NO puede tocar sus fotos una vez finalizado.
 * `datosEditable` (solo admin, mientras el servicio no esté "aprobado")
 * permite corregir los datos del cliente y del vehículo/unidad. */
// accionesArriba: la vista admin ya trae "Probar equipo", el historial y la liga en su
// barra de arriba (AdminServicioDetalle), así que aquí no se repiten.
export function ServicioResumen({ checklistEditable = false, fotosEditable = false, datosEditable = false, accionesArriba = false }) {
  const { profile, role } = useAuth()
  const esTecnico = profile?.role === 'tecnico'
  const {
    servicio,
    childData,
    accesorios,
    accesoriosNuevos,
    accesoriosRevisados,
    accesoriosDesinstalados,
    fotos,
    updateServicioField,
    patchServicioLocal,
    agregarFotoExtra,
    eliminarFotoExtra,
  } = useServicioWizard()
  const [tecnicos, setTecnicos] = useState([])
  const [fotoAbierta, setFotoAbierta] = useState(null)

  useEffect(() => {
    if (!datosEditable) return
    listTecnicos().then(setTecnicos).catch(() => setTecnicos([]))
  }, [datosEditable])

  if (!servicio) return null

  const tipoUnidad =
    servicio.tipo_unidad === 'otra'
      ? servicio.tipo_unidad_otra || 'Otra'
      : TIPO_UNIDAD_LABEL[servicio.tipo_unidad] ?? '—'

  const accesoriosMarcados = (accesorios ?? []).filter((a) => a.checked)
  const accesoriosNuevosMarcados = (accesoriosNuevos ?? []).filter((a) => a.checked)
  const accesoriosRevisadosMarcados = (accesoriosRevisados ?? []).filter((a) => a.checked)
  const accesoriosDesinstaladosMarcados = (accesoriosDesinstalados ?? []).filter((a) => a.checked)
  const campoServicio = (key) => (value) => updateServicioField(key, value)

  // El técnico ya asignado puede estar inactivo (o venir de un select que
  // solo trae activos) — se agrega igual a las opciones para que el select
  // siempre muestre correctamente a quién está asignado hoy.
  const tecnicosOpciones =
    servicio.tecnico && !tecnicos.some((t) => t.id === servicio.tecnico.id)
      ? [...tecnicos, servicio.tecnico].sort((a, b) => a.nombre.localeCompare(b.nombre))
      : tecnicos

  function reasignarTecnico(nuevoId) {
    const tecnico = tecnicosOpciones.find((t) => t.id === nuevoId) ?? null
    updateServicioField('tecnico_id', nuevoId || null, { immediate: true })
    patchServicioLocal({ tecnico })
    // Se espera a que el cambio quede guardado: la función lee el técnico
    // asignado directo de la base.
    if (nuevoId) setTimeout(() => notificar(servicio.id, 'asignado'), 2500)
  }

  return (
    <div className="stack">
      {servicio.tipo_servicio && (
        <div className="panel">
          <DatoFechaHora
            label="Día y hora del servicio"
            value={servicio.fecha_programada}
            editable={datosEditable}
            onChange={campoServicio('fecha_programada')}
          />
          {/* "solar" tiene un checklist/fotos distintos, así que no se mezcla
              con los demás tipos: ni se puede cambiar a solar ni desde solar. */}
          <DatoSelect
            label="Servicio"
            value={servicio.tipo_servicio}
            options={Object.entries(TIPO_SERVICIO_LABEL)
              .filter(([value]) => value !== 'solar' || servicio.tipo_servicio === 'solar')
              .map(([value, label]) => ({ value, label }))}
            editable={datosEditable && servicio.tipo_servicio !== 'solar'}
            onChange={campoServicio('tipo_servicio')}
          />
          <DatoTipoPaquete
            tipoPaquete={servicio.tipo_paquete}
            tipoPaqueteOtro={servicio.tipo_paquete_otro}
            editable={datosEditable}
            onChangeTipo={campoServicio('tipo_paquete')}
            onChangeOtro={campoServicio('tipo_paquete_otro')}
          />
          {causaRevDe(servicio.tipo_servicio) && (
            <DatoSelect
              label={causaRevDe(servicio.tipo_servicio).label}
              value={servicio.causa_rev}
              options={causaRevDe(servicio.tipo_servicio).opciones}
              editable={datosEditable}
              onChange={campoServicio('causa_rev')}
            />
          )}
          {servicio.tipo_servicio === 'desinstalacion' && (
            <DatoSelect
              label="Causa Des"
              value={servicio.causa_des}
              options={CAUSAS_DES}
              editable={datosEditable}
              onChange={campoServicio('causa_des')}
            />
          )}
        </div>
      )}

      <div className="panel">
        <h2>Datos del cliente</h2>
        <DatoCliente
          value={servicio.cliente_nombre}
          editable={datosEditable}
          onChange={campoServicio('cliente_nombre')}
          onCorreos={campoServicio('cliente_correos')}
          correosVacios={sinCorreosDeCliente(servicio.cliente_correos)}
        />
        <DatoCampo label="Teléfono" value={servicio.cliente_telefono} editable={datosEditable} onChange={campoServicio('cliente_telefono')} />
        {!esTecnico && (
          <DatoCorreos
            label="Correo electrónico"
            value={servicio.cliente_correos}
            editable={datosEditable}
            onChange={campoServicio('cliente_correos')}
          />
        )}
        <DatoCampo label="Dirección" value={servicio.cliente_direccion} editable={datosEditable} onChange={campoServicio('cliente_direccion')} />
      </div>

      <div className="panel">
        <h2>Datos del vehículo / unidad</h2>
        <DatoCampo label="Unidad/Económico" value={servicio.unidad_razon_social} editable={datosEditable} onChange={campoServicio('unidad_razon_social')} />
        <DatoCampo label="Placas" value={servicio.placas} editable={datosEditable} onChange={campoServicio('placas')} />
        <DatoCampo label="Marca" value={servicio.marca} editable={datosEditable} onChange={campoServicio('marca')} />
        <DatoCampo label="Modelo" value={servicio.modelo} editable={datosEditable} onChange={campoServicio('modelo')} />
        <DatoCampo label="Año" value={servicio.anio} editable={datosEditable} onChange={campoServicio('anio')} />
        <DatoCampo label="Color" value={servicio.color} editable={datosEditable} onChange={campoServicio('color')} />
        <DatoCampo label="VIN / Serie" value={servicio.vin_serie} editable={datosEditable} onChange={campoServicio('vin_serie')} />
        <DatoTipoUnidad
          tipoUnidad={servicio.tipo_unidad}
          tipoUnidadOtra={servicio.tipo_unidad_otra}
          tipoUnidadLabel={tipoUnidad}
          editable={datosEditable}
          onChangeTipo={campoServicio('tipo_unidad')}
          onChangeOtra={campoServicio('tipo_unidad_otra')}
        />
        {servicio.tipo_servicio === 'revision' &&
          (datosEditable ? (
            <div className="field">
              <label className="casilla-correos">
                <input
                  type="checkbox"
                  checked={!!servicio.cambio_modulo}
                  onChange={(e) => campoServicio('cambio_modulo')(e.target.checked)}
                />
                Cambio de módulo
              </label>
            </div>
          ) : (
            servicio.cambio_modulo && <DatoRow label="Cambio de módulo" value="Sí" />
          ))}
        <DatoCampo label="IMEI del GPS" value={servicio.imei_gps} editable={datosEditable} onChange={campoServicio('imei_gps')} escanear />
        <DatoCampo label="SIM del GPS" value={servicio.sim_gps} editable={datosEditable} onChange={campoServicio('sim_gps')} />
        {llevaImeiDesinstalar(servicio) && (
          <DatoCampo
            label="IMEI a desinstalar"
            value={servicio.imei_gps_desinstalacion}
            editable={datosEditable}
            onChange={campoServicio('imei_gps_desinstalacion')}
            escanear
          />
        )}
        <DatoModeloGps
          gpsTipo={servicio.gps_tipo}
          gpsTipoOtro={servicio.gps_tipo_otro}
          editable={datosEditable}
          onChangeTipo={campoServicio('gps_tipo')}
          onChangeOtro={campoServicio('gps_tipo_otro')}
        />
        <DatoTecnico
          tecnicoId={servicio.tecnico_id}
          tecnicoNombre={servicio.tecnico?.nombre}
          tecnicos={tecnicosOpciones}
          editable={datosEditable}
          onChange={reasignarTecnico}
        />
        <DatoSelect
          label="Coordinó"
          value={servicio.coordino}
          options={COORDINO_OPCIONES}
          editable={datosEditable}
          onChange={campoServicio('coordino')}
        />
        <DatoRow label="Inicio del servicio" value={formatFecha(servicio.iniciado_en)} />
        <DatoRow label="Fin del servicio" value={formatFecha(servicio.finalizado_en)} />
      </div>

      {/* También en servicios ya finalizados/aprobados: sirve para revisar
          después si el GPS sigue reportando (cliente reporta falla, etc.). */}
      {servicio.imei_gps && !accionesArriba && <VerificarEquipo servicio={servicio} escanear={false} />}
      {!esTecnico && !accionesArriba && <LigaSeguimiento servicio={servicio} childData={childData} />}
      {!accionesArriba && <HistorialUnidad servicioId={servicio.id} />}

      {checklistEditable ? (
        <ChecklistEditable />
      ) : (
        <>
          {CHECKLIST_STEPS.filter((s) => s.fields).map((step) => (
            <div className="panel" key={step.key}>
              <h2>{step.label}</h2>
              {step.fields.map((field) => (
                <ChecklistField
                  key={field.key}
                  field={field}
                  value={(childData[step.table] ?? {})[field.key]}
                  readOnly
                />
              ))}
            </div>
          ))}

          {servicio.tipo_servicio === 'revision' && (
            <div className="panel">
              <h2>Accesorios revisados</h2>
              {accesoriosRevisadosMarcados.length === 0 && <p className="muted">Ninguno marcado.</p>}
              {accesoriosRevisadosMarcados.map((a) => (
                <div className="checklist-item" key={a.id}>
                  <span aria-hidden style={{ width: 22, flexShrink: 0 }}>
                    ✅
                  </span>
                  <label>{a.etiqueta || a.accesorio_key}</label>
                </div>
              ))}
            </div>
          )}

          {servicio.tipo_servicio === 'desinstalacion_instalacion' && (
            <div className="panel">
              <h2>Accesorios desinstalados</h2>
              {accesoriosDesinstaladosMarcados.length === 0 && <p className="muted">Ninguno marcado.</p>}
              {accesoriosDesinstaladosMarcados.map((a) => (
                <div className="checklist-item" key={a.id}>
                  <span aria-hidden style={{ width: 22, flexShrink: 0 }}>
                    ✅
                  </span>
                  <label>{a.etiqueta || a.accesorio_key}</label>
                </div>
              ))}
            </div>
          )}

          <div className="panel">
            <h2>{accesoriosLabel(servicio)}</h2>
            {accesoriosMarcados.length === 0 && <p className="muted">Ninguno marcado.</p>}
            {accesoriosMarcados.map((a) => (
              <div className="checklist-item" key={a.id}>
                <span aria-hidden style={{ width: 22, flexShrink: 0 }}>
                  ✅
                </span>
                <label>{a.etiqueta || a.accesorio_key}</label>
              </div>
            ))}
          </div>

          <div className="panel">
            <h2>Accesorios nuevos</h2>
            {accesoriosNuevosMarcados.length === 0 && <p className="muted">Ninguno marcado.</p>}
            {accesoriosNuevosMarcados.map((a) => (
              <div className="checklist-item" key={a.id}>
                <span aria-hidden style={{ width: 22, flexShrink: 0 }}>
                  ✅
                </span>
                <label>{a.etiqueta || a.accesorio_key}</label>
              </div>
            ))}
          </div>

          <div className="panel">
            <h2>Otros datos</h2>
            {OTROS_DATOS_GROUPS.filter(
              // "Pruebas personal Truper": los técnicos no lo ven.
              (g) =>
                !g.soloTruper ||
                (role !== 'tecnico' &&
                  (tieneCorreosTruper(servicio.cliente_correos) || (childData.otros_datos ?? {}).pruebas_personal_truper)),
            ).map((group) => (
              <div key={group.title} style={{ marginBottom: 14 }}>
                {group.title !== 'Anomalías / Observaciones' && (
                  <h3 style={{ fontSize: '0.8rem', color: 'var(--muted)', margin: '0 0 4px', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                    {group.title}
                  </h3>
                )}
                {group.fields.map((field) => (
                  <ChecklistField
                    key={field.key}
                    field={field}
                    value={(childData.otros_datos ?? {})[field.key]}
                    readOnly
                  />
                ))}
              </div>
            ))}
          </div>
        </>
      )}

      <div className="panel">
        <h2>Evidencias fotográficas</h2>
        {fotosEditable && (
          <p className="text-sm muted" style={{ marginTop: 0 }}>
            Puedes repetir cualquier foto que haya quedado mal.
          </p>
        )}
        <div className="foto-grid">
          {(fotos ?? []).map((f) =>
            fotosEditable ? (
              <FotoSlot
                key={f.id}
                servicioId={servicio.id}
                foto={f}
                onOpen={setFotoAbierta}
                onEliminarSlot={f.slot_tipo === 'extra' ? () => eliminarFotoExtra(f) : undefined}
              />
            ) : (
              <FotoThumb key={f.id} foto={f} onOpen={setFotoAbierta} />
            ),
          )}
          {fotosEditable && <AgregarFotoTile onAgregar={agregarFotoExtra} />}
        </div>
      </div>

      <div className="panel">
        <h2>Firma del técnico</h2>
        <FirmaImg path={servicio.firma_tecnico_storage_path} alt="Firma del técnico" />
        {fotosEditable && <SubirFotoFirma servicioId={servicio.id} quien="tecnico" patchServicioLocal={patchServicioLocal} />}
        {/* Mismo criterio que el PDF: manda el técnico asignado. */}
        <p className="text-sm muted">{servicio.tecnico?.nombre || servicio.firma_tecnico_nombre}</p>
      </div>

      {(servicio.firma_cliente_storage_path || fotosEditable) && (
        <div className="panel">
          <h2>Firma del cliente</h2>
          <FirmaImg path={servicio.firma_cliente_storage_path} alt="Firma del cliente" />
          <p className="text-sm muted">{servicio.firma_cliente_nombre}</p>
          {fotosEditable && <SubirFotoFirma servicioId={servicio.id} quien="cliente" patchServicioLocal={patchServicioLocal} />}
        </div>
      )}

      {fotoAbierta && <FotoLightbox foto={fotoAbierta} onClose={() => setFotoAbierta(null)} />}
    </div>
  )
}
