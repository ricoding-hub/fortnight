import { createClient } from '@supabase/supabase-js'
import { esAbonoLigero, faltaDelEstado, pagosDesdeLigero, sumarDias, type MovFila, type PlanFila } from '../_lib/estadoTarjeta.js'
import { barrerPendientes } from '../_lib/push.js'
import { cortaHoy, esDiaDeCobro, preferenciasDe, tipoDeRecurrente, vencenManana, type RecurrenteFila } from '../_lib/recordatorios.js'
import { pagoSegunBanco, pideElBanco, type EstadoImportado } from '../../src/dominio/estadoBanco.js'

const CRON_SECRET = process.env.CRON_SECRET ?? ''
const SUPABASE_URL = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? ''
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
const RESEND_API_KEY = process.env.RESEND_API_KEY ?? ''
const FROM_EMAIL = process.env.FROM_EMAIL ?? 'Fortnight <notificaciones@fortnight.app>'

export async function GET(req: Request): Promise<Response> {
  // Vercel injects Authorization: Bearer <CRON_SECRET> for cron routes.
  const auth = req.headers.get('authorization')
  if (!CRON_SECRET || auth !== `Bearer ${CRON_SECRET}`) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // El correo es opcional: sin RESEND_API_KEY los avisos y los push salen igual.

  const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  })

  // La notificación en la app no depende del correo: antes sólo se creaba si
  // también estaba activado el correo.
  // Un interruptor por tipo de aviso (migración 043). Sin ella, «Pago
  // próximo» decide por todos (ver preferenciasDe).
  const base = 'user_id, notif_due_card, notif_email, notif_payday, pay_reference, pay_freq, pay_amount'
  let configsRes = await sb
    .from('user_config')
    .select(`${base}, notif_tarjeta_pago, notif_tarjeta_corte, notif_gastos_fijos, notif_suscripciones`)
  if (configsRes.error && ['42703', 'PGRST204'].includes(String(configsRes.error.code))) {
    configsRes = (await sb.from('user_config').select(base)) as unknown as typeof configsRes
  }
  const configs = (configsRes.data ?? []) as Record<string, unknown>[]

  // El día de hoy en México, no en el reloj del servidor (UTC).
  const hoy = hoyEnMexico()
  let processed = 0
  let skipped = 0

  // Un aviso por clave: si ya existe (el cron corrió dos veces), no se repite.
  // Cada aviso nuevo sale también como push (trigger de la migración 042).
  const avisar = (fila: Record<string, unknown>) =>
    sb.from('notifications').upsert({ read: false, email_sent: false, ...fila }, { onConflict: 'user_id,dedup_key', ignoreDuplicates: true })

  for (const cfg of configs) {
    const pref = preferenciasDe(cfg)
    // Día de cobro: «Hoy te pagan». Inicio ya muestra el aviso para registrarlo.
    if (pref.cobro && esDiaDeCobro(cfg.pay_reference as string | null, cfg.pay_freq, hoy)) {
      const monto = Number(cfg.pay_amount) || 0
      await avisar({
        user_id: cfg.user_id,
        type: 'payday',
        title: 'Hoy te pagan',
        body: monto > 0 ? `Registra tu ingreso de ${formatoMXN(monto)} y aparta lo de tu plan.` : 'Registra tu ingreso y aparta lo de tu plan.',
        dedup_key: `payday:${hoy}`,
        link: '/',
      })
      processed++
    }

    // Gastos fijos (renta, luz…) y suscripciones (Netflix…) que vencen mañana,
    // cada uno con su interruptor.
    if (pref.gastosFijos || pref.suscripciones) {
      const { data: recurrentes } = await sb
        .from('subscriptions')
        .select('id, name, amount, kind, frequency, charge_day, active, created_at')
        .eq('user_id', cfg.user_id)
        .eq('active', true)
      for (const r of vencenManana((recurrentes ?? []) as RecurrenteFila[], hoy)) {
        const tipo = tipoDeRecurrente(r.kind)
        if (tipo === 'bill_due' ? !pref.gastosFijos : !pref.suscripciones) continue
        const aprox = r.frequency !== 'mensual' ? ' (fecha aproximada)' : ''
        await avisar({
          user_id: cfg.user_id,
          type: tipo,
          title: `Mañana vence ${r.name}`,
          body: `${formatoMXN(Number(r.amount) || 0)} · ${tipo === 'bill_due' ? 'gasto fijo' : 'suscripción'}${aprox}`,
          dedup_key: `bill:${r.id}:${hoy}`,
          link: '/cuentas/recurrentes',
        })
        processed++
      }
    }

    if (!pref.tarjetaPago && !pref.tarjetaCorte) continue

    // `track_statement` (migración 039): sin la columna, todas van en modo ligero.
    const columnas = 'id, name, balance, cut_day, payment_due_day, payment_grace_days'
    let cuentasRes = await sb
      .from('accounts')
      .select(`${columnas}, track_statement`)
      .eq('user_id', cfg.user_id)
      .eq('type', 'credit')
    if (cuentasRes.error && ['42703', 'PGRST204'].includes(String(cuentasRes.error.code))) {
      cuentasRes = (await sb
        .from('accounts')
        .select(columnas)
        .eq('user_id', cfg.user_id)
        .eq('type', 'credit')) as unknown as typeof cuentasRes
    }
    const accounts = (cuentasRes.data ?? []) as (AccountRow & {
      id: string
      name: string
      balance: number | string
      track_statement?: boolean
    })[]

    // Los estados del banco importados (o corregidos a mano): su fecha límite y
    // su cifra ganan sobre lo calculado. Sin la migración 038, ninguno.
    const estadosRes = accounts.length
      ? await sb
          .from('card_statements')
          .select('*')
          .in('account_id', accounts.map((a) => a.id))
          .gte('cut_date', sumarDias(hoy, -130))
      : { data: [], error: null }
    const estadosBanco = (estadosRes.error ? [] : (estadosRes.data ?? [])) as EstadoImportado[]

    for (const account of accounts ?? []) {
      // Día de corte: lo que compres desde mañana va al siguiente estado de cuenta.
      if (pref.tarjetaCorte && cortaHoy(account.cut_day, hoy)) {
        await avisar({
          user_id: cfg.user_id,
          type: 'card_cut',
          title: `Hoy corta ${String(account.name)}`,
          body: 'Lo que compres desde mañana entra en tu siguiente estado de cuenta.',
          account_id: account.id,
          dedup_key: `card_cut:${String(account.id)}:${hoy}`,
          link: '/cuentas',
        })
        processed++
      }
      if (!pref.tarjetaPago) continue

      const calculado = proximoPago(account, hoy)
      const pago = pagoSegunBanco(estadosBanco, account.id, hoy, calculado) ?? calculado
      if (!pago) continue
      const days = diasEntre(hoy, pago.vence)
      if (days > 1) continue
      // Sin deuda no hay nada que avisar.
      if (!(Number(account.balance) > 0.005)) {
        skipped++
        continue
      }

      // ¿Ya está pagado el estado de cuenta? Se calcula como en la app: saldo al
      // corte menos los MSI que aún no se cobran (antes se comparaba contra el
      // saldo completo, y quien pagaba justo lo que tocaba seguía recibiendo
      // «Hoy vence»). Con la cifra del banco (migración 038), ésa manda. Si
      // algo no se puede leer, se avisa igual: callar por error es peor.
      let falta: number | null = null
      const banco = pideElBanco(estadosBanco, account.id, pago.corte)
      // El banco no pide nada (saldo a favor): no hay de qué avisar.
      if (banco != null && banco <= 0.005) {
        skipped++
        continue
      }
      if (!account.track_statement) {
        // Modo ligero: sólo la fecha. Si ya registró un pago para este estado,
        // no se le molesta (sin estado de cuenta no se sabe si alcanzó). Un
        // reembolso de una compra no es un pago.
        const desde = pagosDesdeLigero(account, pago)
        const consulta = (columnas: string) =>
          sb
            .from('transactions')
            .select(columnas)
            .eq('account_id', account.id)
            .gt('date', desde)
            .lt('amount', 0)
            .neq('type', 'installment')
            .limit(200)
        let abonosRes = await consulta('amount, type, category_id, external_id, categories(kind)')
        // Sin la relación embebida (caché de esquema), se cuenta todo como pago.
        if (abonosRes.error) abonosRes = await consulta('amount, type, category_id, external_id')
        const abonos = (abonosRes.data ?? []) as unknown as {
          amount: number | string
          type: string | null
          category_id: string | null
          external_id?: string | null
          categories?: { kind: string | null } | null
        }[]
        const pagado = abonos.some((m) =>
          esAbonoLigero({ ...m, kind: m.categories === undefined ? undefined : (m.categories?.kind ?? null) }),
        )
        if (!abonosRes.error && pagado) {
          skipped++
          continue
        }
        // Sin pagos registrados falta todo lo que pide el banco, si se sabe.
        falta = banco
      } else if (pago.corte && account.cut_day != null) {
        const corte = pago.corte
        const [movsCompletos, planesRes] = await Promise.all([
          sb.from('transactions').select('amount, date, type, installment_id, external_id').eq('account_id', account.id).gt('date', corte),
          sb.from('installments').select('*').eq('account_id', account.id),
        ])
        // Sin la migración 031 no existe `installment_id`: se piden sólo los
        // montos (los ajustes de «Liquidar» cuentan completos, como antes).
        const movsRes =
          movsCompletos.error && ['42703', 'PGRST204'].includes(String(movsCompletos.error.code))
            ? await sb.from('transactions').select('amount, date').eq('account_id', account.id).gt('date', corte)
            : movsCompletos
        if (!movsRes.error && (!planesRes.error || banco != null)) {
          const planes = (planesRes.error ? [] : (planesRes.data ?? [])) as PlanFila[]
          const cargos = new Map<string, string>()
          if (planes.length > 0) {
            const { data: cargosData } = await sb
              .from('transactions')
              .select('installment_id, date')
              .in('installment_id', planes.map((p) => p.id))
              .eq('type', 'installment')
            for (const c of cargosData ?? []) cargos.set(String(c.installment_id), String(c.date).slice(0, 10))
          }
          const r = faltaDelEstado({
            saldo: Number(account.balance) || 0,
            movs: (movsRes.data ?? []) as MovFila[],
            planes,
            cargos,
            cutDay: Number(account.cut_day),
            corte,
            banco,
          })
          if (r.falta <= 0.005) {
            skipped++
            continue
          }
          // El monto sólo se dice si viene del banco: el calculado es aproximado.
          if (banco != null) falta = r.falta
        }
      }

      // Una vez por fecha de pago (antes era una por mes calendario, y el aviso
      // de «hoy» chocaba con el de «mañana»).
      const dedupKey = `payment_due:${String(account.id)}:${pago.vence}:${days}`

      const { data: existing } = await sb
        .from('notifications')
        .select('id')
        .eq('user_id', cfg.user_id)
        .eq('dedup_key', dedupKey)
        .maybeSingle()

      if (existing) {
        skipped++
        continue
      }

      const name = String(account.name)
      const title = days <= 0 ? `Hoy vence: ${name}` : `Mañana vence: ${name}`
      const cuanto =
        falta != null
          ? ` Te faltan ${formatoMXN(falta)} según tu estado de cuenta.`
          : account.track_statement
            ? ' Abre Fortnight para ver cuánto te falta.'
            : ' Si ya pagaste, regístralo en Fortnight y no te volvemos a avisar.'
      const body = (days <= 0 ? `Hoy vence el pago de tu tarjeta ${name}.` : `Mañana vence el pago de tu tarjeta ${name}.`) + cuanto

      await sb.from('notifications').insert({
        user_id: cfg.user_id,
        type: 'payment_due',
        title,
        body,
        account_id: account.id,
        dedup_key: dedupKey,
        link: '/cuentas',
        email_sent: false,
        read: false,
      })
      processed++

      if (!pref.correo || !RESEND_API_KEY) continue
      const { data: authData } = await sb.auth.admin.getUserById(String(cfg.user_id))
      const email = authData?.user?.email
      if (!email) continue

      const emailOk = await sendEmail(email, name, falta, days, !!account.track_statement)
      if (emailOk) {
        await sb
          .from('notifications')
          .update({ email_sent: true })
          .eq('user_id', cfg.user_id)
          .eq('dedup_key', dedupKey)
      }
    }
  }

  // Respaldo: los push que el trigger no alcanzó a mandar.
  const pushes = await barrerPendientes(sb).catch(() => 0)

  return Response.json({ ok: true, processed, skipped, pushes })
}

function hoyEnMexico(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date())
}

function formatoMXN(n: number): string {
  return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(n)
}

function aFecha(k: string): Date {
  const [y, m, d] = k.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function aClave(d: Date): string {
  return d.toISOString().slice(0, 10) // fechas construidas en UTC a propósito
}

function diasEntre(desde: string, hasta: string): number {
  return Math.round((aFecha(hasta).getTime() - aFecha(desde).getTime()) / 86_400_000)
}

function dia(y: number, m: number, d: number): Date {
  const ultimo = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m, Math.min(d, ultimo)))
}

/**
 * La próxima fecha de pago (hoy o después) y el corte de ese estado de cuenta.
 * Copia de src/lib/cardCycle.ts (esta función no puede importar de src/).
 */
function proximoPago(a: AccountRow, hoy: string): { vence: string; corte: string | null } | null {
  const h = aFecha(hoy)
  const cut = a.cut_day != null ? Number(a.cut_day) : null
  const grace = a.payment_grace_days != null ? Number(a.payment_grace_days) : null
  const due = a.payment_due_day != null ? Number(a.payment_due_day) : null
  if (cut != null && grace != null) {
    const atras = Math.ceil(grace / 28) + 1
    for (let i = -atras; i <= 13; i++) {
      const c = dia(h.getUTCFullYear(), h.getUTCMonth() + i, cut)
      const v = new Date(c.getTime() + grace * 86_400_000)
      if (aClave(v) >= hoy) return { vence: aClave(v), corte: aClave(c) }
    }
    return null
  }
  if (due == null) return null
  for (let i = 0; i <= 13; i++) {
    const v = dia(h.getUTCFullYear(), h.getUTCMonth() + i, due)
    if (aClave(v) < hoy) continue
    if (cut == null) return { vence: aClave(v), corte: null }
    // El corte del estado que se paga: el último antes de esa fecha.
    let c = dia(v.getUTCFullYear(), v.getUTCMonth(), cut)
    if (aClave(c) >= aClave(v)) c = dia(v.getUTCFullYear(), v.getUTCMonth() - 1, cut)
    return { vence: aClave(v), corte: aClave(c) }
  }
  return null
}

// ---------------------------------------------------------------------------
// Date logic (mirrored from src/lib/dates.ts)
// ---------------------------------------------------------------------------

interface AccountRow {
  cut_day: number | null
  payment_due_day: number | null
  payment_grace_days: number | null
}


// ---------------------------------------------------------------------------
// Email via Resend
// ---------------------------------------------------------------------------

async function sendEmail(
  to: string,
  accountName: string,
  falta: number | null,
  days: number,
  conEstado: boolean,
): Promise<boolean> {
  const urgencyLabel = days <= 0 ? 'hoy' : 'mañana'
  // Sólo se dice un monto si viene del estado de cuenta del banco. El saldo
  // completo incluye mensualidades MSI que aún no se cobran: no es lo que toca.
  const montoHtml = falta != null
    ? `Te faltan <strong style="color:#EF4444">${formatoMXN(falta)}</strong> para no generar intereses.`
    : conEstado
      ? 'Abre Fortnight para ver cuánto te falta para no generar intereses.'
      : 'Si ya pagaste, regístralo en Fortnight y no te volvemos a avisar.'

  const html = `<!DOCTYPE html>
<html lang="es">
<body style="font-family:system-ui,-apple-system,sans-serif;background:#F7F4ED;margin:0;padding:24px">
  <div style="max-width:480px;margin:0 auto;background:#fff;border-radius:16px;padding:28px;box-shadow:0 4px 20px rgba(26,31,54,.08)">
    <div style="background:linear-gradient(135deg,#6366F1,#9B7BFF);border-radius:12px;padding:20px;text-align:center;margin-bottom:20px">
      <p style="font-size:40px;margin:0;line-height:1">🐹</p>
      <p style="color:rgba(255,255,255,.8);font-size:11px;margin:8px 0 2px;text-transform:uppercase;letter-spacing:.12em;font-weight:700">Richeto</p>
      <p style="color:#fff;font-size:20px;font-weight:800;margin:0">Tu compañero financiero</p>
    </div>
    <p style="color:#1A1F36;font-size:15px;margin:0 0 12px">
      Vence <strong>${urgencyLabel}</strong> el pago de tu tarjeta:
    </p>
    <div style="background:#F0F1F8;border-radius:10px;padding:14px 18px;margin-bottom:12px">
      <p style="margin:0;font-size:18px;font-weight:800;color:#0F0D2E">${accountName}</p>
      <p style="margin:4px 0 0;font-size:13px;color:#6B7194">
        ${montoHtml}
      </p>
    </div>
    <a href="https://fortnight.app/cuentas"
       style="display:block;background:#6366F1;color:#fff;text-align:center;padding:14px;border-radius:12px;text-decoration:none;font-weight:700;font-size:14px;margin-bottom:20px">
      Ver mis cuentas →
    </a>
    <p style="color:#9CA3AF;font-size:11px;text-align:center;margin:0;line-height:1.5">
      Para dejar de recibir estos correos, desactiva "Correo electrónico" en<br>
      Perfil → Notificaciones dentro de la app.
    </p>
  </div>
</body>
</html>`

  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: FROM_EMAIL,
      to,
      subject: `Richeto: pago de ${accountName} vence ${urgencyLabel}`,
      html,
    }),
  })

  return r.ok
}
