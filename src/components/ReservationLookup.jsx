import { useEffect, useRef, useState } from 'react'
import { ScanBarcode } from 'lucide-react'
import ReservationQrScanner from './ReservationQrScanner'
import { useRequest } from '../lib/useRequest'
import { formatPeriod, reservationError } from '../lib/reservasApi'

const reservationIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const reservationQrPrefix = /^SIGELAB:RESERVA:/i

export const reservationQr = (reservationId, userId) => `SIGELAB:RESERVA:${reservationId}:${userId}`

export default function ReservationLookup({ api, isReturn = false, version, onSelect }) {
  const [value, setValue] = useState('')
  const [lookup, setLookup] = useState(null)
  const [scanner, setScanner] = useState(false)
  const handledDirectLookup = useRef(null)
  const request = useRequest(async () => ({
    lookup, rows: await api.findReception(lookup.term, isReturn),
  }), [lookup, isReturn, version], Boolean(lookup))
  const rows = !request.loading && request.data?.lookup === lookup ? request.data.rows : null

  useEffect(() => {
    if (!lookup?.direct || rows?.length !== 1 || handledDirectLookup.current === lookup) return
    handledDirectLookup.current = lookup
    onSelect(rows[0], lookup.term)
    if (!isReturn) setLookup(null)
  }, [lookup, rows, isReturn, onSelect])
  function update(next) {
    setValue(next)
    setLookup(null)
  }
  function search(input, scanned = false) {
    const term = input.trim()
    const direct = scanned || (!isReturn && (reservationIdPattern.test(term) || reservationQrPrefix.test(term)))
    if (term.length >= 2) setLookup({ term, direct })
  }
  function onRead(code) {
    setScanner(false)
    setValue(code)
    search(code, true)
  }

  return <section className="panel" aria-label={isReturn ? 'Validar reserva' : 'Localizar reserva para entrega'}>
    <h3>{isReturn ? 'Validar por nombre o QR' : 'Abrir entrega de equipo'}</h3>
    <form onSubmit={event => { event.preventDefault(); search(value) }}>
      <label>{isReturn ? 'Nombre del solicitante o QR' : 'Nombre, ID o QR de la reserva'}<input value={value} maxLength={200} autoComplete="off"
        onChange={event => update(event.target.value)} placeholder={isReturn ? 'Nombre o código de la reserva' : 'Nombre del solicitante o ID de la reserva'}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); search(value) }
        }} /></label>
      <div className="reservas-inline-actions">
        <button type="button" className="secondary small" onClick={() => setScanner(true)}><ScanBarcode size={16} /> Escanear QR de la reserva</button>
        <button type="submit" className="secondary small" disabled={value.trim().length < 2}>{!isReturn && (reservationIdPattern.test(value.trim()) || reservationQrPrefix.test(value.trim())) ? 'Abrir entrega' : 'Buscar reserva'}</button>
      </div>
    </form>
    {scanner && <ReservationQrScanner onRead={onRead} onClose={() => setScanner(false)} />}
    {request.loading && <p role="status">Buscando reservas…</p>}
    {request.error && <p className="message error" role="alert">{reservationError(request.error)}</p>}
    {rows && (rows.length ? <ul className="reservas-lookup-results">
      {rows.map(row => <li key={row.reserva_id}>
        <span><strong>{row.solicitante}</strong><br />{row.equipo}{row.codigo_inventario && ` · ${row.codigo_inventario}`} · {formatPeriod(row.inicio, row.fin)}</span>
        <button type="button" className="secondary small"
          aria-label={`${isReturn ? 'Seleccionar reserva' : 'Abrir entrega'} de ${row.solicitante}, ${row.equipo}, ${formatPeriod(row.inicio, row.fin)}`}
          onClick={() => onSelect(row, lookup.term)}>{isReturn ? 'Seleccionar' : 'Abrir entrega'}</button>
      </li>)}
    </ul> : <p role="status">{isReturn ? 'No hay reservas pendientes que coincidan con ese nombre o QR.' : 'No hay entregas pendientes que coincidan con la búsqueda.'}</p>)}
  </section>
}
