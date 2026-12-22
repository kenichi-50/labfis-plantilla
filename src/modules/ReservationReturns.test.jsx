import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import ReservationReturns from './ReservationReturns'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-10T15:30:00Z'))
})
afterEach(() => { cleanup(); vi.useRealTimers() })

it('precarga la etiqueta de la entrega, registra el estado y permite aplicar y levantar una restricción', async () => {
  const pending = { reserva_id: 'r-1', solicitante: 'Estudiante de prueba', equipo: 'Laptop',
    codigo_inventario: 'LAB-001', fin_previsto: '2026-12-10T15:00:00Z', tardia: true, total: 1 }
  let returned
  const api = {
    returns: vi.fn(async ({ registered }) => registered ? (returned ? [returned] : []) : returned ? [] : [pending]),
    returnEquipment: vi.fn(async ({ condition, note }) => {
      returned = { ...pending, devolucion_id: 'd-1', condicion: condition, observaciones: note, devuelto_en: '2026-12-10T15:30:00Z' }
    }),
    restrict: vi.fn(async (_, until) => {
      returned = { ...returned, restriccion_id: 'x-1', restriccion_vigente: true, restringido_hasta: until }
    }),
    liftRestriction: vi.fn(async () => { returned = { ...returned, restriccion_vigente: false } }),
  }
  render(<ReservationReturns api={api} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Registrar devolución' }))
  const form = within(screen.getByRole('form', { name: 'Registrar devolución' }))
  expect(screen.queryByRole('table')).toBeNull()
  const input = form.getByLabelText('Código de la etiqueta')
  expect(input.readOnly).toBe(true)
  expect(input.value).toBe('LAB-001')
  fireEvent.change(form.getByLabelText('Estado del equipo'), { target: { value: 'MAL_ESTADO' } })
  expect(form.getByRole('button', { name: 'Confirmar devolución' }).disabled).toBe(true)
  fireEvent.change(form.getByLabelText('Describe los daños'), { target: { value: 'Pantalla agrietada' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(api.returnEquipment).not.toHaveBeenCalled()
  fireEvent.click(form.getByRole('button', { name: 'Confirmar devolución' }))
  expect(await screen.findByText('Devolución registrada.')).toBeTruthy()
  expect(await screen.findByText('Pantalla agrietada')).toBeTruthy()
  expect(api.returnEquipment).toHaveBeenCalledWith({ reservationId: 'r-1', code: 'LAB-001', condition: 'MAL_ESTADO', note: 'Pantalla agrietada' })
  expect(api.restrict).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Restringir reservas' }))
  const restriction = within(screen.getByRole('form', { name: 'Restringir reservas' }))
  fireEvent.change(restriction.getByLabelText('Último día de restricción'), { target: { value: '2026-12-12' } })
  fireEvent.click(restriction.getByRole('button', { name: 'Aplicar restricción' }))
  expect(await screen.findByText('Restringido hasta 2026-12-12')).toBeTruthy()
  expect(api.restrict).toHaveBeenCalledWith('d-1', '2026-12-12')

  fireEvent.click(screen.getByRole('button', { name: 'Levantar restricción' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar levantamiento' }))
  expect(await screen.findByText('Restricción finalizada')).toBeTruthy()
  expect(api.liftRestriction).toHaveBeenCalledWith('x-1')
})

it('una devolución puntual y en buen estado no ofrece restricciones', async () => {
  const row = { devolucion_id: 'd-2', solicitante: 'Prueba', equipo: 'Adaptador', codigo_inventario: 'LAB-002',
    fin_previsto: '2026-12-10T15:00:00Z', devuelto_en: '2026-12-10T14:55:00Z', condicion: 'BUENO', tardia: false, total: 1 }
  render(<ReservationReturns api={{ returns: async ({ registered }) => registered ? [row] : [] }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Registradas' }))
  expect(await screen.findByText('Sin incidencias')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Restringir reservas' })).toBeNull()
})

it('busca devoluciones por solicitante y ordena la consulta por fecha', async () => {
  const list = vi.fn(async () => [])
  render(<ReservationReturns api={{ returns: list }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Registradas' }))
  fireEvent.change(screen.getByLabelText('Orden por fecha'), { target: { value: 'asc' } })
  fireEvent.change(screen.getByLabelText('Buscar devolución'), { target: { value: ' Carrillo ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Buscar', exact: true }))
  await waitFor(() => expect(list).toHaveBeenLastCalledWith({
    registered: true, search: 'Carrillo', ascending: true, page: 1,
  }))
})

it('recibe el equipo usando solo el QR de la reserva como identificación', async () => {
  const qr = 'SIGELAB:RESERVA:97bdd743-bcc3-4a73-b315-53cdf2f221cc:53f665a2-944f-432b-a5a6-b8a75302c908'
  const row = { reserva_id: '97bdd743-bcc3-4a73-b315-53cdf2f221cc', solicitante: 'Ana Demo', equipo: 'Laptop',
    codigo_inventario: 'LAB-001', inicio: '2026-12-10T14:00:00Z', fin: '2026-12-10T16:00:00Z' }
  const api = { returns: async () => [], findReception: vi.fn(async () => [row]), returnByReservation: vi.fn(async () => ({ id: 'd1' })) }
  render(<ReservationReturns api={api} />)
  const input = screen.getByLabelText('Nombre del solicitante o QR')
  fireEvent.change(input, { target: { value: qr } })
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.click(await screen.findByRole('button', { name: /Seleccionar reserva de Ana Demo, Laptop/ }))
  expect(screen.getByLabelText('Código de la etiqueta').readOnly).toBe(true)
  expect(screen.getByLabelText('Código de la etiqueta').value).toBe('LAB-001')
  fireEvent.change(screen.getByLabelText('Estado del equipo'), { target: { value: 'BUENO' } })
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar devolución' }))
  expect(await screen.findByText('Devolución registrada.')).toBeTruthy()
  expect(api.findReception).toHaveBeenCalledWith(qr, true)
  expect(api.returnByReservation).toHaveBeenCalledWith(row.reserva_id, qr, 'BUENO', '')
})
