import './timePicker.css'

const hours = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, '0'))
const minutes = Array.from({ length: 60 }, (_, minute) => String(minute).padStart(2, '0'))

export default function TimePicker({ label, minuteLabel, value, onChange, disabled = false, min = '00:00', max = '23:59' }) {
  const [hour, minute] = value.split(':')
  const [minHour, minMinute] = min.split(':')
  const [maxHour, maxMinute] = max.split(':')
  const minuteMinimum = hour === minHour ? minMinute : '00'
  const minuteMaximum = hour === maxHour ? maxMinute : '59'
  const hourAllowed = option => option >= minHour && option <= maxHour
  const minuteAllowed = option => option >= minuteMinimum && option <= minuteMaximum

  function selectHour(nextHour) {
    const firstMinute = nextHour === minHour ? minMinute : '00'
    const lastMinute = nextHour === maxHour ? maxMinute : '59'
    const nextMinute = minute && minute >= firstMinute ? (minute <= lastMinute ? minute : lastMinute) : firstMinute
    onChange(`${nextHour}:${nextMinute}`)
  }

  return <fieldset className="time-picker" disabled={disabled}>
    <legend>{label}</legend>
    <div className="time-picker-controls">
      <select aria-label={label} required value={hour} onChange={event => selectHour(event.target.value)}>
        <option value="" disabled>Hora</option>
        {hours.filter(option => hourAllowed(option) || option === hour).map(option =>
          <option key={option} value={option} disabled={!hourAllowed(option)}>{option}</option>)}
      </select>
      <span aria-hidden="true">:</span>
      <select aria-label={minuteLabel} required value={minute || ''} disabled={!hour || !hourAllowed(hour)}
        onChange={event => onChange(`${hour}:${event.target.value}`)}>
        <option value="" disabled>Min</option>
        {minutes.filter(option => minuteAllowed(option) || option === minute).map(option =>
          <option key={option} value={option} disabled={!minuteAllowed(option)}>{option}</option>)}
      </select>
    </div>
  </fieldset>
}
