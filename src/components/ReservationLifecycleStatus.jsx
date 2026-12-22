export default function ReservationLifecycleStatus({ reservation, now }) {
  if (reservation.liberado_en) return <span className="instant-status instant-status-complete">Devuelta</span>
  if (reservation.entregado_en || reservation.estado === 'ACTIVA') return <span className="instant-status instant-status-complete">Entregada</span>
  if (reservation.estado === 'CANCELADA') return <>Cancelada</>
  if (Date.parse(reservation.fin) <= now) return <span className="instant-status instant-status-overdue">Vencida sin entrega</span>
  return <span className="instant-status instant-status-pending">Pendiente de entrega</span>
}
