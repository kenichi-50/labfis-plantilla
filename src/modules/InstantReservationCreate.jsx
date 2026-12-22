import { useEffect, useRef, useState } from 'react'
import { formatPeriod, reservationError, ROLE_LABELS } from '../lib/reservasApi'
import { CATALOG_PAGE_SIZE } from '../lib/gestionApi'
import { useRequest } from '../lib/useRequest'
import { CatalogSearch, GestionPager, useCatalogPage } from './GestionQuery'

function ErrorMessage({ error }) {
  return error && <p role="alert" className="message error">{reservationError(error)}</p>
}

function InstantForm({ api, user, onBack, onSaved }) {
  const [minutes, setMinutes] = useState('60')
  const [product, setProduct] = useState('')
  const [activity, setActivity] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [revision, setRevision] = useState(0)
  const pending = useRef(false)
  const duration = Number(minutes)
  const request = useRequest(() => api.instantProducts(user.usuario_id, duration),
    [api, user.usuario_id, duration, revision], Number.isInteger(duration) && duration > 0)
  const products = request.data || []
  const eligible = products.some(item => item.producto_id === product)
  async function submit(event) {
    event.preventDefault()
    if (pending.current || !eligible || request.loading || !activity.trim()) return
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      const reservation = await api.createInstant(user.usuario_id, product, duration, activity.trim())
      onSaved(reservation)
    } catch (failure) {
      setError(failure)
      setRevision(value => value + 1)
    } finally {
      setBusy(false)
      pending.current = false
    }
  }

  return <form aria-label="Nueva reserva inmediata" onSubmit={submit}>
    <div className="gestion-filter-grid">
      <label>Duración del préstamo en minutos<input type="number" required min="1" step="1" value={minutes} disabled={busy}
        onChange={event => { setMinutes(event.target.value); setProduct('') }} /></label>
      <label>Producto disponible<select required disabled={busy || request.loading || !products.length} value={eligible ? product : ''}
        onChange={event => setProduct(event.target.value)}>
        <option value="">Selecciona un producto</option>
        {products.map(item => <option value={item.producto_id} key={item.producto_id}>{item.nombre}</option>)}
      </select></label>
    </div>
    {request.loading && <p role="status">Comprobando cupos…</p>}
    {!request.loading && !request.error && request.data?.length === 0 &&
      <p className="hint">No hay productos disponibles para esta cuenta con la duración indicada.</p>}
    <ErrorMessage error={request.error || error} />
    <label>Actividad académica<textarea required rows="2" maxLength="500" value={activity} disabled={busy}
      onChange={event => setActivity(event.target.value)} /></label>
    <div className="reservas-inline-actions">
      <button type="button" className="secondary" disabled={busy} onClick={onBack}>Volver a usuarios</button>
      <button type="submit" disabled={busy || request.loading || !eligible}>Crear reserva inmediata</button>
    </div>
  </form>
}

export default function InstantReservationCreate({ api, onDeliveries, onList }) {
  const [user, setUser] = useState(null)
  const [saved, setSaved] = useState(null)
  const [revision, setRevision] = useState(0)
  const formHeading = useRef(null)
  const { request: users, page, search, applySearch, goToPage } = useCatalogPage(api.instantUsers, revision)
  const rows = users.data || []
  const selectedId = user?.usuario_id

  useEffect(() => {
    if (selectedId) formHeading.current?.focus()
  }, [selectedId])

  if (user) return <section className="panel gestion-editor" aria-labelledby="gestion-recipient-form-title">
    <div className="reservas-section-heading">
      <h3 id="gestion-recipient-form-title" className="gestion-recipient-form-title" ref={formHeading} tabIndex={-1}>Reserva para {user.nombre}</h3>
    </div>
    <InstantForm key={user.usuario_id} api={api} user={user} onBack={() => setUser(null)} onSaved={reservation => {
      setSaved(reservation)
      setUser(current => current?.usuario_id === user.usuario_id ? null : current)
    }} />
  </section>

  return <>
    <div className="gestion-recipient-layout">
      <section className="panel" aria-labelledby="gestion-recipients-title">
        <h3 id="gestion-recipients-title">Usuarios autorizados</h3>
        <CatalogSearch activeSearch={search} label="Buscar usuario" placeholder="Nombre o código de usuario"
          onSearch={applySearch} />
        {users.loading ? <p role="status">Cargando usuarios…</p> : users.error ? <>
          <ErrorMessage error={users.error} />
          <button type="button" className="secondary small" onClick={() => setRevision(value => value + 1)}>Reintentar</button>
        </> : <>
          <div className="table-wrap gestion-recipients-table">
            <table>
              <caption className="reservas-sr-only">Usuarios disponibles para una reserva</caption>
              <thead><tr><th scope="col">Nombre</th><th scope="col">Código</th><th scope="col">Rol</th>
                <th scope="col" className="gestion-recipient-action">Acción</th></tr></thead>
              <tbody>{rows.map(row => <tr key={row.usuario_id}>
                  <td><strong>{row.nombre}</strong></td>
                  <td><code className="gestion-recipient-code">{row.codigo}</code></td>
                  <td>{ROLE_LABELS[row.rol]}</td>
                  <td className="gestion-recipient-action">
                    <button type="button" className="secondary small" aria-label={`Seleccionar ${row.nombre} (${row.codigo})`}
                      onClick={() => { setUser(row); setSaved(null) }}>Seleccionar</button>
                  </td>
                </tr>)}
              {!rows.length && <tr><td className="empty" colSpan={4}>
                {search ? 'No hay usuarios que coincidan con la búsqueda.' : 'No hay usuarios autorizados en esta página.'}
              </td></tr>}</tbody>
            </table>
          </div>
          <GestionPager page={page} pageSize={CATALOG_PAGE_SIZE}
            total={rows.length ? Number(rows[0].total) : page === 1 ? 0 : null} label="usuarios" onPage={goToPage} />
        </>}
      </section>
    </div>
    {saved && <div className="panel message success" role="status">
      <p>Reserva registrada para {saved.solicitante_nombre}. {formatPeriod(saved.inicio, saved.fin)}</p>
      <div className="reservas-inline-actions">
        <button type="button" className="secondary small" onClick={onList}>Ver reservas inmediatas</button>
        <button type="button" className="secondary small" onClick={onDeliveries}>Ir a Entregas</button>
      </div>
    </div>}
  </>
}
