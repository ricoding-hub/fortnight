import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { calendarioMsi } from '../../../../src/dominio/msi.js'
import { esquemaFecha, falla } from './escritura.js'

/**
 * Lecturas de apoyo para conciliar: buscar_movimientos (¿ya está este cargo?)
 * y listar_msi (¿ya tengo este plan?). Sólo leen, con el token del usuario.
 */

export const entradaBuscar = z.object({
  cuenta_id: z.string().uuid().optional(),
  desde: esquemaFecha.optional(),
  hasta: esquemaFecha.optional(),
  texto: z.string().trim().min(1).max(80).optional().describe('Parte de la descripción'),
  limite: z.number().int().min(1).max(200).optional().describe('Por omisión 50'),
  cursor: z.string().regex(/^\d{1,6}$/).optional().describe('El «siguiente» de la respuesta anterior'),
})

export const salidaBuscar = z.object({
  movimientos: z.array(
    z.object({
      id: z.string(),
      cuenta: z.string(),
      fecha: z.string(),
      monto: z.number().describe('Con signo, como en la cuenta (en tarjeta, + es compra)'),
      descripcion: z.string().nullable(),
      tipo: z.string(),
      origen: z.string().nullable(),
      categoria: z.string().nullable(),
    }),
  ),
  siguiente: z.string().nullable(),
})
export type SalidaBuscar = z.infer<typeof salidaBuscar>

interface FilaMov {
  id: string
  amount: number | string
  date: string
  description: string | null
  type: string
  source?: string | null
  accounts: { name: string } | null
  categories: { name: string } | null
}

export async function buscarMovimientos(sb: SupabaseClient, e: z.infer<typeof entradaBuscar>): Promise<SalidaBuscar> {
  const limite = e.limite ?? 50
  const desdeN = e.cursor ? Number(e.cursor) : 0
  let q = sb
    .from('transactions')
    .select('id, amount, date, description, type, source, accounts(name), categories(name)')
    .order('date', { ascending: false })
    .order('created_at', { ascending: false })
  if (e.cuenta_id) q = q.eq('account_id', e.cuenta_id)
  if (e.desde) q = q.gte('date', e.desde)
  if (e.hasta) q = q.lte('date', e.hasta)
  // Sin comodines del usuario: lo que escriba se busca tal cual.
  if (e.texto) q = q.ilike('description', `%${e.texto.replace(/[%_\\]/g, ' ')}%`)
  const r = await q.range(desdeN, desdeN + limite)
  if (r.error) falla('buscar los movimientos', r.error)
  const filas = (r.data ?? []) as unknown as FilaMov[]
  const hay = filas.length > limite
  return {
    movimientos: filas.slice(0, limite).map((f) => ({
      id: f.id,
      cuenta: f.accounts?.name ?? '',
      fecha: String(f.date).slice(0, 10),
      monto: Number(f.amount),
      descripcion: f.description,
      tipo: f.type,
      origen: f.source ?? null,
      categoria: f.categories?.name ?? null,
    })),
    siguiente: hay ? String(desdeN + limite) : null,
  }
}

export function textoBuscar(s: SalidaBuscar): string {
  if (!s.movimientos.length) return 'No encontré movimientos con esos filtros.'
  return `${s.movimientos.length} movimientos${s.siguiente ? ' (hay más: usa siguiente)' : ''}.`
}

export const entradaListarMsi = z.object({ cuenta_id: z.string().uuid().optional() })

export const salidaListarMsi = z.object({
  msi: z.array(
    z.object({
      id: z.string(),
      nombre: z.string(),
      cuenta: z.string(),
      total: z.number(),
      mensual: z.number(),
      meses: z.number(),
      pagadas: z.number().describe('Por fecha (o marcadas a mano)'),
      restante: z.number(),
      compra: z.string(),
      termina: z.string(),
      terminado: z.boolean(),
      importado: z.boolean().describe('Vino de un estado de cuenta'),
    }),
  ),
})
export type SalidaListarMsi = z.infer<typeof salidaListarMsi>

interface FilaMsi {
  id: string
  name: string
  total_amount: number | string
  monthly_amount: number | string
  months_total: number
  months_paid: number | null
  start_date: string
  created_at: string
  status: 'active' | 'paid'
  month_status?: Record<string, unknown> | null
  billing_offset?: number | null
  clave?: string | null
  accounts: { name: string; type: 'debit' | 'credit'; cut_day: number | null; payment_due_day: number | null; payment_grace_days: number | null } | null
}

export async function listarMsi(sb: SupabaseClient, hoy: string, e: z.infer<typeof entradaListarMsi>): Promise<SalidaListarMsi> {
  const cols =
    'id, name, total_amount, monthly_amount, months_total, months_paid, start_date, created_at, status, month_status, billing_offset, accounts(name, type, cut_day, payment_due_day, payment_grace_days)'
  const consulta = (c: string) => {
    let q = sb.from('installments').select(c).order('start_date', { ascending: false })
    if (e.cuenta_id) q = q.eq('account_id', e.cuenta_id)
    return q
  }
  let r = await consulta(`${cols}, clave`)
  if (r.error && ['42703', 'PGRST204'].includes(String(r.error.code))) r = await consulta(cols)
  if (r.error) falla('leer los MSI', r.error)
  const filas = (r.data ?? []) as unknown as FilaMsi[]
  return {
    msi: filas.map((f) => {
      const a = f.accounts
      const ciclo = a && a.type === 'credit' ? { type: 'credit' as const, cut_day: a.cut_day, payment_due_day: a.payment_due_day, payment_grace_days: a.payment_grace_days } : null
      const cal = calendarioMsi(
        { ...f, total_amount: Number(f.total_amount), monthly_amount: Number(f.monthly_amount), months_paid: Number(f.months_paid) || 0 },
        ciclo,
        hoy,
      )
      return {
        id: f.id,
        nombre: f.name,
        cuenta: a?.name ?? '',
        total: Number(f.total_amount),
        mensual: Number(f.monthly_amount),
        meses: f.months_total,
        pagadas: cal.pagadas,
        restante: cal.restante,
        compra: String(f.start_date).slice(0, 10),
        termina: cal.termina,
        terminado: cal.terminado,
        importado: !!f.clave,
      }
    }),
  }
}

export function textoListarMsi(s: SalidaListarMsi): string {
  const vivos = s.msi.filter((m) => !m.terminado)
  if (!s.msi.length) return 'No tienes compras a meses registradas.'
  const restante = vivos.reduce((t, m) => t + m.restante, 0)
  return `${vivos.length} compras a meses activas; restan ${new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(restante)}.`
}
