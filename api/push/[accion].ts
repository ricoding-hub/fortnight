/**
 * /api/push/:accion — notificaciones push.
 *
 *   GET  clave      → llave pública VAPID (la genera la primera vez).
 *   POST suscribir  → registra este teléfono para el usuario (Bearer JWT).
 *   POST baja       → quita este teléfono (Bearer JWT).
 *   POST prueba     → manda un push de prueba a los teléfonos del usuario.
 *   POST enviar     → { id } de un aviso: lo llama el trigger de la 042. No
 *                     necesita secreto: sólo manda avisos reales que aún no se
 *                     mandaron.
 *
 * Una sola función (Vercel Hobby permite pocas).
 */

import { isResponse, json, requireUser } from '../_lib/auth.js'
import { crearAdmin, esEndpointValido, llaves, mandarAUsuario, mandarAviso } from '../_lib/push.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function accionDe(req: Request): string {
  return new URL(req.url).pathname.split('/').filter(Boolean).pop() ?? ''
}

export async function GET(req: Request): Promise<Response> {
  if (accionDe(req) !== 'clave') return json({ error: 'not_found' }, 404)
  try {
    const k = await llaves(crearAdmin())
    return json({ publica: k.publica })
  } catch {
    return json({ error: 'server_misconfigured' }, 500)
  }
}

export async function POST(req: Request): Promise<Response> {
  const accion = accionDe(req)
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>

    if (accion === 'enviar') {
      const id = typeof body.id === 'string' ? body.id : ''
      if (!UUID.test(id)) return json({ error: 'invalid_request' }, 400)
      return json({ ok: true, estado: await mandarAviso(crearAdmin(), id) })
    }

    const { user, admin } = await requireUser(req)

    if (accion === 'suscribir') {
      const keys = (body.keys ?? {}) as Record<string, unknown>
      if (!esEndpointValido(body.endpoint) || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') {
        return json({ error: 'invalid_request' }, 400)
      }
      const dispositivo = typeof body.dispositivo === 'string' ? body.dispositivo.slice(0, 40) : null
      // Por endpoint: si el teléfono era de otra cuenta, pasa a la que inició sesión.
      const { error } = await admin.from('push_subscriptions').upsert(
        {
          user_id: user.id,
          endpoint: body.endpoint,
          p256dh: keys.p256dh,
          auth: keys.auth,
          dispositivo,
          last_seen_at: new Date().toISOString(),
          fallos: 0,
        },
        { onConflict: 'endpoint' },
      )
      if (error) return json({ error: 'db_error', code: error.code }, 500)
      return json({ ok: true })
    }

    if (accion === 'baja') {
      if (typeof body.endpoint !== 'string') return json({ error: 'invalid_request' }, 400)
      await admin.from('push_subscriptions').delete().eq('endpoint', body.endpoint).eq('user_id', user.id)
      return json({ ok: true })
    }

    if (accion === 'prueba') {
      const r = await mandarAUsuario(admin, user.id, {
        title: 'Fortnight',
        body: 'Así se ven tus avisos: fechas de pago, préstamos y tu día de cobro.',
        url: '/perfil',
        tag: 'prueba',
      })
      return json({ ok: true, ...r })
    }

    return json({ error: 'not_found' }, 404)
  } catch (e) {
    if (isResponse(e)) return e
    return json({ error: 'server_error' }, 500)
  }
}
