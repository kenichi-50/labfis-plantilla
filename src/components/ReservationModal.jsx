import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

export default function ReservationModal({ title, onClose, busy, children, className = '' }) {
  const ref = useRef(null)
  const titleId = useId()
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const previous = document.activeElement
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    ref.current?.focus()
    return () => { document.body.style.overflow = overflow; previous?.focus?.() }
  }, [])
  function onKeyDown(event) {
    if (event.key === 'Escape' && !busy) { event.preventDefault(); close.current() }
    if (event.key === 'Tab') {
      const elements = Array.from(ref.current.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]'))
      const first = elements[0], last = elements.at(-1)
      if (!first) { event.preventDefault(); return }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === ref.current)) { event.preventDefault(); first.focus() }
    }
  }
  return createPortal(<div className="reservas-overlay"><section ref={ref} className={['reservas-dialog', className].filter(Boolean).join(' ')} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex="-1" onKeyDown={onKeyDown}>
    <div className="reservas-dialog-heading"><h2 id={titleId}>{title}</h2><button type="button" className="secondary small" aria-label="Cerrar diálogo" disabled={busy} onClick={onClose}><X size={18} /></button></div>
    {children}
  </section></div>, document.body)
}
