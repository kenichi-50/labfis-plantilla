import { useRef, useState } from 'react'
import { Plus, RefreshCw, ShieldCheck, Package, Pencil, Truck, RotateCcw, Shield, CalendarDays, UserRound, UsersRound } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useRequest } from '../lib/useRequest'
import { createReservasApi, ROLE_LABELS, equipmentTypes, reservationError } from '../lib/reservasApi'
import { CATALOG_PAGE_SIZE, createGestionApi, canManageAccounts, canManageProducts, displayAccount, productPayload } from '../lib/gestionApi'
import ProductTypes from './ProductTypes'
import ModulePermissions from './ModulePermissions'
import AdvanceHoldSettings from './AdvanceHoldSettings'
import ReservationActionPanel, { ReservationSummary } from '../components/ReservationActionPanel'
import EquipmentLabelInput, { matchesEquipmentLabel } from '../components/EquipmentLabelInput'
import ReservationDeliveries from './ReservationDeliveries'
import ReservationReturns from './ReservationReturns'
import DailyReservations from './DailyReservations'
import { CatalogSearch, GestionPager, useCatalogPage } from './GestionQuery'
import './gestion.css'
const api = createGestionApi(supabase)
const profiles = createReservasApi(supabase)
const initialProduct = { name: '', type: 'PROYECTOR', quantity: 1, codes: '', from: '', until: '', roles: ['ESTUDIANTE', 'DOCENTE'], enabled: true }
function Failure({ error, retry }) { return <div className="message error" role="alert"><p>{reservationError(error)}</p>{retry && <button type="button" className="secondary small" onClick={retry}>Reintentar</button>}</div> }

function AccountEditor({ account, onClose, onSaved }) {
  const [name, setName] = useState(account.nombre || account.nombre_solicitado || displayAccount(account.correo) || '')
  const [role, setRole] = useState(account.rol || (['ESTUDIANTE', 'DOCENTE'].includes(account.tipo_solicitado) ? account.tipo_solicitado : 'ESTUDIANTE'))
  const [authorized, setAuthorized] = useState(account.autorizado)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const lock = useRef(false)
  async function save(event) {
    event.preventDefault(); if (lock.current) return
    if (!name.trim()) { setError(new Error('Ingresa el nombre validado de la cuenta.')); return }
    lock.current = true; setBusy(true); setError(null)
    try { await api.saveAccount({ p_usuario_id: account.usuario_id, p_nombre: name.trim(), p_rol: role, p_autorizado: authorized }); onSaved() }
    catch (failure) { setError(failure) }
    finally { lock.current = false; setBusy(false) }
  }
  return <ReservationActionPanel title="Revisar cuenta" formLabel="Revisión de cuenta"
    onSubmit={save} onBack={onClose} busy={busy} confirmLabel={busy ? 'Guardando…' : 'Guardar permisos'}
    fieldsTitle="Identidad y acceso"
    summary={<ReservationSummary title={account.nombre || account.nombre_solicitado || 'Cuenta'} label="Detalle de la cuenta"
      icon={UserRound} details={[
        { label: 'Correo', value: displayAccount(account.correo) },
        { label: 'Tipo solicitado', value: ROLE_LABELS[account.tipo_solicitado] || 'Sin solicitud' },
        { label: 'Acceso actual', value: account.autorizado ? 'Autorizado' : 'Pendiente' },
      ]} />}>
    {!account.correo_confirmado && <p className="notice">La cuenta debe confirmar su correo antes de ser autorizada.</p>}
    <label>Nombre validado<input required maxLength="200" value={name} disabled={busy}
      onChange={event => setName(event.target.value)} /></label>
    <label>Rol asignado<select value={role} disabled={busy} onChange={event => setRole(event.target.value)}>
      {Object.entries(ROLE_LABELS).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
    </select></label>
    <label className="gestion-check">
      <input type="checkbox" checked={authorized} disabled={busy || !account.correo_confirmado}
        onChange={event => setAuthorized(event.target.checked)} /> Autorizar acceso a Reservas
    </label>
    {error && <Failure error={error} />}
  </ReservationActionPanel>
}

function Accounts({ onPermissionsChanged }) {
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('PENDIENTES')
  const [query, setQuery] = useState({ search: '', status: 'PENDIENTES' })
  const [page, setPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const [target, setTarget] = useState(null)
  const [success, setSuccess] = useState('')
  const request = useRequest(() => api.accounts({ p_busqueda: query.search || null, p_estado: query.status, p_pagina: page, p_tamano: 20 }), [query, page, revision])
  const rows = request.data || []
  function saved() { setTarget(null); setSuccess('Permisos actualizados. La cuenta puede comprobar su autorización o recargar la página.'); setRevision(v => v + 1); onPermissionsChanged() }
  if (target) return <AccountEditor key={target.usuario_id} account={target} onClose={() => setTarget(null)} onSaved={saved} />
  return <section className="panel"><div className="reservas-section-heading"><h3>Autorización de cuentas</h3><button className="secondary small" disabled={request.loading} onClick={() => setRevision(v => v + 1)}><RefreshCw size={14} /> Actualizar</button></div>
      <form onSubmit={event => { event.preventDefault(); setQuery({ search: search.trim(), status }); setPage(1); setTarget(null) }}><div className="gestion-filter-grid"><label>Buscar cuenta<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Nombre o correo" /></label><label>Estado de autorización<select value={status} onChange={e => setStatus(e.target.value)}><option value="PENDIENTES">Pendientes</option><option value="AUTORIZADAS">Autorizadas</option><option value="TODAS">Todas las cuentas</option></select></label></div><div><button type="submit" disabled={request.loading}>Buscar cuentas</button></div></form>
      {success && <p className="message success" role="status">{success}</p>}
      {request.loading ? <p role="status">Cargando cuentas…</p> : request.error ? <Failure error={request.error} retry={() => setRevision(v => v + 1)} /> : <><div className="table-wrap"><table><caption className="reservas-sr-only">Cuentas registradas y autorización</caption><thead><tr><th>Cuenta</th><th>Tipo solicitado</th><th>Rol efectivo</th><th>Acceso</th><th>Acciones</th></tr></thead><tbody>{rows.length ? rows.map(account => <tr key={account.usuario_id}><td><strong>{account.nombre || account.nombre_solicitado || 'Sin nombre'}</strong><small className="gestion-secondary">{displayAccount(account.correo)}</small>{!account.correo_confirmado && <small className="gestion-secondary">Correo sin confirmar</small>}</td><td>{ROLE_LABELS[account.tipo_solicitado] || 'Sin solicitud'}</td><td>{ROLE_LABELS[account.rol] || 'Sin asignar'}</td><td>{account.autorizado ? 'Autorizado' : 'Pendiente'}</td><td><button className="secondary small" onClick={() => { setTarget(account); setSuccess('') }}>Revisar</button></td></tr>) : <tr><td className="empty" colSpan="5">No hay cuentas que coincidan con los filtros.</td></tr>}</tbody></table></div><GestionPager page={page} total={rows.length ? Number(rows[0]?.total || 0) : null} pageSize={20} label="cuentas" onPage={value => { setPage(value); setTarget(null) }} /></>}
  </section>
}

function ProductEditor({ product, types, onClose, onSaved }) {
  const activeUnits = product?.unidades?.filter(unit => unit.habilitado) || []
  const [draft, setDraft] = useState(product ? { name: product.nombre, type: product.tipo, quantity: activeUnits.length || 1, codes: activeUnits.map(unit => unit.codigo_inventario).join('\n'), from: product.disponible_desde || '', until: product.disponible_hasta || '', roles: product.roles_permitidos, enabled: product.habilitado } : { ...initialProduct, type: types[0]?.codigo || '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const lock = useRef(false)
  const [showLabelReader, setShowLabelReader] = useState(false)
  const [labelCode, setLabelCode] = useState('')
  const [labelNotice, setLabelNotice] = useState(null)
  function addCode(rawCode) {
    const code = rawCode.trim()
    if (!code || code.length > 80) {
      setLabelNotice({ error: true, text: 'Ingresa un código de inventario de 1 a 80 caracteres.' })
      return
    }
    const codes = draft.codes.split(/\r?\n/).map(value => value.trim()).filter(Boolean)
    if (codes.some(value => matchesEquipmentLabel(code, value))) {
      setLabelNotice({ error: true, text: 'Ese código ya está en la lista de unidades.' })
      return
    }
    codes.push(code)
    setDraft(current => ({ ...current, codes: codes.join('\n'), quantity: Math.max(Number(current.quantity) || 0, codes.length) }))
    setLabelCode('')
    setLabelNotice({ text: 'Código agregado al producto.' })
  }
  function change(field, value) { setDraft(current => ({ ...current, [field]: value })) }
  function toggle(role) { change('roles', draft.roles.includes(role) ? draft.roles.filter(value => value !== role) : [...draft.roles, role]) }
  async function save(event) {
    event.preventDefault(); if (lock.current) return
    setError(null)
    try {
      const params = productPayload(draft, product?.id || null)
      lock.current = true; setBusy(true)
      await api.saveProduct(params)
      onSaved()
    } catch (failure) { setError(failure) }
    finally { lock.current = false; setBusy(false) }
  }
  return <ReservationActionPanel title={product ? 'Editar producto' : 'Registrar producto'} formLabel="Datos del producto"
    onSubmit={save} onBack={onClose} busy={busy} confirmLabel={busy ? 'Guardando…' : 'Guardar producto'}
    fieldsTitle="Datos y disponibilidad"
    summary={<ReservationSummary title={product?.nombre || 'Unidades de inventario'} label="Detalle del producto" details={product ? [
      { label: 'Tipo actual', value: types.find(type => type.codigo === product.tipo)?.nombre || product.tipo },
      { label: 'Unidades activas', value: activeUnits.length },
      { label: 'Estado actual', value: product.habilitado ? 'Habilitado' : 'No habilitado' },
    ] : [{ label: 'Etiquetas', value: 'Usa un código de inventario único por unidad.' }]} />}>
    <div className="gestion-filter-grid">
      <label>Nombre del producto<input required maxLength="200" disabled={busy} value={draft.name}
        onChange={event => change('name', event.target.value)} /></label>
      <label>Tipo de producto<select disabled={busy} value={draft.type} onChange={event => change('type', event.target.value)}>
        {types.map(({ codigo, nombre }) => <option key={codigo} value={codigo}>{nombre}</option>)}
      </select></label>
    </div>
    <label>Cantidad de unidades<input type="number" min="1" max="500" step="1" required disabled={busy} value={draft.quantity} onChange={e => change('quantity', e.target.value)} /></label>
    <div className="gestion-inventory-reader">
      <button type="button" className="secondary small" aria-expanded={showLabelReader} disabled={busy}
        onClick={() => setShowLabelReader(value => !value)}>Escanear o agregar una etiqueta</button>
      {showLabelReader && <><EquipmentLabelInput value={labelCode} onChange={value => { setLabelCode(value); setLabelNotice(null) }}
        onEnter={addCode} onScan={addCode} autoFocus={false} disabled={busy} label="Código de inventario de la unidad" />
      <button type="button" className="secondary small" disabled={busy || !labelCode.trim()} onClick={() => addCode(labelCode)}>Agregar código</button>
      {labelNotice && <p className={labelNotice.error ? 'message error' : 'message success'} role={labelNotice.error ? 'alert' : 'status'}>{labelNotice.text}</p>}</>}
    </div>
    <label>Códigos de inventario<textarea rows="4" required disabled={busy} value={draft.codes} onChange={e => change('codes', e.target.value)} placeholder={'Un código por unidad, en cada línea\nLAB-001\nLAB-002'} /></label><p className="hint">La cantidad debe coincidir con los códigos. El personal asigna la unidad al registrar la entrega.</p>
    <div className="gestion-filter-grid"><label>Disponible desde<input type="date" disabled={busy} value={draft.from} onChange={e => change('from', e.target.value)} /></label><label>Disponible hasta<input type="date" disabled={busy} value={draft.until} onChange={e => change('until', e.target.value)} /></label></div><p className="hint">Si defines un período, ambas fechas se incluyen en horario de Ecuador.</p>
    <fieldset disabled={busy} className="gestion-roles"><legend>Roles que pueden reservar</legend>{Object.entries(ROLE_LABELS).map(([id, label]) => <label className="gestion-check" key={id}><input type="checkbox" checked={draft.roles.includes(id)} onChange={() => toggle(id)} />{label}</label>)}</fieldset>
    <label className="gestion-check"><input type="checkbox" disabled={busy} checked={draft.enabled} onChange={e => change('enabled', e.target.checked)} />Producto habilitado para reservas</label>
    {error && <Failure error={error} />}
  </ReservationActionPanel>
}

function Products({ types }) {
  const [revision, setRevision] = useState(0)
  const [target, setTarget] = useState(null)
  const [success, setSuccess] = useState('')
  const { request, page, search, applySearch, goToPage } = useCatalogPage(api.products, revision)
  const rows = request.data?.rows || []
  if (target) return <ProductEditor types={types} key={target.id || 'new'} product={target.new ? null : target}
    onClose={() => setTarget(null)} onSaved={() => {
      setTarget(null)
      setSuccess('Producto guardado. Las unidades y condiciones se aplican a las nuevas consultas de disponibilidad.')
      setRevision(v => v + 1)
    }} />
  return <section className="panel"><div className="reservas-section-heading"><h3>Productos del laboratorio</h3><div className="reservas-inline-actions"><button type="button" className="secondary small" disabled={request.loading} onClick={() => setRevision(v => v + 1)}><RefreshCw size={14} />Actualizar</button><button type="button" onClick={() => { setTarget({ new: true }); setSuccess('') }}><Plus size={16} />Nuevo producto</button></div></div>
    <CatalogSearch activeSearch={search} label="Buscar producto" placeholder="Nombre o código de inventario" onSearch={value => { applySearch(value); setTarget(null) }} />
    {success && <p className="message success" role="status">{success}</p>}
    {request.loading ? <p role="status">Cargando productos…</p> : request.error ? <Failure error={request.error} retry={() => setRevision(v => v + 1)} /> : <div className="table-wrap"><table><caption className="reservas-sr-only">Catálogo de productos</caption><thead><tr><th>Producto</th><th>Cantidad</th><th>Disponibilidad</th><th>Roles permitidos</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>{rows.length ? rows.map(product => <tr key={product.id}><td><strong>{product.nombre}</strong><small className="gestion-secondary">{types.find(({ codigo }) => codigo === product.tipo)?.nombre || product.tipo}</small></td><td>{product.unidades.filter(unit => unit.habilitado).length} unidades</td><td>{product.disponible_desde ? `${product.disponible_desde} — ${product.disponible_hasta}` : 'Sin límite de fechas'}</td><td>{product.roles_permitidos.map(role => ROLE_LABELS[role]).join(', ')}</td><td>{product.habilitado ? 'Habilitado' : 'No habilitado'}</td><td><button className="secondary small" onClick={() => { setTarget(product); setSuccess('') }}><Pencil size={14} />Editar producto</button></td></tr>) : <tr><td className="empty" colSpan="6">{search ? 'No hay productos que coincidan con la búsqueda.' : 'Todavía no hay productos registrados.'}</td></tr>}</tbody></table></div>}
    {!request.loading && !request.error && <GestionPager page={page} total={request.data?.total} pageSize={CATALOG_PAGE_SIZE} label="productos" onPage={value => { goToPage(value); setTarget(null) }} />}
  </section>
}

const managementSections = {
  operations: {
    title: 'Gestión del laboratorio', description: 'Consulta las reservas del día y registra los movimientos de equipos.',
    icon: ShieldCheck,
    tabs: [['daily', 'Reservas del día', CalendarDays], ['deliveries', 'Entregas', Truck], ['returns', 'Devoluciones', RotateCcw]],
  },
  inventory: {
    title: 'Inventario', description: 'Administra los productos, sus unidades y los tipos de producto.',
    icon: Package,
    tabs: [['products', 'Productos', Package], ['types', 'Tipos de producto']],
  },
  users: {
    title: 'Gestión de usuarios', description: 'Administra cuentas, roles, permisos y el bloqueo de reservas anticipadas.',
    icon: UsersRound,
    tabs: [['accounts', 'Cuentas y roles'], ['permissions', 'Permisos por módulo', Shield], ['advanceHold', 'Bloqueo anticipado']],
  },
}

export default function Gestion({ session, section = 'operations', initialTab, onPermissionsChanged = () => {} }) {
  const { title, description, icon: Icon, tabs } = managementSections[section]
  const [tab, setTab] = useState(tabs.some(([id]) => id === initialTab) ? initialTab : tabs[0][0])
  const [revision, setRevision] = useState(0)
  const profile = useRequest(() => profiles.profile(session.user.id), [session.user.id, revision])
  const role = profile.data?.rol
  const allowed = Boolean(profile.data?.autorizado && (section === 'users' ? canManageAccounts(role) : canManageProducts(role)))
  const [typeRevision, setTypeRevision] = useState(0)
  const typeRequest = useRequest(() => profiles.types(), [typeRevision], allowed && tab === 'products')

  let content
  if (allowed) {
    switch (tab) {
      case 'daily': content = <DailyReservations api={profiles} />; break
      case 'deliveries': content = <ReservationDeliveries api={profiles} />; break
      case 'returns': content = <ReservationReturns api={profiles} />; break
      case 'accounts':
        content = <Accounts onPermissionsChanged={() => { setRevision(v => v + 1); onPermissionsChanged() }} />
        break
      case 'permissions': content = <ModulePermissions api={api} onSaved={onPermissionsChanged} />; break
      case 'advanceHold': content = <AdvanceHoldSettings api={api} />; break
      case 'types':
        content = <ProductTypes load={api.types} save={api.saveType} onSaved={() => setTypeRevision(v => v + 1)} />
        break
      default: content = <Products types={equipmentTypes(typeRequest.data)} />
    }
  }

  return <div className="module-page reservas-module gestion-module">
    <div className="reservas-heading">
      <div><div className="eyebrow">SIGELAB · ADMINISTRACIÓN</div><h2>{title}</h2><p className="muted">{description}</p></div>
      <span className="icon-box"><Icon size={23} /></span>
    </div>
    {profile.loading ? <p className="panel" role="status">Comprobando permisos…</p>
      : profile.error ? <Failure error={profile.error} retry={() => setRevision(v => v + 1)} />
      : !allowed ? <p className="notice" role="alert">Tu cuenta no tiene autorización para esta sección.</p> : <>
        <div className="tabs" role="group" aria-label={title}>
          {tabs.map(([id, label, TabIcon]) => <button key={id} type="button" className={tab === id ? 'active' : ''}
            aria-pressed={tab === id} onClick={() => setTab(id)}>{TabIcon && <TabIcon size={15} />}{label}</button>)}
        </div>
        {content}
      </>}
  </div>
}
