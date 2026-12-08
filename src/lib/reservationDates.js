const ecuadorClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Guayaquil', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export function ecuadorDateTime(now = new Date()) {
  const parts = Object.fromEntries(ecuadorClock.formatToParts(now).map(({ type, value }) => [type, value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

export const ecuadorDate = now => ecuadorDateTime(now).date

export function addDays(date, amount) {
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + amount)
  return value.toISOString().slice(0, 10)
}
export function parseDateInput(input) {
  let value = input.trim()
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value)
  if (match) value = `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return ''
  const date = new Date(`${value}T12:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : ''
}
export const formatDateInput = value => value ? value.split('-').reverse().join('/') : ''
export function minuteAfter(time) {
  const [hour, minute] = time.split(':').map(Number)
  const total = hour * 60 + minute + 1
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export function assertBookableStart(date, start, now = new Date()) {
  const local = ecuadorDateTime(now)
  if (date < local.date) throw new Error('Selecciona hoy o una fecha posterior en Ecuador continental.')
  if (date === local.date && start < local.time) {
    throw new Error(`Para hoy, elige una hora inicial desde las ${local.time} (hora de Ecuador continental).`)
  }
}
