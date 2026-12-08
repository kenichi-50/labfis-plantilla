import { useEffect, useId, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { addDays, ecuadorDate, formatDateInput, parseDateInput } from '../lib/reservationDates'
import './datePicker.css'
const weekdays = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do']
const dateLabel = date => new Intl.DateTimeFormat('es-EC', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))
const monthOffset = (month, offset) => { const date = new Date(`${month}-01T12:00:00Z`); date.setUTCMonth(date.getUTCMonth() + offset); return date.toISOString().slice(0, 7) }
export default function DatePicker({ value, onChange, disabled = false, label = 'Fecha', inline = false, minimum = ecuadorDate(), isOccupied }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const visible = inline || open
  const [month, setMonth] = useState((value && value >= minimum ? value : minimum).slice(0, 7))
  const [text, setText] = useState(formatDateInput(value))
  const root = useRef(null), input = useRef(null), toggle = useRef(null), calendar = useRef(null), editing = useRef(false), pendingFocus = useRef(null)
  useEffect(() => { if (!editing.current) setText(formatDateInput(value)) }, [value])
  useEffect(() => {
    if (!open) return
    const close = event => { if (!root.current?.contains(event.target)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  useEffect(() => {
    if (!visible || (inline && !pendingFocus.current)) return
    const desired = pendingFocus.current || value
    const button = desired && calendar.current?.querySelector(`button[data-date="${desired}"]:not(:disabled)`)
    ;(button || calendar.current?.querySelector('button[data-date]:not(:disabled)'))?.focus()
    pendingFocus.current = null
  }, [visible, inline, month])
  useEffect(() => { if (disabled) setOpen(false) }, [disabled])
  useEffect(() => {
    if (month < minimum.slice(0, 7)) setMonth(minimum.slice(0, 7))
  }, [month, minimum])
  function choose(date) {
    if (disabled || date < ecuadorDate()) return
    editing.current = false
    setText(formatDateInput(date))
    onChange(date)
    if (!inline) { setOpen(false); toggle.current?.focus() }
  }
  function keyboard(event, date) {
    const shifts = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    if (!(event.key in shifts)) return
    event.preventDefault()
    const next = addDays(date, shifts[event.key])
    if (next < minimum) return
    if (next.slice(0, 7) !== month) { pendingFocus.current = next; setMonth(next.slice(0, 7)) }
    else calendar.current?.querySelector(`button[data-date="${next}"]`)?.focus()
  }
  function show() { setMonth((value && value >= minimum ? value : minimum).slice(0, 7)); setOpen(current => !current) }
  const first = new Date(`${month}-01T12:00:00Z`)
  const offset = (first.getUTCDay() + 6) % 7
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  const cells = Array.from({ length: Math.ceil((offset + days) / 7) * 7 }, (_, i) => i >= offset && i < offset + days ? `${month}-${String(i - offset + 1).padStart(2, '0')}` : null)
  const rows = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7))
  return <div className={inline ? 'date-picker date-picker-inline' : 'date-picker'} ref={root} onKeyDown={event => { if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); toggle.current?.focus() } }}>
    {!inline && <><label htmlFor={id}>{label}</label><div className="date-picker-control"><input ref={input} id={id} type="text" inputMode="numeric" autoComplete="off" required disabled={disabled} value={text} placeholder="dd/mm/aaaa" aria-describedby={`${id}-hint`} onFocus={() => { editing.current = true }} onBlur={() => { editing.current = false; const parsed = parseDateInput(text); if (parsed) setText(formatDateInput(parsed)) }} onChange={event => { setText(event.target.value); onChange(parseDateInput(event.target.value)) }} onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); setMonth((value && value >= minimum ? value : minimum).slice(0, 7)); setOpen(true) } }} />
      <button ref={toggle} type="button" className="date-picker-toggle" disabled={disabled} aria-label="Abrir calendario de reservas" aria-expanded={open} aria-haspopup="dialog" aria-controls={`${id}-calendar`} onClick={show}><CalendarDays size={19} /></button>
    </div><small id={`${id}-hint`}>Desde hoy · hora de Ecuador</small></>}
    {visible && <section ref={calendar} id={`${id}-calendar`} className="date-picker-popover" role={inline ? undefined : 'dialog'} aria-label={inline ? label : 'Elegir fecha de reserva'}><header><button type="button" aria-label="Mes anterior" disabled={month <= minimum.slice(0, 7)} onClick={() => setMonth(current => monthOffset(current, -1))}><ChevronLeft size={17} /></button><strong aria-live="polite">{new Intl.DateTimeFormat('es-EC', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first)}</strong><button type="button" aria-label="Mes siguiente" onClick={() => setMonth(current => monthOffset(current, 1))}><ChevronRight size={17} /></button></header>
      <div role="grid" aria-label="Días del mes"><div className="date-picker-week" role="row">{weekdays.map(day => <span role="columnheader" key={day}>{day}</span>)}</div>{rows.map((row, index) => <div role="row" className="date-picker-week" key={index}>{row.map((date, day) => <div role="gridcell" key={date || `empty-${day}`}>{date && <button type="button" data-date={date} disabled={date < minimum} aria-label={dateLabel(date) + (date >= minimum && isOccupied?.(date) ? ', con reservas' : '')} aria-pressed={date === value} className={[date === value && 'selected', date >= minimum && isOccupied?.(date) && 'occupied'].filter(Boolean).join(' ')} onKeyDown={event => keyboard(event, date)} onClick={() => choose(date)}>{Number(date.slice(-2))}</button>}</div>)}</div>)}</div>
      <footer><span>{inline ? '• Día con reservas' : 'Hora de Ecuador continental'}</span><button type="button" onClick={() => { setMonth(minimum.slice(0, 7)); choose(minimum) }}>Hoy</button></footer>
    </section>}
  </div>
}
