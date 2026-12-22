import { useRef, useState } from 'react'
import ReservationLookup, { reservationQr } from '../components/ReservationLookup'
import EquipmentLabelInput, { matchesEquipmentLabel } from '../components/EquipmentLabelInput'
import ReservationActionPanel from '../components/ReservationActionPanel'
import { useRequest } from '../lib/useRequest'
import { ecuadorDate } from '../lib/reservationDates'
import { MOVEMENTS_PAGE_SIZE, formatPeriod, periodFields, reservationError, ROLE_LABELS } from '../lib/reservasApi'

import { GestionPager } from './GestionQuery'

function DeliveryForm({ reservation, validation, api, onSaved, onClose }) {
  const [code, setCode] = useState('')
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const pending = useRef(false)
  const request = useRequest(() => api.unitsFor(reservation.id), [api, reservation.id, revision])
  const units = request.data || []
  const unit = units.find(option => matchesEquipmentLabel(code, option.codigo_inventario))

  async function submit(event) {
    event.preventDefault()
    if (pending.current || request.loading || !unit) return
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      await api.deliver(reservation.id, validation, unit.id)
      onSaved()
    } catch (failure) {
      setError(failure)
      setRevision(value => value + 1)
    }
    finally { pending.current = false; setBusy(false) }
  }

  return <ReservationActionPanel title="Registrar entrega de equipo">
    <form className="reservas-dialog-form" aria-label="Confirmación de entrega" onSubmit={submit}>
      <div className="reservas-summary">
        <strong>{reservation.productName}</strong>
        <span>{reservation.solicitante_nombre}</span>
        <span>{formatPeriod(reservation.inicio, reservation.fin)}</span>
        <code>{reservation.id}</code>
      </div>
      {request.loading ? <p role="status">Buscando unidades disponibles…</p> : request.error ? <div className="message error" role="alert">
        <p>{reservationError(request.error)}</p><button type="button" className="secondary small" onClick={() => setRevision(value => value + 1)}>Reintentar</button>
      </div> : units.length ? <>
        <EquipmentLabelInput value={code} onChange={value => { setCode(value); setError(null) }}
          codes={units.map(option => option.codigo_inventario)} label="Código de inventario de la unidad" disabled={busy} autoFocus={false}
          placeholder="Selecciona o escribe un código" hint="Selecciona un código disponible o escanea la etiqueta de la unidad." />
        {code.trim() && !unit && <p className="message error" role="alert">El código no corresponde a una unidad disponible de este producto.</p>}
      </> : <p role="status">No hay unidades de este producto disponibles para entregar.</p>}
      {error && <p className="message error" role="alert">{reservationError(error)}</p>}
      <div className="reservas-dialog-actions">
        <button type="button" className="secondary" disabled={busy} onClick={onClose}>Volver</button>
        <button type="submit" disabled={busy || request.loading || !unit}>{busy ? 'Registrando…' : 'Confirmar entrega'}</button>
      </div>
    </form>
  </ReservationActionPanel>
}

export default function ReservationDeliveries({ api }) {
  const [date, setDate] = useState(ecuadorDate)
  const [term, setTerm] = useState('')
  const [search, setSearch] = useState('')
  const [ascending, setAscending] = useState(true)
  const [page, setPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const [selected, setSelected] = useState(null)
  const [success, setSuccess] = useState(false)
  const request = useRequest(() => api.deliveries({ date, search, ascending, page }), [date, search, ascending, page, revision])
  const rows = request.data?.rows || []
  function resetResults() { setPage(1); setSelected(null); setSuccess(false) }
  function select(row, validation) {
    setSuccess(false)
    setSelected({
      id: row.reserva_id, solicitante_nombre: row.solicitante, inicio: row.inicio, fin: row.fin, validation,
      productName: row.equipo,
    })
  }
  return <>
    <div hidden={Boolean(selected)}>
      <ReservationLookup api={api} version={revision} onSelect={select} />
      <section className="panel">
        <div className="reservas-section-heading"><h3>Entrega de equipos</h3>
          <button type="button" className="secondary small" disabled={request.loading} onClick={() => setRevision(v => v + 1)}>Actualizar</button></div>
        <form onSubmit={event => { event.preventDefault(); setSearch(term.trim()); resetResults() }}>
          <label>Buscar por solicitante<input type="search" value={term} maxLength={200} placeholder="Nombre del solicitante"
            onChange={event => setTerm(event.target.value)} /></label>
          <div className="gestion-filter-grid">
            <label>Fecha de la reserva<input type="date" value={date} onChange={event => { setDate(event.target.value); resetResults() }} /></label>
            <label>Orden por fecha<select value={ascending ? 'asc' : 'desc'} onChange={event => { setAscending(event.target.value === 'asc'); resetResults() }}>
              <option value="asc">Más antiguas primero</option><option value="desc">Más recientes primero</option>
            </select></label>
          </div>
          <div className="reservas-inline-actions">
            <button type="submit" className="secondary small">Buscar entregas</button>
            {date && <button type="button" className="secondary small" onClick={() => { setDate(''); resetResults() }}>Todas las fechas</button>}
          </div>
        </form>
        {success && <p className="message success" role="status">Entrega registrada.</p>}
        {request.loading ? <p role="status">Cargando reservas…</p> : request.error ? <p className="message error" role="alert">{reservationError(request.error)}</p> : <>
          <div className="table-wrap"><table><thead><tr><th>Solicitante</th><th>Producto / unidad</th><th>Horario de Ecuador</th><th>Entrega</th></tr></thead><tbody>
            {rows.map(row => {
              const receipt = Array.isArray(row.entrega) ? row.entrega[0] : row.entrega
              const delivered = receipt && periodFields(receipt.entregado_en)
              return <tr key={row.id}>
                <td>{row.solicitante_nombre} · {ROLE_LABELS[row.solicitante_rol]}</td>
                <td>{row.producto?.nombre || row.equipo?.nombre}{receipt && <small className="gestion-secondary">{receipt.codigo_inventario}</small>}</td>
                <td>{formatPeriod(row.inicio,row.fin)}</td>
                <td>{delivered ? `Entregado el ${delivered.date} a las ${delivered.time}` :
                  <button type="button" className="secondary small" onClick={() => {
                    setSuccess(false)
                    setSelected({ ...row, productName: row.producto?.nombre || row.equipo?.nombre, validation: reservationQr(row.id, row.usuario_id) })
                  }}>Registrar entrega</button>}</td>
              </tr>
            })}
            {!rows.length && <tr><td colSpan={4}>No hay entregas que coincidan con los filtros.</td></tr>}
          </tbody></table></div>
          <GestionPager page={page} total={request.data?.total} pageSize={MOVEMENTS_PAGE_SIZE} label="entregas"
            onPage={value => { setPage(value); setSelected(null) }} />
        </>}
      </section>
    </div>
    {selected && <DeliveryForm key={selected.id + (selected.validation || '')} reservation={selected} validation={selected.validation} api={api} onClose={() => setSelected(null)}
      onSaved={() => { setSelected(null); setSuccess(true); setRevision(v => v + 1) }} />}
  </>
}
