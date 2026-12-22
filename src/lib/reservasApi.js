import { assertBookableStart, ecuadorDateTime, addDays } from './reservationDates'
export const EQUIPMENT_TYPES = [
  ['PROYECTOR', 'Proyectores'], ['LAPTOP', 'Laptops'], ['CAMARA', 'Cámaras'],
  ['CABLE', 'Cables'], ['ADAPTADOR', 'Adaptadores'],
]
export function equipmentTypes(rows) {
  const types = new Map(EQUIPMENT_TYPES.map(([codigo, nombre]) => [codigo, { codigo, nombre, reglas: [] }]))
  for (const row of rows || []) {
    if (row.codigo) types.set(row.codigo, row)
  }
  return [...types.values()]
}
export const MOVEMENTS_PAGE_SIZE = 20

export function literalSearchPattern(search) {
  return search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export const ROLE_LABELS = { ESTUDIANTE: 'Estudiante', DOCENTE: 'Docente', PERSONAL: 'Personal del laboratorio', ADMINISTRADOR: 'Administrador' }
export const canReserve = role => ['ESTUDIANTE', 'DOCENTE', 'PERSONAL', 'ADMINISTRADOR'].includes(role)
export const canViewHistory = role => ['PERSONAL', 'ADMINISTRADOR'].includes(role)
export const canDelete = canViewHistory
export const isKnownRole = role => canReserve(role) || canViewHistory(role)

export function buildPeriod({ date, start, end }) {
  if (!date || !start || !end) throw new Error('Completa la fecha, la hora inicial y la hora final.')
  const parsedDate = new Date(`${date}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    throw new Error('Selecciona una fecha válida.')
  }
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/
  if (!timePattern.test(start) || !timePattern.test(end) || start >= end) {
    throw new Error('La hora final debe ser posterior a la hora inicial.')
  }
  return { p_inicio: `${date}T${start}:00-05:00`, p_fin: `${date}T${end}:00-05:00` }
}

export function buildReservationPeriod(value, now = new Date()) {
  const period = buildPeriod(value)
  assertBookableStart(value.date, value.start, now)
  return period
}
export function periodFields(timestamp) {
  const date = new Date(timestamp)
  if (!Number.isFinite(date.getTime())) return { date: '', time: '' }
  return ecuadorDateTime(date)
}

export function formatPeriod(start, end) {
  const a = periodFields(start), b = periodFields(end)
  return `${a.date} · ${a.time}–${a.date === b.date ? b.time : `${b.date} ${b.time}`}`
}

export function reservationError(error) {
  if (error?.code === '23P01') return 'El producto o la unidad ya no tiene disponibilidad en ese horario. Si estabas modificando, tu reserva original se conserva.'
  if (error?.code === '42501') return 'No tienes permiso para esta operación. Comprueba tu sesión y la autorización de tu cuenta.'
  if (['PGRST202', 'PGRST205', '42P01'].includes(error?.code)) return 'El servicio de reservas aún no está habilitado. Contacta al responsable del laboratorio.'
  if (['PGRST301', 'PGRST303'].includes(error?.code)) return 'Tu sesión ha caducado. Vuelve a iniciar sesión.'
  if (error?.code === '22023') return error.message || 'Revisa los datos ingresados.'
  if (error instanceof TypeError || /fetch|network|timeout/i.test(error?.message || '')) return 'No se pudo contactar con el servicio. Comprueba tu conexión y vuelve a intentarlo.'
  return error?.message || 'No se pudo completar la operación. Vuelve a intentarlo.'
}

// Identidad y autorización se resuelven en PostgreSQL; nunca se envía un propietario al mutar.
export function createReservasApi(client) {
  async function result(request) {
    if (!client) throw new Error('La conexión con Supabase no está configurada.')
    const { data, error } = await request
    if (error) throw error
    return data
  }
  async function mutation(request) {
    const data = await result(request)
    const row = Array.isArray(data) ? data[0] : data
    if (!row?.id) throw new Error('No se recibió la confirmación. Actualiza tus reservas antes de volver a intentarlo.')
    return row
  }
  async function occupied(equipmentId) {
    const rows = []
    const pageSize = 500
    for (let offset = 0; ; offset += pageSize) {
      const page = await result(client.rpc('reservas_horarios_ocupados')
        .eq('equipo_id', equipmentId).order('id').range(offset, offset + pageSize - 1))
      rows.push(...page)
      if (page.length < pageSize) return rows
    }
  }
  return {
    occupied,
    advanceHold: () => result(client.rpc('reservas_configuracion_bloqueo')),
    types: () => result(client.from('reservas_tipos').select('codigo,nombre,reglas:reservas_reglas_tipo(rol,minutos_base,minutos_extra)').order('nombre')),
    extend: (id, end) => mutation(client.rpc('reservas_extender', { p_reserva_id: id, p_fin: end })),
    deliveries: async ({ date, search, ascending, page }) => {
      const query = client.from('reservas')
        .select('id,usuario_id,solicitante_nombre,solicitante_rol,inicio,fin,producto:reservas_productos(nombre),equipo:reservas_equipos!reservas_equipo_id_fkey(nombre,codigo_inventario),entrega:reservas_entregas(codigo_inventario,entregado_en)', { count: 'exact' })
        .in('estado', ['PENDIENTE', 'ACTIVA'])
      if (date) query.lt('inicio', `${addDays(date, 1)}T00:00:00-05:00`).gt('fin', `${date}T00:00:00-05:00`)
      if (search) query.filter('solicitante_nombre', 'imatch', literalSearchPattern(search))
      const start = (page - 1) * MOVEMENTS_PAGE_SIZE
      const { data, count, error } = await query.order('inicio', { ascending }).order('id')
        .range(start, start + MOVEMENTS_PAGE_SIZE - 1)
      if (error) throw error
      return { rows: data || [], total: count ?? 0 }
    },
    returns: ({ registered, search, page, ascending }) => result(client.rpc('reservas_listar_devoluciones_por_fecha', {
      p_registradas: registered, p_busqueda: search || null, p_pagina: page, p_ascendente: ascending,
    })),
    returnEquipment: ({ reservationId, code, condition, note }) => mutation(client.rpc('reservas_registrar_devolucion', {
      p_reserva_id: reservationId, p_codigo: code, p_condicion: condition, p_observaciones: note,
    })),
    restrict: (id, until) => mutation(client.rpc('reservas_restringir_por_devolucion', { p_devolucion_id: id, p_hasta: until })),
    liftRestriction: id => mutation(client.rpc('reservas_levantar_restriccion', { p_id: id })),
    findReception: (search, isReturn) => result(client.rpc('reservas_buscar_recepcion', { p_busqueda: search, p_devolucion: isReturn })),
    returnByReservation: (id, validation, condition, note) => mutation(client.rpc('reservas_devolver_por_reserva', {
      p_reserva_id: id, p_validacion: validation, p_condicion: condition, p_observaciones: note,
    })),
    deliver: async (id, validation, unitId) => {
      const data = await result(client.rpc('reservas_entregar_por_reserva', {
        p_reserva_id: id, p_validacion: validation, p_unidad_id: unitId,
      }))
      const record = Array.isArray(data) ? data[0] : data
      if (!record?.entregado_en) throw new Error('No se recibió la confirmación de entrega.')
      return record
    },
    profile: id => result(client.from('reservas_usuarios').select('usuario_id,nombre,rol,autorizado').eq('usuario_id', id).maybeSingle()),
    products: () => result(client.from('reservas_productos')
      .select('id,nombre,tipo,habilitado,disponible_desde,disponible_hasta,roles_permitidos,unidades:reservas_equipos(id,codigo_inventario,habilitado)')
      .order('nombre')),
    unitsFor: id => result(client.rpc('reservas_unidades_para_entrega', { p_reserva_id: id })),
    users: () => result(client.from('reservas_usuarios').select('usuario_id,nombre,rol').order('nombre')),
    availability: params => result(client.rpc('reservas_disponibilidad', params)),
    create: ({ p_producto_id, p_inicio, p_fin, p_actividad }) => mutation(client.rpc('reservas_solicitar_producto', {
      p_producto_id, p_inicio, p_fin, p_actividad,
    })),
    modify: (id, period) => mutation(client.rpc('reservas_modificar', {
      p_reserva_id: id, p_inicio: period.p_inicio, p_fin: period.p_fin,
    })),
    dailyReservations: ({ date, page, pageSize }) => result(client.rpc('gestion_reservas_del_dia', {
      p_fecha: date, p_pagina: page, p_tamano: pageSize,
    })),
    manageModify: (id, period, activity) => mutation(client.rpc('gestion_modificar_reserva', {
      p_reserva_id: id, p_inicio: period.p_inicio, p_fin: period.p_fin, p_actividad: activity,
    })),
    remove: async id => {
      const deleted = await result(client.rpc('reservas_eliminar', { p_reserva_id: id }))
      if (deleted !== id) throw new Error('No se recibió la confirmación de eliminación. Actualiza el historial.')
    },
    cancel: id => mutation(client.rpc('reservas_cancelar', { p_reserva_id: id })),
    list: params => result(client.rpc('reservas_consultar', params)),
  }
}
