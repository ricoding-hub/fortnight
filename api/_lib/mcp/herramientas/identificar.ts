import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import {
  agruparPorComercio,
  emparejarPropios,
  faltaIdentificar,
  historialDeCategorias,
  sugerirCategoria,
  claveComercio,
  type MovimientoDominio,
} from '../../../../src/dominio/comercios.js'
import { categoriaSugerida, nombreComparable } from '../../../../src/dominio/categorias.js'
import { addDays, fromKey, toKey } from '../../../../src/dominio/fechas.js'
import { COLUMNAS_ENLACE, leerEnlace, parteReal, type Enlace } from '../../../../src/dominio/sugerencias.js'
import { siNo } from '../esquemas.js'
import { ErrorHerramienta, esquemaFecha, falla, normal } from './escritura.js'

/**
 * En qué se fue el dinero: listar_por_identificar y clasificar_movimientos.
 * La misma lógica que la bandeja «Por identificar» de la PWA (src/dominio).
 */

const FALTA_TABLA = ['42P01', 'PGRST205']
const MAX_MOVS = 5000
const KIND: Record<string, 'fijo' | 'variable' | 'ingreso'> = { fixed: 'fijo', variable: 'variable', income: 'ingreso' }

/** comercio → categoría. Sin la migración 048, ninguna. */
export async function reglasDe(sb: SupabaseClient): Promise<Map<string, string>> {
  const r = await sb.from('comercio_reglas').select('comercio, category_id')
  if (r.error) {
    if (FALTA_TABLA.includes(String(r.error.code))) return new Map()
    falla('leer tus reglas de comercios', r.error)
  }
  return new Map(((r.data ?? []) as { comercio: string; category_id: string }[]).map((x) => [x.comercio, x.category_id]))
}

/** movimiento → lo que de él es de otros. Sin la migración 049, nada. */
export async function enlacesDe(sb: SupabaseClient): Promise<Map<string, Enlace[]>> {
  const r = await sb.from('movimiento_enlaces').select(COLUMNAS_ENLACE).range(0, 1999)
  if (r.error) {
    if (FALTA_TABLA.includes(String(r.error.code))) return new Map()
    falla('leer lo que dividiste', r.error)
  }
  const m = new Map<string, Enlace[]>()
  for (const f of (r.data ?? []) as unknown as Record<string, unknown>[]) {
    const e = leerEnlace(f)
    if (e) m.set(e.transaction_id, [...(m.get(e.transaction_id) ?? []), e])
  }
  return m
}

export const entradaPorIdentificar = z.object({
  desde: esquemaFecha.optional().describe('Por omisión, hace 12 meses'),
  hasta: esquemaFecha.optional(),
  cuenta_id: z.string().uuid().optional(),
})

export const salidaPorIdentificar = z.object({
  grupos: z.array(
    z.object({
      comercio: z.string(),
      sentido: z.enum(['gasto', 'ingreso']),
      movimientos: z.number(),
      total: z.number(),
      primera: z.string(),
      ultima: z.string(),
      cuentas: z.array(z.string()),
      movimiento_ids: z.array(z.string()).describe('Para clasificar_movimientos (máximo 200 por grupo)'),
      ejemplo: z.string().nullable().describe('La descripción como la escribe el banco'),
      sugerencia: z.object({ categoria: z.string(), existe: z.boolean(), por: z.enum(['regla', 'historial', 'diccionario']) }).nullable(),
    }),
  ),
  entre_cuentas: z
    .array(
      z.object({
        salida: z.string(),
        entrada: z.string(),
        de: z.string(),
        a: z.string(),
        monto: z.number(),
        fecha: z.string(),
        dudoso: z.boolean(),
      }),
    )
    .describe('El mismo dinero visto desde dos cuentas del usuario: unirlo evita contarlo como gasto'),
  faltan: z.number(),
  identificados: z.number(),
})
export type SalidaPorIdentificar = z.infer<typeof salidaPorIdentificar>

type Fila = MovimientoDominio

async function leerTodo(sb: SupabaseClient, desde: string, hasta: string | undefined): Promise<Fila[]> {
  const filas: Fila[] = []
  for (let i = 0; i < MAX_MOVS; i += 1000) {
    let q = sb
      .from('transactions')
      .select('id, account_id, amount, date, description, type, category_id, transfer_id')
      .neq('type', 'adjustment')
      .gte('date', desde)
      .order('date', { ascending: false })
      .order('id', { ascending: true })
    if (hasta) q = q.lte('date', hasta)
    const r = await q.range(i, i + 999)
    if (r.error) falla('leer los movimientos', r.error)
    const pagina = (r.data ?? []) as Fila[]
    filas.push(...pagina.map((f) => ({ ...f, amount: Number(f.amount), date: String(f.date).slice(0, 10) })))
    if (pagina.length < 1000) break
  }
  return filas
}

export async function listarPorIdentificar(sb: SupabaseClient, hoy: string, e: z.infer<typeof entradaPorIdentificar>): Promise<SalidaPorIdentificar> {
  const desde = e.desde ?? toKey(addDays(fromKey(hoy), -365))
  const [todos, enlaces, rc, rk, reglas] = await Promise.all([
    leerTodo(sb, desde, e.hasta),
    enlacesDe(sb),
    sb.from('accounts').select('id, name, type'),
    sb.from('categories').select('id, name, kind'),
    reglasDe(sb),
  ])
  if (rc.error) falla('leer las cuentas', rc.error)
  if (rk.error) falla('leer las categorías', rk.error)
  // Lo que fue todo de otra persona no es gasto ni ingreso tuyo.
  const movs = todos.filter((m) => !parteReal(m.amount, enlaces.get(m.id) ?? []).cubierto)
  const cuentas = new Map(((rc.data ?? []) as { id: string; name: string; type: string }[]).map((c) => [c.id, c]))
  const categorias = (rk.data ?? []) as { id: string; name: string; kind: string }[]
  const historial = historialDeCategorias(movs)
  const pares = emparejarPropios(movs, cuentas).filter(
    (p) => !e.cuenta_id || p.salida.account_id === e.cuenta_id || p.entrada.account_id === e.cuenta_id,
  )
  const enPar = new Set(pares.flatMap((p) => [p.salida.id, p.entrada.id]))
  const mios = movs.filter((m) => !e.cuenta_id || m.account_id === e.cuenta_id)
  let faltan = 0
  let identificados = 0
  for (const m of mios) {
    const c = cuentas.get(m.account_id)
    if (faltaIdentificar(m, c)) faltan++
    else if (m.category_id && faltaIdentificar({ ...m, category_id: null }, c)) identificados++
  }
  const nombre = (id: string) => cuentas.get(id)?.name ?? ''
  return {
    grupos: agruparPorComercio(mios.filter((m) => !enPar.has(m.id)), cuentas)
      .slice(0, 150)
      .map((g) => {
        // Un depósito no se adivina: puede ser sueldo, un préstamo que te pagaron o un reembolso.
        const s = g.sentido === 'gasto' ? sugerirCategoria(g.movs[0].description, { categorias, reglas, historial }) : null
        return {
          comercio: g.nombre,
          sentido: g.sentido,
          movimientos: g.movs.length,
          total: g.total,
          primera: g.movs[g.movs.length - 1].date,
          ultima: g.movs[0].date,
          cuentas: [...new Set(g.movs.map((m) => nombre(m.account_id)))],
          movimiento_ids: g.movs.slice(0, 200).map((m) => m.id),
          ejemplo: g.movs[0].description,
          sugerencia: s ? { categoria: s.nombre, existe: s.categoryId != null, por: s.por } : null,
        }
      }),
    entre_cuentas: pares.slice(0, 100).map((p) => ({
      salida: p.salida.id,
      entrada: p.entrada.id,
      de: nombre(p.salida.account_id),
      a: nombre(p.entrada.account_id),
      monto: Math.abs(Number(p.salida.amount)),
      fecha: p.salida.date,
      dudoso: p.dudoso,
    })),
    faltan,
    identificados,
  }
}

export function textoPorIdentificar(s: SalidaPorIdentificar): string {
  if (!s.faltan && !s.entre_cuentas.length) return 'Todos los movimientos tienen categoría.'
  const con = s.grupos.filter((g) => g.sugerencia).length
  return [
    `${s.faltan} movimientos sin categoría en ${s.grupos.length} comercios; ${con} traen sugerencia.`,
    ...(s.entre_cuentas.length ? [`${s.entre_cuentas.length} pares parecen dinero que sólo cambió de cuenta.`] : []),
  ].join('\n')
}

export const entradaClasificar = z.object({
  asignaciones: z
    .array(
      z.object({
        movimiento_ids: z.array(z.string().uuid()).min(1).max(200),
        categoria: z.string().trim().min(1).max(40).nullable().describe('Nombre o id de listar_categorias; null para quitarla'),
        recordar: siNo.optional().describe('Usarla siempre con ese comercio (por omisión, no). Sólo si el usuario lo pidió o aceptó'),
      }),
    )
    .max(100)
    .default([]),
  crear_categorias: siNo.optional().describe('Crear como gasto variable las categorías que no existan. Sólo si el usuario aceptó'),
  unir: z
    .array(z.object({ salida: z.string().uuid(), entrada: z.string().uuid() }))
    .max(100)
    .default([])
    .describe('Pares de entre_cuentas que el usuario confirmó: dejan de contar como gasto. No cambian saldos'),
})

export const salidaClasificar = z.object({
  clasificados: z.number(),
  unidos: z.number(),
  categorias_creadas: z.array(z.string()),
  reglas_guardadas: z.number(),
  no_encontrados: z.array(z.string()).describe('Ids que no son un gasto, ingreso o compra a meses del usuario'),
})
export type SalidaClasificar = z.infer<typeof salidaClasificar>

/** Pone categoría a movimientos que ya existen. No cambia montos, fechas ni saldos. */
export async function clasificarMovimientos(sb: SupabaseClient, userId: string, e: z.infer<typeof entradaClasificar>): Promise<SalidaClasificar> {
  if (!e.asignaciones.length && !e.unir.length) throw new ErrorHerramienta('Manda al menos una asignación o un par que unir.')
  const rk = await sb.from('categories').select('id, name, kind')
  if (rk.error) falla('leer las categorías', rk.error)
  const categorias = (rk.data ?? []) as { id: string; name: string; kind: string }[]
  const buscar = (t: string) => categorias.find((c) => c.id === t || normal(c.name) === normal(t))

  // Todo se valida antes de escribir: a medias sería peor que nada.
  const faltantes = [...new Map(e.asignaciones.flatMap((a) => (a.categoria && !buscar(a.categoria) ? [[normal(a.categoria), a.categoria] as const] : []))).values()]
  if (faltantes.length && !e.crear_categorias) {
    const opciones = categorias.filter((c) => KIND[c.kind] !== 'ingreso').map((c) => c.name).join(', ')
    throw new ErrorHerramienta(`No existe: ${faltantes.join(', ')}. Opciones: ${opciones}. Para crearlas, pregunta al usuario y manda crear_categorias: true.`)
  }
  const ids = [...new Set(e.asignaciones.flatMap((a) => a.movimiento_ids))]
  if (ids.length !== e.asignaciones.reduce((s, a) => s + a.movimiento_ids.length, 0)) {
    throw new ErrorHerramienta('Un movimiento está en dos asignaciones. Deja sólo una.')
  }
  const filas = new Map<string, { id: string; description: string | null; type: string }>()
  for (let i = 0; i < ids.length; i += 100) {
    const r = await sb.from('transactions').select('id, description, type').in('id', ids.slice(i, i + 100))
    if (r.error) falla('leer los movimientos', r.error)
    for (const f of (r.data ?? []) as { id: string; description: string | null; type: string }[]) {
      if (['transaction', 'sync', 'installment'].includes(f.type)) filas.set(f.id, f)
    }
  }

  const creadas: string[] = []
  for (const nombre of faltantes) {
    // Las sugeridas nacen completas, como en la app: color, ícono y de cuál son parte.
    const s = categoriaSugerida(nombre)
    const padre = s?.padre ? categorias.find((c) => nombreComparable(c.name) === nombreComparable(s.padre!)) : undefined
    const fila = { user_id: userId, name: s?.name ?? nombre, kind: s?.kind ?? 'variable', ...(s ? { icon: s.icon, color: s.color } : {}), ...(padre ? { padre_id: padre.id } : {}) }
    const r = await sb.from('categories').insert(fila).select('id, name, kind').single()
    if (r.error) falla(`crear la categoría «${nombre}»`, r.error)
    categorias.push(r.data as { id: string; name: string; kind: string })
    creadas.push(nombre)
  }

  let clasificados = 0
  const reglas = new Map<string, string>()
  for (const a of e.asignaciones) {
    const suyos = a.movimiento_ids.filter((id) => filas.has(id))
    const cat = a.categoria ? buscar(a.categoria)! : null
    for (let i = 0; i < suyos.length; i += 100) {
      const r = await sb.from('transactions').update({ category_id: cat?.id ?? null }).in('id', suyos.slice(i, i + 100)).select('id')
      if (r.error) falla('guardar la categoría', r.error)
      clasificados += (r.data ?? []).length
    }
    if (a.recordar && cat && KIND[cat.kind] !== 'ingreso') {
      for (const id of suyos) {
        const clave = claveComercio(filas.get(id)!.description)
        if (clave) reglas.set(clave, cat.id)
      }
    }
  }
  if (reglas.size) {
    const r = await sb
      .from('comercio_reglas')
      .upsert([...reglas].map(([comercio, category_id]) => ({ user_id: userId, comercio, category_id, updated_at: new Date().toISOString() })), { onConflict: 'user_id,comercio' })
    if (r.error) falla('recordar los comercios', r.error)
  }

  let unidos = 0
  for (const p of e.unir) {
    const r = await sb.rpc('unir_transferencia', { p_salida: p.salida, p_entrada: p.entrada })
    if (r.error) {
      const motivo = String(r.error.message ?? '')
      if (/transferencia_invalida|movimiento_no_encontrado/.test(motivo)) {
        throw new ErrorHerramienta(
          `Un par no se puede unir (deben ser del mismo monto, de dos cuentas del usuario y con pocos días de diferencia). Antes se unieron ${unidos} y se clasificaron ${clasificados}.`,
        )
      }
      falla('unir los movimientos', r.error)
    }
    unidos++
  }

  return { clasificados, unidos, categorias_creadas: creadas, reglas_guardadas: reglas.size, no_encontrados: ids.filter((id) => !filas.has(id)) }
}

export function textoClasificar(s: SalidaClasificar): string {
  return [
    `${s.clasificados} movimientos clasificados.`,
    ...(s.unidos ? [`${s.unidos} pares unidos: ya no cuentan como gasto.`] : []),
    ...(s.categorias_creadas.length ? [`Categorías nuevas: ${s.categorias_creadas.join(', ')}.`] : []),
    ...(s.reglas_guardadas ? [`Se recordará la categoría de ${s.reglas_guardadas} comercios.`] : []),
    ...(s.no_encontrados.length ? [`${s.no_encontrados.length} no se encontraron.`] : []),
  ].join('\n')
}
