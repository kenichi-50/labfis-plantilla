import { useEffect, useRef, useState } from 'react'
import { ScanBarcode } from 'lucide-react'
import ReservationQrScanner from './ReservationQrScanner'
import { useRequest } from '../lib/useRequest'
import { formatPeriod, reservationError } from '../lib/reservasApi'

export const reservationQr = (reservationId, userId) => `SIGELAB:RESERVA:${reservationId}:${userId}`

export default function ReservationLookup({ api, isReturn = false, version, onSelect }) {
  const [value, setValue] = useState('')
  const [lookup, setLookup] = useState(null)
  const [scanner, setScanner] = useState(false)
  const handledScan = useRef(null)
  const request = useRequest(async () => ({
    lookup, rows: await api.findReception(lookup.term, isReturn),
  }), [lookup, isReturn, version], Boolean(lookup))
  const rows = !request.loading && request.data?.lookup === lookup ? request.data.rows : null

  useEffect(() => {
    if (!lookup?.scanned || rows?.length !== 1 || handledScan.current === lookup) return
    handledScan.current = lookup
    onSelect(rows[0], lookup.term)
  }, [lookup, rows, onSelect])
  function update(next) {
    setValue(next)
    setLookup(null)
  }
  function search(input, scanned = false) {
    const term = input.trim()
    if (term.length >= 2) setLookup({ term, scanned })
  }
  function onRead(code) {
    setScanner(false)
    setValue(code)
    search(code, true)
  }

  return <section className="panel" aria-label="Validar reserva">
    <h3>Validar por nombre o QR</h3>
    <form onSubmit={event => { event.preventDefault(); search(value) }}>
      <label>Nombre del solicitante o QR<input value={value} maxLength={200} autoComplete="off"
        onChange={event => update(event.target.value)} placeholder="Nombre o código de la reserva"
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); search(value) }
        }} /></label>
      <div className="reservas-inline-actions">
        <button type="button" className="secondary small" onClick={() => setScanner(true)}><ScanBarcode size={16} /> Escanear QR de la reserva</button>
        <button type="submit" className="secondary small" disabled={value.trim().length < 2}>Buscar reserva</button>
      </div>
    </form>
    {scanner && <ReservationQrScanner onRead={onRead} onClose={() => setScanner(false)} />}
    {request.loading && <p role="status">Buscando reservas…</p>}
    {request.error && <p className="message error" role="alert">{reservationError(request.error)}</p>}
    {rows && (rows.length ? <ul className="reservas-lookup-results">
      {rows.map(row => <li key={row.reserva_id}>
        <span><strong>{row.solicitante}</strong><br />{row.equipo}{row.codigo_inventario && ` · ${row.codigo_inventario}`} · {formatPeriod(row.inicio, row.fin)}</span>
        <button type="button" className="secondary small"
          aria-label={`Seleccionar reserva de ${row.solicitante}, ${row.equipo}, ${formatPeriod(row.inicio, row.fin)}`}
          onClick={() => onSelect(row, lookup.term)}>Seleccionar</button>
      </li>)}
    </ul> : <p role="status">No hay reservas pendientes que coincidan con ese nombre o QR.</p>)}
  </section>
}
