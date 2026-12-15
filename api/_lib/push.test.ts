import { beforeEach, describe, expect, it, vi } from 'vitest'

const enviados: { endpoint: string; cuerpo: unknown; opciones: Record<string, unknown> }[] = []
const fallaCon = new Map<string, number>()
vi.mock('web-push', () => ({
  default: {
    generateVAPIDKeys: vi.fn(() => ({ publicKey: 'PUB', privateKey: 'PRIV' })),
    sendNotification: vi.fn(async (s: { endpoint: string }, cuerpo: string, opciones: Record<string, unknown>) => {
      const estado = fallaCon.get(s.endpoint)
      if (estado) throw Object.assign(new Error('push'), { statusCode: estado })
      enviados.push({ endpoint: s.endpoint, cuerpo: JSON.parse(cuerpo), opciones })
      return { statusCode: 201 }
    }),
  },
}))

const { esEndpointValido, llaves, mandarAviso, mandarAUsuario, barrerPendientes } = await import('./push')

/** Una base en memoria con lo justo del constructor de consultas de supabase-js. */
type Fila = Record<string, unknown>
function base(tablas: Record<string, Fila[]>) {
  const from = (t: string) => {
    tablas[t] ??= []
    const filtros: ((f: Fila) => boolean)[] = []
    let op: 'select' | 'update' | 'delete' = 'select'
    let cambios: Fila = {}
    let head = false
    const filas = () => tablas[t].filter((f) => filtros.every((p) => p(f)))
    const ejecutar = () => {
      const hit = filas()
      if (op === 'update') hit.forEach((f) => Object.assign(f, cambios))
      if (op === 'delete') tablas[t] = tablas[t].filter((f) => !hit.includes(f))
      return { data: head ? null : hit.map((f) => ({ ...f })), error: null, count: hit.length }
    }
    const q: Record<string, unknown> = {
      select: (_c?: string, o?: { head?: boolean }) => ((head = !!o?.head), q),
      eq: (c: string, v: unknown) => (filtros.push((f) => f[c] === v), q),
      is: (c: string, v: unknown) => (filtros.push((f) => (f[c] ?? null) === v), q),
      gte: (c: string, v: string) => (filtros.push((f) => String(f[c]) >= v), q),
      order: () => q,
      limit: () => q,
      update: (o: Fila) => ((op = 'update'), (cambios = o), q),
      delete: () => ((op = 'delete'), q),
      upsert: async (o: Fila, opts: { onConflict: string; ignoreDuplicates?: boolean }) => {
        const k = opts.onConflict
        const ya = tablas[t].find((f) => f[k] === o[k])
        if (ya && !opts.ignoreDuplicates) Object.assign(ya, o)
        if (!ya) tablas[t].push({ ...o })
        return { error: null }
      },
      maybeSingle: async () => {
        const r = ejecutar()
        return { data: r.data?.[0] ?? null, error: null }
      },
      single: async () => {
        const r = ejecutar()
        return { data: r.data?.[0] ?? null, error: null }
      },
      then: (ok: (v: unknown) => void) => Promise.resolve(ejecutar()).then(ok),
    }
    return q
  }
  return { from, tablas } as unknown as { from: typeof from; tablas: Record<string, Fila[]> }
}

const aviso = (o: Fila = {}): Fila => ({
  id: 'n1', user_id: 'u1', type: 'payment_due', title: 'Hoy vence: Nu', body: 'Hoy vence el pago', link: '/cuentas',
  dedup_key: 'payment_due:nu:2026-12-18:0', read: false, push_enviada_at: null, created_at: new Date().toISOString(), ...o,
})
const sub = (endpoint: string, o: Fila = {}): Fila => ({ id: endpoint, user_id: 'u1', endpoint, p256dh: 'p', auth: 'a', fallos: 0, ...o })

beforeEach(() => {
  enviados.length = 0
  fallaCon.clear()
})

describe('push', () => {
  it('las llaves VAPID se generan una vez y se guardan', async () => {
    const db = base({})
    expect(await llaves(db as never)).toMatchObject({ publica: 'PUB', privada: 'PRIV' })
    expect(db.tablas.push_llaves).toHaveLength(1)
    await llaves(db as never)
    expect(db.tablas.push_llaves).toHaveLength(1)
  })

  it('un aviso sale una sola vez, con su url, su etiqueta y los no leídos', async () => {
    const db = base({ notifications: [aviso()], push_subscriptions: [sub('https://web.push.apple.com/a')], user_config: [{ user_id: 'u1', notif_due_card: true }] })
    expect(await mandarAviso(db as never, 'n1')).toBe('enviado')
    expect(await mandarAviso(db as never, 'n1')).toBe('ya-enviado')
    expect(enviados).toHaveLength(1)
    expect(enviados[0].cuerpo).toMatchObject({ title: 'Hoy vence: Nu', url: '/cuentas', tag: 'payment_due:nu:2026-12-18:0', badge: 1 })
    // «Hoy vence» va con urgencia alta.
    expect(enviados[0].opciones).toMatchObject({ urgency: 'high', TTL: 86400 })
  })

  it('respeta el interruptor de cada categoría', async () => {
    const db = base({
      notifications: [aviso({ id: 'p', type: 'split', dedup_key: 'split:1' }), aviso({ id: 'g', type: 'goal', dedup_key: 'goal:1' })],
      push_subscriptions: [sub('https://fcm.googleapis.com/fcm/send/x')],
      user_config: [{ user_id: 'u1', notif_prestamos: false }],
    })
    expect(await mandarAviso(db as never, 'p')).toBe('apagado')
    expect(await mandarAviso(db as never, 'g')).toBe('sin-push')
    expect(enviados).toHaveLength(0)
  })

  it('el corte, los gastos fijos y las suscripciones tienen cada uno su interruptor', async () => {
    const db = base({
      notifications: [
        aviso({ id: 'c', type: 'card_cut', title: 'Hoy corta Nu', dedup_key: 'card_cut:1' }),
        aviso({ id: 's', type: 'subscription_due', title: 'Mañana vence Netflix', dedup_key: 'sub:1' }),
        aviso({ id: 'f', type: 'bill_due', title: 'Mañana vence Renta', dedup_key: 'bill:1' }),
      ],
      push_subscriptions: [sub('https://web.push.apple.com/a')],
      user_config: [{ user_id: 'u1', notif_tarjeta_corte: false, notif_suscripciones: false, notif_gastos_fijos: true }],
    })
    expect(await mandarAviso(db as never, 'c')).toBe('apagado')
    expect(await mandarAviso(db as never, 's')).toBe('apagado')
    expect(await mandarAviso(db as never, 'f')).toBe('enviado')
    expect(enviados.map((e) => (e.cuerpo as { title: string }).title)).toEqual(['Mañana vence Renta'])
  })

  it('un teléfono que ya no existe (410) se borra; otro error suma fallos', async () => {
    const db = base({ push_subscriptions: [sub('https://web.push.apple.com/viejo'), sub('https://fcm.googleapis.com/fcm/send/b', { fallos: 2 })] })
    fallaCon.set('https://web.push.apple.com/viejo', 410)
    fallaCon.set('https://fcm.googleapis.com/fcm/send/b', 500)
    const r = await mandarAUsuario(db as never, 'u1', { title: 't', body: 'b', url: '/', tag: 'x' })
    expect(r).toEqual({ enviados: 0, fallidos: 2, borrados: 1 })
    expect(db.tablas.push_subscriptions.map((s) => [s.endpoint, s.fallos])).toEqual([['https://fcm.googleapis.com/fcm/send/b', 3]])
  })

  it('el barrido manda lo que quedó pendiente', async () => {
    const db = base({
      notifications: [aviso({ id: 'a', dedup_key: 'a' }), aviso({ id: 'b', dedup_key: 'b', push_enviada_at: '2026-12-18T15:00:00Z' })],
      push_subscriptions: [sub('https://web.push.apple.com/a')],
      user_config: [{ user_id: 'u1', notif_due_card: true }],
    })
    expect(await barrerPendientes(db as never)).toBe(1)
    expect(enviados.map((e) => (e.cuerpo as { tag: string }).tag)).toEqual(['a'])
  })

  it('sólo acepta servicios de push reales', () => {
    expect(esEndpointValido('https://web.push.apple.com/QGx')).toBe(true)
    expect(esEndpointValido('https://fcm.googleapis.com/fcm/send/abc')).toBe(true)
    expect(esEndpointValido('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true)
    expect(esEndpointValido('http://fcm.googleapis.com/fcm/send/abc')).toBe(false)
    expect(esEndpointValido('https://evil.example/push.apple.com/')).toBe(false)
    expect(esEndpointValido('https://169.254.169.254/latest')).toBe(false)
  })
})
