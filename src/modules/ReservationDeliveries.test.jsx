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
  const form = within(screen.getByRole('form', { name: 'Confirmación de entrega' }))
  const unit = await form.findByLabelText('Unidad de inventario')
  expect(form.getByRole('button', { name: 'Asignar y confirmar entrega' }).disabled).toBe(true)
  fireEvent.change(unit, { target: { value: 'unit-1' } })
  expect(form.queryByLabelText('Código de la etiqueta')).toBeNull()
  expect(deliver).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Asignar y confirmar entrega' }))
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
  const form = within(screen.getByRole('form', { name: 'Confirmación de entrega' }))
  const input = await form.findByLabelText('Código de inventario de la unidad')
  fireEvent.change(input, { target: { value: 'OCUPADO-002' } })
  expect(form.getByRole('alert').textContent).toContain('no corresponde a una unidad disponible')
  expect(form.getByRole('button', { name: 'Asignar y confirmar entrega' }).disabled).toBe(true)
  fireEvent.click(form.getByRole('button', { name: 'Escanear etiqueta' }))
  await waitFor(() => expect(form.getByLabelText('Unidad de inventario').value).toBe('unit-1'))
  expect(stop).toHaveBeenCalled()
  expect(deliver).not.toHaveBeenCalled()
  fireEvent.click(form.getByRole('button', { name: 'Asignar y confirmar entrega' }))
  await waitFor(() => expect(deliver).toHaveBeenCalledWith('r-1', 'SIGELAB:RESERVA:r-1:u-1', 'unit-1'))
})

it('busca por nombre y asigna una unidad a la reserva seleccionada', async () => {
  const first = { reserva_id: 'r-1', solicitante: 'Ana Demo', equipo: 'Laptop', codigo_inventario: null,
    inicio: '2026-12-10T14:00:00Z', fin: '2026-12-10T16:00:00Z' }
  const findReception = vi.fn(async () => [first, { ...first, reserva_id: 'r-2', equipo: 'Proyector' }])
  const deliver = vi.fn(async () => ({ entregado_en: '2026-12-10T14:30:00Z' }))
  render(<ReservationDeliveries api={{ unitsFor, deliveries: async () => ({ rows: [], total: 0 }), findReception, deliver }} />)
  fireEvent.change(screen.getByLabelText('Nombre del solicitante o QR'), { target: { value: 'Ana' } })
  fireEvent.click(screen.getByRole('button', { name: 'Buscar reserva' }))
  fireEvent.click(await screen.findByRole('button', { name: /Seleccionar reserva de Ana Demo, Proyector/ }))
  expect(screen.queryByLabelText('Código de la etiqueta')).toBeNull()
  fireEvent.change(await screen.findByLabelText('Unidad de inventario'), { target: { value: 'unit-1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Asignar y confirmar entrega' }))
  expect(await screen.findByText('Entrega registrada.')).toBeTruthy()
  expect(findReception).toHaveBeenCalledWith('Ana', false)
  expect(deliver).toHaveBeenCalledWith('r-2', 'Ana', 'unit-1')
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
  const form = within(await screen.findByRole('form', { name: 'Confirmación de entrega' }))
  fireEvent.change(await form.findByLabelText('Unidad de inventario'), { target: { value: 'unit-1' } })
  expect(form.queryByLabelText('Código de la etiqueta')).toBeNull()
  expect(findReception).toHaveBeenCalledWith(qr, false)
  fireEvent.click(form.getByRole('button', { name: 'Asignar y confirmar entrega' }))
  expect(await screen.findByText('Entrega registrada.')).toBeTruthy()
  expect(deliver).toHaveBeenCalledWith(id, qr, 'unit-1')
})
