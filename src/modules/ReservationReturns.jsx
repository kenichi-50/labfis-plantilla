import { useRef, useState } from 'react'
import EquipmentLabelInput, { matchesEquipmentLabel } from '../components/EquipmentLabelInput'
import ReservationLookup from '../components/ReservationLookup'
import { useRequest } from '../lib/useRequest'
import { ecuadorDate } from '../lib/reservationDates'
import { MOVEMENTS_PAGE_SIZE, periodFields, reservationError } from '../lib/reservasApi'

import { GestionPager } from './GestionQuery'

function dateTime(timestamp) {
  const { date, time } = periodFields(timestamp)
  return `${date} · ${time}`
}

function ReturnAction({ action, row, validation, api, onClose, onSaved }) {
  const [code, setCode] = useState('')
  const [condition, setCondition] = useState('')
  const [note, setNote] = useState('')
  const [until, setUntil] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const pending = useRef(false)
  const isReturn = action === 'return'
  const isRestriction = action === 'restrict'
  const validCode = Boolean(validation) || matchesEquipmentLabel(code, row.codigo_inventario)
  const canSubmit = isReturn ? validCode && condition && (condition !== 'MAL_ESTADO' || note.trim()) :
    !isRestriction || until >= ecuadorDate()
  const title = isReturn ? 'Registrar devolución' : isRestriction ? 'Restringir reservas' : 'Levantar restricción'

  async function submit(event) {
    event.preventDefault()
    if (pending.current || !canSubmit) return
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      if (isReturn && validation) await api.returnByReservation(row.reserva_id, validation, condition, note.trim())
      else if (isReturn) await api.returnEquipment({
        reservationId: row.reserva_id, code: code.trim(), condition, note: note.trim(),
      })
      else if (isRestriction) await api.restrict(row.devolucion_id, until)
      else await api.liftRestriction(row.restriccion_id)
      onSaved(action)
    } catch (failure) { setError(failure) }
    finally { pending.current = false; setBusy(false) }
  }

  return <form className="panel" aria-label={title} onSubmit={submit}>
    <h3>{title}</h3>
    <p>{row.solicitante} · {row.equipo} · {row.codigo_inventario}</p>
    {isReturn ? <>
      <p className="hint">Fin previsto: {dateTime(row.fin_previsto)}. La hora de devolución se registra al confirmar.</p>
      {validation ? <p className="hint">Reserva identificada. Revisa el equipo y registra su estado.</p> :
        <EquipmentLabelInput value={code} disabled={busy} onChange={value => { setCode(value); setError(null) }} />}
      {code.trim() && !validCode && <p className="message error" role="alert">La etiqueta no corresponde al equipo entregado.</p>}
      <label>Estado del equipo<select value={condition} required disabled={busy} onChange={event => setCondition(event.target.value)}>
        <option value="">Selecciona el estado</option><option value="BUENO">Buen estado</option><option value="MAL_ESTADO">Mal estado</option>
      </select></label>
      <label>{condition === 'MAL_ESTADO' ? 'Describe los daños' : 'Observaciones'}<textarea value={note} rows={3} maxLength={1000}
        required={condition === 'MAL_ESTADO'} disabled={busy} onChange={event => setNote(event.target.value)} /></label>
    </> : isRestriction ? <>
      <p>{row.tardia && row.condicion === 'MAL_ESTADO' ? 'Devolución tardía y en mal estado.' : row.tardia ? 'Devolución tardía.' : 'Devolución en mal estado.'}</p>
      <label>Último día de restricción<input type="date" required min={ecuadorDate()} value={until} disabled={busy}
        onChange={event => setUntil(event.target.value)} /></label>
      <p className="hint">Hasta ese día inclusive, la cuenta no podrá crear, mover ni extender reservas.</p>
    </> : <p>Confirma que quieres levantar esta restricción de reservas.</p>}
    {error && <p className="message error" role="alert">{reservationError(error)}</p>}
    <div className="reservas-inline-actions">
      <button type="submit" disabled={busy || !canSubmit}>{isReturn ? 'Confirmar devolución' : isRestriction ? 'Aplicar restricción' : 'Confirmar levantamiento'}</button>
      <button type="button" className="secondary" onClick={onClose} disabled={busy}>Volver</button>
    </div>
  </form>
}

export default function ReservationReturns({ api }) {
  const [registered, setRegistered] = useState(false)
  const [term, setTerm] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [order, setOrder] = useState(null)
  const [revision, setRevision] = useState(0)
  const [target, setTarget] = useState(null)
  const [notice, setNotice] = useState('')
  const ascending = order ?? !registered
  const request = useRequest(() => api.returns({ registered, search, page, ascending }), [registered, search, page, ascending, revision])
  const rows = request.data || []
  function chooseList(value) { setRegistered(value); setPage(1); setTarget(null); setNotice('') }
  function chooseAction(row, action, validation) { setTarget({ row, action, validation }); setNotice('') }
  function saved(action) {
    if (action === 'return') { setRegistered(true); setPage(1) }
    setTarget(null)
    setNotice({ return: 'Devolución registrada.', restrict: 'Restricción aplicada.', lift: 'Restricción levantada.' }[action])
    setRevision(value => value + 1)
  }

  return <>
    {!registered && <ReservationLookup api={api} isReturn version={revision}
      onSelect={(row, validation) => chooseAction({ ...row, fin_previsto: row.fin }, 'return', validation)} />}
    <section className="panel" aria-busy={request.loading}>
      <div className="reservas-section-heading"><h3>Devolución de equipos</h3>
        <button type="button" className="secondary small" disabled={request.loading} onClick={() => setRevision(value => value + 1)}>Actualizar</button></div>
      <div className="tabs" aria-label="Estado de devoluciones">
        <button type="button" className={!registered ? 'active' : ''} aria-pressed={!registered} onClick={() => chooseList(false)}>Pendientes</button>
        <button type="button" className={registered ? 'active' : ''} aria-pressed={registered} onClick={() => chooseList(true)}>Registradas</button>
      </div>
      <form onSubmit={event => { event.preventDefault(); setSearch(term.trim()); setPage(1); setTarget(null) }}>
        <div className="gestion-filter-grid">
          <label>Buscar devolución<input type="search" value={term} maxLength={200} onChange={event => setTerm(event.target.value)} placeholder="Nombre del solicitante, equipo o código" /></label>
          <label>Orden por fecha<select value={ascending ? 'asc' : 'desc'} onChange={event => { setOrder(event.target.value === 'asc'); setPage(1); setTarget(null) }}>
            <option value="asc">Más antiguas primero</option><option value="desc">Más recientes primero</option>
          </select></label>
        </div>
        <button type="submit" className="secondary small">Buscar</button>
      </form>
      {notice && <p className="message success" role="status">{notice}</p>}
      {request.loading ? <p role="status">Cargando devoluciones…</p> : request.error ? <p className="message error" role="alert">{reservationError(request.error)}</p> : <>
        <div className="table-wrap"><table><thead><tr><th>Solicitante</th><th>Equipo</th><th>Fin previsto</th>{registered && <th>Devolución</th>}<th>Acciones</th></tr></thead><tbody>
          {rows.map(row => <tr key={row.devolucion_id || row.reserva_id}>
            <td>{row.solicitante}</td><td>{row.equipo} · {row.codigo_inventario}</td>
            <td>{dateTime(row.fin_previsto)}{!registered && row.tardia && <small className="gestion-secondary">Devolución pendiente con retraso</small>}</td>
            {registered && <td>{dateTime(row.devuelto_en)}<br />{row.condicion === 'BUENO' ? 'Buen estado' : 'Mal estado'}
              {row.tardia && ' · Tardía'}{row.observaciones && <p>{row.observaciones}</p>}</td>}
            <td>{!registered ? <button type="button" className="secondary small" onClick={() => chooseAction(row, 'return')}>Registrar devolución</button> :
              row.restriccion_vigente ? <>
                <p>Restringido hasta {row.restringido_hasta}</p>
                <button type="button" className="secondary small" onClick={() => chooseAction(row, 'lift')}>Levantar restricción</button>
              </> : row.restriccion_id ? 'Restricción finalizada' :
                (row.tardia || row.condicion === 'MAL_ESTADO') ?
                  <button type="button" className="secondary small" onClick={() => chooseAction(row, 'restrict')}>Restringir reservas</button> : 'Sin incidencias'}</td>
          </tr>)}
          {!rows.length && <tr><td colSpan={registered ? 5 : 4}>No hay devoluciones con estos filtros.</td></tr>}
        </tbody></table></div>
        {(page > 1 || rows[0]?.total > MOVEMENTS_PAGE_SIZE) && <GestionPager page={page} total={rows[0]?.total == null ? null : Number(rows[0].total)}
          pageSize={MOVEMENTS_PAGE_SIZE} label="devoluciones" onPage={value => { setPage(value); setTarget(null) }} />}
      </>}
    </section>
    {target && <ReturnAction key={target.action + (target.row.devolucion_id || target.row.reserva_id) + (target.validation || '')} action={target.action} row={target.row} validation={target.validation} api={api}
      onSaved={saved} onClose={() => setTarget(null)} />}
  </>
}
