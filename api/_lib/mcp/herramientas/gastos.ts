import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { addDays, fromKey, toKey } from '../../../../src/dominio/fechas.js'
import {
  cuentasSinDetalle,
  enPeriodo,
  filtrarPartidas,
  partidasDeGasto,
  porCategoria,
  porComercio,
  promedio,
  SIN_CATEGORIA,
  totalDe,
  ultimosMeses,
  type CategoriaReporte,
  type CuentaReporte,
  type MovReporte,
  type Periodo,
  type PlanReporte,
} from '../../../../src/dominio/reporteGastos.js'
import { siNo } from '../esquemas.js'
import { ErrorHerramienta, esquemaFecha, falla, normal } from './escritura.js'
import { enlacesDe } from './identificar.js'

/** resumen_de_gastos: el reporte de la pestaña «Gastos», con las mismas cuentas. */

const mes = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)

export const entradaGastos = z.object({
  mes: mes.optional().describe('AAAA-MM. Por omisión, el mes en curso. No lo mandes con desde y hasta'),
  desde: esquemaFecha.optional(),
  hasta: esquemaFecha.optional(),
  cifra: z.enum(['me_toca', 'pague']).optional().describe('me_toca (por omisión) descuenta lo que otros le deben de gastos divididos; pague es todo lo que salió'),
  compras_a_meses: z.enum(['mensualidad', 'completa']).optional().describe('Contar cada mensualidad cuando entra al corte (por omisión) o la compra completa el día que se hizo'),
  cuenta_id: z.string().uuid().optional(),
  categoria: z.string().trim().min(1).max(60).optional().describe('Nombre o id; «sin categoría» para lo que falta identificar'),
  agrupar: siNo.optional().describe('Sumar cada categoría a la que la contiene (Restaurantes en Comida)'),
})

const renglon = z.object({ nombre: z.string(), total: z.number(), porcentaje: z.number(), gastos: z.number() })
export const salidaGastos = z.object({
  desde: z.string(),
  hasta: z.string(),
  cifra: z.enum(['me_toca', 'pague']),
  compras_a_meses: z.enum(['mensualidad', 'completa']),
  total: z.number(),
  promedio_mensual: z.number().nullable().describe('De los meses completos anteriores con gastos; null si no hay'),
  por_categoria: z.array(renglon),
  por_comercio: z.array(renglon).describe('Los 15 que más'),
  por_mes: z.array(z.object({ mes: z.string(), total: z.number() })).describe('Los últimos 6 meses, con los mismos filtros'),
  sin_detalle: z
    .array(z.object({ cuenta: z.string(), monto: z.number(), movimientos_con_detalle: z.number() }))
    .describe('Cuentas cuyo saldo cambió sólo con ajustes. NO está en el total: puede mezclar pagos de tarjeta y depósitos. Falta importar su estado de cuenta'),
})
export type SalidaGastos = z.infer<typeof salidaGastos>

const COLUMNAS_PLAN = 'id, name, account_id, total_amount, monthly_amount, months_total, months_paid, start_date, created_at, month_status, billing_offset, status'

/** Las compras a meses. Sin la migración 050 no tienen categoría propia: se usa la de su cargo. */
async function leerPlanes(sb: SupabaseClient): Promise<PlanReporte[]> {
  let r = await sb.from('installments').select(`${COLUMNAS_PLAN}, category_id`)
  if (r.error && ['42703', 'PGRST204'].includes(String(r.error.code))) r = (await sb.from('installments').select(COLUMNAS_PLAN)) as typeof r
  if (r.error) falla('leer las compras a meses', r.error)
  return (r.data ?? []) as unknown as PlanReporte[]
}

async function leerMovs(sb: SupabaseClient, desde: string): Promise<MovReporte[]> {
  const filas: MovReporte[] = []
  for (let i = 0; i < 20_000; i += 1000) {
    const r = await sb
      .from('transactions')
      .select('id, account_id, amount, date, description, type, category_id, installment_id, external_id')
      // Los cargos de compras a meses, todos: su mensualidad puede venir de hace un año.
      .or(`date.gte.${desde},type.eq.installment`)
      .order('date', { ascending: false })
      .order('id', { ascending: true })
      .range(i, i + 999)
    if (r.error) falla('leer los movimientos', r.error)
    const pagina = (r.data ?? []) as MovReporte[]
    filas.push(...pagina)
    if (pagina.length < 1000) break
  }
  return filas
}

export async function resumenDeGastos(sb: SupabaseClient, hoy: string, e: z.infer<typeof entradaGastos>): Promise<SalidaGastos> {
  if (e.mes && (e.desde || e.hasta)) throw new ErrorHerramienta('Manda mes, o desde y hasta; no los dos.')
  if (!e.mes && !!e.desde !== !!e.hasta) throw new ErrorHerramienta('Manda desde y hasta juntos.')
  if (e.desde && e.hasta && e.desde > e.hasta) throw new ErrorHerramienta('desde debe ser antes que hasta.')
  const meses = ultimosMeses(hoy, 6)
  const [actual] = meses.slice(-1)
  const pedido: Periodo = e.desde
    ? { clave: 'rango', desde: e.desde, hasta: e.hasta! }
    : e.mes
      ? ultimosMeses(`${e.mes}-15`, 1)[0]
      : actual
  if (pedido.desde > hoy) throw new ErrorHerramienta(`Ese periodo todavía no empieza (hoy es ${hoy}).`)
  const desde = [pedido.desde, meses[0].desde].sort()[0]

  const [movs, planes, rc, rk, enlaces] = await Promise.all([
    leerMovs(sb, toKey(addDays(fromKey(desde), -1))),
    leerPlanes(sb),
    sb.from('accounts').select('id, name, type, cut_day, payment_due_day, payment_grace_days'),
    sb.from('categories').select('id, name, kind, padre_id'),
    enlacesDe(sb),
  ])
  if (rc.error) falla('leer las cuentas', rc.error)
  if (rk.error) falla('leer las categorías', rk.error)
  const cuentas = (rc.data ?? []) as CuentaReporte[]
  const categorias = new Map(((rk.data ?? []) as CategoriaReporte[]).map((c) => [c.id, c]))

  let categoria: string | null = null
  if (e.categoria) {
    const buscada = normal(e.categoria)
    categoria = buscada === 'sin categoria' ? SIN_CATEGORIA : ([...categorias.values()].find((c) => c.id === e.categoria || normal(c.name) === buscada)?.id ?? null)
    if (!categoria) throw new ErrorHerramienta(`No existe la categoría «${e.categoria}». Usa listar_categorias.`)
  }
  const cifra = e.cifra === 'pague' ? 'pague' : 'toca'
  const msi = e.compras_a_meses ?? 'mensualidad'
  const todas = partidasDeGasto({ movs, planes, cuentas, categorias, enlaces: [...enlaces.values()].flat(), hoy }, msi)
  const mias = filtrarPartidas(todas, { cuenta: e.cuenta_id, categoria }, categorias)
  const del = enPeriodo(mias, pedido)
  const corto = (r: { nombre: string; total: number; parte: number; partidas: number }) => ({ nombre: r.nombre, total: r.total, porcentaje: Math.round(r.parte * 1000) / 10, gastos: r.partidas })
  return {
    desde: pedido.desde,
    hasta: pedido.hasta,
    cifra: cifra === 'toca' ? 'me_toca' : 'pague',
    compras_a_meses: msi,
    total: totalDe(del, cifra),
    promedio_mensual: e.desde ? null : promedio(mias, meses, pedido.clave, cifra, hoy),
    por_categoria: porCategoria(del, cifra, categorias, !!e.agrupar).map(corto),
    por_comercio: porComercio(del, cifra).slice(0, 15).map(corto),
    por_mes: meses.map((m) => ({ mes: m.clave, total: totalDe(enPeriodo(mias, m), cifra) })),
    sin_detalle: cuentasSinDetalle(movs, cuentas, pedido)
      .filter((c) => !e.cuenta_id || c.cuenta_id === e.cuenta_id)
      .map((c) => ({ cuenta: c.nombre, monto: c.monto, movimientos_con_detalle: c.conDetalle })),
  }
}

const pesos = (n: number) => `$${n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function textoGastos(s: SalidaGastos): string {
  return [
    `${s.cifra === 'me_toca' ? 'Te toca' : 'Pagaste'} ${pesos(s.total)} del ${s.desde} al ${s.hasta}.`,
    ...s.por_categoria.slice(0, 8).map((c) => `${c.nombre}: ${pesos(c.total)} (${c.porcentaje}%)`),
    ...(s.sin_detalle.length ? [`Sin detalle, fuera del total: ${s.sin_detalle.map((c) => c.cuenta).join(', ')}.`] : []),
  ].join('\n')
}
