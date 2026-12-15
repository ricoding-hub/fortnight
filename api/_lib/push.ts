import webpush from 'web-push'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Notificaciones push (Web Push, VAPID): iPhone con la app instalada (iOS 16.4+)
 * y Android.
 *
 * Todo aviso de `notifications` se manda también como push. El trigger de la
 * migración 042 llama a /api/push/enviar al momento y el cron diario barre lo
 * que se haya quedado. Un aviso se reclama una sola vez (`push_enviada_at`), así
 * que llamar de más no manda nada dos veces.
 *
 * Las llaves VAPID las genera el servidor la primera vez y viven en
 * `push_llaves`, que sólo lee el service role: nadie las copia a mano.
 */

/** Quién manda los push (los servicios de Apple y Google lo piden). */
const SUJETO = 'https://fortnight-ricoding.vercel.app'

export interface Aviso {
  id: string
  user_id: string
  type: string
  title: string
  body: string
  link: string | null
  dedup_key: string
}

export interface ContenidoPush {
  title: string
  body: string
  url: string
  tag: string
  badge?: number
}

export interface ResultadoEnvio {
  enviados: number
  fallidos: number
  borrados: number
}

/** El interruptor de `user_config` que manda en cada tipo de aviso. null = sin push. */
export const INTERRUPTOR: Record<string, string | null> = {
  payment_due: 'notif_tarjeta_pago',
  card_cut: 'notif_tarjeta_corte',
  bill_due: 'notif_gastos_fijos',
  subscription_due: 'notif_suscripciones',
  split: 'notif_prestamos',
  payday: 'notif_payday',
  goal: null,
  mission: null,
}

/** Sólo servicios de push reales: el servidor manda peticiones a ese endpoint. */
const SERVICIO_PUSH =
  /^https:\/\/(fcm\.googleapis\.com|android\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)\//i

export function esEndpointValido(endpoint: unknown): endpoint is string {
  return typeof endpoint === 'string' && endpoint.length < 1000 && SERVICIO_PUSH.test(endpoint)
}

export function crearAdmin(): SupabaseClient {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? ''
  const llave = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  if (!url || !llave) throw new Error('server_misconfigured')
  return createClient(url, llave, { auth: { persistSession: false, autoRefreshToken: false } })
}

/** El par VAPID; lo crea la primera vez (si dos llegan a la vez, gana uno y ambos leen ese). */
export async function llaves(admin: SupabaseClient): Promise<{ publica: string; privada: string }> {
  const leer = async () => {
    const { data } = await admin.from('push_llaves').select('publica, privada').eq('id', 1).maybeSingle()
    return data as { publica: string; privada: string } | null
  }
  const hay = await leer()
  if (hay) return hay
  const k = webpush.generateVAPIDKeys()
  await admin
    .from('push_llaves')
    .upsert({ id: 1, publica: k.publicKey, privada: k.privateKey }, { onConflict: 'id', ignoreDuplicates: true })
  const final = await leer()
  if (!final) throw new Error('No se pudieron guardar las llaves de push')
  return final
}

/** Manda un push a todos los teléfonos del usuario y limpia los que ya no existen. */
export async function mandarAUsuario(
  admin: SupabaseClient,
  userId: string,
  contenido: ContenidoPush,
  opciones: { urgente?: boolean } = {},
): Promise<ResultadoEnvio> {
  const r: ResultadoEnvio = { enviados: 0, fallidos: 0, borrados: 0 }
  const { data: subs } = await admin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth, fallos')
    .eq('user_id', userId)
  if (!subs?.length) return r
  const k = await llaves(admin)
  const cuerpo = JSON.stringify(contenido)
  for (const s of subs as { id: string; endpoint: string; p256dh: string; auth: string; fallos: number }[]) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, cuerpo, {
        TTL: 60 * 60 * 24,
        urgency: opciones.urgente ? 'high' : 'normal',
        vapidDetails: { subject: SUJETO, publicKey: k.publica, privateKey: k.privada },
      })
      r.enviados++
      await admin.from('push_subscriptions').update({ last_success_at: new Date().toISOString(), fallos: 0 }).eq('id', s.id)
    } catch (e) {
      const estado = (e as { statusCode?: number }).statusCode
      // 404/410: el teléfono quitó el permiso o desinstaló la app.
      if (estado === 404 || estado === 410 || (s.fallos ?? 0) + 1 >= 5) {
        await admin.from('push_subscriptions').delete().eq('id', s.id)
        r.borrados++
      } else {
        await admin.from('push_subscriptions').update({ fallos: (s.fallos ?? 0) + 1 }).eq('id', s.id)
      }
      r.fallidos++
    }
  }
  return r
}

export type EstadoAviso = 'enviado' | 'ya-enviado' | 'sin-push' | 'apagado' | 'sin-telefonos'

/** Reclama el aviso (una sola vez), revisa su interruptor y lo manda. */
export async function mandarAviso(admin: SupabaseClient, id: string): Promise<EstadoAviso> {
  const { data } = await admin
    .from('notifications')
    .update({ push_enviada_at: new Date().toISOString() })
    .eq('id', id)
    .is('push_enviada_at', null)
    .select('id, user_id, type, title, body, link, dedup_key')
    .maybeSingle()
  const aviso = data as Aviso | null
  if (!aviso) return 'ya-enviado'
  const interruptor = INTERRUPTOR[aviso.type]
  if (!interruptor) return 'sin-push'
  const { data: cfg } = await admin.from('user_config').select(interruptor).eq('user_id', aviso.user_id).maybeSingle()
  if (cfg && (cfg as unknown as Record<string, unknown>)[interruptor] === false) return 'apagado'
  const { count } = await admin
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', aviso.user_id)
    .eq('read', false)
  const r = await mandarAUsuario(
    admin,
    aviso.user_id,
    { title: aviso.title, body: aviso.body, url: aviso.link || '/', tag: aviso.dedup_key, badge: count ?? undefined },
    { urgente: aviso.type === 'payment_due' && /^hoy/i.test(aviso.title) },
  )
  return r.enviados + r.fallidos === 0 ? 'sin-telefonos' : 'enviado'
}

/** Respaldo del cron: los avisos de las últimas 24 h que no salieron. */
export async function barrerPendientes(admin: SupabaseClient): Promise<number> {
  const desde = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { data, error } = await admin
    .from('notifications')
    .select('id')
    .is('push_enviada_at', null)
    .gte('created_at', desde)
    .order('created_at', { ascending: true })
    .limit(200)
  // Sin la migración 042 la columna no existe: no hay nada que barrer.
  if (error || !data) return 0
  let n = 0
  for (const a of data as { id: string }[]) {
    if ((await mandarAviso(admin, a.id)) === 'enviado') n++
  }
  return n
}
