import { buildPeriod, literalSearchPattern, ROLE_LABELS } from './reservasApi'
import { addDays } from './reservationDates'
export const canManageProducts = role => ['PERSONAL', 'ADMINISTRADOR'].includes(role)
export const canManageAccounts = role => role === 'ADMINISTRADOR'
export const displayAccount = email => email === 'admin@sigelab.invalid' ? 'admin' : email
export function productPayload(draft, id = null) {
  const quantity = Number(draft.quantity)
  const codes = draft.codes.split(/\r?\n/).map(code => code.trim()).filter(Boolean)
  if (!draft.name.trim()) throw new Error('Ingresa el nombre del producto.')
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 500) throw new Error('La cantidad debe ser un entero entre 1 y 500.')
  if (codes.length !== quantity) throw new Error('La cantidad debe coincidir con los códigos de inventario, uno por unidad.')
  if (new Set(codes.map(code => code.toLowerCase())).size !== quantity) throw new Error('Los códigos de inventario no pueden repetirse.')
  if (codes.some(code => code.length > 80)) throw new Error('Cada código debe tener como máximo 80 caracteres.')
  if (draft.from || draft.until) {
    buildPeriod({ date: draft.from, start: '00:00', end: '00:01' })
    buildPeriod({ date: draft.until, start: '00:00', end: '00:01' })
  }
  if (draft.from > draft.until) throw new Error('La fecha final debe ser igual o posterior a la inicial.')
  if (!draft.roles.length || draft.roles.some(role => !ROLE_LABELS[role])) throw new Error('Selecciona al menos un rol permitido.')
  return { p_producto_id: id, p_nombre: draft.name.trim(), p_tipo: draft.type, p_desde: draft.from || null, p_hasta: draft.until || null, p_roles: draft.roles, p_codigos: codes, p_habilitado: draft.enabled }
}
export const CATALOG_PAGE_SIZE = 10

function filterValue(pattern) {
  return `"${pattern.replace(/["\\]/g, '\\$&')}"`
}

export function createGestionApi(client) {
  async function result(request) { const { data, error } = await request; if (error) throw error; return data }
  async function mutation(request) { const data = await result(request); const row = Array.isArray(data) ? data[0] : data; if (!row) throw new Error('No se recibió confirmación. Actualiza antes de volver a intentarlo.'); return row }
  async function catalogPage(query, page, column) {
    const start = (page - 1) * CATALOG_PAGE_SIZE
    const { data, count, error } = await query.order('nombre').order(column).range(start, start + CATALOG_PAGE_SIZE - 1)
    if (error) throw error
    return { rows: data || [], total: count ?? 0 }
  }
  return {
    moduleCatalog: () => result(client.from('modulos').select('id,nombre').order('orden')),
    moduleAccess: async role => {
      const rows = await result(client.from('rol_modulos').select('id_modulo').eq('id_rol', role).order('id_modulo'))
      return (rows || []).map(row => row.id_modulo)
    },
    saveModuleAccess: (role, modules, expected) => result(client.rpc('admin_guardar_modulos_rol', {
      p_rol: role, p_modulos: modules, p_modulos_esperados: expected,
    })),
    advanceHoldsByRole: () => result(client.rpc('admin_bloqueos_reservas_por_rol')),
    saveAdvanceHold: (role, minutes, previous) => result(client.rpc('admin_guardar_bloqueo_reservas', {
      p_rol: role, p_minutos: minutes, p_anterior: previous,
    })),
    instantUsers: ({ search, page }) => result(client.rpc('gestion_buscar_usuarios_reserva_inmediata', {
      p_busqueda: search, p_pagina: page,
    })),
    instantProducts: (userId, minutes) => result(client.rpc('gestion_productos_reserva_inmediata', {
      p_usuario_id: userId, p_minutos: minutes,
    })),
    createInstant: (userId, productId, minutes, activity) => mutation(client.rpc('gestion_crear_reserva_inmediata', {
      p_usuario_id: userId, p_producto_id: productId, p_minutos: minutes, p_actividad: activity,
    })),
    instantReservations: async (date, page) => {
      const start = (page - 1) * CATALOG_PAGE_SIZE
      const { data, count, error } = await client.from('reservas')
        .select('id,solicitante_nombre,inicio,fin,estado,liberado_en,producto:reservas_productos(nombre)', { count: 'exact' })
        .eq('bloqueo_anticipado', false).not('creada_por', 'is', null)
        .gte('inicio', `${date}T00:00:00-05:00`).lt('inicio', `${addDays(date, 1)}T00:00:00-05:00`)
        .order('inicio', { ascending: false }).order('id')
        .range(start, start + CATALOG_PAGE_SIZE - 1)
      if (error) throw error
      return { rows: data || [], total: count ?? 0 }
    },
    accounts: params => result(client.rpc('admin_listar_cuentas', params)),
    saveAccount: params => mutation(client.rpc('admin_guardar_cuenta', params)),
    products: ({ search, page }) => {
      const columns = '*,unidades:reservas_equipos(id,codigo_inventario,habilitado)'
      const query = client.from('reservas_productos')
        .select(search ? `${columns},coincidencias:reservas_equipos()` : columns, { count: 'exact' })
      if (search) {
        const pattern = literalSearchPattern(search)
        query.filter('coincidencias.codigo_inventario', 'imatch', pattern)
          .or(`nombre.imatch.${filterValue(pattern)},coincidencias.not.is.null`)
      }
      return catalogPage(query, page, 'id')
    },
    types: ({ search, page }) => {
      const query = client.from('reservas_tipos')
        .select('codigo,nombre,reglas:reservas_reglas_tipo(rol,minutos_base,minutos_extra)', { count: 'exact' })
      if (search) {
        const value = filterValue(literalSearchPattern(search))
        query.or(`nombre.imatch.${value},codigo.imatch.${value}`)
      }
      return catalogPage(query, page, 'codigo')
    },
    saveType: params => mutation(client.rpc('gestion_guardar_tipo', params)),
    saveProduct: params => mutation(client.rpc('gestion_guardar_producto', params)),
  }
}
