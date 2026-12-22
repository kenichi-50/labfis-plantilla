import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('../lib/supabase', () => ({ isConfigured: true, supabase: mocks }))
import Reservas from './Reservas'
import { ecuadorDate } from '../lib/reservationDates'

const userId = 'usuario-1'
const session = { user: { id: userId } }
const equipment = { id: 'equipo-1', equipo_id: 'equipo-1', nombre: 'Proyector de prueba', codigo_inventario: 'LAB-001', tipo: 'PROYECTOR', habilitado: true, disponible: true }
const product = { id: 'producto-1', nombre: equipment.nombre, tipo: equipment.tipo, habilitado: true,
  roles_permitidos: ['ESTUDIANTE', 'DOCENTE', 'ADMINISTRADOR'], unidades: [equipment] }
const reservation = { id: 'reserva-1', usuario_id: userId, equipo_id: equipment.id, equipo_nombre: equipment.nombre, codigo_inventario: equipment.codigo_inventario, solicitante_nombre: 'Estudiante prueba', solicitante_rol: 'ESTUDIANTE', actividad: 'Exposición académica', inicio: '2030-01-10T14:00:00Z', fin: '2030-01-10T15:00:00Z', estado: 'PENDIENTE', total: 1 }
let profile
let rows
let available
let rpcError
let occupied
let holdMinutes
let types
let catalog

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-07T15:30:45Z'))
  profile = { usuario_id: userId, nombre: 'Estudiante prueba', rol: 'ESTUDIANTE', autorizado: true }
  rows = [{ ...reservation }]
  available = [{ ...equipment }]
  rpcError = null
  occupied = []
  holdMinutes = 360
  types = []
  catalog = [product]
  mocks.from.mockImplementation(table => {
    const chain = {
      select: () => chain, eq: () => chain, lt: () => chain, gt: () => chain, is: () => chain,
      single: async () => ({ data: { producto_id: product.id }, error: null }),
      maybeSingle: async () => ({ data: profile, error: null }),
      order: async () => ({ data: table === 'reservas_productos' ? catalog : table === 'reservas_equipos' ? product.unidades : table === 'reservas_tipos' ? types : [profile], error: null }),
    }
    return chain
  })
  mocks.rpc.mockImplementation((name, params) => {
    if (name === 'reservas_horarios_ocupados') {
      const query = { eq: () => query, order: () => query, range: async () => ({ data: occupied, error: null }) }
      return query
    }
    return respond(name, params)
  })
  async function respond(name, params) {
    if (rpcError?.name === name) return { data: null, error: rpcError.error }
    if (name === 'reservas_configuracion_bloqueo') return { data: holdMinutes, error: null }
    if (name === 'reservas_disponibilidad') return { data: available, error: null }
    if (name === 'reservas_consultar') {
      const filtered = rows.filter(row => (!params.p_tipo || row.tipo === params.p_tipo)
        && (params.p_estado !== 'PENDIENTE' || row.estado === 'PENDIENTE'))
      return { data: filtered, error: null }
    }
    if (name === 'reservas_solicitar_producto') {
      const pending = { ...reservation, equipo_id: null, codigo_inventario: null, producto_id: params.p_producto_id,
        inicio: params.p_inicio, fin: params.p_fin, actividad: params.p_actividad, estado: 'PENDIENTE' }
      rows = [pending]
      occupied = [pending]
      available = [{ ...equipment, disponible: false }]
      return { data: pending, error: null }
    }
    if (name === 'reservas_modificar') { rows = [{ ...reservation, inicio: params.p_inicio, fin: params.p_fin }]; return { data: rows, error: null } }
    if (name === 'reservas_extender') { rows = [{ ...reservation, fin: params.p_fin }]; return { data: rows, error: null } }
    if (name === 'reservas_cancelar') { rows = [{ ...reservation, estado: 'CANCELADA' }]; return { data: rows, error: null } }
    if (name === 'reservas_eliminar') {
      rows = rows.filter(row => row.id !== params.p_reserva_id)
      occupied = occupied.filter(row => row.id !== params.p_reserva_id)
      return { data: params.p_reserva_id, error: null }
    }
    throw new Error(`RPC inesperada: ${name}`)
  }
})
afterEach(() => { cleanup(); vi.useRealTimers() })

async function open() {
  render(<Reservas session={session} />)
  await screen.findByText('Estudiante prueba')
}
function setTime(scope, kind, value) {
  const [hour, minute] = value.split(':')
  fireEvent.change(scope.getByLabelText(kind === 'start' ? 'Hora inicial' : 'Hora final'), { target: { value: hour } })
  fireEvent.change(scope.getByLabelText(kind === 'start' ? 'Minutos de inicio' : 'Minutos de fin'), { target: { value: minute } })
}

function fillPeriod(scope = screen, period = { date: '2030-01-10', start: '09:00', end: '10:00' }) {
  fireEvent.change(scope.getByLabelText('Fecha'), { target: { value: period.date } })
  setTime(scope, 'start', period.start)
  setTime(scope, 'end', period.end)
}
async function search() {
  fillPeriod()
  fireEvent.click(screen.getByRole('button', { name: 'Consultar disponibilidad' }))
  await screen.findByText(equipment.nombre)
}
async function own() {
  fireEvent.click(screen.getByRole('tab', { name: 'Mis reservas' }))
  await screen.findByText('reserva-1')
}

it('filtra Mis reservas por tipo e incluye reservas pendientes de asignar', async () => {
  rows = [
    { ...reservation, tipo: 'PROYECTOR' },
    { ...reservation, id: 'proyector-pendiente', tipo: 'PROYECTOR', equipo_id: null, estado: 'PENDIENTE' },
    { ...reservation, id: 'reserva-laptop', tipo: 'LAPTOP', equipo_nombre: 'Laptop de prueba' },
  ]
  await open()
  await own()
  expect(screen.queryByLabelText('Producto o código')).toBeNull()
  expect(screen.getByText('reserva-laptop')).toBeTruthy()

  fireEvent.change(screen.getByLabelText('Tipo de producto'), { target: { value: 'PROYECTOR' } })
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }))
  await screen.findByText('proyector-pendiente')
  expect(screen.queryByText('reserva-laptop')).toBeNull()
  expect(mocks.rpc).toHaveBeenLastCalledWith('reservas_consultar', expect.objectContaining({
    p_tipo: 'PROYECTOR', p_equipo_id: null, p_historial: false, p_pagina: 1,
  }))

  fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
  await screen.findByText('reserva-laptop')
  expect(screen.getByLabelText('Tipo de producto').value).toBe('')
})

describe('autorización', () => {
  it('pide sesión antes de consultar datos', () => {
    render(<Reservas session={null} />)
    expect(screen.getByText(/Inicia sesión con tu cuenta/)).toBeTruthy()
    expect(mocks.from).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it('no permite operar a cuentas pendientes de autorización', async () => {
    profile = { ...profile, autorizado: false }
    render(<Reservas session={session} />)
    await screen.findByText('Cuenta pendiente de autorización')
    expect(screen.queryByRole('tab')).toBeNull()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it('muestra historial al personal sin acciones de reserva', async () => {
    profile = { ...profile, rol: 'PERSONAL' }
    await open()
    expect(screen.getByRole('tab', { name: 'Mis reservas' })).toBeTruthy()
    expect(screen.queryByRole('tab', { name: 'Entregas' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Devoluciones' })).toBeNull()
    fillPeriod()
    fireEvent.click(screen.getByRole('button', { name: 'Consultar disponibilidad' }))
    await screen.findByText(/No se encontraron productos/)
    expect(screen.queryByRole('button', { name: 'Reservar producto' })).toBeNull()
    expect(screen.queryByText(equipment.nombre)).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Historial general' }))
    await screen.findByText('reserva-1')
    expect(mocks.rpc).toHaveBeenCalledWith('reservas_consultar', expect.objectContaining({ p_historial: true, p_pagina: 1 }))
    expect(screen.queryByRole('button', { name: 'Cancelar' })).toBeNull()
  })
})

describe('HU-01 y HU-02', () => {
  it('selecciona hoy según la hora de Ecuador al abrir la reserva', async () => {
    vi.setSystemTime(new Date('2026-12-08T04:59:00Z'))
    await open()
    const date = screen.getByLabelText('Fecha')
    expect(date.value).toBe('07/12/2026')
    fireEvent.change(date, { target: { value: '08/12/2026' } })
    expect(date.value).toBe('08/12/2026')
  })

  it('consulta filtros y crea una reserva con actividad sin enviar propietario', async () => {
    await open()
    fillPeriod()
    fireEvent.change(screen.getByLabelText('Tipo de producto'), { target: { value: 'PROYECTOR' } })
    fireEvent.change(screen.getByLabelText('Buscar por nombre o código'), { target: { value: 'LAB-001' } })
    fireEvent.click(screen.getByRole('button', { name: 'Consultar disponibilidad' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Reservar producto' }))
    const dialog = within(screen.getByRole('region', { name: 'Solicitar reserva' }))
    expect(screen.queryByRole('button', { name: 'Consultar disponibilidad' })).toBeNull()
    fireEvent.change(dialog.getByLabelText('Actividad académica'), { target: { value: 'Exposición académica' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Enviar solicitud' }))
    const confirmation = within(await screen.findByRole('dialog', { name: 'Solicitud registrada' }))
    expect(confirmation.getByText(/Tu cupo está apartado/)).toBeTruthy()
    expect(confirmation.getByRole('img', { name: 'Código QR de la reserva' })).toBeTruthy()
    expect(confirmation.getByText(/Proyector de prueba/)).toBeTruthy()
    fireEvent.click(confirmation.getByRole('button', { name: 'Listo' }))
    expect(mocks.rpc).toHaveBeenCalledWith('reservas_disponibilidad', { p_inicio: '2030-01-10T09:00:00-05:00', p_fin: '2030-01-10T10:00:00-05:00', p_tipo: 'PROYECTOR', p_busqueda: 'LAB-001' })
    expect(mocks.rpc).toHaveBeenCalledWith('reservas_solicitar_producto', { p_producto_id: 'producto-1', p_inicio: '2030-01-10T09:00:00-05:00', p_fin: '2030-01-10T10:00:00-05:00', p_actividad: 'Exposición académica' })
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reservar producto' }).disabled).toBe(true))
    await own()
    expect(within(screen.getByRole('table')).getByText('Pendiente')).toBeTruthy()
    expect(screen.getByText('Unidad por asignar')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Asignar unidad' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Ver QR' })).toBeTruthy()
  })
  it('invalida resultados al cambiar los criterios de búsqueda', async () => {
    await open(); await search()
    setTime(screen, 'end', '11:00')
    expect(screen.queryByRole('button', { name: 'Reservar producto' })).toBeNull()
    expect(screen.getByText(/Consulta un período o abre el calendario/)).toBeTruthy()
  })
  it('descarta una respuesta tardía si cambian los filtros', async () => {
    let resolve
    mocks.rpc.mockImplementation(() => new Promise(done => { resolve = done }))
    await open(); fillPeriod()
    fireEvent.click(screen.getByRole('button', { name: 'Consultar disponibilidad' }))
    await waitFor(() => expect(resolve).toBeTypeOf('function'))
    setTime(screen, 'end', '11:00')
    resolve({ data: [equipment], error: null })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Reservar producto' })).toBeNull())
  })
  it('distingue equipos ocupados de un fallo del servicio', async () => {
    available = [{ ...equipment, disponible: false }]
    await open(); await search()
    expect(screen.getByRole('button', { name: 'Reservar producto' }).disabled).toBe(true)
    expect(screen.getByText(/No hay productos con cupo/)).toBeTruthy()
    rpcError = { name: 'reservas_disponibilidad', error: new TypeError('Failed to fetch') }
    fireEvent.click(screen.getByRole('button', { name: 'Consultar disponibilidad' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('alert').textContent).toContain('No se pudo contactar')
    expect(screen.queryByText(/No hay productos con cupo/)).toBeNull()
  })
})

describe('HU-03 y HU-04', () => {
  it('exige confirmar la cancelación y conserva el registro', async () => {
    await open(); await own()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(mocks.rpc.mock.calls.some(([name]) => name === 'reservas_cancelar')).toBe(false)
    fireEvent.click(within(screen.getByRole('region', { name: 'Cancelar reserva' })).getByRole('button', { name: 'Sí, cancelar reserva' }))
    await screen.findByText('Reserva cancelada')
    expect(mocks.rpc).toHaveBeenCalledWith('reservas_cancelar', { p_reserva_id: 'reserva-1' })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Modificar' })).toBeNull())
    expect(screen.getAllByText('reserva-1').length).toBeGreaterThan(0)
  })
  it('modifica el período conservando el identificador', async () => {
    await open(); await own()
    fireEvent.click(screen.getByRole('button', { name: 'Modificar' }))
    const dialog = within(screen.getByRole('region', { name: 'Modificar reserva' }))
    fillPeriod(dialog, { date: '2030-01-11', start: '11:00', end: '12:00' })
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }))
    await screen.findByText('Reserva modificada')
    expect(mocks.rpc).toHaveBeenCalledWith('reservas_modificar', { p_reserva_id: 'reserva-1', p_inicio: '2030-01-11T11:00:00-05:00', p_fin: '2030-01-11T12:00:00-05:00' })
  })
  it('conserva la reserva entregada sin acciones de edición ni cancelación', async () => {
    rows = [{ ...reservation, estado: 'ACTIVA' }]
    await open(); await own()
    expect(within(screen.getByRole('table')).getByText('Entregada')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Modificar' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cancelar' })).toBeNull()
  })
  it('muestra conflictos sin anunciar éxito ni perder la reserva original', async () => {
    rpcError = { name: 'reservas_modificar', error: { code: '23P01' } }
    await open(); await own()
    fireEvent.click(screen.getByRole('button', { name: 'Modificar' }))
    const dialog = within(screen.getByRole('region', { name: 'Modificar reserva' }))
    fillPeriod(dialog, { date: '2030-01-11', start: '11:00', end: '12:00' })
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar cambios' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('alert').textContent).toContain('reserva original se conserva')
    expect(screen.queryByText('Reserva modificada')).toBeNull()
    expect(screen.getByRole('region', { name: 'Modificar reserva' })).toBeTruthy()
    expect(rows[0].inicio).toBe(reservation.inicio)
  })
})

describe('HU-06', () => {
  it('envía filtros y cambia de página del historial', async () => {
    profile = { ...profile, rol: 'ADMINISTRADOR' }
    rows = [{ ...reservation, total: 21 }]
    await open()
    fireEvent.click(screen.getByRole('tab', { name: 'Historial general' }))
    await screen.findByText('reserva-1')
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2030-01-01' } })
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2030-01-31' } })
    fireEvent.change(screen.getByLabelText('Estado'), { target: { value: 'CANCELADA' } })
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }))
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('reservas_consultar', expect.objectContaining({ p_historial: true, p_desde: '2030-01-01', p_hasta: '2030-01-31', p_estado: 'CANCELADA', p_pagina: 1 })))
    await screen.findByText('reserva-1')
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('reservas_consultar', expect.objectContaining({ p_pagina: 2 })))
  })
})
describe('horarios de hoy en el formulario', () => {
  it('rechaza una hora pasada de hoy antes de consultar disponibilidad', async () => {
    await open()
    fillPeriod(screen)
    fireEvent.change(screen.getByLabelText('Fecha'), { target: { value: ecuadorDate() } })
    fireEvent.submit(screen.getByRole('button', { name: 'Consultar disponibilidad' }).closest('form'))
    expect((await screen.findByRole('alert')).textContent).toContain('desde las 10:30')
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it('rechaza modificar una reserva a una hora pasada de hoy', async () => {
    await open(); await own()
    fireEvent.click(screen.getByRole('button', { name: 'Modificar' }))
    const dialog = within(screen.getByRole('region', { name: 'Modificar reserva' }))
    fillPeriod(dialog)
    fireEvent.change(dialog.getByLabelText('Fecha'), { target: { value: ecuadorDate() } })
    fireEvent.submit(dialog.getByRole('button', { name: 'Guardar cambios' }).closest('form'))
    expect((await screen.findByRole('alert')).textContent).toContain('desde las 10:30')
    expect(mocks.rpc.mock.calls.some(([name]) => name === 'reservas_modificar')).toBe(false)
    expect(rows[0].inicio).toBe(reservation.inicio)
  })
})

describe('calendario por equipo y eliminación', () => {
  it('ofrece turnos predefinidos de dos horas hasta las 20:00 con etiquetas de hora', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Calendario de Proyector de prueba' }))
    fireEvent.click(await screen.findByRole('button', { name: '8 de diciembre de 2026' }))
    for (const label of ['07:00–09:00', '09:00–11:00', '11:00–13:00', '13:00–15:00', '15:00–17:00', '17:00–19:00', '18:00–20:00']) {
      expect(screen.getByText(label).textContent).toBe(label)
    }
    fireEvent.click(screen.getByRole('button', { name: 'Reservar de 18:00 a 20:00' }))
    const form = within(screen.getByRole('region', { name: 'Solicitar reserva' }))
    expect(form.getByLabelText('Hora inicial').value).toBe('18')
    expect(form.getByLabelText('Minutos de inicio').value).toBe('00')
    expect(form.getByLabelText('Hora final').value).toBe('20')
    expect(form.getByLabelText('Minutos de fin').value).toBe('00')
    setTime(form, 'end', '19:30')
    expect(form.getByLabelText('Hora final').value).toBe('19')
    expect(form.getByLabelText('Minutos de fin').value).toBe('30')
  })

  it('muestra horarios ocupados y permite reservar desde el minuto vigente', async () => {
    occupied = [{ id: 'bloqueada', inicio: '2026-12-07T16:00:00Z', fin: '2026-12-07T17:00:00Z' }]
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Calendario de Proyector de prueba' }))
    expect(await screen.findByText('11:00–12:00')).toBeTruthy()
    expect(screen.getByRole('button', { name: '7 de diciembre de 2026, con reservas' }).disabled).toBe(false)
    expect(screen.queryByRole('button', { name: 'Reservar de 11:00 a 13:00' })).toBeNull()
    fireEvent.click(screen.getByText('Elegir otro horario'))
    const available = screen.getByRole('button', { name: 'Reservar de 10:30 a 11:00' })
    vi.setSystemTime(new Date('2026-12-07T15:31:00Z'))
    fireEvent.click(available)
    const form = within(screen.getByRole('region', { name: 'Solicitar reserva' }))
    expect(form.getByLabelText('Hora inicial').value).toBe('10')
    expect(form.getByLabelText('Minutos de inicio').value).toBe('31')
    expect(form.getByLabelText('Minutos de inicio').querySelector('option[value="30"]')).toBeNull()
    expect(form.getByLabelText('Hora final').querySelector('option[value="09"]')).toBeNull()
    fireEvent.change(form.getByLabelText('Actividad académica'), { target: { value: 'Práctica' } })
    fireEvent.click(form.getByRole('button', { name: 'Enviar solicitud' }))
    await screen.findByText('Solicitud registrada')
    expect(mocks.rpc).toHaveBeenCalledWith('reservas_solicitar_producto', {
      p_producto_id: product.id, p_inicio: '2026-12-07T10:31:00-05:00', p_fin: '2026-12-07T11:00:00-05:00', p_actividad: 'Práctica',
    })
  })

  it('usa la duración del bloqueo configurada para mostrar los horarios disponibles', async () => {
    holdMinutes = 180
    occupied = [{ id: 'ocupada', inicio: '2026-12-07T20:00:00Z', fin: '2026-12-07T23:00:00Z' }]
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Calendario de Proyector de prueba' }))
    expect(await screen.findByRole('button', { name: 'Reservar de 11:00 a 13:00' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Reservar de 13:00 a 15:00' })).toBeNull()
  })

  it('omite inicios anticipados sin seis horas libres y permite reservar ahora al liberarse el cupo', async () => {
    occupied = [
      { id: 'atrasada', inicio: '2026-12-07T13:00:00Z', fin: 'infinity' },
    ]
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Calendario de Proyector de prueba' }))
    expect(await screen.findByText('08:00 hasta la devolución')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Reservar ahora' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar diálogo' }))

    occupied = [
      { id: 'anticipada', inicio: '2026-12-07T20:00:00Z', fin: '2026-12-08T02:00:00Z' },
    ]
    fireEvent.click(screen.getByRole('button', { name: 'Calendario de Proyector de prueba' }))
    const instant = await screen.findByRole('button', { name: 'Reservar ahora' })
    expect(screen.queryByRole('button', { name: 'Reservar de 11:00 a 13:00' })).toBeNull()
    fireEvent.click(instant)
    const form = within(screen.getByRole('region', { name: 'Solicitar reserva' }))
    expect(form.getByLabelText('Hora final').value).toBe('12')
    vi.setSystemTime(new Date('2026-12-07T15:31:00Z'))
    fireEvent.change(form.getByLabelText('Actividad académica'), { target: { value: 'Práctica inmediata' } })
    fireEvent.click(form.getByRole('button', { name: 'Enviar solicitud' }))
    await screen.findByText('Solicitud registrada')
    expect(mocks.rpc).toHaveBeenCalledWith('reservas_solicitar_producto', {
      p_producto_id: product.id, p_inicio: '2026-12-07T10:31:00-05:00', p_fin: '2026-12-07T12:30:00-05:00', p_actividad: 'Práctica inmediata',
    })
  })

  it('el administrador puede conservar o confirmar la eliminación y el calendario libera el turno', async () => {
    profile = { ...profile, rol: 'ADMINISTRADOR' }
    const row = { ...reservation, inicio: '2026-12-07T16:00:00Z', fin: '2026-12-07T17:00:00Z' }
    rows = [row]
    occupied = [row]
    await open()
    fireEvent.click(screen.getByRole('tab', { name: 'Historial general' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar' }))
    const confirmation = within(screen.getByRole('region', { name: 'Eliminar reserva' }))
    fireEvent.click(confirmation.getByRole('button', { name: 'Volver' }))
    expect(mocks.rpc).not.toHaveBeenCalledWith('reservas_eliminar', expect.anything())
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sí, eliminar reserva' }))
    await screen.findByText('Reserva eliminada')
    expect(mocks.rpc).toHaveBeenCalledWith('reservas_eliminar', { p_reserva_id: row.id })
    fireEvent.click(screen.getByRole('tab', { name: 'Disponibilidad' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Calendario de Proyector de prueba' }))
    expect(await screen.findByRole('button', { name: 'Reservar de 11:00 a 13:00' })).toBeTruthy()
  })
})

it('extiende la hora final manteniendo la hora inicial de la reserva', async () => {
  types = [{ codigo: 'PROYECTOR', nombre: 'Proyectores', reglas: [{ rol: 'ESTUDIANTE', minutos_base: 120, minutos_extra: 60 }] }]
  rows = [{ ...reservation, tipo: 'PROYECTOR', estado: 'ACTIVA' }]
  await open(); await own()
  fireEvent.click(await screen.findByRole('button', { name: 'Extender' }))
  const dialog = within(screen.getByRole('region', { name: 'Extender reserva' }))
  fireEvent.change(await dialog.findByLabelText('Nueva hora final'), { target: { value: '11' } })
  fireEvent.change(dialog.getByLabelText('Minutos de extensión'), { target: { value: '00' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Confirmar extensión' }))
  await screen.findByText('Reserva extendida')
  expect(mocks.rpc).toHaveBeenCalledWith('reservas_extender', { p_reserva_id: reservation.id, p_fin: '2030-01-10T11:00:00-05:00' })
})

it('reserva la pestaña de devoluciones para personal autorizado', async () => {
  await open()
  expect(screen.queryByRole('tab', { name: 'Devoluciones' })).toBeNull()
})

it('el estudiante solo ve equipos de su rol incluso si una búsqueda devuelve más resultados', async () => {
  const hidden = { ...product, id: 'solo-docentes', nombre: 'Cámara docente', roles_permitidos: ['DOCENTE'],
    unidades: [{ ...equipment, id: 'camara-1', codigo_inventario: 'LAB-002' }] }
  catalog = [product, hidden]
  available = [equipment, { ...equipment, equipo_id: 'camara-1' }]
  await open()
  await screen.findByRole('button', { name: 'Calendario de Proyector de prueba' })
  expect(screen.queryByText(hidden.nombre)).toBeNull()
  await search()
  expect(screen.queryByText(hidden.nombre)).toBeNull()
  expect(screen.getByText(/1 disponibles de 1/)).toBeTruthy()
})

it.each(['PERSONAL', 'ADMINISTRADOR'])('%s ve la solicitud pendiente en el historial sin asignar unidades desde Reservas', async role => {
  profile = { ...profile, rol: role }
  rows = [{ ...reservation, equipo_id: null, codigo_inventario: null, estado: 'PENDIENTE' }]
  await open()
  expect(screen.queryByRole('tab', { name: 'Por confirmar' })).toBeNull()
  fireEvent.click(screen.getByRole('tab', { name: 'Historial general' }))
  await screen.findByText('Unidad por asignar')
  expect(screen.queryByRole('button', { name: 'Asignar unidad' })).toBeNull()
})

it('agrupa dos unidades del mismo producto en una sola opción de reserva', async () => {
  const second = { ...equipment, id: 'equipo-2', equipo_id: 'equipo-2', codigo_inventario: 'LAB-002' }
  catalog = [{ ...product, unidades: [equipment, second] }]
  available = [equipment, second]
  await open()
  await search()
  expect(await screen.findAllByRole('button', { name: 'Reservar producto' })).toHaveLength(1)
  expect(screen.getByText(/2 unidades/)).toBeTruthy()
  expect(screen.queryByText('LAB-002')).toBeNull()
})

it('muestra el QR de una reserva propia', async () => {
  await open(); await own()
  fireEvent.click(screen.getByRole('button', { name: 'Ver QR' }))
  const qr = within(screen.getByRole('dialog', { name: 'QR de la reserva' }))
  expect(qr.getByRole('img', { name: 'Código QR de la reserva' }).querySelectorAll('path').length).toBeGreaterThan(0)
  expect(qr.getByText('SIGELAB:RESERVA:reserva-1:usuario-1')).toBeTruthy()
})

it('impide extender cuando la reserva siguiente empieza al terminar la actual', async () => {
  types = [{ codigo: 'PROYECTOR', nombre: 'Proyectores', reglas: [{ rol: 'ESTUDIANTE', minutos_base: 120, minutos_extra: 60 }] }]
  rows = [{ ...reservation, tipo: 'PROYECTOR', estado: 'ACTIVA' }]
  occupied = [reservation, { id: 'siguiente', inicio: reservation.fin, fin: '2030-01-10T16:00:00Z' }]
  await open(); await own()
  fireEvent.click(await screen.findByRole('button', { name: 'Extender' }))
  const dialog = within(screen.getByRole('region', { name: 'Extender reserva' }))
  expect(await dialog.findByText(/No hay margen para extender/)).toBeTruthy()
  expect(dialog.getByRole('button', { name: 'Confirmar extensión' }).disabled).toBe(true)
  expect(mocks.rpc).not.toHaveBeenCalledWith('reservas_extender', expect.anything())
})
