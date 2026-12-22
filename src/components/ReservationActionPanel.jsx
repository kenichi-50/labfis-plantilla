import { useEffect, useId, useRef } from 'react'

export default function ReservationActionPanel({ title, children }) {
  const titleId = useId()
  const heading = useRef(null)

  useEffect(() => {
    heading.current?.focus()
  }, [])

  return <section className="panel reservas-action-panel" aria-labelledby={titleId}>
    <h3 id={titleId} ref={heading} tabIndex={-1}>{title}</h3>
    {children}
  </section>
}
