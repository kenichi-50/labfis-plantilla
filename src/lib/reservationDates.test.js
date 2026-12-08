import { describe, it, expect } from 'vitest'
import { ecuadorDateTime, parseDateInput } from './reservationDates'
import { buildReservationPeriod, buildPeriod } from './reservasApi'

describe('reservas en Ecuador continental', () => {
  const now = new Date('2026-11-23T02:30:45Z')
  const current = { date: '2026-11-22', start: '21:30', end: '22:00' }

  it('mantiene la fecha local aunque en UTC ya sea el día siguiente y acepta el minuto actual', () => {
    expect(ecuadorDateTime(now)).toEqual({ date: '2026-11-22', time: '21:30' })
    expect(buildReservationPeriod(current, now).p_inicio).toBe('2026-11-22T21:30:00-05:00')
    expect(() => buildReservationPeriod({ ...current, start: '21:29' }, now)).toThrow(/desde las 21:30/)
    expect(() => buildReservationPeriod({ ...current, date: '2026-11-21' }, now)).toThrow(/hoy o una fecha posterior/)
  })

  it('revalida después de medianoche y permite cualquier minuto de un día futuro', () => {
    const period = { date: '2026-11-23', start: '00:00', end: '00:10' }
    expect(buildReservationPeriod(period, now).p_inicio).toBe('2026-11-23T00:00:00-05:00')
    expect(() => buildReservationPeriod(current, new Date('2026-11-23T05:00:00Z'))).toThrow(/hoy o una fecha posterior/)
  })

  it('admite fechas escritas y rechaza fechas imposibles sin afectar consultas históricas', () => {
    expect(parseDateInput('24/11/2026')).toBe('2026-11-24')
    expect(parseDateInput('30/02/2026')).toBe('')
    expect(() => buildPeriod({ date: '2020-01-01', start: '09:00', end: '10:00' })).not.toThrow()
  })
})
