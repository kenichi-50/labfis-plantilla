import { useEffect, useId, useRef } from 'react'
import { ArrowLeft, Check, Package } from 'lucide-react'
import './reservationActionPanel.css'

export function ReservationSummary({
  title, label = 'Detalle de la reserva', icon: Icon = Package, details = [], children,
}) {
  return <section className="reservation-summary-card" aria-label={label}>
    <div className="reservation-summary-title">
      <span className="reservation-summary-icon"><Icon size={22} aria-hidden="true" /></span>
      <h4>{title}</h4>
    </div>
    {details.length > 0 && <dl className="reservation-summary-meta">
      {details.filter(Boolean).map(({ label, value, icon: DetailIcon }) => <div key={label}>
        <dt>{DetailIcon && <DetailIcon size={15} aria-hidden="true" />}{label}</dt>
        <dd>{value}</dd>
      </div>)}
    </dl>}
    {children}
  </section>
}

export function ReservationActionLayout({ summary, fieldsTitle, fieldsLabel = fieldsTitle, fieldsNote, children }) {
  return <div className="reservation-action-layout">
    {summary}
    <section className="reservation-action-fields" aria-label={fieldsLabel}>
      <div className="reservation-action-fields-heading">
        <h4>{fieldsTitle}</h4>
        {fieldsNote && <span>{fieldsNote}</span>}
      </div>
      {children}
    </section>
  </div>
}

export function ReservationActionButtons({ onBack, backLabel = 'Volver', busy, confirmLabel, confirmDisabled }) {
  return <div className="reservas-dialog-actions reservation-action-buttons">
    {onBack && <button type="button" className="secondary" disabled={busy} onClick={onBack}>
      <ArrowLeft size={16} aria-hidden="true" />{backLabel}
    </button>}
    <button type="submit" disabled={busy || confirmDisabled}>
      <Check size={16} aria-hidden="true" />{confirmLabel}
    </button>
  </div>
}

export default function ReservationActionPanel({
  title, formLabel = title, onSubmit, summary, fieldsTitle, fieldsLabel = fieldsTitle, fieldsNote,
  onBack, backLabel, busy, confirmLabel, confirmDisabled, focusHeading = true, children,
}) {
  const titleId = useId()
  const heading = useRef(null)

  useEffect(() => {
    if (focusHeading) heading.current?.focus()
  }, [focusHeading])

  return <section className="panel reservas-action-panel" aria-labelledby={titleId}>
    <h3 id={titleId} ref={heading} tabIndex={-1}>{title}</h3>
    <form className="reservas-dialog-form" aria-label={formLabel} onSubmit={onSubmit}>
      <ReservationActionLayout summary={summary} fieldsTitle={fieldsTitle} fieldsLabel={fieldsLabel} fieldsNote={fieldsNote}>
        {children}
      </ReservationActionLayout>
      <ReservationActionButtons onBack={onBack} backLabel={backLabel} busy={busy}
        confirmLabel={confirmLabel} confirmDisabled={confirmDisabled} />
    </form>
  </section>
}
