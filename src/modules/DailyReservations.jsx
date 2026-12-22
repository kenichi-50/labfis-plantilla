import { useEffect, useState } from 'react'
import ReservationLifecycleStatus from '../components/ReservationLifecycleStatus'
import { formatPeriod, reservationError } from '../lib/reservasApi'
import { addDays, ecuadorDate } from '../lib/reservationDates'
import { useRequest } from '../lib/useRequest'
import { GestionPager } from './GestionQuery'
import { ReservationAction } from './Reservas'

export default function DailyReservations({ api }) {
  const [now, setNow] = useState(Date.now)
  const [selectedDate, setSelectedDate] = useState('')
  const date = selectedDate || ecuadorDate(now)
  const [pagination, setPagination] = useState({ date, page: 1 })
  const page = pagination.date === date ? pagination.page : 1
  const [pageSize, setPageSize] = useState(10)
  const [revision, setRevision] = useState(0)
  const [selection, setSelection] = useState(null)
  const [success, setSuccess] = useState('')
  const request = useRequest(() => api.dailyReservations({ date, page, pageSize }), [api, date, page, pageSize, revision])
  const rows = request.data || []

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  function refresh() {
    setRevision(value => value + 1)
  }

  function save(row, mode) {
    setSelection(null)
    setSuccess(mode === 'modify' ? 'Reserva modificada.' : 'Reserva eliminada.')
    const belongsToDate = Date.parse(row.inicio) < Date.parse(`${addDays(date, 1)}T00:00:00-05:00`)
      && Date.parse(row.fin) > Date.parse(`${date}T00:00:00-05:00`)
    if (page > 1 && rows.length === 1 && (mode === 'delete' || !belongsToDate)) {
      setPagination({ date, page: page - 1 })
    }
    refresh()
  }

  if (selection) return <ReservationAction selection={selection} api={api} onClose={() => setSelection(null)}
    onSaved={save} onConflict={refresh} />

  return <section className="panel" aria-busy={request.loading}>
    <div className="reservas-section-heading">
      <h3>Reservas del día</h3>
      <button type="button" className="secondary small" disabled={request.loading} onClick={refresh}>Actualizar</button>
    </div>
    <div className="gestion-filter-grid">
      <label>Fecha de la reserva<input type="date" value={date} onChange={event => {
        if (!event.target.value) return
        setSelectedDate(event.target.value)
        setPagination({ date: event.target.value, page: 1 })
        setSuccess('')
      }} /></label>
      <label>Reservas por página<select value={pageSize} onChange={event => {
        setPageSize(Number(event.target.value))
        setPagination({ date, page: 1 })
      }}>
        {[10, 20, 50, 100].map(size => <option value={size} key={size}>{size}</option>)}
      </select></label>
    </div>
    {success && <p role="status" className="message success">{success}</p>}
    {request.loading ? <p role="status">Cargando reservas…</p>
      : request.error ? <p role="alert" className="message error">{reservationError(request.error)}</p> : <>
        <div className="table-wrap">
          <table>
            <caption className="reservas-sr-only">Reservas del día en horario de Ecuador</caption>
            <thead><tr>
              <th scope="col">Solicitante</th><th scope="col">Creada por</th><th scope="col">Producto</th>
              <th scope="col">Actividad</th><th scope="col">Horario de Ecuador</th><th scope="col">Estado</th>
              <th scope="col">Extensión</th><th scope="col">Acciones</th>
            </tr></thead>
            <tbody>
              {rows.map(row => {
                const delivered = Boolean(row.entregado_en || row.estado === 'ACTIVA' || row.liberado_en)
                return <tr key={row.id}>
                  <td>{row.solicitante_nombre}</td><td>{row.creada_por_nombre || 'Sin registro'}</td>
                  <td>{row.equipo_nombre}{row.codigo_inventario && <small className="gestion-secondary">{row.codigo_inventario}</small>}</td>
                  <td className="reservas-activity">{row.actividad}</td>
                  <td>{formatPeriod(row.inicio, row.fin)}</td>
                  <td><ReservationLifecycleStatus reservation={row} now={now} /></td>
                  <td>{row.extension_registrada == null ? 'Sin registro' : row.extension_registrada ? 'Sí' : 'No'}</td>
                  <td>{delivered ? <span className="muted">Solo lectura</span> : <div className="reservas-inline-actions">
                    {row.estado === 'PENDIENTE' && <button type="button" className="secondary small"
                      onClick={() => { setSuccess(''); setSelection({ mode: 'modify', row, managed: true }) }}>Modificar</button>}
                    <button type="button" className="secondary small"
                      onClick={() => { setSuccess(''); setSelection({ mode: 'delete', row }) }}>Eliminar</button>
                  </div>}</td>
                </tr>
              })}
              {!rows.length && <tr><td colSpan={8}>No hay reservas para esta página.</td></tr>}
            </tbody>
          </table>
        </div>
        <GestionPager page={page} pageSize={pageSize} total={rows.length ? Number(rows[0].total) : page === 1 ? 0 : null}
          label="reservas" onPage={nextPage => setPagination({ date, page: nextPage })} />
      </>}
  </section>
}
