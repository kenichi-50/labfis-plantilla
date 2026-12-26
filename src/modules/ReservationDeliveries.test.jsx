import { afterEach, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QRCodeSVG } from 'qrcode.react'
import ReservationDeliveries from './ReservationDeliveries'

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const unitsFor = async () => [{ id: 'unit-1', codigo_inventario: 'LAB-001' }]

it('asigna una unidad solo al confirmar la entrega', async () => {
  const row = {
    id: 'r-1', usuario_id: 'u-1', solicitante_nombre: 'Estudiante de prueba', solicitante_rol: 'ESTUDIANTE',
    producto: { nombre: 'Laptop' }, equipo: null,
    inicio: '2026-12-09T14:00:00Z', fin: '2026-12-09T16:00:00Z',
  }
  let receipt = null
  const deliver = vi.fn(async () => {
    receipt = { codigo_inventario: 'LAB-001', entregado_en: '2026-12-09T14:30:00Z' }
    return receipt
  })
  render(<ReservationDeliveries api={{ unitsFor, deliveries: async () => ({ rows: [{ ...row, entrega: receipt }], total: 1 }), deliver }} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Registrar entrega' }))
  const form = within(screen.getByRole('region', { name: 'Registrar entrega de equipo' }))
  const details = within(form.getByRole('region', { name: 'Detalle de la reserva' }))
  const assignment = within(form.getByRole('region', { name: 'Asignación de unidad' }))
  expect(details.getByText('Laptop')).toBeTruthy()
  expect(details.getByText('Estudiante de prueba')).toBeTruthy()
  const unit = await assignment.findByRole('combobox', { name: 'Código de inventario de la unidad' })
  expect(form.getByRole('button', { name: 'Confirmar entrega' }).disabled).toBe(true)
  fireEvent.change(unit, { target: { value: 'LAB' } })
  expect(form.queryByRole('alert')).toBeNull()
  expect(form.getByRole('button', { name: 'Confirmar entrega' }).disabled).toBe(true)
  fireEvent.change(unit, { target: { value: 'LAB-001' } })
  expect(assignment.getByRole('status').textContent).toBe('Unidad lista para entregar')
  expect(form.queryByLabelText('Código de la etiqueta')).toBeNull()
  expect(deliver).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar entrega' }))
  expect(await screen.findByText('Entregado el 2026-12-09 a las 09:30')).toBeTruthy()
  expect(deliver).toHaveBeenCalledWith('r-1', 'SIGELAB:RESERVA:r-1:u-1', 'unit-1')
})

it('acepta el código de una etiqueta escaneada y aguarda confirmación para entregar', async () => {
  const stop = vi.fn()
  vi.stubGlobal('navigator', {
    userAgent: navigator.userAgent,
    mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop }] })) },
  })
  vi.stubGlobal('BarcodeDetector', class {
    async detect() { return [{ rawValue: 'lab-001' }] }
  })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(2)
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(640)
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(480)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({})

  const row = { id: 'r-1', usuario_id: 'u-1', solicitante_nombre: 'Ana Demo', producto: { nombre: 'Laptop' },
    inicio: '2026-12-10T14:00:00Z', fin: '2026-12-10T16:00:00Z' }
  const deliver = vi.fn(async () => ({}))
  render(<ReservationDeliveries api={{ unitsFor, deliveries: async () => ({ rows: [row], total: 1 }), deliver }} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Registrar entrega' }))
  const form = within(screen.getByRole('region', { name: 'Registrar entrega de equipo' }))
  const input = await form.findByLabelText('Código de inventario de la unidad')
  fireEvent.change(input, { target: { value: 'OCUPADO-002' } })
  expect(form.getByRole('alert').textContent).toContain('no corresponde a una unidad disponible')
  expect(form.getByRole('button', { name: 'Confirmar entrega' }).disabled).toBe(true)
  fireEvent.click(form.getByRole('button', { name: 'Escanear etiqueta' }))
  await waitFor(() => expect(form.getByRole('combobox', { name: 'Código de inventario de la unidad' }).value).toBe('lab-001'))
  expect(stop).toHaveBeenCalled()
  expect(deliver).not.toHaveBeenCalled()
  fireEvent.click(form.getByRole('button', { name: 'Confirmar entrega' }))
  await waitFor(() => expect(deliver).toHaveBeenCalledWith('r-1', 'SIGELAB:RESERVA:r-1:u-1', 'unit-1'))
})

it('busca por nombre y asigna una unidad a la reserva seleccionada', async () => {
  const first = { reserva_id: 'r-1', solicitante: 'Ana Demo', equipo: 'Laptop', codigo_inventario: null,
    inicio: '2026-12-10T14:00:00Z', fin: '2026-12-10T16:00:00Z' }
  const findReception = vi.fn(async () => [first, { ...first, reserva_id: 'r-2', equipo: 'Proyector' }])
  const deliver = vi.fn(async () => ({ entregado_en: '2026-12-10T14:30:00Z' }))
  render(<ReservationDeliveries api={{ unitsFor, deliveries: async () => ({ rows: [], total: 0 }), findReception, deliver }} />)
  fireEvent.change(screen.getByLabelText('Nombre, ID o QR de la reserva'), { target: { value: 'Ana' } })
  fireEvent.click(screen.getByRole('button', { name: 'Buscar reserva' }))
  fireEvent.click(await screen.findByRole('button', { name: /Abrir entrega de Ana Demo, Proyector/ }))
  expect(screen.queryByLabelText('Código de la etiqueta')).toBeNull()
  fireEvent.change(await screen.findByRole('combobox', { name: 'Código de inventario de la unidad' }), { target: { value: 'LAB-001' } })
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar entrega' }))
  expect(await screen.findByText('Entrega registrada.')).toBeTruthy()
  expect(findReception).toHaveBeenCalledWith('Ana', false)
  expect(deliver).toHaveBeenCalledWith('r-2', 'Ana', 'unit-1')
})

it('abre la entrega con el ID y ofrece solo los códigos devueltos para ese producto', async () => {
  const id = 'd145599d-9043-4f5b-9c33-d42d5eef16ee'
  const row = { reserva_id: id, solicitante: 'Ana Demo', equipo: 'Laptop',
    inicio: '2026-12-10T14:00:00Z', fin: '2026-12-10T16:00:00Z' }
  const findReception = vi.fn(async () => [row])
  const listUnits = vi.fn(async () => [{ id: 'unit-1', codigo_inventario: 'LAP-101' }, { id: 'unit-2', codigo_inventario: 'LAP-102' }])
  const deliver = vi.fn(async () => ({ entregado_en: '2026-12-10T14:30:00Z' }))
  render(<ReservationDeliveries api={{ unitsFor: listUnits, deliveries: async () => ({ rows: [], total: 0 }), findReception, deliver }} />)
  const lookup = screen.getByLabelText('Nombre, ID o QR de la reserva')
  fireEvent.change(lookup, { target: { value: id } })
  fireEvent.keyDown(lookup, { key: 'Enter' })

  const modal = within(await screen.findByRole('region', { name: 'Registrar entrega de equipo' }))
  expect(modal.getByText('Laptop')).toBeTruthy()
  const field = await modal.findByRole('combobox', { name: 'Código de inventario de la unidad' })
  expect(screen.queryByRole('region', { name: 'Localizar reserva para entrega' })).toBeNull()
  expect(modal.queryByRole('listbox')).toBeNull()
  fireEvent.click(modal.getByRole('button', { name: 'Mostrar unidades disponibles' }))
  expect(field.getAttribute('aria-expanded')).toBe('true')
  const choices = modal.getByRole('listbox', { name: 'Unidades disponibles' })
  expect(within(choices).getAllByRole('option').map(option => option.textContent)).toEqual(['LAP-101', 'LAP-102'])
  expect(document.activeElement).toBe(field)
  fireEvent.click(within(choices).getByRole('option', { name: 'LAP-101' }))
  expect(field.value).toBe('LAP-101')
  expect(modal.queryByRole('listbox')).toBeNull()

  expect(listUnits).toHaveBeenCalledWith(id)
  fireEvent.change(field, { target: { value: 'PRO-101' } })
  expect(modal.getByRole('button', { name: 'Confirmar entrega' }).disabled).toBe(true)
  expect(modal.getByRole('option', { name: 'No hay códigos que coincidan.' }).getAttribute('aria-disabled')).toBe('true')

  fireEvent.change(field, { target: { value: 'lap' } })
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(field.getAttribute('aria-expanded')).toBe('false')
  fireEvent.keyDown(field, { key: 'ArrowUp' })
  expect(modal.getByRole('option', { name: 'LAP-102' }).id).toBe(field.getAttribute('aria-activedescendant'))
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(field.value).toBe('LAP-102')
  expect(field.getAttribute('aria-expanded')).toBe('false')
  expect(deliver).not.toHaveBeenCalled()
  fireEvent.click(modal.getByRole('button', { name: 'Confirmar entrega' }))
  await screen.findByText('Entrega registrada.')
  expect(screen.queryByRole('region', { name: 'Registrar entrega de equipo' })).toBeNull()
  expect(deliver).toHaveBeenCalledWith(id, id, 'unit-2')
})

it('consulta entregas por nombre y fecha en el orden elegido', async () => {
  const deliveries = vi.fn(async () => ({ rows: [], total: 0 }))
  render(<ReservationDeliveries api={{ deliveries }} />)
  await screen.findByText('No hay entregas que coincidan con los filtros.')
  fireEvent.click(screen.getByRole('button', { name: 'Todas las fechas' }))
  fireEvent.change(screen.getByLabelText('Orden por fecha'), { target: { value: 'desc' } })
  fireEvent.change(screen.getByLabelText('Buscar por solicitante'), { target: { value: ' Ana ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Buscar entregas' }))
  await waitFor(() => expect(deliveries).toHaveBeenLastCalledWith({
    date: '', search: 'Ana', ascending: false, page: 1,
  }))
})

it('ofrece el lector sin BarcodeDetector y decodifica una imagen de un QR de reserva', async () => {
  const id = 'd145599d-9043-4f5b-9c33-d42d5eef16ee'
  const qr = `SIGELAB:RESERVA:${id}:22dc1807-3b99-43e8-9145-437f687ff472`
  const svg = new DOMParser().parseFromString(renderToStaticMarkup(<QRCodeSVG value={qr} marginSize={4} />), 'image/svg+xml')
  const dimension = Number(svg.documentElement.getAttribute('viewBox').split(' ')[2])
  const scale = 8
  const side = dimension * scale
  const pixels = new Uint8ClampedArray(side * side * 4).fill(255)
  const dots = svg.querySelectorAll('path')[1].getAttribute('d')
  for (const [, x, y, run] of dots.matchAll(/M(\d+)[, ](\d+)\s*h(\d+)v1H\d+z/g)) {
    for (let row = Number(y) * scale; row < (Number(y) + 1) * scale; row++) {
      for (let column = Number(x) * scale; column < (Number(x) + Number(run)) * scale; column++) {
        pixels.fill(0, (row * side + column) * 4, (row * side + column) * 4 + 3)
      }
    }
  }

  vi.stubGlobal('BarcodeDetector', undefined)
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:qr-test' }
    static revokeObjectURL() {}
  })
  vi.stubGlobal('Image', class {
    naturalWidth = side
    naturalHeight = side
    set src(_) { queueMicrotask(() => this.onload()) }
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    getImageData: () => ({ width: side, height: side, data: pixels }),
  })
  const row = { reserva_id: id, solicitante: 'Ana Demo', equipo: 'Laptop', codigo_inventario: 'LAB-001',
    inicio: '2026-12-10T14:00:00Z', fin: '2026-12-10T16:00:00Z' }
  const findReception = vi.fn(async () => [row])
  const deliver = vi.fn(async () => ({ entregado_en: '2026-12-10T14:30:00Z' }))
  render(<ReservationDeliveries api={{ unitsFor, deliveries: async () => ({ rows: [], total: 0 }), findReception, deliver }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Escanear QR de la reserva' }))
  fireEvent.change(screen.getByLabelText('Cargar foto del QR'), { target: { files: [new File(['qr'], 'reserva.png', { type: 'image/png' })] } })
  const form = within(await screen.findByRole('region', { name: 'Registrar entrega de equipo' }))
  fireEvent.change(await form.findByRole('combobox', { name: 'Código de inventario de la unidad' }), { target: { value: 'LAB-001' } })
  expect(form.queryByLabelText('Código de la etiqueta')).toBeNull()
  expect(findReception).toHaveBeenCalledWith(qr, false)
  fireEvent.click(form.getByRole('button', { name: 'Confirmar entrega' }))
  expect(await screen.findByText('Entrega registrada.')).toBeTruthy()
  expect(deliver).toHaveBeenCalledWith(id, qr, 'unit-1')
})
