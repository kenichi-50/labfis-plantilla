import { useEffect, useState } from 'react'
import ReservationLifecycleStatus from '../components/ReservationLifecycleStatus'
import { formatPeriod, reservationError } from '../lib/reservasApi'
import { CATALOG_PAGE_SIZE } from '../lib/gestionApi'
import { ecuadorDate } from '../lib/reservationDates'
import { useRequest } from '../lib/useRequest'
import { GestionPager } from './GestionQuery'
import InstantReservationCreate from './InstantReservationCreate'

function InstantReservationList({ api, onDeliveries }) {
  const [now, setNow] = useState(Date.now)
  const today = ecuadorDate(now)
  const [pagination, setPagination] = useState({ date: today, page: 1 })
  const page = pagination.date === today ? pagination.page : 1
  const [revision, setRevision] = useState(0)
  const request = useRequest(() => api.instantReservations(today, page), [api, today, page, revision])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  return <section className="panel">
    <div className="reservas-section-heading"><h3>Reservas inmediatas de hoy</h3>
      <div className="reservas-inline-actions">
        <button type="button" className="secondary small" disabled={request.loading} onClick={() => setRevision(value => value + 1)}>Actualizar</button>
        <button type="button" className="secondary small" onClick={onDeliveries}>Ver entregas</button>
      </div>
    </div>
    {request.loading ? <p role="status">Cargando reservas…</p> : request.error ? <p role="alert" className="message error">{reservationError(request.error)}</p> : <>
      <div className="table-wrap"><table><thead><tr><th>Usuario</th><th>Producto</th><th>Horario de Ecuador</th><th>Estado</th></tr></thead>
        <tbody>{request.data.rows.map(row => <tr key={row.id}><td>{row.solicitante_nombre}</td><td>{row.producto?.nombre}</td>
          <td>{formatPeriod(row.inicio, row.fin)}</td><td><ReservationLifecycleStatus reservation={row} now={now} /></td></tr>)}
          {!request.data.rows.length && <tr><td colSpan="4">Todavía no hay reservas inmediatas para hoy.</td></tr>}
        </tbody>
      </table></div>
      <GestionPager page={page} pageSize={CATALOG_PAGE_SIZE} total={request.data.total} label="reservas"
        onPage={nextPage => setPagination({ date: today, page: nextPage })} />
    </>}
  </section>
}

export default function InstantReservations({ api, onDeliveries }) {
  const [view, setView] = useState('list')

  return <div className="module-page reservas-module gestion-module">
    <h2>Reservas inmediatas</h2>
    <div className="tabs" role="group" aria-label="Vistas de reservas inmediatas">
      <button type="button" className={view === 'list' ? 'active' : ''} aria-pressed={view === 'list'}
        onClick={() => setView('list')}>Reservas de hoy</button>
      <button type="button" className={view === 'create' ? 'active' : ''} aria-pressed={view === 'create'}
        onClick={() => setView('create')}>Reservar para otra persona</button>
    </div>
    {view === 'create' ? <InstantReservationCreate api={api} onDeliveries={onDeliveries}
      onList={() => setView('list')} /> : <InstantReservationList api={api} onDeliveries={onDeliveries} />}
  </div>
}
