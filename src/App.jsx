import {useCallback,useEffect,useRef,useState} from 'react'
import {LayoutDashboard,Printer,PackageSearch,Laptop,Wrench,KeyRound,CalendarDays,DoorOpen,QrCode,ChartColumn,LogOut,Menu,X,Database,Code2,ShieldCheck,Clock3,UsersRound} from 'lucide-react'
import {modules} from './modules/config'
import {supabase,isConfigured} from './lib/supabase'
import Auth from './components/Auth'
import PrintingDemo from './modules/PrintingDemo'
import StudentModule from './modules/StudentModule'
import Reservas from './modules/Reservas'
import Gestion from './modules/Gestion'
import InstantReservations from './modules/InstantReservations'
import { createReservasApi } from './lib/reservasApi'
import { canManageProducts, createGestionApi, displayAccount } from './lib/gestionApi'
import { useRequest } from './lib/useRequest'
const icons={'package-search':PackageSearch,'laptop':Laptop,'wrench':Wrench,'key-round':KeyRound,'calendar-days':CalendarDays,'door-open':DoorOpen,'qr-code':QrCode,'chart-column':ChartColumn}
const workspaceProfiles = createReservasApi(supabase)
const workspacePermissions = createGestionApi(supabase)

function Workspace({session,onSignOut,signingOut,signOutError}){const [active,setActive]=useState('home'),[menuOpen,setMenuOpen]=useState(false)
const [gestionTab,setGestionTab]=useState('daily')
const [permissionsRevision,setPermissionsRevision]=useState(0)
const refreshPermissions=useCallback(()=>setPermissionsRevision(value=>value+1),[])
useEffect(()=>{
  window.addEventListener('focus',refreshPermissions)
  return ()=>window.removeEventListener('focus',refreshPermissions)
},[refreshPermissions])
const permissions=useRequest(async()=>{
  const profile=await workspaceProfiles.profile(session.user.id)
  const allowed=profile?.autorizado ? await workspacePermissions.moduleAccess(profile.rol) : []
  return { profile, allowed }
},[session.user.id,permissionsRevision],true,true)
const role=permissions.data?.profile?.rol
const allowed=permissions.data?.allowed || []
const visibleModules=modules.filter(module=>allowed.includes(module.id))
const activeModule=visibleModules.find(module=>module.id===active)
const canManage=canManageProducts(role)&&allowed.includes('gestion')
const canDemo=allowed.includes('demo')
const canManageUsers = canManage && role === 'ADMINISTRADOR'
const isManagementPage = (canManage && ['gestion', 'inventario-gestion', 'reservas-inmediatas'].includes(active))
  || (canManageUsers && active === 'gestion-usuarios')
const page=activeModule || isManagementPage || (active==='demo'&&canDemo) ? active : 'home'
function choose(id, tab = 'daily') {
  if (id === 'gestion') setGestionTab(tab)
  setActive(id)
  setMenuOpen(false)
}
const openDeliveries = () => choose('gestion', 'deliveries')
return <div className="app"><aside className={'sidebar '+(menuOpen?'show':'')}><div className="brand"><span className="brand-mark">L</span><span><b>LABFIS</b><small>Gestión de laboratorios</small></span></div><nav><button className={page==='home'?'nav active':'nav'} onClick={()=>choose('home')}><LayoutDashboard size={18}/>Inicio</button>{visibleModules.length>0&&<div className="nav-label">MÓDULOS</div>}{visibleModules.map(m=>{const Icon=icons[m.icon];return <button key={m.id} className={page===m.id?'nav active':'nav'} onClick={()=>choose(m.id)}><Icon size={18}/><span>{m.name}</span></button>})}{canManage&&<><div className="nav-label">GESTIÓN</div><button className={page==='gestion'?'nav active':'nav'} onClick={()=>choose('gestion')}><ShieldCheck size={18}/>Gestión del laboratorio</button>
<button type="button" className={page === 'inventario-gestion' ? 'nav active' : 'nav'} onClick={() => choose('inventario-gestion')}>
  <PackageSearch size={18} /><span>Inventario</span>
</button>
{canManageUsers && <button type="button" className={page === 'gestion-usuarios' ? 'nav active' : 'nav'} onClick={() => choose('gestion-usuarios')}>
  <UsersRound size={18} /><span>Gestión de usuarios</span>
</button>}
<button type="button" className={page === 'reservas-inmediatas' ? 'nav active' : 'nav'}
  aria-current={page === 'reservas-inmediatas' ? 'page' : undefined} onClick={() => choose('reservas-inmediatas')}>
  <Clock3 size={18} /><span>Reservas inmediatas</span>
</button>
</>}{canDemo&&<><div className="nav-label">DEMOSTRACIÓN</div><button className={page==='demo'?'nav active':'nav'} onClick={()=>choose('demo')}><Printer size={18}/>Impresión 3D</button></>}</nav><div className="sidebar-foot">Proyecto académico · datos de prueba</div></aside>{menuOpen&&<button className="scrim" aria-label="Cerrar menú" onClick={()=>setMenuOpen(false)}/>}
<main className="main"><header className="topbar"><button className="menu-toggle" aria-label="Abrir menú" onClick={()=>setMenuOpen(!menuOpen)}>{menuOpen?<X size={22}/>:<Menu size={22}/>}</button><div><strong>LABFIS</strong><span className="top-sub"> · Sistema modular</span></div><div className="right"><span className={'pill '+(isConfigured?'ok':'')}>{isConfigured?'Supabase configurado':'Modo sin conexión'}</span><span className="session-email">{displayAccount(session.user.email)}</span><button className="secondary small" disabled={signingOut} onClick={onSignOut}><LogOut size={15}/>{signingOut?'Saliendo…':'Salir'}</button></div></header><div className="content">{signOutError&&<div className="message error workspace-error" role="alert">{signOutError}</div>}
{page==='home'&&<><div className="hero"><div className="eyebrow">PLANTILLA BASE · INGENIERÍA DE SOFTWARE II</div><h1>Un sistema para tu laboratorio.</h1><p>Del prototipo a un incremento verificable: implementa tus historias de usuario, conecta PostgreSQL y ejecuta tus pruebas de aceptación.</p><div className="hero-actions">{canDemo&&<button onClick={()=>choose('demo')}>Impresión 3D</button>}{visibleModules.length>0&&<button className="secondary" onClick={()=>choose(visibleModules[0].id)}>Explorar módulos</button>}</div></div><div className="stats"><div><Code2/><b>React + Vite</b><span>Frontend común</span></div><div><Database/><b>Supabase</b><span>PostgreSQL + Auth</span></div><div><ShieldCheck/><b>RLS</b><span>Registros protegidos</span></div></div>{permissions.error&&<div className="message error" role="alert"><p>No se pudieron consultar tus permisos.</p><button type="button" className="secondary" onClick={refreshPermissions}>Reintentar permisos</button></div>}{!permissions.loading&&!permissions.error&&allowed.length===0&&<p className="notice">Tu cuenta todavía no tiene módulos habilitados.</p>}{visibleModules.length>0&&<><h2 className="section-title">Módulos disponibles</h2><div className="module-grid">{visibleModules.map(m=>{const Icon=icons[m.icon];return <button key={m.id} className="module-card" onClick={()=>choose(m.id)}><span className="icon-box"><Icon size={21}/></span><span className="module-no">MÓDULO {m.number}</span><strong>{m.name}</strong><span className="module-summary">{m.summary}</span><span className="module-link">Abrir módulo →</span></button>})}</div></>}</>}
{page === 'gestion' && <Gestion key={gestionTab} section="operations" session={session} initialTab={gestionTab} />}
{page === 'inventario-gestion' && <Gestion key="inventory" section="inventory" session={session} />}
{page === 'gestion-usuarios' && <Gestion key="users" section="users" session={session} onPermissionsChanged={refreshPermissions} />}
{page === 'reservas-inmediatas' && <InstantReservations api={workspacePermissions} onDeliveries={openDeliveries} />}
{page==='demo'&&<PrintingDemo session={session}/>}{page==='reservas'&&<Reservas session={session}/>}{activeModule&&activeModule.id!=='reservas'&&<StudentModule module={activeModule}/>}
</div><footer>LABFIS · Proyecto de aprendizaje · No ingresar datos personales reales</footer></main></div>
}

function recoveryLinkPending() {
  const fragment = new URLSearchParams(window.location.hash.slice(1))
  const query = new URLSearchParams(window.location.search)
  return [fragment, query].some(params => params.get('type') === 'recovery' || params.get('error_code') === 'otp_expired')
}

export default function App() {
  const [session, setSession] = useState(null)
  const [recovery, setRecovery] = useState(() => recoveryLinkPending() ? 'pending' : null)
  const [checking, setChecking] = useState(isConfigured)
  const [sessionError, setSessionError] = useState('')
  const [signOutError, setSignOutError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const [retry, setRetry] = useState(0)
  const authVersion = useRef(0)
  const acceptSession = useCallback(next => {
    authVersion.current += 1
    setSession(next)
    setChecking(false)
    setSessionError('')
    setSignOutError('')
  }, [])
  useEffect(() => {
    if (!supabase || !isConfigured) { setChecking(false); return }
    let mounted = true
    const version = authVersion.current
    setChecking(true)
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, next) => {
      if (!mounted) return
      if (event === 'PASSWORD_RECOVERY') setRecovery(next ? 'ready' : 'pending')
      if (event === 'SIGNED_OUT') setRecovery(current => current === 'ready' ? 'pending' : current)
      acceptSession(next)
    })
    supabase.auth.getSession().then(({ data, error }) => {
      // Un resultado antiguo nunca reemplaza un login o logout más reciente.
      if (!mounted || authVersion.current !== version) return
      if (error) throw error
      acceptSession(data?.session || null)
    }).catch(() => {
      if (mounted && authVersion.current === version) {
        setSession(null)
        setSessionError('No se pudo comprobar tu sesión. Reintenta o inicia sesión nuevamente.')
        setChecking(false)
      }
    })
    return () => { mounted = false; subscription.unsubscribe() }
  }, [acceptSession, retry])
  async function signOut() {
    if (signingOut) return
    setSigningOut(true); setSignOutError('')
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' })
      if (error) throw error
      acceptSession(null)
    } catch {
      setSignOutError('No se pudo cerrar la sesión. Comprueba tu conexión y vuelve a intentarlo.')
    } finally { setSigningOut(false) }
  }
  function finishRecovery() {
    window.history.replaceState(window.history.state, '', window.location.pathname)
    setRecovery(null)
  }
  if (checking) return <main className="session-check" role="status"><strong>SIGELAB</strong><span>Comprobando sesión…</span></main>
  if (recovery) return <Auth key="password-recovery"
    initialMode="recover" recoverySession={Boolean(session && recovery === 'ready')}
    sessionError={recovery !== 'ready' ? 'El enlace de recuperación es inválido o caducó. Solicita uno nuevo.' : ''}
    onExitRecovery={finishRecovery} />
  if (!session) return <Auth onAuthenticated={acceptSession} sessionError={sessionError} onRetry={() => setRetry(value => value + 1)} />
  return <Workspace key={session.user.id} session={session} onSignOut={signOut} signingOut={signingOut} signOutError={signOutError} />
}
