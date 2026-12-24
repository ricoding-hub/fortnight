import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { addDays, fromKey, toKey } from '../../../../src/dominio/fechas.js'
import { siNo } from '../esquemas.js'

/**
 * Herramientas que escriben: registrar_movimiento, actualizar_saldo y la de
 * apoyo listar_categorias.
 *
 * Escriben igual que la PWA: un movimiento o un ajuste en `transactions`, y el
 * trigger de la base mueve el saldo. Nunca se toca `accounts.balance` directo.
 * La base marca cada fila con source = 'mcp' (migración 045) y rechaza la
 * escritura si la conexión no tiene permiso «escritura», aunque este servidor
 * fallara en revisarlo.
 */

const MONTO_MAXIMO = 10_000_000

/** Un error que la herramienta devuelve al cliente tal cual, en español. */
export class ErrorHerramienta extends Error {}

export const SOLO_LECTURA =
  'Esta conexión es de sólo lectura. Para registrar, vuelve a conectar Fortnight en tu cliente y elige «Leer y registrar».'

export const esquemaFecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Usa el formato YYYY-MM-DD')
  .refine((s) => toKey(fromKey(s)) === s, 'No es una fecha real')

export const esquemaMonto = z
  .number()
  .positive('El monto debe ser mayor a 0')
  .max(MONTO_MAXIMO)
  .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, 'Máximo 2 decimales')

export const entradaMovimiento = z.object({
  cuenta_id: z.string().uuid().describe('El id de la cuenta, de listar_cuentas'),
  tipo: z
    .enum(['gasto', 'ingreso', 'reembolso'])
    .describe(
      'gasto: sale dinero (en tarjeta, una compra que sube la deuda). ingreso: entra dinero (en tarjeta, un abono que baja la deuda). reembolso: te devuelven una compra (en tarjeta baja la deuda; usa la categoría del gasto original)',
    ),
  monto: esquemaMonto.describe('En MXN, positivo'),
  categoria: z.string().max(80).optional().describe('Nombre o id de una categoría de listar_categorias que corresponda al tipo'),
  descripcion: z.string().trim().max(200).optional().describe('Nota corta: comercio o concepto'),
  fecha: esquemaFecha.optional().describe('YYYY-MM-DD; por omisión, hoy en la Ciudad de México'),
  llave_idempotencia: z
    .string()
    .regex(/^[A-Za-z0-9._:-]{6,80}$/, 'De 6 a 80 caracteres: letras, números, punto, guion, dos puntos')
    .optional()
    .describe('Una llave única por movimiento (p. ej. el id del ticket). Si repites la llamada con la misma llave, no se duplica'),
  forzar: siNo.optional().describe('true sólo si el usuario confirmó que NO es un duplicado de un movimiento parecido'),
})

export const entradaSaldo = z.object({
  cuenta_id: z.string().uuid().describe('El id de la cuenta, de listar_cuentas'),
  saldo: z
    .number()
    .min(0)
    .max(MONTO_MAXIMO)
    .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, 'Máximo 2 decimales')
    .describe('El saldo real ahora. En tarjeta, lo que se debe'),
  fecha: esquemaFecha.optional().describe('YYYY-MM-DD; por omisión, hoy'),
})

const tipoCategoria = z.enum(['fijo', 'variable', 'ingreso'])
export const salidaCategorias = z.object({
  categorias: z.array(z.object({ id: z.string(), nombre: z.string(), tipo: tipoCategoria })),
})
export type SalidaCategorias = z.infer<typeof salidaCategorias>

export const salidaMovimiento = z.object({
  movimiento: z.object({
    id: z.string(),
    cuenta: z.string(),
    tipo: z.enum(['gasto', 'ingreso', 'reembolso']),
    monto: z.number(),
    categoria: z.string().nullable(),
    descripcion: z.string().nullable(),
    fecha: z.string(),
  }),
  saldo_nuevo: z.number().nullable().describe('El saldo de la cuenta después del movimiento'),
  ya_existia: z.boolean().describe('true si ya se había registrado con la misma llave: no se creó otro'),
})
export type SalidaMovimiento = z.infer<typeof salidaMovimiento>

export const salidaSaldo = z.object({
  cuenta: z.string(),
  saldo_anterior: z.number(),
  saldo_nuevo: z.number(),
  ajuste: z.number().describe('Lo que se registró como ajuste (con signo); 0 si no hubo cambio'),
})
export type SalidaSaldo = z.infer<typeof salidaSaldo>

interface FilaCuenta {
  id: string
  name: string
  type: 'debit' | 'credit'
  balance: number | string | null
  source?: string | null
}

const KIND: Record<string, z.infer<typeof tipoCategoria>> = { fixed: 'fijo', variable: 'variable', income: 'ingreso' }
const redondo = (n: number) => Math.round(n * 100) / 100
export const normal = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase()

/** Un error de PostgREST en palabras del usuario. Sin texto crudo de la base. */
export function falla(accion: string, error: { code?: string | null }): never {
  if (error.code === '42501') {
    throw new ErrorHerramienta(SOLO_LECTURA)
  }
  throw new ErrorHerramienta(`No se pudo ${accion} (${error.code ?? 'error'}). Intenta de nuevo.`)
}

export async function cuentaEditable(sb: SupabaseClient, id: string): Promise<FilaCuenta> {
  let r = await sb.from('accounts').select('id, name, type, balance, source').eq('id', id).maybeSingle()
  // Sin la migración 006 no existe `source`.
  if (r.error && ['42703', 'PGRST204'].includes(String(r.error.code))) {
    r = (await sb.from('accounts').select('id, name, type, balance').eq('id', id).maybeSingle()) as typeof r
  }
  if (r.error) falla('leer la cuenta', r.error)
  const cuenta = r.data as FilaCuenta | null
  if (!cuenta) throw new ErrorHerramienta('No encontré esa cuenta. Usa listar_cuentas para ver los ids.')
  if (cuenta.source === 'syncfy') {
    throw new ErrorHerramienta(`${cuenta.name} se sincroniza con el banco: sus movimientos y su saldo llegan solos.`)
  }
  return cuenta
}

async function saldoDe(sb: SupabaseClient, id: string): Promise<number | null> {
  const r = await sb.from('accounts').select('balance').eq('id', id).maybeSingle()
  if (r.error || !r.data) return null
  return redondo(Number((r.data as { balance: unknown }).balance) || 0)
}

export function validarFecha(f: string | undefined, hoy: string): string {
  const dia = f ?? hoy
  if (dia > hoy) throw new ErrorHerramienta(`La fecha ${dia} es futura; registra sólo lo que ya pasó (hoy es ${hoy}).`)
  return dia
}

export async function listarCategorias(sb: SupabaseClient): Promise<SalidaCategorias> {
  const r = await sb.from('categories').select('id, name, kind').order('name', { ascending: true })
  if (r.error) falla('leer las categorías', r.error)
  const filas = (r.data ?? []) as { id: string; name: string; kind: string }[]
  return {
    categorias: filas.filter((c) => KIND[c.kind]).map((c) => ({ id: c.id, nombre: c.name, tipo: KIND[c.kind] })),
  }
}

export function textoCategorias(s: SalidaCategorias): string {
  if (!s.categorias.length) return 'No tienes categorías en Fortnight.'
  const de = (t: string) => s.categorias.filter((c) => c.tipo === t).map((c) => c.nombre).join(', ') || '—'
  return [`Gastos fijos: ${de('fijo')}`, `Gastos variables: ${de('variable')}`, `Ingresos: ${de('ingreso')}`].join('\n')
}

/** La categoría por id o por nombre (sin importar mayúsculas ni acentos), del tipo correcto. */
async function resolverCategoria(sb: SupabaseClient, texto: string, tipo: 'gasto' | 'ingreso' | 'reembolso') {
  const { categorias } = await listarCategorias(sb)
  // Un reembolso devuelve un gasto: lleva la categoría del gasto.
  const validas = categorias.filter((c) => (tipo === 'ingreso' ? c.tipo === 'ingreso' : c.tipo !== 'ingreso'))
  const buscada = normal(texto)
  const hallada = validas.find((c) => c.id === texto || normal(c.nombre) === buscada)
  if (hallada) return hallada
  const opciones = validas.map((c) => c.nombre).join(', ') || 'ninguna'
  throw new ErrorHerramienta(`«${texto}» no es una categoría de ${tipo === 'ingreso' ? 'ingreso' : 'gasto'}. Opciones: ${opciones}.`)
}

export async function registrarMovimiento(
  sb: SupabaseClient,
  userId: string,
  hoy: string,
  e: z.infer<typeof entradaMovimiento>,
): Promise<SalidaMovimiento> {
  const dia = validarFecha(e.fecha, hoy)
  const cuenta = await cuentaEditable(sb, e.cuenta_id)
  const externalId = e.llave_idempotencia ? `mcp:${e.llave_idempotencia}` : null

  // Misma llave: ya se registró. Se devuelve ese movimiento, no se crea otro.
  if (externalId) {
    const previo = await movimientoPorLlave(sb, externalId)
    if (previo) return { ...previo, saldo_nuevo: await saldoDe(sb, cuenta.id), ya_existia: true }
  }

  const categoria = e.categoria ? await resolverCategoria(sb, e.categoria, e.tipo) : null
  // Mismo signo que la app: en débito un gasto resta; en tarjeta una compra suma
  // deuda. Un reembolso hace lo contrario de un gasto.
  const sube = cuenta.type === 'credit' ? e.tipo === 'gasto' : e.tipo !== 'gasto'
  const amount = sube ? e.monto : -e.monto
  const descripcion = e.descripcion ? e.descripcion : null

  if (!e.forzar) {
    const parecido = await movimientoParecido(sb, cuenta.id, amount, dia)
    if (parecido) {
      throw new ErrorHerramienta(
        `Posible duplicado: ya hay un movimiento de ${mxn(Math.abs(amount))} en ${cuenta.name} el ${parecido.date}${parecido.description ? ` («${parecido.description}»)` : ''}. ` +
          'Pregunta al usuario; si de verdad es otro, vuelve a llamar con forzar: true.',
      )
    }
  }

  const r = await sb
    .from('transactions')
    .insert({
      user_id: userId,
      account_id: cuenta.id,
      amount,
      category_id: categoria?.id ?? null,
      description: descripcion,
      type: 'transaction',
      date: dia,
      ...(externalId ? { external_id: externalId } : {}),
    })
    .select('id')
    .single()
  if (r.error) {
    // Dos llamadas con la misma llave al mismo tiempo: la segunda choca con el índice único.
    if (externalId && r.error.code === '23505') {
      const previo = await movimientoPorLlave(sb, externalId)
      if (previo) return { ...previo, saldo_nuevo: await saldoDe(sb, cuenta.id), ya_existia: true }
    }
    falla('registrar el movimiento', r.error)
  }
  return {
    movimiento: {
      id: (r.data as { id: string }).id,
      cuenta: cuenta.name,
      tipo: e.tipo,
      monto: e.monto,
      categoria: categoria?.nombre ?? null,
      descripcion,
      fecha: dia,
    },
    saldo_nuevo: await saldoDe(sb, cuenta.id),
    ya_existia: false,
  }
}

/** El movimiento que ya tiene esta llave, en el formato de salida. */
async function movimientoPorLlave(sb: SupabaseClient, externalId: string): Promise<Omit<SalidaMovimiento, 'saldo_nuevo' | 'ya_existia'> | null> {
  const r = await sb
    .from('transactions')
    .select('id, amount, description, date, account_id, accounts(name, type), categories(name)')
    .eq('external_id', externalId)
    .maybeSingle()
  if (r.error || !r.data) return null
  const f = r.data as unknown as {
    id: string
    amount: number | string
    description: string | null
    date: string
    accounts: { name: string; type: string } | null
    categories: { name: string } | null
  }
  const monto = Number(f.amount)
  const credito = f.accounts?.type === 'credit'
  const tipo = credito ? (monto > 0 ? 'gasto' : 'ingreso') : monto < 0 ? 'gasto' : 'ingreso'
  return {
    movimiento: {
      id: f.id,
      cuenta: f.accounts?.name ?? '',
      tipo,
      monto: Math.abs(monto),
      categoria: f.categories?.name ?? null,
      descripcion: f.description,
      fecha: String(f.date).slice(0, 10),
    },
  }
}

/** Otro movimiento con el mismo monto en la misma cuenta a ±2 días (de cualquier origen). */
async function movimientoParecido(sb: SupabaseClient, cuentaId: string, amount: number, dia: string) {
  const desde = toKey(addDays(fromKey(dia), -2))
  const hasta = toKey(addDays(fromKey(dia), 2))
  const r = await sb
    .from('transactions')
    .select('id, date, description, amount, type')
    .eq('account_id', cuentaId)
    .eq('amount', amount)
    .gte('date', desde)
    .lte('date', hasta)
    .neq('type', 'adjustment')
    .limit(1)
  if (r.error || !Array.isArray(r.data) || r.data.length === 0) return null
  const f = r.data[0] as { date: string; description: string | null }
  return { date: String(f.date).slice(0, 10), description: f.description }
}

export async function actualizarSaldo(
  sb: SupabaseClient,
  userId: string,
  hoy: string,
  e: z.infer<typeof entradaSaldo>,
): Promise<SalidaSaldo> {
  const dia = validarFecha(e.fecha, hoy)
  const cuenta = await cuentaEditable(sb, e.cuenta_id)
  const anterior = redondo(Number(cuenta.balance) || 0)
  const ajuste = redondo(e.saldo - anterior)
  if (ajuste === 0) return { cuenta: cuenta.name, saldo_anterior: anterior, saldo_nuevo: anterior, ajuste: 0 }
  const r = await sb
    .from('transactions')
    .insert({ user_id: userId, account_id: cuenta.id, amount: ajuste, type: 'adjustment', date: dia })
    .select('id')
    .single()
  if (r.error) falla('actualizar el saldo', r.error)
  return { cuenta: cuenta.name, saldo_anterior: anterior, saldo_nuevo: (await saldoDe(sb, cuenta.id)) ?? e.saldo, ajuste }
}

const mxn = (n: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(n)

export function textoMovimiento(s: SalidaMovimiento): string {
  const m = s.movimiento
  if (s.ya_existia) return `Ya estaba registrado: ${mxn(m.monto)} en ${m.cuenta} el ${m.fecha}. No se creó otro.`
  const que = m.tipo === 'gasto' ? 'Gasto' : m.tipo === 'reembolso' ? 'Reembolso' : 'Ingreso'
  const detalle = [m.categoria, m.descripcion].filter(Boolean).join(' · ')
  return `${que} de ${mxn(m.monto)} registrado en ${m.cuenta} el ${m.fecha}${detalle ? ` (${detalle})` : ''}.${s.saldo_nuevo != null ? ` Saldo nuevo: ${mxn(s.saldo_nuevo)}.` : ''}`
}

export function textoSaldo(s: SalidaSaldo): string {
  if (s.ajuste === 0) return `${s.cuenta} ya tenía ${mxn(s.saldo_nuevo)}: no hubo cambio.`
  return `${s.cuenta}: de ${mxn(s.saldo_anterior)} a ${mxn(s.saldo_nuevo)} (ajuste de ${s.ajuste > 0 ? '+' : ''}${mxn(s.ajuste)}).`
}
