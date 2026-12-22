import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'
const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
vi.mock('../lib/supabase', () => ({ isConfigured: true, supabase: mocks }))
import Gestion from './Gestion'
let role
let failure
let products
let types
let queries
let roleModules
const session = { user: { id: 'admin-1' } }
const pending = { usuario_id: 'cuenta-2', correo: 'docente@example.edu.ec', correo_confirmado: true, nombre_solicitado: 'Docente solicitante', tipo_solicitado: 'DOCENTE', nombre: null, rol: null, autorizado: false, total: 1 }
beforeEach(() => {
  role = 'ADMINISTRADOR'; failure = null; products = []; types = []; queries = []
  roleModules = { ESTUDIANTE: ['reservas'], ADMINISTRADOR: ['reservas', 'gestion'] }
  mocks.from.mockImplementation(table => {
    const call = { table, filters: [], order: [] }
    const rows = () => {
      if (table === 'reservas_tipos') return types
      if (table === 'modulos') return [
        { id: 'reservas', nombre: 'Reservas' }, { id: 'inventario', nombre: 'Inventario QR' },
        { id: 'gestion', nombre: 'Gestión del laboratorio' },
      ]
      if (table === 'rol_modulos') return (roleModules[call.role] || []).map(id_modulo => ({ id_modulo }))
      return products
    }
    const chain = {
      select: (columns, options) => { Object.assign(call, { columns, options }); return chain },
      eq: (column, value) => { if (column === 'id_rol') call.role = value; return chain },
      lt: () => chain,
      gte: () => chain,
      not: () => chain,
      gt: () => chain,
      filter: (...values) => { call.filters.push(values); return chain },
      or: value => { call.or = value; return chain },
      maybeSingle: async () => ({ data: { usuario_id: 'admin-1', nombre: 'Admin', rol: role, autorizado: true }, error: null }),
      order: column => { call.order.push(column); return chain },
      then: resolve => Promise.resolve({ data: rows(), error: null }).then(resolve),
      range: async (start, end) => {
        queries.push({ ...call, start, end })
        return { data: rows().slice(start, end + 1), count: rows().length, error: null }
      },
    }
    return chain
  })
  mocks.rpc.mockImplementation(async (name, params) => {
    if (failure) return { data: null, error: failure }
    if (['gestion_reservas_del_dia', 'reservas_listar_devoluciones_por_fecha'].includes(name)) return { data: [], error: null }
    if (name === 'admin_guardar_modulos_rol') {
      roleModules[params.p_rol] = params.p_modulos
      return { data: params.p_modulos, error: null }
    }
    if (name === 'admin_listar_cuentas') return { data: [pending], error: null }
    if (name === 'admin_guardar_cuenta') return { data: [{ usuario_id: params.p_usuario_id }], error: null }
    if (name === 'gestion_guardar_tipo') {
      types = [{ codigo: params.p_codigo, nombre: params.p_nombre, reglas: params.p_reglas }]
      return { data: types, error: null }
    }
    if (name === 'gestion_guardar_producto') return { data: [{ id: 'producto-1' }], error: null }
    throw new Error('RPC inesperada')
  })
})
afterEach(cleanup)
async function open(section = 'inventory') {
  render(<Gestion session={session} section={section} />)
  const firstButton = { inventory: 'Nuevo producto', users: 'Cuentas y roles', operations: 'Reservas del día' }[section]
  await screen.findByRole('button', { name: firstButton })
}
function fillProduct() {
  fireEvent.change(screen.getByLabelText('Nombre del producto'), { target: { value: 'Proyectores del laboratorio' } })
  fireEvent.change(screen.getByLabelText('Cantidad de unidades'), { target: { value: '2' } })
  fireEvent.change(screen.getByLabelText('Códigos de inventario'), { target: { value: 'LAB-P-001\nLAB-P-002' } })
  fireEvent.change(screen.getByLabelText('Disponible desde'), { target: { value: '2030-01-10' } })
  fireEvent.change(screen.getByLabelText('Disponible hasta'), { target: { value: '2030-01-31' } })
}

describe('gestión de cuentas y roles', () => {
  it('permite al administrador revisar solicitudes y guardar permisos efectivos', async () => {
    await open('users')
    fireEvent.click(await screen.findByRole('button', { name: 'Revisar' }))
    fireEvent.change(screen.getByLabelText('Nombre validado'), { target: { value: 'Docente validado' } })
    fireEvent.change(screen.getByLabelText('Rol asignado'), { target: { value: 'DOCENTE' } })
    fireEvent.click(screen.getByLabelText('Autorizar acceso a Reservas'))
    fireEvent.submit(screen.getByRole('form', { name: 'Revisión de cuenta' }))
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('admin_guardar_cuenta', { p_usuario_id: 'cuenta-2', p_nombre: 'Docente validado', p_rol: 'DOCENTE', p_autorizado: true }))
  })
  it('permite filtrar solicitudes y cambiar la asignación a personal', async () => {
    await open('users')
    await screen.findByRole('button', { name: 'Revisar' })
    fireEvent.change(screen.getByLabelText('Buscar cuenta'), { target: { value: 'docente' } })
    fireEvent.change(screen.getByLabelText('Estado de autorización'), { target: { value: 'TODAS' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar cuentas' }))
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('admin_listar_cuentas', expect.objectContaining({ p_busqueda: 'docente', p_estado: 'TODAS' })))
    fireEvent.click(await screen.findByRole('button', { name: 'Revisar' }))
    fireEvent.change(screen.getByLabelText('Rol asignado'), { target: { value: 'PERSONAL' } })
    fireEvent.submit(screen.getByRole('form', { name: 'Revisión de cuenta' }))
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('admin_guardar_cuenta', expect.objectContaining({ p_rol: 'PERSONAL', p_autorizado: false })))
  })
  it('no muestra administración de cuentas al personal', async () => {
    role = 'PERSONAL'; await open()
    expect(screen.queryByRole('button', { name: 'Cuentas y roles' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Permisos por módulo' })).toBeNull()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it('impide abrir gestión a estudiantes', async () => {
    role = 'ESTUDIANTE'
    render(<Gestion session={session} />)
    expect((await screen.findByRole('alert')).textContent).toContain('no tiene autorización')
    expect(screen.queryByRole('button', { name: /Nuevo producto/ })).toBeNull()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})

describe('gestión de productos', () => {
  it('registra cantidad, códigos, fechas y roles seleccionados', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: /Nuevo producto/ }))
    fillProduct()
    fireEvent.click(screen.getByLabelText('Estudiante'))
    fireEvent.click(screen.getByLabelText('Personal del laboratorio'))
    fireEvent.submit(screen.getByRole('form', { name: 'Datos del producto' }))
    await screen.findByText(/Producto guardado/)
    expect(mocks.rpc).toHaveBeenCalledWith('gestion_guardar_producto', { p_producto_id: null, p_nombre: 'Proyectores del laboratorio', p_tipo: 'PROYECTOR', p_desde: '2030-01-10', p_hasta: '2030-01-31', p_roles: ['DOCENTE', 'PERSONAL'], p_codigos: ['LAB-P-001', 'LAB-P-002'], p_habilitado: true })
  })
  it('rechaza cantidad que no coincide con los códigos', async () => {
    await open(); fireEvent.click(screen.getByRole('button', { name: /Nuevo producto/ })); fillProduct()
    fireEvent.change(screen.getByLabelText('Cantidad de unidades'), { target: { value: '3' } })
    fireEvent.submit(screen.getByRole('form', { name: 'Datos del producto' }))
    expect((await screen.findByRole('alert')).textContent).toContain('cantidad debe coincidir')
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it('conserva el formulario cuando el backend protege una reserva futura', async () => {
    await open(); fireEvent.click(screen.getByRole('button', { name: /Nuevo producto/ })); fillProduct()
    failure = { code: '22023', message: 'El cambio afectaría reservas futuras activas.' }
    fireEvent.submit(screen.getByRole('form', { name: 'Datos del producto' }))
    expect((await screen.findByRole('alert')).textContent).toContain('reservas futuras')
    expect(screen.getByRole('form', { name: 'Datos del producto' })).toBeTruthy()
    expect(screen.queryByText(/Producto guardado/)).toBeNull()
  })
  it('carga cantidad y códigos actuales al editar un producto', async () => {
    products = [{ id: 'p1', nombre: 'Cámaras', tipo: 'CAMARA', habilitado: true, disponible_desde: '2030-01-10', disponible_hasta: '2030-01-31', roles_permitidos: ['DOCENTE'], unidades: [{ id: 'e1', codigo_inventario: 'CAM-001', habilitado: true }, { id: 'e2', codigo_inventario: 'CAM-002', habilitado: false }] }]
    await open()
    fireEvent.click(await screen.findByRole('button', { name: /Editar producto/ }))
    expect(screen.queryByRole('table', { name: 'Catálogo de productos' })).toBeNull()
    expect(screen.getByLabelText('Cantidad de unidades').value).toBe('1')
    expect(screen.getByLabelText('Códigos de inventario').value).toBe('CAM-001')
    expect(screen.getByLabelText('Docente').checked).toBe(true)
    expect(screen.getByLabelText('Estudiante').checked).toBe(false)
  })
})

it.each(['PERSONAL', 'ADMINISTRADOR'])('da acceso a Entregas y Devoluciones desde Gestión a %s', async effectiveRole => {
  role = effectiveRole
  await open('operations')
  fireEvent.click(screen.getByRole('button', { name: 'Entregas' }))
  await screen.findByRole('heading', { name: 'Entrega de equipos' })
  expect(screen.queryByRole('heading', { name: 'Devolución de equipos' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Devoluciones' }))
  await screen.findByRole('heading', { name: 'Devolución de equipos' })
  expect(screen.queryByRole('heading', { name: 'Entrega de equipos' })).toBeNull()
})

it('agrega y quita módulos por rol desde la pestaña de permisos', async () => {
  await open('users')
  fireEvent.click(screen.getByRole('button', { name: 'Permisos por módulo' }))
  const reserve = await screen.findByRole('checkbox', { name: 'Reservas' })
  const inventory = screen.getByRole('checkbox', { name: 'Inventario QR' })
  expect(reserve.checked).toBe(true)
  expect(screen.getByRole('checkbox', { name: /Gestión del laboratorio/ }).disabled).toBe(true)
  fireEvent.click(reserve)
  fireEvent.click(inventory)
  fireEvent.click(screen.getByRole('button', { name: 'Guardar permisos del rol' }))
  await screen.findByText('Permisos del rol actualizados.')
  expect(mocks.rpc).toHaveBeenCalledWith('admin_guardar_modulos_rol', {
    p_rol: 'ESTUDIANTE', p_modulos: ['inventario'], p_modulos_esperados: ['reservas'],
  })
  fireEvent.change(screen.getByLabelText('Rol', { exact: true }), { target: { value: 'ADMINISTRADOR' } })
  const management = await screen.findByRole('checkbox', { name: /Gestión del laboratorio/ })
  expect(management.checked).toBe(true)
  expect(management.disabled).toBe(true)
})

it('envía el buscador de inventario y la página de productos a Supabase', async () => {
  products = Array.from({ length: 11 }, (_, index) => ({
    id: String(index), nombre: 'Producto ' + (index + 1), tipo: 'LAPTOP', habilitado: true, unidades: [], roles_permitidos: [],
  }))
  await open()
  fireEvent.click(await screen.findByRole('button', { name: 'Siguiente' }))
  await screen.findByText('Producto 11')
  expect(queries.at(-1)).toMatchObject({ table: 'reservas_productos', start: 10, end: 19, options: { count: 'exact' }, order: ['nombre', 'id'] })
  fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: ' LAB-00.1 ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Buscar', exact: true }))
  await waitFor(() => expect(queries.at(-1)).toMatchObject({
    table: 'reservas_productos', start: 0, end: 9,
    filters: [['coincidencias.codigo_inventario', 'imatch', 'LAB-00\\.1']],
  }))
  expect(queries.at(-1).or).toContain('coincidencias.not.is.null')
  fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }))
  await waitFor(() => expect(queries.at(-1).or).toBeUndefined())
})

it('busca tipos por nombre o código con recuento de Supabase', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Tipos de producto' }))
  fireEvent.change(screen.getByLabelText('Buscar tipo de producto'), { target: { value: 'USB_C' } })
  fireEvent.click(screen.getByRole('button', { name: 'Buscar', exact: true }))
  await waitFor(() => expect(queries.at(-1)).toMatchObject({
    table: 'reservas_tipos', start: 0, end: 9, options: { count: 'exact' }, order: ['nombre', 'codigo'],
    or: 'nombre.imatch."USB_C",codigo.imatch."USB_C"',
  }))
})

it('muestra la reserva normal y la extensión por separado en cada rol', async () => {
  types = [{ codigo: 'PROYECTOR', nombre: 'Proyectores', reglas: [
    { rol: 'ESTUDIANTE', minutos_base: 90, minutos_extra: 0 },
    { rol: 'DOCENTE', minutos_base: 120, minutos_extra: 45 },
  ] }]
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Tipos de producto' }))
  const card = within(await screen.findByRole('article'))
  const [student, teacher] = card.getAllByRole('listitem').map(role => within(role))
  expect(student.getByText('Reserva normal')).toBeTruthy()
  expect(student.getByText('1 h 30 min')).toBeTruthy()
  expect(student.getByText('Sin extensión')).toBeTruthy()
  expect(teacher.getByText('Extensión')).toBeTruthy()
  expect(teacher.getByText('45 min')).toBeTruthy()
  fireEvent.click(card.getByRole('button', { name: 'Editar tipo Proyectores' }))
  expect(screen.getByLabelText('Horas iniciales para Estudiante').value).toBe('1.5')
  expect(screen.getByLabelText('Horas adicionales para Docente').value).toBe('0.75')
})

it('registra etiquetas en el editor de inventario y rechaza códigos repetidos', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: /Nuevo producto/ }))
  fireEvent.click(screen.getByText('Escanear o agregar una etiqueta'))
  const editor = within(screen.getByRole('form', { name: 'Datos del producto' }))
  const code = editor.getByLabelText('Código de inventario de la unidad')
  fireEvent.change(code, { target: { value: ' LAB-001 ' } })
  fireEvent.keyDown(code, { key: 'Enter' })
  fireEvent.change(code, { target: { value: 'lab-001' } })
  fireEvent.keyDown(code, { key: 'Enter' })
  expect(editor.getByRole('alert').textContent).toContain('ya está en la lista')
  fireEvent.change(code, { target: { value: 'LAB-002' } })
  fireEvent.click(editor.getByRole('button', { name: 'Agregar código' }))
  expect(editor.getByLabelText('Códigos de inventario').value).toBe('LAB-001\nLAB-002')
  expect(editor.getByLabelText('Cantidad de unidades').value).toBe('2')
  expect(mocks.rpc).not.toHaveBeenCalledWith('gestion_guardar_producto', expect.anything())
})

it('crea un tipo con límites por rol y permite asignarlo al producto', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Tipos de producto' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Nuevo tipo' }))
  fireEvent.change(screen.getByLabelText('Código del tipo'), { target: { value: 'MICROSCOPIO' } })
  fireEvent.change(screen.getByLabelText('Nombre del tipo'), { target: { value: 'Microscopios' } })
  fireEvent.change(screen.getByLabelText('Horas adicionales para Estudiante'), { target: { value: '2' } })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar tipo' }))
  await screen.findByText('Tipo de producto guardado.')
  expect(mocks.rpc).toHaveBeenCalledWith('gestion_guardar_tipo', {
    p_codigo: 'MICROSCOPIO', p_nombre: 'Microscopios', p_nuevo: true,
    p_reglas: [{ rol: 'ESTUDIANTE', minutos_base: 120, minutos_extra: 120 },
      { rol: 'DOCENTE', minutos_base: 120, minutos_extra: 120 }],
  })
  fireEvent.click(screen.getByRole('button', { name: 'Productos' }))
  fireEvent.click(await screen.findByRole('button', { name: /Nuevo producto/ }))
  expect((await screen.findByRole('option', { name: 'Microscopios' })).value).toBe('MICROSCOPIO')
})
