// @vitest-environment jsdom
/**
 * Notificaciones push en el teléfono: qué estado ve la persona según su
 * plataforma, y que activar pida el permiso, suscriba y avise al servidor.
 */
import '@/test/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: vi.fn(async () => ({ data: { session: { access_token: 'jwt' } } })) } },
}))
const plataforma = { ios: false, instalada: false }
vi.mock('@/lib/platform', () => ({ isIOS: () => plataforma.ios, isStandalone: () => plataforma.instalada }))

const { activarPush, desactivarPush, estadoPush, olvidarSincronizacion, sincronizarPush } = await import('./push')

let suscripcion: { endpoint: string; options: { applicationServerKey: ArrayBuffer | null }; toJSON: () => object; unsubscribe: () => Promise<boolean> } | null
const llamadas: { url: string; body: unknown }[] = []

function instalar({ permiso = 'default' as NotificationPermission, otorgar = 'granted' as NotificationPermission } = {}) {
  suscripcion = null
  const pushManager = {
    getSubscription: vi.fn(async () => suscripcion),
    subscribe: vi.fn(async (o: { applicationServerKey: Uint8Array }) => {
      suscripcion = {
        endpoint: 'https://web.push.apple.com/abc',
        options: { applicationServerKey: o.applicationServerKey.buffer as ArrayBuffer },
        toJSON: () => ({ endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: 'p', auth: 'a' } }),
        unsubscribe: async () => ((suscripcion = null), true),
      }
      return suscripcion
    }),
  }
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: Promise.resolve({ pushManager }), addEventListener() {}, removeEventListener() {} },
  })
  ;(window as unknown as { PushManager: unknown }).PushManager = function PushManager() {}
  const N = { permission: permiso, requestPermission: vi.fn(async () => ((N.permission = otorgar), otorgar)) }
  ;(window as unknown as { Notification: unknown }).Notification = N
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string }) => {
    llamadas.push({ url, body: init?.body ? JSON.parse(init.body) : null })
    const json = url.endsWith('/clave') ? { publica: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U' } : { ok: true }
    return new Response(JSON.stringify(json), { status: 200 })
  }))
  return { pushManager, N }
}

beforeEach(() => {
  llamadas.length = 0
  plataforma.ios = false
  plataforma.instalada = false
  window.localStorage.clear()
  olvidarSincronizacion()
})
afterEach(() => vi.unstubAllGlobals())

describe('estado de las notificaciones', () => {
  it('iPhone en Safari (sin instalar): hay que instalar la app primero', async () => {
    instalar()
    plataforma.ios = true
    expect(await estadoPush()).toBe('instala-primero')
  })

  it('bloqueadas, apagadas o activas según el permiso y la suscripción', async () => {
    instalar({ permiso: 'denied' })
    expect(await estadoPush()).toBe('bloqueado')
    instalar({ permiso: 'default' })
    expect(await estadoPush()).toBe('apagado')
    instalar({ permiso: 'granted' })
    expect(await estadoPush()).toBe('apagado')
  })

  it('sin PushManager (un navegador viejo) no se ofrecen', async () => {
    instalar()
    delete (window as unknown as { PushManager?: unknown }).PushManager
    expect(await estadoPush()).toBe('no-soportado')
  })
})

describe('activar y apagar', () => {
  it('activar pide el permiso, suscribe con la llave del servidor y registra el teléfono', async () => {
    const { N, pushManager } = instalar()
    plataforma.ios = true
    plataforma.instalada = true
    expect(await activarPush()).toBe('activo')
    expect(N.requestPermission).toHaveBeenCalledTimes(1)
    expect(pushManager.subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }))
    const alta = llamadas.find((l) => l.url === '/api/push/suscribir')
    expect(alta?.body).toMatchObject({ endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: 'p', auth: 'a' }, dispositivo: 'iPhone' })
    expect(await estadoPush()).toBe('activo')
  })

  it('si la persona dice que no, queda bloqueado y no se suscribe', async () => {
    const { pushManager } = instalar({ otorgar: 'denied' })
    expect(await activarPush()).toBe('bloqueado')
    expect(pushManager.subscribe).not.toHaveBeenCalled()
  })

  it('apagar avisa al servidor y quita la suscripción del teléfono', async () => {
    instalar()
    await activarPush()
    expect(await desactivarPush()).toBe('apagado')
    expect(llamadas.some((l) => l.url === '/api/push/baja')).toBe(true)
    expect(suscripcion).toBeNull()
  })

  it('al abrir la app, si iOS perdió la suscripción, se vuelve a crear sin preguntar', async () => {
    const { N, pushManager } = instalar({ permiso: 'granted' })
    window.localStorage.setItem('fortnight:push-activado', '1')
    await sincronizarPush()
    expect(N.requestPermission).not.toHaveBeenCalled()
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1)
    expect(llamadas.filter((l) => l.url === '/api/push/suscribir')).toHaveLength(1)
  })
})
