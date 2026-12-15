import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { primerCorteDesde, proximoVencimiento, type CicloTarjeta } from '../../../../src/dominio/cicloTarjeta.js'
import { fromKey, toKey } from '../../../../src/dominio/fechas.js'

/**
 * listar_cuentas — las cuentas del usuario con saldo y, en tarjetas, su ciclo.
 *
 * El próximo corte y la próxima fecha límite salen de `src/dominio/cicloTarjeta`:
 * las mismas funciones que usa la PWA, así el MCP nunca dice otra fecha.
 * Nunca devuelve identificadores de Syncfy ni el user_id.
 */
export const salidaCuentas = z.object({
  cuentas: z.array(
    z.object({
      id: z.string(),
      nombre: z.string(),
      tipo: z.enum(['debito', 'credito']),
      saldo: z.number().describe('En débito, lo que tienes. En tarjeta, lo que debes (positivo).'),
      limite: z.number().nullable(),
      dia_corte: z.number().nullable(),
      dia_pago: z.number().nullable(),
      dias_de_gracia: z.number().nullable(),
      proximo_corte: z.string().nullable().describe('YYYY-MM-DD'),
      proxima_fecha_limite: z.string().nullable().describe('YYYY-MM-DD'),
      fecha_limite_estimada: z.boolean(),
      sigue_estado_de_cuenta: z.boolean(),
    }),
  ),
  totales: z.object({
    efectivo: z.number().describe('Suma de cuentas de débito'),
    deuda: z.number().describe('Suma de lo que debes en tarjetas'),
  }),
})
export type SalidaCuentas = z.infer<typeof salidaCuentas>

interface FilaCuenta {
  id: string
  name: string
  type: 'debit' | 'credit'
  balance: number | string | null
  credit_limit: number | string | null
  cut_day: number | null
  payment_due_day: number | null
  payment_grace_days: number | null
  track_statement?: boolean | null
}

const num = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

export async function listarCuentas(sb: SupabaseClient, hoy: string): Promise<SalidaCuentas> {
  const columnas = 'id, name, type, balance, credit_limit, cut_day, payment_due_day, payment_grace_days'
  let r = await sb.from('accounts').select(`${columnas}, track_statement`).order('sort_order', { ascending: true, nullsFirst: false })
  // Sin la migración 039 no existe track_statement.
  if (r.error && ['42703', 'PGRST204'].includes(String(r.error.code))) {
    r = (await sb.from('accounts').select(columnas).order('sort_order', { ascending: true, nullsFirst: false })) as typeof r
  }
  if (r.error) throw new Error(`No se pudieron leer las cuentas (${r.error.code ?? 'error'})`)
  const dia = fromKey(hoy)
  const cuentas = ((r.data ?? []) as FilaCuenta[]).map((a) => {
    const ciclo: CicloTarjeta = {
      type: a.type,
      cut_day: a.cut_day,
      payment_due_day: a.payment_due_day,
      payment_grace_days: a.payment_grace_days,
    }
    const credito = a.type === 'credit'
    const corte = credito ? primerCorteDesde(ciclo, dia) : null
    const pago = credito ? proximoVencimiento(ciclo, dia) : null
    return {
      id: a.id,
      nombre: a.name,
      tipo: credito ? ('credito' as const) : ('debito' as const),
      saldo: num(a.balance) ?? 0,
      limite: credito ? num(a.credit_limit) : null,
      dia_corte: credito ? a.cut_day : null,
      dia_pago: credito ? a.payment_due_day : null,
      dias_de_gracia: credito ? a.payment_grace_days : null,
      proximo_corte: corte ? toKey(corte) : null,
      proxima_fecha_limite: pago ? toKey(pago.vence) : null,
      fecha_limite_estimada: !!pago?.estimado,
      sigue_estado_de_cuenta: credito && !!a.track_statement,
    }
  })
  const efectivo = cuentas.filter((c) => c.tipo === 'debito').reduce((s, c) => s + c.saldo, 0)
  const deuda = cuentas.filter((c) => c.tipo === 'credito').reduce((s, c) => s + Math.max(0, c.saldo), 0)
  return { cuentas, totales: { efectivo: Math.round(efectivo * 100) / 100, deuda: Math.round(deuda * 100) / 100 } }
}

const mxn = (n: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(n)

/** El texto corto para el usuario. */
export function textoCuentas(s: SalidaCuentas): string {
  if (!s.cuentas.length) return 'No tienes cuentas registradas en Fortnight.'
  const lineas = s.cuentas.map((c) =>
    c.tipo === 'debito'
      ? `· ${c.nombre} (débito): ${mxn(c.saldo)}`
      : `· ${c.nombre} (tarjeta): debes ${mxn(c.saldo)}${c.proxima_fecha_limite ? `, fecha límite ${c.proxima_fecha_limite}${c.fecha_limite_estimada ? ' (aprox.)' : ''}` : ''}`,
  )
  return [`Tienes ${s.cuentas.length} cuenta(s). Efectivo ${mxn(s.totales.efectivo)}, deuda en tarjetas ${mxn(s.totales.deuda)}.`, ...lineas].join('\n')
}
