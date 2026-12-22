import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import DailyReservations from './DailyReservations'
import { ecuadorDate } from '../lib/reservationDates'

afterEach(() => { cleanup(); vi.useRealTimers() })

it('muestra la actividad, el autor y la extensión, y solo ofrece acciones antes de la entrega', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-22T15:00:00Z'))
  const date = ecuadorDate()
  const pending = {
    id: 'pending', solicitante_nombre: 'Ana', creada_por_nombre: 'Personal Uno',
    equipo_nombre: 'Proyector', actividad: 'Exposición', estado: 'PENDIENTE',
    inicio: '2026-12-22T17:00:00Z', fin: '2026-12-22T18:00:00Z',
    extension_registrada: false, total: 21,
  }
  const delivered = {
    ...pending, id: 'delivered', solicitante_nombre: 'Carlos', creada_por_nombre: 'Carlos',
    estado: 'ACTIVA', entregado_en: '2026-12-22T14:00:00Z', extension_registrada: true,
  }
  let rows = [pending, delivered]
  const api = {
    dailyReservations: vi.fn(async () => rows),
    manageModify: vi.fn(async (id, period, activity) => {
      const updated = { ...pending, actividad: activity, inicio: period.p_inicio, fin: period.p_fin }
      rows = [updated, delivered]
      return updated
    }),
    remove: vi.fn(async id => { rows = rows.filter(row => row.id !== id) }),
  }
  render(<DailyReservations api={api} />)
  const row = within((await screen.findByRole('cell', { name: 'Personal Uno' })).closest('tr'))
  expect(row.getByRole('cell', { name: 'Exposición' })).toBeTruthy()
  expect(row.getByRole('cell', { name: 'No' })).toBeTruthy()
  const completed = within(screen.getByRole('cell', { name: 'Entregada' }).closest('tr'))
  expect(completed.getByRole('cell', { name: 'Sí' })).toBeTruthy()
  expect(completed.getByRole('cell', { name: 'Solo lectura' })).toBeTruthy()
  expect(completed.queryByRole('button')).toBeNull()
  expect(api.dailyReservations).toHaveBeenCalledWith({ date, page: 1, pageSize: 10 })

  fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
  await waitFor(() => expect(api.dailyReservations).toHaveBeenLastCalledWith({ date, page: 2, pageSize: 10 }))
  fireEvent.change(screen.getByLabelText('Reservas por página'), { target: { value: '50' } })
  await waitFor(() => expect(api.dailyReservations).toHaveBeenLastCalledWith({ date, page: 1, pageSize: 50 }))

  fireEvent.click(await screen.findByRole('button', { name: 'Modificar' }))
  expect(screen.queryByRole('table')).toBeNull()
  fireEvent.change(screen.getByLabelText('Actividad académica'), { target: { value: 'Práctica' } })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
  await screen.findByText('Reserva modificada.')
  expect(api.manageModify).toHaveBeenCalledWith('pending', expect.any(Object), 'Práctica')
  await screen.findByRole('cell', { name: 'Práctica' })
  expect(screen.getByLabelText('Reservas por página').value).toBe('50')

  fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }))
  expect(api.remove).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Sí, eliminar reserva' }))
  await screen.findByText('Reserva eliminada.')
  expect(api.remove).toHaveBeenCalledWith('pending')
  expect(screen.queryByRole('cell', { name: 'Práctica' })).toBeNull()

  fireEvent.change(screen.getByLabelText('Fecha de la reserva'), { target: { value: '2026-12-21' } })
  await waitFor(() => expect(api.dailyReservations).toHaveBeenLastCalledWith({ date: '2026-12-21', page: 1, pageSize: 50 }))
})
