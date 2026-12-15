import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { IconCheck, IconEye, IconPencil, IconPlugConnected } from '@tabler/icons-react'
import clsx from 'clsx'
import { supabase } from '@/lib/supabase'
import { esIdDeAutorizacion, guardarConsentimientoPendiente, olvidarConsentimientoPendiente } from '@/lib/pendingRedirect'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { useAuth } from '@/hooks/useAuth'
import { useToast } from '@/hooks/useToast'

/**
 * /oauth/consent — un cliente de IA (Claude, ChatGPT, Gemini…) pide conectarse
 * a Fortnight con la cuenta de esta persona.
 *
 * Supabase Auth (servidor OAuth 2.1) manda aquí con `authorization_id`. La
 * persona ve qué cliente es, a qué dominio regresa y elige el permiso. Al
 * aprobar se guarda la conexión en `mcp_conexiones` (sólo la app puede
 * escribirla) y luego Supabase emite los tokens. Sin sesión, se guarda la
 * solicitud y se va a /login; al entrar se vuelve aquí.
 */

type Permiso = 'lectura' | 'escritura'

interface Detalles {
  authorization_id: string
  redirect_uri: string
  client: { id: string; name: string; uri?: string; logo_uri?: string }
  user: { id: string; email: string }
}

function host(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

const PERMISOS: { valor: Permiso; titulo: string; detalle: string; icono: typeof IconEye }[] = [
  {
    valor: 'lectura',
    titulo: 'Sólo lectura',
    detalle: 'Puede ver tus cuentas, movimientos y reportes. No cambia nada.',
    icono: IconEye,
  },
  {
    valor: 'escritura',
    titulo: 'Leer y registrar',
    detalle: 'Además puede registrar movimientos. Lo masivo o delicado te lo propone y tú lo confirmas.',
    icono: IconPencil,
  },
]

export function ConsentimientoOAuth() {
  const [params] = useSearchParams()
  const id = params.get('authorization_id')
  const { session, loading } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const pedido = useRef(false)
  const [detalles, setDetalles] = useState<Detalles | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [permiso, setPermiso] = useState<Permiso>('lectura')
  const [enviando, setEnviando] = useState<'aprobar' | 'rechazar' | null>(null)

  // Un id con forma rara ni se manda a Supabase (se deriva de la URL, no del efecto).
  const idValido = esIdDeAutorizacion(id)

  useEffect(() => {
    if (loading || pedido.current || !esIdDeAutorizacion(id)) return
    if (!session) {
      guardarConsentimientoPendiente(id)
      navigate('/login', { replace: true })
      return
    }
    pedido.current = true
    void (async () => {
      const { data, error: err } = await supabase.auth.oauth.getAuthorizationDetails(id)
      if (err || !data) {
        setError('La solicitud de conexión venció o ya se usó. Vuelve a conectar Fortnight desde tu app de IA.')
        return
      }
      // Ya lo había aprobado antes: Supabase manda de regreso sin preguntar.
      if (!('authorization_id' in data)) {
        olvidarConsentimientoPendiente()
        window.location.assign(data.redirect_url)
        return
      }
      setDetalles(data as Detalles)
    })()
  }, [id, session, loading, navigate])

  async function aprobar() {
    if (!detalles || !session) return
    setEnviando('aprobar')
    try {
      // Primero la conexión: sin ella el servidor MCP rechaza el token.
      const { error: errConexion } = await supabase.from('mcp_conexiones').upsert(
        {
          user_id: session.user.id,
          client_id: detalles.client.id,
          client_nombre: detalles.client.name,
          redirect_host: host(detalles.redirect_uri),
          permiso,
          revocada_en: null,
        },
        { onConflict: 'user_id,client_id' },
      )
      if (errConexion) throw errConexion
      const { data, error: err } = await supabase.auth.oauth.approveAuthorization(detalles.authorization_id, {
        skipBrowserRedirect: true,
      })
      if (err || !data) throw err ?? new Error('No se pudo aprobar la conexión.')
      olvidarConsentimientoPendiente()
      window.location.assign(data.redirect_url)
    } catch (err) {
      setEnviando(null)
      toast.fallo('No se conectó', err)
    }
  }

  async function rechazar() {
    if (!detalles) return
    setEnviando('rechazar')
    try {
      const { data, error: err } = await supabase.auth.oauth.denyAuthorization(detalles.authorization_id, {
        skipBrowserRedirect: true,
      })
      if (err || !data) throw err ?? new Error('No se pudo rechazar la conexión.')
      olvidarConsentimientoPendiente()
      window.location.assign(data.redirect_url)
    } catch (err) {
      setEnviando(null)
      toast.fallo('No se pudo responder', err)
    }
  }

  const aviso = idValido
    ? error
    : 'El enlace de conexión no es válido. Vuelve a conectar Fortnight desde tu app de IA.'
  if (aviso) {
    return (
      <main className="flex min-h-svh flex-col items-center justify-center gap-3 bg-bg-secondary px-8 text-center">
        <p className="text-sm font-semibold text-text">{aviso}</p>
        <button type="button" onClick={() => navigate('/', { replace: true })} className="text-sm font-bold text-primary">
          Ir al inicio
        </button>
      </main>
    )
  }

  if (!detalles) {
    return (
      <main className="flex min-h-svh items-center justify-center bg-bg-secondary px-8">
        <p className="text-sm text-text-secondary">Revisando la solicitud de conexión…</p>
      </main>
    )
  }

  const nombre = detalles.client.name || 'Una app'
  return (
    <main className="flex min-h-svh items-center justify-center bg-bg-secondary px-4 py-8 pt-safe">
      <Card className="flex w-full max-w-[420px] flex-col gap-4 p-5">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-deep">
            <IconPlugConnected size={22} />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold leading-tight text-text">Conectar {nombre} con Fortnight</h1>
            <p className="text-[12.5px] text-text-secondary">Entrando como {detalles.user.email}</p>
          </div>
        </div>

        <p className="text-[13px] leading-relaxed text-text-secondary">
          {nombre} podrá usar tu cuenta de Fortnight y regresará a <b className="text-text">{host(detalles.redirect_uri)}</b>.
          Sólo ve lo tuyo y lo que compartes en tus grupos.
        </p>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[12px] font-bold text-text">¿Qué puede hacer?</legend>
          {PERMISOS.map((p) => {
            const activo = permiso === p.valor
            const Icono = p.icono
            return (
              <label
                key={p.valor}
                className={clsx(
                  'flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors motion-reduce:transition-none has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary',
                  activo ? 'border-primary bg-primary-soft/40' : 'border-border bg-bg-elevated',
                )}
              >
                <input
                  type="radio"
                  name="permiso"
                  value={p.valor}
                  checked={activo}
                  onChange={() => setPermiso(p.valor)}
                  className="sr-only"
                />
                <Icono size={18} className={clsx('mt-0.5 shrink-0', activo ? 'text-primary-deep' : 'text-text-tertiary')} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-bold text-text">{p.titulo}</span>
                  <span className="block text-[12px] leading-snug text-text-secondary">{p.detalle}</span>
                </span>
                {activo && <IconCheck size={16} className="mt-0.5 shrink-0 text-primary-deep" />}
              </label>
            )
          })}
        </fieldset>

        <div className="flex flex-col gap-2">
          <Button onClick={() => void aprobar()} loading={enviando === 'aprobar'} disabled={enviando != null}>
            Permitir
          </Button>
          <Button variant="secondary" onClick={() => void rechazar()} loading={enviando === 'rechazar'} disabled={enviando != null}>
            No permitir
          </Button>
        </div>
        <p className="text-center text-[11px] text-text-tertiary">Puedes quitar el acceso cuando quieras.</p>
      </Card>
    </main>
  )
}
