import { type ReactNode, useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { AuthProvider, useAuth } from '@/hooks/useAuth'
import { GoalsProvider } from '@/hooks/useGoals'
import { BudgetPlanProvider } from '@/hooks/useBudgetPlan'
import { useAutoSync } from '@/hooks/useAutoSync'
import { useUiStore } from '@/store/uiStore'
import { hadSession } from '@/lib/dataCache'
import { destinoPendiente } from '@/lib/pendingRedirect'
import { Layout } from '@/components/Layout'
import { Login } from '@/views/auth/Login'
import { AuthCallback } from '@/views/auth/AuthCallback'
import { ForgotPassword } from '@/views/auth/ForgotPassword'
import { ResetPassword } from '@/views/auth/ResetPassword'
import { InviteRedirect } from '@/views/auth/InviteRedirect'
import { ConsentimientoOAuth } from '@/views/auth/ConsentimientoOAuth'
import { JoinGroup } from '@/views/auth/JoinGroup'
import { Resumen } from '@/views/Resumen'
import { CuentasLayout } from '@/views/Cuentas'
import { MisCuentas } from '@/views/Cuentas/MisCuentas'
import { MisBancos } from '@/views/Cuentas/MisBancos'
import { MisPrestamos } from '@/views/Cuentas/MisPrestamos'
import { PrestamoGrupo } from '@/views/Cuentas/PrestamoGrupo'
import { MisSuscripciones } from '@/views/Cuentas/MisSuscripciones'
import { MisMsi } from '@/views/Cuentas/MisMsi'
import { PrestamosLayout, RedirigePrestamos } from '@/views/PrestamosLayout'
import { Movimientos } from '@/views/Movimientos'
import { PorIdentificar } from '@/views/Cuentas/PorIdentificar'
import { Profile } from '@/views/Profile'
import { AcercaDe } from '@/views/AcercaDe'
import { Notificaciones } from '@/views/Notificaciones'
import { PlanLayout } from '@/views/Plan'
import { Gastos } from '@/views/Plan/Gastos'
import { Presupuesto } from '@/views/Plan/Presupuesto'
import { Objetivos } from '@/views/Plan/Objetivos'
import { Proyeccion } from '@/views/Plan/Proyeccion'
import { ToastContainer } from '@/components/ui/Toast'
import { AppTour } from '@/components/AppTour'

function Splash({ label }: { label: string }) {
  return (
    <main className="flex min-h-svh items-center justify-center bg-bg-secondary">
      <p className="text-sm text-text-secondary">{label}</p>
    </main>
  )
}

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { session, loading, isRecovery } = useAuth()
  const openTour = useUiStore((s) => s.openTour)
  // Kicks off a background refresh of synced bank credentials when the
  // session is fresh and the last sync is older than 6 hours. The hook
  // is a no-op when there is no user.
  useAutoSync()

  // Auto-trigger tour on first visit (once per device).
  useEffect(() => {
    if (!session) return
    if (localStorage.getItem('fortnight_tour_seen')) return
    const t = window.setTimeout(openTour, 1000)
    return () => window.clearTimeout(t)
  }, [session, openTour])

  if (loading) return <Splash label="Cargando…" />
  // Una sesión de recuperación es una sesión real, así que sin esto quien
  // tuviera el enlace del correo podría recorrer la app entera sin saber la
  // contraseña. Sólo sirve para una cosa: elegir una nueva.
  if (isRecovery) return <Navigate to="/auth/reset" replace />
  // Offline, getSession() can resolve null because refreshing the token needs
  // the network. Bouncing a returning user to the login screen would make the
  // whole offline-read feature pointless, and every query is still RLS-scoped.
  if (!session && !navigator.onLine && hadSession()) return <>{children}</>
  return session ? <>{children}</> : <Navigate to="/login" replace />
}

function PublicOnlyRoute({ children }: { children: ReactNode }) {
  const { session, loading, isRecovery } = useAuth()
  if (loading) return <Splash label="Cargando…" />
  // Una sesión de recuperación sólo sirve para elegir contraseña nueva.
  if (session && isRecovery) return <Navigate to="/auth/reset" replace />
  // Entrar con contraseña pasa por aquí, no por AuthCallback: sin esto, una
  // invitación abierta antes de iniciar sesión se perdía.
  return session ? <Navigate to={destinoPendiente() ?? '/'} replace /> : <>{children}</>
}

export default function App() {
  return (
    <ErrorBoundary scope="app">
      <AuthProvider>
        {/* Metas y plan de presupuesto viven aquí arriba porque ambos siembran
            filas la primera vez. Llamados sueltos, cada consumidor traía su
            propio efecto de siembra y podían insertar en paralelo. */}
        <GoalsProvider>
        <BudgetPlanProvider>
        <BrowserRouter>
        <Routes>
          <Route
            path="/login"
            element={
              <PublicOnlyRoute>
                <Login />
              </PublicOnlyRoute>
            }
          />
          <Route path="/auth/callback" element={<AuthCallback />} />
          {/* Deben declararse: el comodín de abajo se traga cualquier ruta no
              registrada y la manda a "/". Sin PublicOnlyRoute porque el enlace
              de recuperación llega YA con sesión abierta. */}
          <Route path="/auth/forgot" element={<ForgotPassword />} />
          <Route path="/auth/reset" element={<ResetPassword />} />
          <Route path="/invite/:token" element={<InviteRedirect />} />
          {/* Un cliente de IA pide conectarse (OAuth 2.1 de Supabase, MCP).
              Fuera de ProtectedRoute: sin sesión guarda la solicitud y va a /login. */}
          <Route path="/oauth/consent" element={<ConsentimientoOAuth />} />
          <Route path="/join/:code" element={<JoinGroup />} />

          <Route
            element={
              <ProtectedRoute>
                <Layout />
              </ProtectedRoute>
            }
          >
            <Route path="/" element={<Resumen />} />
            <Route path="/cuentas" element={<CuentasLayout />}>
              <Route index element={<Navigate to="mis" replace />} />
              <Route path="mis" element={<MisCuentas />} />
              <Route path="msi" element={<MisMsi />} />
              <Route path="movimientos" element={<Movimientos />} />
              <Route path="identificar" element={<PorIdentificar />} />
              <Route path="bancos" element={<MisBancos />} />
              <Route path="suscripciones" element={<MisSuscripciones />} />
              <Route path="prestamos" element={<RedirigePrestamos />} />
              <Route path="prestamos/:groupId" element={<RedirigePrestamos />} />
            </Route>
            <Route path="/prestamos" element={<PrestamosLayout />}>
              <Route index element={<MisPrestamos />} />
              <Route path=":groupId" element={<PrestamoGrupo />} />
            </Route>
            <Route
              path="/movimientos"
              element={<Navigate to="/cuentas/movimientos" replace />}
            />
            <Route path="/plan" element={<PlanLayout />}>
              <Route index element={<Navigate to="gastos" replace />} />
              <Route path="gastos" element={<Gastos />} />
              <Route path="presupuesto" element={<Presupuesto />} />
              <Route path="objetivos" element={<Objetivos />} />
              <Route path="proyeccion" element={<Proyeccion />} />
            </Route>
            {/* Legacy URLs */}
            <Route path="/proyeccion" element={<Navigate to="/plan/proyeccion" replace />} />
            <Route path="/perfil" element={<Profile />} />
            <Route path="/notificaciones" element={<Notificaciones />} />
            <Route path="/acerca-de" element={<AcercaDe />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <AppTour />
        </BrowserRouter>
        <ToastContainer />
        </BudgetPlanProvider>
        </GoalsProvider>
      </AuthProvider>
    </ErrorBoundary>
  )
}
