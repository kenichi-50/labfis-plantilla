import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, act, waitFor, within } from '@testing-library/react'
const mocks = vi.hoisted(() => ({ getSession: vi.fn(), onAuthStateChange: vi.fn(), signOut: vi.fn(), signInWithPassword: vi.fn(), signUp: vi.fn(), updateUser: vi.fn(), resetPasswordForEmail: vi.fn(), unsubscribe: vi.fn(), from: vi.fn(), rpc: vi.fn(), callback: null }))
vi.mock('./lib/supabase', () => ({ isConfigured: true, supabase: { auth: mocks, from: mocks.from, rpc: mocks.rpc } }))
vi.mock('./modules/Reservas', () => ({ default: ({ session }) => <p>Reservas de {session.user.id}</p> }))
vi.mock('./modules/PrintingDemo', () => ({ default: () => <p>Demostración privada</p> }))
import App from './App'
let modulesAllowed
let role
let holdMinutes
const authorizedUsers = [
  { usuario_id: 'estudiante-1', nombre: 'Ana Pérez', codigo: 'E-123', rol: 'ESTUDIANTE' },
  ...Array.from({ length: 10 }, (_, index) => ({
    usuario_id: `estudiante-${index + 2}`, nombre: `Usuario ${index + 2}`, codigo: `E-${index + 200}`, rol: 'ESTUDIANTE',
  })),
]
const session = { user: { id: 'cuenta-1', email: 'prueba@example.edu.ec' } }
beforeEach(() => {
  modulesAllowed = ['reservas', 'objetos', 'demo']
  role = 'ESTUDIANTE'
  holdMinutes = { ESTUDIANTE: 360, DOCENTE: 360, PERSONAL: 360, ADMINISTRADOR: 360 }
  mocks.from.mockImplementation(table => {
    const chain = {
      select: () => chain, eq: () => chain, not: () => chain, gte: () => chain, lt: () => chain, gt: () => chain,
      range: async () => ({ data: [], count: 0, error: null }),
      maybeSingle: async () => ({ data: { usuario_id: 'cuenta-1', nombre: 'Prueba', rol: role, autorizado: true }, error: null }),
      order: () => table === 'rol_modulos' ? Promise.resolve({ data: modulesAllowed.map(id_modulo => ({ id_modulo })), error: null }) : chain,
    }
    return chain
  })
  mocks.rpc.mockImplementation(async (name, params) => {
    if (name === 'gestion_reservas_del_dia') return { data: [], error: null }
    if (name === 'admin_bloqueos_reservas_por_rol') return {
      data: Object.entries(holdMinutes).map(([rol, minutos]) => ({ rol, minutos })), error: null,
    }
    if (name === 'admin_guardar_bloqueo_reservas') {
      holdMinutes[params.p_rol] = params.p_minutos
      return { data: params.p_minutos, error: null }
    }
    if (name === 'gestion_buscar_usuarios_reserva_inmediata') {
      const term = params.p_busqueda.toLowerCase()
      const matches = authorizedUsers.filter(user =>
        user.nombre.toLowerCase().includes(term) || user.codigo.toLowerCase().includes(term))
      const start = (params.p_pagina - 1) * 10
      return { data: matches.slice(start, start + 10).map(user => ({ ...user, total: matches.length })), error: null }
    }
    if (name === 'gestion_productos_reserva_inmediata') return {
      data: [{ producto_id: 'proyector-1', nombre: 'Proyector' }], error: null,
    }
    if (name === 'gestion_crear_reserva_inmediata') return { data: {
      id: 'reserva-1', solicitante_nombre: 'Ana Pérez', inicio: '2026-12-07T15:00:00Z', fin: '2026-12-07T16:00:00Z',
    }, error: null }
    throw new Error('RPC inesperada: ' + name)
  })
  mocks.getSession.mockResolvedValue({ data: { session: null }, error: null })
  mocks.onAuthStateChange.mockImplementation(callback => { mocks.callback = callback; return { data: { subscription: { unsubscribe: mocks.unsubscribe } } } })
  window.history.replaceState(null, '', '/')
  mocks.signOut.mockResolvedValue({ error: null })
  mocks.updateUser.mockResolvedValue({ data: { user: session.user }, error: null })
  mocks.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null })
  mocks.signInWithPassword.mockResolvedValue({ data: { session }, error: null })
})
afterEach(cleanup)
async function login() {
  await screen.findByRole('heading', { name: 'Bienvenido a SIGELAB' })
  fireEvent.change(screen.getByLabelText(/^Correo electrónico/), { target: { value: session.user.email } })
  fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'clave-prueba-123' } })
  fireEvent.submit(screen.getByRole('form', { name: 'Inicio de sesión' }))
  await screen.findByRole('button', { name: 'Salir' })
}

describe('acceso independiente y navegación autenticada', () => {
  it('no muestra menú ni módulos antes de autenticar y abre el inicio después', async () => {
    render(<App />)
    await screen.findByRole('heading', { name: 'Bienvenido a SIGELAB' })
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Inicio' })).toBeNull()
    await login()
    expect(screen.getByRole('navigation')).toBeTruthy()
    expect(screen.getByRole('heading', { name: /Un sistema/ })).toBeTruthy()
    expect(screen.queryByRole('form', { name: 'Inicio de sesión' })).toBeNull()
  })
  it('solicita el correo de recuperación con la URL de la aplicación', async () => {
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Olvidé mi contraseña' }))
    fireEvent.change(screen.getByLabelText('Correo electrónico'), { target: { value: session.user.email } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar enlace' }))
    await screen.findByText(/Si el correo está registrado/)
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith(session.user.email, { redirectTo: window.location.origin + '/' })
  })

  it('pide guardar una nueva contraseña al recibir una sesión de recuperación', async () => {
    window.history.replaceState(null, '', '/#type=recovery')
    render(<App />)
    act(() => mocks.callback('PASSWORD_RECOVERY', session))
    expect(screen.queryByRole('navigation')).toBeNull()
    fireEvent.change(screen.getByLabelText('Nueva contraseña', { exact: true }), { target: { value: 'clave-nueva-123' } })
    fireEvent.change(screen.getByLabelText('Confirma la nueva contraseña'), { target: { value: 'clave-nueva-123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar nueva contraseña' }))
    await screen.findByText('Contraseña actualizada.')
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: 'clave-nueva-123' })
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    await screen.findByRole('navigation')
    expect(window.location.hash).toBe('')
  })

  it('ofrece pedir otro enlace si el de recuperación caducó', async () => {
    window.history.replaceState(null, '', '/#error_code=otp_expired')
    render(<App />)
    await screen.findByText(/enlace de recuperación es inválido o caducó/)
    expect(screen.queryByLabelText('Nueva contraseña')).toBeNull()
    expect(screen.getByRole('button', { name: 'Enviar enlace' })).toBeTruthy()
  })

  it('restaura una sesión existente antes de mostrar el inicio', async () => {
    mocks.getSession.mockResolvedValue({ data: { session }, error: null })
    render(<App />)
    await screen.findByRole('button', { name: 'Salir' })
    expect(screen.queryByRole('heading', { name: 'Bienvenido a SIGELAB' })).toBeNull()
  })
  it('vuelve al login al salir y limpia el módulo seleccionado', async () => {
    render(<App />); await login()
    fireEvent.click(await screen.findByRole('button', { name: 'Reservas', exact: true }))
    await screen.findByText('Reservas de cuenta-1')
    fireEvent.click(screen.getByRole('button', { name: 'Salir' }))
    await screen.findByRole('heading', { name: 'Bienvenido a SIGELAB' })
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(screen.queryByText('Reservas de cuenta-1')).toBeNull()
    await login()
    expect(screen.getByRole('heading', { name: /Un sistema/ })).toBeTruthy()
  })
  it('oculta los módulos sin permiso en el menú y en el inicio', async () => {
    modulesAllowed = ['reservas']
    render(<App />)
    await login()
    await screen.findByRole('button', { name: 'Reservas', exact: true })
    expect(screen.queryByText('Objetos perdidos')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Impresión 3D' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Gestión del laboratorio' })).toBeNull()
  })

  it('ubica el formulario en Reservas inmediatas y el bloqueo en Gestión de usuarios', async () => {
    role = 'ADMINISTRADOR'
    modulesAllowed = ['gestion']
    render(<App />)
    await login()
    const listLink = await screen.findByRole('button', { name: 'Reservas inmediatas', exact: true })
    fireEvent.click(listLink)
    await screen.findByRole('heading', { name: 'Reservas inmediatas de hoy' })
    expect(listLink.getAttribute('aria-current')).toBe('page')
    expect(within(screen.getByRole('navigation')).queryByRole('button', { name: 'Reservar para otra persona' })).toBeNull()
    expect(within(screen.getByRole('navigation')).queryByRole('button', { name: 'Bloqueo anticipado' })).toBeNull()
    expect(screen.queryByLabelText('Buscar usuario')).toBeNull()
    expect(screen.queryByLabelText('Bloqueo mínimo en minutos')).toBeNull()
    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Reservar para otra persona' }))
    await screen.findByLabelText('Buscar usuario')
    expect(screen.queryByRole('heading', { name: 'Reservas inmediatas de hoy' })).toBeNull()
    expect(listLink.getAttribute('aria-current')).toBe('page')
    fireEvent.click(screen.getByRole('button', { name: 'Gestión de usuarios' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Bloqueo anticipado' }))
    await screen.findByRole('heading', { name: 'Bloqueo anticipado por rol' })
    expect(screen.queryByLabelText('Buscar usuario')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Reservas inmediatas de hoy' })).toBeNull()
  })

  it('el personal tiene acceso a las dos vistas de reservas con permiso de Gestión', async () => {
    role = 'PERSONAL'
    modulesAllowed = ['gestion']
    render(<App />)
    await login()
    fireEvent.click(await screen.findByRole('button', { name: 'Gestión del laboratorio' }))
    await screen.findByRole('heading', { name: 'Reservas del día' })
    expect(screen.queryByRole('button', { name: 'Tipos de producto' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Gestión de usuarios' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Inventario', exact: true }))
    await screen.findByRole('button', { name: 'Tipos de producto' })
    expect(screen.queryByRole('button', { name: 'Entregas' })).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: 'Reservas inmediatas', exact: true }))
    expect(screen.getByRole('button', { name: 'Reservar para otra persona' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Bloqueo anticipado' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Reservar para otra persona' }))
    await screen.findByLabelText('Buscar usuario')
    modulesAllowed = ['reservas']
    fireEvent(window, new Event('focus'))
    await screen.findByRole('heading', { name: /Un sistema/ })
    expect(screen.queryByRole('button', { name: 'Reservas inmediatas', exact: true })).toBeNull()
  })

  it('sale del módulo activo cuando se retira el permiso', async () => {
    render(<App />)
    await login()
    fireEvent.click(await screen.findByRole('button', { name: 'Reservas', exact: true }))
    await screen.findByText('Reservas de cuenta-1')
    modulesAllowed = ['objetos']
    fireEvent(window, new Event('focus'))
    await screen.findByRole('heading', { name: /Un sistema/ })
    expect(screen.queryByText('Reservas de cuenta-1')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reservas', exact: true })).toBeNull()
  })

  it('bloquea el contenido cuando expira la sesión', async () => {
    mocks.getSession.mockResolvedValue({ data: { session }, error: null })
    render(<App />)
    await screen.findByRole('button', { name: 'Salir' })
    act(() => mocks.callback('SIGNED_OUT', null))
    await screen.findByRole('heading', { name: 'Bienvenido a SIGELAB' })
    expect(screen.queryByRole('navigation')).toBeNull()
  })
  it('un resultado antiguo de restauración no reemplaza una sesión recién iniciada', async () => {
    let resolve
    mocks.getSession.mockImplementation(() => new Promise(done => { resolve = done }))
    render(<App />)
    expect(screen.getByRole('status').textContent).toContain('Comprobando sesión')
    act(() => mocks.callback('SIGNED_IN', session))
    await screen.findByRole('button', { name: 'Salir' })
    await act(async () => resolve({ data: { session: null }, error: null }))
    expect(screen.getByRole('navigation')).toBeTruthy()
  })
  it('ofrece reintentar si falla la comprobación de sesión', async () => {
    mocks.getSession.mockRejectedValue(new TypeError('Failed to fetch'))
    render(<App />)
    await screen.findByRole('button', { name: 'Reintentar conexión' })
    expect(screen.queryByRole('navigation')).toBeNull()
    mocks.getSession.mockResolvedValue({ data: { session }, error: null })
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar conexión' }))
    await screen.findByRole('button', { name: 'Salir' })
  })
  it('muestra un error si no se puede cerrar sesión', async () => {
    mocks.signOut.mockResolvedValue({ error: new Error('Sin conexión') })
    render(<App />); await login()
    fireEvent.click(screen.getByRole('button', { name: 'Salir' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('No se pudo cerrar'))
    expect(screen.getByRole('navigation')).toBeTruthy()
  })
})

describe('reservas inmediatas para otra persona', () => {
  it('carga todos los usuarios autorizados por página y permite filtrar y limpiar la búsqueda', async () => {
    role = 'PERSONAL'
    modulesAllowed = ['gestion']
    render(<App />)
    await login()
    fireEvent.click(await screen.findByRole('button', { name: 'Reservas inmediatas', exact: true }))
    fireEvent.click(await screen.findByRole('button', { name: 'Reservar para otra persona' }))
    await screen.findByRole('cell', { name: 'Ana Pérez' })
    expect(screen.getByText('Página 1 de 2 · 11 usuarios')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
    await screen.findByRole('cell', { name: 'Usuario 11' })
    expect(screen.queryByRole('cell', { name: 'Ana Pérez' })).toBeNull()
    expect(mocks.rpc).toHaveBeenCalledWith('gestion_buscar_usuarios_reserva_inmediata', { p_busqueda: '', p_pagina: 2 })

    fireEvent.change(screen.getByLabelText('Buscar usuario'), { target: { value: 'E-123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
    await screen.findByRole('cell', { name: 'Ana Pérez' })
    expect(screen.queryByRole('cell', { name: 'Usuario 11' })).toBeNull()
    expect(mocks.rpc).toHaveBeenCalledWith('gestion_buscar_usuarios_reserva_inmediata', { p_busqueda: 'E-123', p_pagina: 1 })

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }))
    await screen.findByText('Página 1 de 2 · 11 usuarios')
    expect(screen.getByRole('cell', { name: 'Ana Pérez' })).toBeTruthy()
  })

  it('busca al beneficiario y crea una reserva pendiente sin asignar unidad', async () => {
    role = 'PERSONAL'
    modulesAllowed = ['gestion']
    render(<App />)
    await login()
    expect(screen.queryByRole('button', { name: 'Bloqueo anticipado' })).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: 'Reservas inmediatas', exact: true }))
    fireEvent.click(await screen.findByRole('button', { name: 'Reservar para otra persona' }))
    fireEvent.change(screen.getByLabelText('Buscar usuario'), { target: { value: 'Ana' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Seleccionar Ana Pérez (E-123)' }))
    expect(await screen.findByRole('heading', { name: 'Reserva para Ana Pérez' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Usuarios autorizados' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Volver a usuarios' }))
    expect(screen.getByRole('searchbox', { name: 'Buscar usuario' }).value).toBe('Ana')
    fireEvent.click(screen.getByRole('button', { name: 'Seleccionar Ana Pérez (E-123)' }))
    await screen.findByRole('option', { name: 'Proyector' })
    fireEvent.change(screen.getByLabelText('Producto disponible'), { target: { value: 'proyector-1' } })
    fireEvent.change(screen.getByLabelText('Actividad académica'), { target: { value: 'Práctica' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear reserva inmediata' }))
    await screen.findByText(/Reserva registrada para Ana Pérez/)
    fireEvent.click(screen.getByRole('button', { name: 'Ver reservas inmediatas' }))
    await screen.findByRole('heading', { name: 'Reservas inmediatas de hoy' })
    expect(screen.queryByLabelText('Buscar usuario')).toBeNull()
    expect(mocks.rpc).toHaveBeenCalledWith('gestion_crear_reserva_inmediata', {
      p_usuario_id: 'estudiante-1', p_producto_id: 'proyector-1', p_minutos: 60, p_actividad: 'Práctica',
    })
  })

  it('permite al administrador cambiar la duración del bloqueo más de una vez', async () => {
    role = 'ADMINISTRADOR'
    modulesAllowed = ['gestion']
    render(<App />)
    await login()
    fireEvent.click(await screen.findByRole('button', { name: 'Gestión de usuarios' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Bloqueo anticipado' }))
    const student = within(await screen.findByRole('form', { name: 'Bloqueo para Estudiante' }))
    const teacher = within(await screen.findByRole('form', { name: 'Bloqueo para Docente' }))
    const duration = student.getByLabelText('Bloqueo mínimo en minutos')
    expect(duration.value).toBe('360')
    fireEvent.change(duration, { target: { value: '90' } })
    fireEvent.click(student.getByRole('button', { name: 'Guardar duración' }))
    await screen.findByText('Duración guardada.')
    fireEvent.change(duration, { target: { value: '120' } })
    fireEvent.click(student.getByRole('button', { name: 'Guardar duración' }))
    await screen.findByText('Duración guardada.')
    expect(mocks.rpc).toHaveBeenCalledWith('admin_guardar_bloqueo_reservas', { p_rol: 'ESTUDIANTE', p_minutos: 90, p_anterior: 360 })
    expect(mocks.rpc).toHaveBeenCalledWith('admin_guardar_bloqueo_reservas', { p_rol: 'ESTUDIANTE', p_minutos: 120, p_anterior: 90 })
    expect(teacher.getByLabelText('Bloqueo mínimo en minutos').value).toBe('360')
  })
})
