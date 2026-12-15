import { supabase } from '@/lib/supabase'
import { isIOS, isStandalone } from '@/lib/platform'

/**
 * Notificaciones push del teléfono (Web Push).
 *
 * · Android: funcionan en Chrome, instalada o no.
 * · iPhone/iPad: sólo con iOS 16.4+ y la app instalada en la pantalla de
 *   inicio; el permiso se pide desde un toque dentro de la app instalada.
 *
 * El servidor (`/api/push/*`) guarda la suscripción de este teléfono y manda
 * ahí cada aviso de la bandeja: pagos, gastos fijos, día de cobro y préstamos.
 */

export type EstadoPush = 'no-soportado' | 'instala-primero' | 'bloqueado' | 'apagado' | 'activo'

const MARCA = 'fortnight:push-activado'

export function soportaPush(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
}

function recordar(activado: boolean) {
  try {
    if (activado) window.localStorage.setItem(MARCA, '1')
    else window.localStorage.removeItem(MARCA)
  } catch {
    /* sin almacenamiento */
  }
}
function lohabiaActivado(): boolean {
  try {
    return window.localStorage.getItem(MARCA) === '1'
  } catch {
    return false
  }
}

/** El service worker listo, o null si no llega (en desarrollo no hay). */
async function registro(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((ok) => setTimeout(() => ok(null), 6000)),
  ])
}

export function nombreDispositivo(): string {
  const ua = navigator.userAgent
  if (/iPad/.test(ua) || (isIOS() && /Macintosh/.test(ua))) return 'iPad'
  if (isIOS()) return 'iPhone'
  if (/Android/i.test(ua)) return 'Android'
  return 'Navegador'
}

export async function estadoPush(): Promise<EstadoPush> {
  // En iOS, fuera de la app instalada ni siquiera existe PushManager.
  if (isIOS() && !isStandalone()) return 'instala-primero'
  if (!soportaPush()) return isIOS() ? 'instala-primero' : 'no-soportado'
  if (Notification.permission === 'denied') return 'bloqueado'
  if (Notification.permission !== 'granted') return 'apagado'
  const reg = await registro()
  const sub = reg ? await reg.pushManager.getSubscription() : null
  return sub ? 'activo' : 'apagado'
}

async function llamar(accion: string, body?: unknown): Promise<Record<string, unknown>> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Not authenticated')
  const r = await fetch(`/api/push/${accion}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  const json = (await r.json().catch(() => ({}))) as Record<string, unknown>
  if (!r.ok) throw Object.assign(new Error(`push ${accion}: ${r.status}`), { code: String(json.error ?? r.status), status: r.status })
  return json
}

function bytesDeBase64Url(b64: string): Uint8Array<ArrayBuffer> {
  const relleno = '='.repeat((4 - (b64.length % 4)) % 4)
  const crudo = atob((b64 + relleno).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(crudo.length))
  for (let i = 0; i < crudo.length; i++) out[i] = crudo.charCodeAt(i)
  return out
}

function mismaLlave(sub: PushSubscription, llave: Uint8Array): boolean {
  const actual = sub.options?.applicationServerKey
  if (!actual) return true
  const a = new Uint8Array(actual)
  return a.length === llave.length && a.every((v, i) => v === llave[i])
}

async function suscribir(reg: ServiceWorkerRegistration): Promise<PushSubscription> {
  const r = await fetch('/api/push/clave')
  const { publica } = (await r.json()) as { publica?: string }
  if (!publica) throw new Error('No se pudo obtener la llave de notificaciones')
  const llave = bytesDeBase64Url(publica)
  let sub = await reg.pushManager.getSubscription()
  if (sub && !mismaLlave(sub, llave)) {
    await sub.unsubscribe()
    sub = null
  }
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: llave })
    } catch {
      // El servicio de push del navegador no respondió (sin red, o un navegador
      // que lo trae apagado, como Brave). El texto de la excepción no ayuda.
      throw new Error('Tu navegador no pudo registrar este teléfono para recibir notificaciones. Revisa tu conexión e inténtalo de nuevo.')
    }
  }
  await llamar('suscribir', { ...sub.toJSON(), dispositivo: nombreDispositivo() })
  return sub
}

/**
 * Activa las notificaciones en este teléfono. Debe llamarse desde un toque: en
 * iOS el permiso sólo se puede pedir así, y por eso es lo primero que se hace.
 */
export async function activarPush(): Promise<EstadoPush> {
  if (!soportaPush()) return isIOS() ? 'instala-primero' : 'no-soportado'
  const permiso = await Notification.requestPermission()
  if (permiso === 'denied') return 'bloqueado'
  if (permiso !== 'granted') return 'apagado'
  const reg = await registro()
  if (!reg) throw new Error('La app todavía se está preparando. Ciérrala, ábrela de nuevo e inténtalo.')
  await suscribir(reg)
  recordar(true)
  return 'activo'
}

/** Las apaga en este teléfono (y deja de mandarlas el servidor). */
export async function desactivarPush(): Promise<EstadoPush> {
  recordar(false)
  const reg = await registro()
  const sub = reg ? await reg.pushManager.getSubscription() : null
  if (sub) {
    await llamar('baja', { endpoint: sub.endpoint }).catch(() => {})
    await sub.unsubscribe().catch(() => false)
  }
  return soportaPush() && Notification.permission === 'denied' ? 'bloqueado' : 'apagado'
}

export async function probarPush(): Promise<{ enviados: number; fallidos: number }> {
  const r = await llamar('prueba')
  return { enviados: Number(r.enviados) || 0, fallidos: Number(r.fallidos) || 0 }
}

let sincronizado = false
/**
 * Al abrir la app: vuelve a registrar la suscripción de este teléfono. iOS a
 * veces la cambia, y si el permiso sigue pero la suscripción desapareció, se
 * vuelve a crear sin preguntar. Una vez por sesión; nunca falla en voz alta.
 */
export async function sincronizarPush(): Promise<void> {
  if (sincronizado || !soportaPush() || Notification.permission !== 'granted') return
  sincronizado = true
  try {
    const reg = await registro()
    if (!reg) return
    const sub = await reg.pushManager.getSubscription()
    if (sub) await llamar('suscribir', { ...sub.toJSON(), dispositivo: nombreDispositivo() })
    else if (lohabiaActivado()) await suscribir(reg)
  } catch {
    sincronizado = false
  }
}

/** Al cerrar sesión: este teléfono deja de recibir los avisos de esa cuenta. */
export async function bajaAlCerrarSesion(): Promise<void> {
  if (!soportaPush()) return
  try {
    await desactivarPush()
  } catch {
    /* sin red: el servidor la borrará cuando falle */
  }
}

/** El número del ícono de la app: los avisos sin leer. */
export function ponerInsignia(n: number) {
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
  try {
    if (n > 0) void nav.setAppBadge?.(n).catch(() => {})
    else void nav.clearAppBadge?.().catch(() => {})
  } catch {
    /* sin soporte */
  }
}

/** Sólo para pruebas. */
export function olvidarSincronizacion() {
  sincronizado = false
}
