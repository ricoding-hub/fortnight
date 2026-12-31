import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import type { CicloTarjeta } from '../../../../src/dominio/cicloTarjeta.js'
import {
  conciliar,
  NATURALEZAS,
  naturalezaValida,
  soloEnPeriodo,
  type FilaExistente,
  type LineaEstado,
  type Naturaleza,
  type ResultadoLinea,
  type TipoCuenta,
} from '../../../../src/dominio/conciliacion.js'
import { addDays, fromKey, toKey } from '../../../../src/dominio/fechas.js'
import {
  cicloSugerido,
  nombrePlan,
  planearMsi,
  type CicloSugerido,
  type CorreccionMsi,
  type PlanEstado,
  type PlanExistente,
  type ResultadoMsi,
} from '../../../../src/dominio/msiImport.js'
import { claveComercio, emparejarPropios } from '../../../../src/dominio/comercios.js'
import { siNo } from '../esquemas.js'
import { reglasDe } from './identificar.js'
import { ErrorHerramienta, esquemaFecha, esquemaMonto, falla, listarCategorias, normal, SOLO_LECTURA } from './escritura.js'

/**
 * Importar un estado de cuenta: propuesta → confirmación → (deshacer).
 *
 * El modelo lee el PDF o la captura y manda los renglones con monto positivo y
 * su naturaleza; aquí se concilian contra lo que ya hay (src/dominio) y se
 * guarda una propuesta. Nada se escribe hasta `confirmar_propuesta`, que manda
 * todo a la RPC `aplicar_propuesta` (migración 046): una sola transacción, con
 * el token del usuario. Sin service role.
 */

const MONTO_MAXIMO = 10_000_000
export const MAX_RENGLONES = 500
export const MAX_MSI = 60

const saldo = z.number().min(-MONTO_MAXIMO).max(MONTO_MAXIMO)
const noNegativo = z.number().min(0).max(MONTO_MAXIMO)

export const entradaImportar = z.object({
  cuenta_id: z.string().uuid().describe('La cuenta de Fortnight del estado (listar_cuentas)'),
  parcial: siNo
    .optional()
    .describe(
      'true si NO es un estado de cuenta completo: capturas o movimientos sueltos, o un periodo de tarjeta que todavía no corta. No crea el estado de cuenta ni toca el ciclo ni los MSI. fecha_corte es el último día que cubren',
    ),
  resumen: z
    .object({
      periodo_inicio: esquemaFecha.optional(),
      fecha_corte: esquemaFecha.describe('Fin del periodo. En tarjeta, la fecha de corte que imprime el banco'),
      fecha_limite: esquemaFecha.optional().describe('Fecha límite de pago (tarjeta)'),
      saldo_total: saldo
        .optional()
        .describe(
          'Tarjeta: «saldo deudor total» (lo revolvente más el capital de MSI aún por facturar; negativo si hay saldo a favor). Débito: saldo final. Obligatorio salvo con parcial: si la captura no lo dice, se conserva el de Fortnight',
        ),
      saldo_anterior: saldo.optional(),
      pago_sin_intereses: noNegativo.optional().describe('Como lo imprime el banco (con su piso de 0)'),
      pago_minimo: noNegativo.optional(),
      pago_minimo_mas_msi: noNegativo.optional().describe('«Pago mínimo + compras y cargos diferidos a meses»'),
      cargos_msi: noNegativo.optional().describe('Mensualidades MSI cobradas en este periodo («cargos y compras a meses, capital»)'),
      saldo_msi: noNegativo.optional().describe('«Saldo cargos a meses» como lo imprime el banco'),
      limite_credito: noNegativo.optional(),
    })
    .describe('Cifras del encabezado y del resumen del estado'),
  movimientos: z
    .array(
      z.object({
        fecha: esquemaFecha.describe('Fecha de operación'),
        fecha_cargo: esquemaFecha.optional(),
        descripcion: z.string().trim().min(1).max(200),
        monto: esquemaMonto.describe('Siempre positivo; el signo sale de la naturaleza'),
        naturaleza: z
          .enum(NATURALEZAS)
          .describe(
            'compra | compra_msi (compra que se fue a meses) | pago (a la tarjeta) | reembolso | abono (bonificación, reverso) | interes | comision | iva | transferencia_propia (disposición o traspaso a otra cuenta tuya) | msi_mensualidad (nunca se registra) | cargo | deposito',
          ),
        categoria: z.string().max(80).optional().describe('Nombre de una categoría de listar_categorias (opcional)'),
      }),
    )
    .max(MAX_RENGLONES)
    .describe('Todos los renglones del estado, sin sublíneas ni totales'),
  msi: z
    .array(
      z.object({
        descripcion: z.string().trim().min(1).max(200),
        fecha_compra: esquemaFecha,
        monto_original: esquemaMonto,
        meses: z.number().int().min(1).max(120),
        mensualidad: esquemaMonto,
        mensualidad_actual: z.number().int().min(0).max(120).describe('Número de la mensualidad que se cobra EN ESTE corte (0 si ninguna)'),
        saldo_tras_corte: noNegativo.describe('Capital que se sigue debiendo DESPUÉS de este corte'),
        tasa_cero: z.boolean().optional(),
        linea_compra: z.number().int().min(0).optional().describe('Índice del renglón con la compra, si el estado la lista'),
      }),
    )
    .max(MAX_MSI)
    .default([])
    .describe('La tabla de compras a meses, normalizada'),
})
export type EntradaImportar = z.infer<typeof entradaImportar>

export const entradaConfirmar = z.object({
  propuesta_id: z.string().uuid(),
  excluir: z.array(z.number().int().min(0)).max(MAX_RENGLONES).optional().describe('Renglones nuevos que el usuario NO quiere importar'),
  incluir_dudosos: z.array(z.number().int().min(0)).max(MAX_RENGLONES).optional().describe('Posibles duplicados que el usuario confirmó que SÍ son nuevos'),
  ajustar_saldo: siNo.optional().describe('Ajustar para que el saldo al corte sea el del banco (por omisión, sí)'),
  conservar_saldo_actual: siNo.optional().describe('Si el usuario fijó su saldo después del corte, conservarlo (por omisión, sí)'),
  activar_estado_de_cuenta: siNo.optional().describe('Tarjeta: activar «Calcular mi estado de cuenta» con las cifras del banco'),
  corregir_ciclo: siNo.optional().describe('Tarjeta: poner el día de corte y de pago que dice el banco'),
  corregir_msi: siNo.optional().describe('Poner a los planes de MSI ya registrados el total, los meses y la fecha que dice el banco (conserva el nombre del usuario)'),
  cuenta_pagos: z.string().uuid().optional().describe('Cuenta de donde salieron los pagos a la tarjeta (crea la transferencia completa)'),
  cuenta_transferencias: z.string().uuid().optional().describe('Cuenta propia a la que llegaron las transferencias propias'),
  transferencias_sin_destino: siNo
    .optional()
    .describe('Registrar sólo esta mitad de las transferencias propias: no cuentan como gasto y no se toca la otra cuenta. Úsala si el usuario ya tiene al día el saldo de la otra'),
  unir_entre_cuentas: siNo
    .optional()
    .describe('Unir los renglones de entre_cuentas con el movimiento que ya está en la otra cuenta (por omisión, sí; los dudosos nunca)'),
})
export type EntradaConfirmar = z.infer<typeof entradaConfirmar>

export const entradaPropuestaId = z.object({ propuesta_id: z.string().uuid() })

/* ── Salidas ─────────────────────────────────────────────────────────────── */

const renglonCorto = z.object({ i: z.number(), fecha: z.string(), descripcion: z.string(), monto: z.number() })
export const salidaImportar = z.object({
  propuesta_id: z.string(),
  cuenta: z.string(),
  corte: z.string(),
  vence_en: z.string(),
  conteo: z.object({
    renglones: z.number(),
    nuevos: z.number(),
    coinciden: z.number(),
    ya_importados: z.number(),
    posibles_duplicados: z.number(),
    mensualidades_msi: z.number(),
  }),
  nuevos: z.array(z.number()).describe('Índices de los renglones que se crearían'),
  coinciden: z.array(z.number()).describe('Índices que ya estaban en Fortnight (no se crean)'),
  entre_cuentas: z
    .array(z.object({ i: z.number(), cuenta: z.string(), fecha: z.string(), monto: z.number(), descripcion: z.string().nullable(), dudoso: z.boolean() }))
    .describe('Renglones nuevos que son la otra mitad de algo que ya está en otra cuenta del usuario: al confirmar se unen y no cuentan como gasto'),
  categorias: z
    .object({ por_regla: z.number(), sin_categoria: z.number() })
    .describe('Gastos nuevos con la categoría que el usuario ya eligió para ese comercio, y los que quedarían por identificar'),
  posibles_duplicados: z.array(renglonCorto.extend({ parecido_a: z.object({ fecha: z.string(), descripcion: z.string().nullable(), monto: z.number() }) })),
  solo_en_fortnight: z.array(z.object({ fecha: z.string(), descripcion: z.string().nullable(), monto: z.number() })).describe('Del periodo, no vienen en el estado. Nunca se borran'),
  msi: z.array(
    z.object({
      i: z.number(),
      nombre: z.string().describe('El nombre en Fortnight (al ligar, el que puso el usuario)'),
      en_el_banco: z.string().describe('Cómo lo llama el estado de cuenta'),
      accion: z.enum(['ligar', 'crear', 'terminado']),
      cargo: z.number().nullable(),
      falta_tras_corte: z.number().describe('Capital que falta después de este corte, según el banco'),
      correccion: z.object({ total: z.number(), mensual: z.number(), meses: z.number(), inicio: z.string() }).nullable().describe('Lo que cambiaría con corregir_msi'),
      avisos: z.array(z.string()),
    }),
  ),
  saldo: z.object({
    actual: z.number(),
    al_corte_en_fortnight: z.number().describe('Hoy, antes de importar'),
    al_corte_banco: z.number(),
    ajuste: z.number().describe('Lo que se ajustaría con fecha del corte'),
    hoy_despues: z.number().describe('Saldo de hoy si se confirma con las opciones por omisión'),
    conserva_saldo_fijado: z.string().nullable().describe('Fecha del saldo que fijaste después del corte (se conserva), o null'),
  }),
  ciclo_sugerido: z
    .object({ cut_day: z.number(), payment_due_day: z.number().nullable(), payment_grace_days: z.number().nullable() })
    .nullable()
    .describe('El ciclo del banco cuando no coincide con el de la tarjeta (corregir_ciclo)'),
  requiere: z.object({
    cuenta_transferencias: z.boolean(),
    cuenta_pagos_sugerida: z.boolean(),
    corregir_msi_sugerido: z.boolean().describe('Hay planes registrados que no dicen lo mismo que el banco'),
  }),
  avisos: z.array(z.string()),
})
export type SalidaImportar = z.infer<typeof salidaImportar>

export const salidaConfirmar = z.object({
  propuesta_id: z.string(),
  creados: z.number(),
  ligados: z.number(),
  msi_creados: z.number(),
  msi_ligados: z.number(),
  msi_corregidos: z.number(),
  ajuste: z.number(),
  compensacion: z.number(),
  saldo_nuevo: z.number().nullable(),
  estado_guardado: z.boolean(),
})
export type SalidaConfirmar = z.infer<typeof salidaConfirmar>

export const salidaPropuesta = z.object({
  propuesta_id: z.string(),
  estado: z.enum(['pendiente', 'aplicada', 'descartada', 'deshecha']),
  vence_en: z.string(),
  resumen: salidaImportar.nullable(),
})

export const salidaDeshacer = z.object({ propuesta_id: z.string(), borrados: z.number(), saldo_nuevo: z.number().nullable() })

/* ── Lógica pura: la propuesta ───────────────────────────────────────────── */

export interface CuentaImportar {
  id: string
  name: string
  type: TipoCuenta
  balance: number
  source?: string | null
  cut_day?: number | null
  payment_due_day?: number | null
  payment_grace_days?: number | null
}

export interface ContextoPropuesta {
  cuenta: CuentaImportar
  /** Filas de la cuenta en la ventana del estado (±5 días). */
  existentes: FilaExistente[]
  /** Suma de los movimientos posteriores al corte (para el saldo al corte). */
  despuesDelCorte: number
  /** Fecha del último saldo fijado a mano después del corte, si hay. */
  observacion: string | null
  planes: PlanExistente[]
  categorias: { id: string; nombre: string; tipo: 'fijo' | 'variable' | 'ingreso' }[]
  /** comercio → categoría: lo que el usuario ya eligió (comercio_reglas). */
  reglas?: ReadonlyMap<string, string>
  /** Las demás cuentas del usuario y sus movimientos sueltos en la ventana. */
  otrasCuentas?: { id: string; name: string; type: TipoCuenta }[]
  sueltos?: (FilaExistente & { account_id: string; category_id: string | null })[]
}

export interface RenglonPlan {
  i: number
  clave: string
  estado: ResultadoLinea['estado']
  monto: number | null
  fecha: string
  descripcion: string
  naturaleza: Naturaleza
  categoria_id: string | null
  fila_id?: string
  reclamar?: boolean
  /** La otra mitad, que ya está en otra cuenta del usuario. */
  par?: { fila_id: string; dudoso: boolean }
}

export interface PlanImportacion {
  version: 1
  cuenta: { id: string; tipo: TipoCuenta; nombre: string }
  corte: string
  objetivo: number
  renglones: RenglonPlan[]
  msi: ResultadoMsi[]
  estado: Record<string, unknown> | null
  ciclo_sugerido: CicloSugerido | null
  resumen?: SalidaImportar
}

const r2 = (n: number) => Math.round(n * 100) / 100
const suma = (xs: number[]) => r2(xs.reduce((s, x) => s + x, 0))

/** Valida lo que el esquema no puede: tipo de cuenta, fechas, índices. */
export function validarEntrada(e: EntradaImportar, tipo: TipoCuenta, hoy: string): void {
  const corte = e.resumen.fecha_corte
  if (e.resumen.saldo_total == null && !e.parcial) {
    throw new ErrorHerramienta('Falta saldo_total. Si no es un estado de cuenta completo, manda parcial: true.')
  }
  if (e.parcial && e.msi.length > 0) {
    throw new ErrorHerramienta('Con parcial: true no se importan compras a meses: llegan con el estado de cuenta. Manda msi vacío.')
  }
  if (corte > hoy) throw new ErrorHerramienta(`La fecha de corte ${corte} es futura (hoy es ${hoy}).`)
  e.movimientos.forEach((m, i) => {
    if (!naturalezaValida(tipo, m.naturaleza)) {
      throw new ErrorHerramienta(`Renglón ${i}: «${m.naturaleza}» sólo existe en tarjetas de crédito.`)
    }
    if (m.fecha > hoy) throw new ErrorHerramienta(`Renglón ${i}: la fecha ${m.fecha} es futura.`)
  })
  if (tipo === 'debit' && e.msi.length > 0) throw new ErrorHerramienta('Una cuenta de débito no tiene compras a meses.')
  e.msi.forEach((p, k) => {
    if (p.linea_compra != null) {
      const l = e.movimientos[p.linea_compra]
      if (!l || l.naturaleza !== 'compra_msi') {
        throw new ErrorHerramienta(`MSI ${k}: linea_compra ${p.linea_compra} debe apuntar a un renglón con naturaleza compra_msi.`)
      }
    }
    if (p.mensualidad_actual > p.meses) throw new ErrorHerramienta(`MSI ${k}: la mensualidad ${p.mensualidad_actual} pasa de ${p.meses} meses.`)
  })
}

function resolverCategoria(texto: string | undefined, sube: boolean, tipo: TipoCuenta, cats: ContextoPropuesta['categorias']): string | null {
  if (!texto) return null
  const ingreso = tipo === 'debit' && sube
  const buscada = normal(texto)
  const c = cats.find((x) => (x.id === texto || normal(x.nombre) === buscada) && (ingreso ? x.tipo === 'ingreso' : true))
  return c?.id ?? null
}

/** Naturalezas que son un gasto: llevan categoría y pueden quedar por identificar. */
const ES_GASTO: ReadonlySet<Naturaleza> = new Set<Naturaleza>(['compra', 'compra_msi', 'cargo', 'interes', 'comision', 'iva'])

/**
 * Los renglones nuevos cuya otra mitad ya está en otra cuenta del usuario (el
 * pago que salió de débito y entró a la tarjeta). Marca `par` en cada uno.
 */
function paresConOtrasCuentas(renglones: RenglonPlan[], ctx: ContextoPropuesta): SalidaImportar['entre_cuentas'] {
  const { cuenta, otrasCuentas = [], sueltos = [] } = ctx
  if (!otrasCuentas.length || !sueltos.length) return []
  const cuentas = new Map([cuenta, ...otrasCuentas].map((c) => [c.id, c]))
  const nuevos = renglones.filter((r) => r.estado === 'nuevo' && r.monto != null)
  const propios = nuevos.map((r) => ({
    id: `r:${r.i}`,
    account_id: cuenta.id,
    amount: r.monto!,
    date: r.fecha,
    description: r.descripcion,
    type: 'transaction',
    // Una compra o un interés con categoría no es un traspaso.
    category_id: r.naturaleza === 'pago' || r.naturaleza === 'transferencia_propia' ? null : r.categoria_id,
    transfer_id: null,
  }))
  const salida: SalidaImportar['entre_cuentas'] = []
  // Pares entre dos cuentas ajenas a este estado no son asunto suyo, pero sí
  // ocupan su lugar: se calculan todos y se toman los que tocan un renglón.
  for (const p of emparejarPropios([...propios, ...sueltos], cuentas)) {
    const lados = [p.salida, p.entrada]
    const mio = lados.find((m) => m.id.startsWith('r:'))
    const otro = lados.find((m) => !m.id.startsWith('r:'))
    if (!mio || !otro) continue
    const r = nuevos.find((x) => `r:${x.i}` === mio.id)!
    r.par = { fila_id: otro.id, dudoso: p.dudoso }
    salida.push({ i: r.i, cuenta: cuentas.get(otro.account_id)?.name ?? '', fecha: otro.date, monto: Math.abs(Number(otro.amount)), descripcion: otro.description, dudoso: p.dudoso })
  }
  return salida.sort((a, b) => a.i - b.i)
}

/** Arma la propuesta (lo que se haría) sin escribir nada. */
export function armarPropuesta(e: EntradaImportar, ctx: ContextoPropuesta, propuestaId: string, venceEn: string): PlanImportacion {
  const { cuenta } = ctx
  const corte = e.resumen.fecha_corte
  const lineas: LineaEstado[] = e.movimientos.map((m) => ({
    fecha: m.fecha,
    fecha_cargo: m.fecha_cargo ?? null,
    descripcion: m.descripcion,
    monto: m.monto,
    naturaleza: m.naturaleza,
  }))
  const conc = conciliar(cuenta.id, cuenta.type, lineas, ctx.existentes)
  const filas = new Map(ctx.existentes.map((f) => [f.id, f]))

  let porRegla = 0
  const renglones: RenglonPlan[] = conc.lineas.map((l) => {
    const m = e.movimientos[l.i]
    // Lo que el usuario ya eligió para este comercio gana sobre lo que supuso la IA.
    const deRegla = ES_GASTO.has(m.naturaleza) ? ctx.reglas?.get(claveComercio(m.descripcion)) : undefined
    const regla = deRegla && ctx.categorias.some((c) => c.id === deRegla && c.tipo !== 'ingreso') ? deRegla : null
    if (regla && l.estado === 'nuevo') porRegla++
    return {
      i: l.i,
      clave: l.clave,
      estado: l.estado,
      monto: l.monto,
      fecha: m.fecha,
      descripcion: m.descripcion,
      naturaleza: m.naturaleza,
      categoria_id: regla ?? resolverCategoria(m.categoria, (l.monto ?? 0) > 0, cuenta.type, ctx.categorias),
      ...(l.fila_id ? { fila_id: l.fila_id } : {}),
      ...(l.reclamar ? { reclamar: true } : {}),
    }
  })

  const entreCuentas = paresConOtrasCuentas(renglones, ctx)

  // El MSI se calcula con el ciclo REAL del banco (el configurado puede estar mal).
  const sugerido = cuenta.type === 'credit' && !e.parcial && e.resumen.fecha_limite ? cicloSugerido(corte, e.resumen.fecha_limite) : null
  const ciclo: CicloTarjeta | null =
    cuenta.type === 'credit'
      ? {
          type: 'credit',
          cut_day: sugerido?.cut_day ?? fromKey(corte).getDate(),
          payment_due_day: sugerido ? sugerido.payment_due_day : (cuenta.payment_due_day ?? null),
          payment_grace_days: sugerido ? sugerido.payment_grace_days : (cuenta.payment_grace_days ?? null),
        }
      : null
  const msi = planearMsi({
    cuentaId: cuenta.id,
    ciclo,
    corte,
    planes: e.msi as PlanEstado[],
    existentes: ctx.planes,
    lineas: conc.lineas,
    fechaDeLinea: (i) => e.movimientos[i]?.fecha ?? null,
    filas: new Map(ctx.existentes.map((f) => [f.id, { type: f.type, installment_id: f.installment_id ?? null }])),
  })

  // Una compra a meses cuyo plan ya existe no se vuelve a crear: el plan ya tiene su cargo.
  // (Si no lo tenía, el renglón ES su cargo y se queda como nuevo.)
  const comprasDePlanLigado = new Set(
    msi
      .filter((p) => p.accion === 'ligar' && !p.cargo)
      .map((p) => e.msi[p.i].linea_compra)
      .filter((x): x is number => x != null),
  )
  for (const r of renglones) {
    if (comprasDePlanLigado.has(r.i) && (r.estado === 'nuevo' || r.estado === 'posible_duplicado')) r.estado = 'coincide'
  }

  // Lo que movería el saldo con las opciones por omisión (sin dudosos).
  const nuevos = renglones.filter((r) => r.estado === 'nuevo')
  const cargosCalculados = msi.filter((p) => p.accion === 'crear' && p.cargo?.origen === 'calculado').map((p) => p.cargo!.monto)
  const insertado = suma([...nuevos.map((r) => r.monto ?? 0), ...cargosCalculados])
  const balance = r2(cuenta.balance)
  const alCorteHoy = r2(balance - ctx.despuesDelCorte)
  // Movimientos sueltos sin saldo: explican el que ya hay, no lo mueven.
  const objetivo = r2(e.resumen.saldo_total ?? alCorteHoy)
  const ajuste = r2(objetivo - (alCorteHoy + insertado))
  const hoyDespues = ctx.observacion ? balance : r2(balance + insertado + ajuste)

  const avisos: string[] = []
  const dudosos = renglones.filter((r) => r.estado === 'posible_duplicado')
  if (dudosos.length) avisos.push(`${dudosos.length} renglón(es) parecen duplicados de algo que ya tenías: no se importan salvo que el usuario lo pida (incluir_dudosos).`)
  for (const l of conc.lineas) {
    if (l.mensualidad_registrada) {
      const f = filas.get(l.mensualidad_registrada)
      avisos.push(`La mensualidad del renglón ${l.i} ya estaba registrada como gasto${f ? ` (${f.date}, ${f.description ?? 'sin descripción'})` : ''}: el MSI contaría doble. Considera borrarla en la app.`)
    }
  }
  if (e.parcial) avisos.push('Son movimientos sueltos: no se guarda un estado de cuenta ni cambian el ciclo o los MSI. Cuando llegue el estado completo, impórtalo: lo que ya esté no se duplica.')
  if (e.parcial && e.resumen.saldo_total == null && nuevos.length) avisos.push('Sin saldo del banco se conserva el de Fortnight: los movimientos explican el saldo que ya tenías.')
  if (e.parcial && e.movimientos.some((m) => m.naturaleza === 'compra_msi')) avisos.push('Las compras a meses entran como compra normal; su plan se crea al importar el estado de cuenta.')
  if (entreCuentas.length) avisos.push(`${entreCuentas.length} renglón(es) son la otra mitad de algo que ya está en otra cuenta del usuario: se unen para no contarlos como gasto.`)
  const sinPar = (r: RenglonPlan) => !r.par || r.par.dudoso
  const transferencias = renglones.some((r) => r.naturaleza === 'transferencia_propia' && r.estado === 'nuevo' && sinPar(r))
  if (transferencias) {
    avisos.push('Hay transferencias entre cuentas propias: confirma con cuenta_transferencias (la cuenta que recibió el dinero; su saldo sube) o con transferencias_sin_destino si esa cuenta ya está al día.')
  }
  const pagos = renglones.some((r) => r.naturaleza === 'pago' && r.estado === 'nuevo' && sinPar(r))
  if (pagos) avisos.push('Hay pagos que no estaban registrados: si el usuario dice de qué cuenta salieron, confirma con cuenta_pagos para registrar la transferencia completa.')
  const billed = e.msi.filter((p) => p.mensualidad_actual > 0)
  if (e.resumen.cargos_msi != null && e.msi.length > 0) {
    const s = suma(billed.map((p) => p.mensualidad))
    if (Math.abs(s - e.resumen.cargos_msi) > 0.05) avisos.push(`Las mensualidades de la tabla de MSI suman ${s.toFixed(2)} y el resumen dice ${e.resumen.cargos_msi.toFixed(2)}: revisa la extracción.`)
  }
  if (e.resumen.saldo_msi != null && e.msi.length > 0) {
    const sin = suma(e.msi.map((p) => p.saldo_tras_corte))
    const con = suma(e.msi.map((p) => p.saldo_tras_corte + (p.mensualidad_actual > 0 ? p.mensualidad : 0)))
    if (Math.abs(sin - e.resumen.saldo_msi) > 0.05 && Math.abs(con - e.resumen.saldo_msi) > 0.05) {
      avisos.push(`El saldo pendiente de MSI (${sin.toFixed(2)}) no cuadra con «saldo cargos a meses» (${e.resumen.saldo_msi.toFixed(2)}): revisa saldo_tras_corte.`)
    }
  }
  for (const p of msi) for (const a of p.avisos) avisos.push(`MSI «${p.nombre}»: ${a}`)
  if (Math.abs(ajuste) >= 0.01) {
    avisos.push(
      `Después de importar, el saldo al corte en Fortnight quedaría ${Math.abs(ajuste).toFixed(2)} ${ajuste > 0 ? 'abajo' : 'arriba'} del banco; se ajusta con fecha del corte (ajustar_saldo).`,
    )
  }

  const cambiaCiclo =
    sugerido &&
    (sugerido.cut_day !== cuenta.cut_day ||
      (sugerido.payment_due_day ?? null) !== (cuenta.payment_due_day ?? null) ||
      (sugerido.payment_grace_days ?? null) !== (cuenta.payment_grace_days ?? null))
  if (cambiaCiclo) {
    avisos.push(
      `El banco corta el ${sugerido!.cut_day} y la fecha límite ${sugerido!.payment_due_day ? `es el día ${sugerido!.payment_due_day}` : `llega ${sugerido!.payment_grace_days} días después`}; la tarjeta tiene otro ciclo (corregir_ciclo).`,
    )
  }

  const estado =
    cuenta.type === 'credit' && !e.parcial
      ? {
          cut_date: corte,
          due_date: e.resumen.fecha_limite ?? null,
          period_start: e.resumen.periodo_inicio ?? null,
          no_interest_amount: e.resumen.pago_sin_intereses ?? null,
          min_amount: e.resumen.pago_minimo_mas_msi ?? e.resumen.pago_minimo ?? null,
          statement_balance: objetivo,
          previous_balance: e.resumen.saldo_anterior ?? null,
          msi_pending: e.msi.length ? suma(e.msi.map((p) => p.saldo_tras_corte)) : null,
          credit_limit: e.resumen.limite_credito ?? null,
        }
      : null

  const corto = (r: RenglonPlan) => ({ i: r.i, fecha: r.fecha, descripcion: r.descripcion, monto: r.monto ?? 0 })
  const resumen: SalidaImportar = {
    propuesta_id: propuestaId,
    cuenta: cuenta.name,
    corte,
    vence_en: venceEn,
    conteo: {
      renglones: renglones.length,
      nuevos: nuevos.length,
      coinciden: renglones.filter((r) => r.estado === 'coincide').length,
      ya_importados: renglones.filter((r) => r.estado === 'ya_importado').length,
      posibles_duplicados: dudosos.length,
      mensualidades_msi: renglones.filter((r) => r.estado === 'mensualidad_msi').length,
    },
    nuevos: nuevos.map((r) => r.i),
    coinciden: renglones.filter((r) => r.estado === 'coincide' || r.estado === 'ya_importado').map((r) => r.i),
    entre_cuentas: entreCuentas,
    categorias: { por_regla: porRegla, sin_categoria: nuevos.filter((r) => ES_GASTO.has(r.naturaleza) && !r.categoria_id && sinPar(r)).length },
    posibles_duplicados: dudosos.slice(0, 60).map((r) => {
      const f = filas.get(r.fila_id!)
      return { ...corto(r), parecido_a: { fecha: f?.date ?? '', descripcion: f?.description ?? null, monto: Number(f?.amount ?? 0) } }
    }),
    solo_en_fortnight: soloEnPeriodo(conc.solo_en_fortnight, e.resumen.periodo_inicio ?? toKey(addDays(fromKey(corte), -31)), corte)
      .slice(0, 40)
      .map((f) => ({ fecha: f.date, descripcion: f.description, monto: Number(f.amount) })),
    msi: msi.map((p) => ({
      i: p.i,
      nombre: p.nombre,
      en_el_banco: nombrePlan(e.msi[p.i].descripcion),
      accion: p.accion,
      cargo: p.cargo?.monto ?? null,
      falta_tras_corte: r2(e.msi[p.i].saldo_tras_corte),
      correccion: p.correccion ? { total: p.correccion.total, mensual: p.correccion.mensual, meses: p.correccion.meses, inicio: p.correccion.inicio } : null,
      avisos: p.avisos,
    })),
    saldo: {
      actual: balance,
      al_corte_en_fortnight: alCorteHoy,
      al_corte_banco: objetivo,
      ajuste,
      hoy_despues: hoyDespues,
      conserva_saldo_fijado: ctx.observacion,
    },
    ciclo_sugerido: cambiaCiclo ? sugerido : null,
    requiere: { cuenta_transferencias: transferencias, cuenta_pagos_sugerida: pagos, corregir_msi_sugerido: msi.some((p) => p.correccion) },
    avisos,
  }

  return {
    version: 1,
    cuenta: { id: cuenta.id, tipo: cuenta.type, nombre: cuenta.name },
    corte,
    objetivo,
    renglones,
    msi,
    estado,
    ciclo_sugerido: sugerido,
    resumen,
  }
}

/* ── Lógica pura: las operaciones al confirmar ───────────────────────────── */

export interface CuentaDestino {
  id: string
  name: string
  type: TipoCuenta
}

export interface ContextoConfirmar {
  cuentaPagos?: CuentaDestino | null
  cuentaTransferencias?: CuentaDestino | null
  /** Filas de las cuentas contraparte (±3 días), para no crear la otra mitad dos veces. */
  filasContraparte: FilaExistente[]
}

export interface Operaciones {
  msi_crear: Record<string, unknown>[]
  msi_ligar: { id: string; clave: string }[]
  msi_corregir: ({ id: string } & CorreccionMsi)[]
  insertar: Record<string, unknown>[]
  ligar: { id: string; clave: string }[]
  adoptar: { id: string; msi: string }[]
  transferir: { id: string; transfer: string }[]
  estado?: Record<string, unknown>
  cuenta?: Record<string, unknown>
  ajuste?: { corte: string; objetivo: number; mantener_saldo_actual: boolean }
}

/** Convierte el plan guardado y lo que eligió el usuario en las operaciones de la RPC. */
export function armarOperaciones(plan: PlanImportacion, o: EntradaConfirmar, ctx: ContextoConfirmar): Operaciones {
  const excluir = new Set(o.excluir ?? [])
  const dudosos = new Set(o.incluir_dudosos ?? [])
  const cuentaId = plan.cuenta.id
  const ops: Operaciones = { msi_crear: [], msi_ligar: [], msi_corregir: [], insertar: [], ligar: [], adoptar: [], transferir: [] }

  const planPorLinea = new Map<number, ResultadoMsi>()
  for (const p of plan.msi) if (p.accion !== 'terminado' && p.cargo?.origen === 'linea' && p.cargo.linea != null) planPorLinea.set(p.cargo.linea, p)

  const elegidos = plan.renglones.filter((r) => (r.estado === 'nuevo' && !excluir.has(r.i)) || (r.estado === 'posible_duplicado' && dudosos.has(r.i)))
  // La otra mitad ya está en otra cuenta. Lo dudoso no se une solo.
  const parDe = (r: RenglonPlan) => (o.unir_entre_cuentas !== false && r.par && !r.par.dudoso ? r.par : null)
  const necesitaDestino = elegidos.some((r) => r.naturaleza === 'transferencia_propia' && !parDe(r))
  if (necesitaDestino && !ctx.cuentaTransferencias && !o.transferencias_sin_destino) {
    throw new ErrorHerramienta(
      'Hay transferencias entre cuentas propias: pregunta al usuario a qué cuenta suya llegó el dinero y confirma con cuenta_transferencias, con transferencias_sin_destino si esa cuenta ya está al día, o exclúyelas con excluir.',
    )
  }
  if (ctx.cuentaTransferencias && (ctx.cuentaTransferencias.id === cuentaId || ctx.cuentaTransferencias.type !== 'debit')) {
    throw new ErrorHerramienta('cuenta_transferencias debe ser otra cuenta de débito tuya.')
  }
  if (ctx.cuentaPagos) {
    if (ctx.cuentaPagos.id === cuentaId) throw new ErrorHerramienta('cuenta_pagos debe ser otra cuenta.')
    if (plan.cuenta.tipo === 'credit' && ctx.cuentaPagos.type !== 'debit') throw new ErrorHerramienta('Los pagos a una tarjeta salen de una cuenta de débito.')
    if (plan.cuenta.tipo === 'debit' && ctx.cuentaPagos.type !== 'credit') throw new ErrorHerramienta('En un estado de débito, cuenta_pagos es la tarjeta que pagaste.')
  }

  // La otra mitad: si ya estaba capturada en la cuenta contraparte, se convierte; si no, se crea.
  const usadas = new Set<string>()
  const contraparteExistente = (cuenta: string, monto: number, fecha: string) =>
    ctx.filasContraparte.find(
      (f) =>
        !usadas.has(f.id) &&
        (f as FilaExistente & { account_id?: string }).account_id === cuenta &&
        Math.round(Number(f.amount) * 100) === Math.round(monto * 100) &&
        (f.type === 'transaction' || f.type === 'sync') &&
        !f.transfer_id &&
        Math.abs(fromKey(f.date).getTime() - fromKey(fecha).getTime()) <= 3 * 86_400_000,
    )

  for (const r of elegidos) {
    const base = { cuenta: cuentaId, monto: r.monto, fecha: r.fecha, descripcion: r.descripcion, clave: r.clave, categoria: r.categoria_id ?? '' }
    const planDeCompra = planPorLinea.get(r.i)
    if (planDeCompra) {
      ops.insertar.push({ ...base, tipo: 'installment', msi: planDeCompra.clave })
      continue
    }
    const par = parDe(r)
    if (par) {
      ops.insertar.push({ ...base, categoria: '', tipo: 'transfer', transfer: `t${r.i}` })
      ops.transferir.push({ id: par.fila_id, transfer: `t${r.i}` })
      usadas.add(par.fila_id)
      continue
    }
    const contraparte =
      r.naturaleza === 'transferencia_propia' ? ctx.cuentaTransferencias : r.naturaleza === 'pago' ? (ctx.cuentaPagos ?? null) : null
    if (contraparte) {
      const transfer = `t${r.i}`
      // Pago a tarjeta: las dos mitades bajan (−X). Transferencia propia: la otra cuenta recibe (+X).
      const montoPar = r.naturaleza === 'pago' ? -Math.abs(r.monto ?? 0) : Math.abs(r.monto ?? 0)
      ops.insertar.push({ ...base, categoria: '', tipo: 'transfer', transfer })
      const existente = contraparteExistente(contraparte.id, montoPar, r.fecha)
      if (existente) {
        usadas.add(existente.id)
        ops.transferir.push({ id: existente.id, transfer })
      } else {
        const descripcion = r.naturaleza === 'pago' ? `Pago a ${plan.cuenta.nombre}` : `Desde ${plan.cuenta.nombre}`
        ops.insertar.push({ cuenta: contraparte.id, monto: montoPar, fecha: r.fecha, descripcion, tipo: 'transfer', clave: `${r.clave}:par`, transfer, categoria: '' })
      }
      continue
    }
    // Dinero que sólo cambió de cuenta, sin la otra mitad: no es un gasto. En
    // débito, un pago de tarjeta sin tarjeta conocida contaba como uno.
    if (r.naturaleza === 'transferencia_propia' || (r.naturaleza === 'pago' && plan.cuenta.tipo === 'debit')) {
      ops.insertar.push({ ...base, categoria: '', tipo: 'transfer', transfer: `t${r.i}` })
      continue
    }
    ops.insertar.push({ ...base, tipo: 'transaction' })
  }

  for (const r of plan.renglones) {
    if (r.estado === 'coincide' && r.reclamar && r.fila_id) ops.ligar.push({ id: r.fila_id, clave: r.clave })
  }

  for (const p of plan.msi) {
    if (p.accion === 'ligar' && p.installment_id) {
      ops.msi_ligar.push({ id: p.installment_id, clave: p.clave })
      if (o.corregir_msi && p.correccion) ops.msi_corregir.push({ id: p.installment_id, ...p.correccion })
      if (p.cargo?.origen === 'fila' && p.cargo.fila_id) ops.adoptar.push({ id: p.cargo.fila_id, msi: p.clave })
      continue
    }
    if (p.accion !== 'crear' || !p.cargo) continue
    // La compra en la lista quedó excluida: el plan tampoco se crea.
    if (p.cargo.origen === 'linea' && !elegidos.some((r) => r.i === p.cargo!.linea)) continue
    ops.msi_crear.push({
      clave: p.clave,
      nombre: p.nombre,
      total: p.total,
      mensual: p.mensual,
      meses: p.meses,
      inicio: p.inicio,
      cero: p.cero,
      billing_offset: p.billing_offset,
    })
    if (p.cargo.origen === 'calculado') {
      ops.insertar.push({
        cuenta: cuentaId,
        monto: p.cargo.monto,
        fecha: p.cargo.fecha,
        descripcion: `${p.nombre} (MSI ${p.meses} meses)`,
        tipo: 'installment',
        clave: `edc:${p.clave}`,
        msi: p.clave,
        categoria: '',
      })
    } else if (p.cargo.origen === 'fila' && p.cargo.fila_id) {
      ops.adoptar.push({ id: p.cargo.fila_id, msi: p.clave })
    }
  }

  if (plan.estado) ops.estado = plan.estado
  if (plan.cuenta.tipo === 'credit') {
    const cuenta: Record<string, unknown> = {}
    if (o.activar_estado_de_cuenta) cuenta.track_statement = true
    if (o.corregir_ciclo && plan.ciclo_sugerido) {
      cuenta.cut_day = plan.ciclo_sugerido.cut_day
      cuenta.payment_due_day = plan.ciclo_sugerido.payment_due_day
      cuenta.payment_grace_days = plan.ciclo_sugerido.payment_grace_days
    }
    if (Object.keys(cuenta).length) ops.cuenta = cuenta
  }
  if (o.ajustar_saldo !== false) ops.ajuste = { corte: plan.corte, objetivo: plan.objetivo, mantener_saldo_actual: o.conservar_saldo_actual !== false }
  return ops
}

/* ── Entrada y salida con la base ─────────────────────────────────────────── */

async function cuentaParaImportar(sb: SupabaseClient, id: string): Promise<CuentaImportar> {
  let r = await sb
    .from('accounts')
    .select('id, name, type, balance, source, cut_day, payment_due_day, payment_grace_days')
    .eq('id', id)
    .maybeSingle()
  if (r.error && ['42703', 'PGRST204'].includes(String(r.error.code))) {
    r = (await sb.from('accounts').select('id, name, type, balance, cut_day, payment_due_day').eq('id', id).maybeSingle()) as typeof r
  }
  if (r.error) falla('leer la cuenta', r.error)
  const c = r.data as (Omit<CuentaImportar, 'balance'> & { balance: unknown }) | null
  if (!c) throw new ErrorHerramienta('No encontré esa cuenta. Usa listar_cuentas para ver los ids.')
  if (c.source === 'syncfy') throw new ErrorHerramienta(`${c.name} se sincroniza con el banco: sus movimientos llegan solos.`)
  return { ...c, balance: Number(c.balance) || 0 }
}

const COLS_FILA = 'id, account_id, amount, date, description, type, external_id, installment_id, transfer_id'

async function filasEntre(sb: SupabaseClient, cuentas: string[], desde: string, hasta: string): Promise<FilaExistente[]> {
  const r = await sb.from('transactions').select(COLS_FILA).in('account_id', cuentas).gte('date', desde).lte('date', hasta).order('date', { ascending: true }).range(0, 4999)
  if (r.error) falla('leer los movimientos', r.error)
  return ((r.data ?? []) as Record<string, unknown>[]).map((f) => ({
    ...(f as unknown as FilaExistente),
    amount: Number(f.amount),
    date: String(f.date).slice(0, 10),
  }))
}

async function planesDe(sb: SupabaseClient, cuentaId: string): Promise<PlanExistente[]> {
  const cols = 'id, name, total_amount, monthly_amount, months_total, months_paid, start_date, created_at, status, month_status, billing_offset'
  let r = await sb.from('installments').select(`${cols}, clave`).eq('account_id', cuentaId)
  if (r.error && ['42703', 'PGRST204'].includes(String(r.error.code))) r = (await sb.from('installments').select(cols).eq('account_id', cuentaId)) as typeof r
  if (r.error) falla('leer los MSI', r.error)
  const planes = (r.data ?? []) as PlanExistente[]
  if (planes.length === 0) return planes
  // ¿Cuáles ya tienen su capital en la tarjeta? Los que no, reciben la compra de la lista.
  const c = await sb
    .from('transactions')
    .select('installment_id')
    .in('installment_id', planes.map((p) => p.id))
    .eq('type', 'installment')
  if (c.error) falla('leer los cargos de MSI', c.error)
  const conCargo = new Set(((c.data ?? []) as { installment_id: string }[]).map((x) => x.installment_id))
  return planes.map((p) => ({ ...p, tiene_cargo: conCargo.has(p.id) }))
}

async function otrasCuentasDe(sb: SupabaseClient, menos: string): Promise<{ id: string; name: string; type: TipoCuenta }[]> {
  const r = await sb.from('accounts').select('id, name, type').neq('id', menos)
  if (r.error) falla('leer las cuentas', r.error)
  return ((r.data ?? []) as { id: string; name: string; type: TipoCuenta }[]).filter((c) => c.id !== menos)
}

/** Movimientos de otras cuentas que nadie ha explicado: sin categoría ni pareja. */
async function sueltosDe(sb: SupabaseClient, cuentas: string[], desde: string, hasta: string) {
  const r = await sb
    .from('transactions')
    .select(`${COLS_FILA}, category_id`)
    .in('account_id', cuentas)
    .in('type', ['transaction', 'sync'])
    .is('category_id', null)
    .gte('date', desde)
    .lte('date', hasta)
    .order('date', { ascending: true })
    .range(0, 1999)
  if (r.error) falla('leer los movimientos', r.error)
  return ((r.data ?? []) as Record<string, unknown>[])
    .map((f) => ({ ...(f as unknown as FilaExistente & { account_id: string; category_id: string | null }), amount: Number(f.amount), date: String(f.date).slice(0, 10) }))
    .filter((f) => !f.transfer_id && !f.category_id)
}

export async function importarEstadoDeCuenta(sb: SupabaseClient, clientId: string | null, hoy: string, e: EntradaImportar): Promise<SalidaImportar> {
  const cuenta = await cuentaParaImportar(sb, e.cuenta_id)
  validarEntrada(e, cuenta.type, hoy)
  const corte = e.resumen.fecha_corte
  const fechas = [corte, ...e.movimientos.map((m) => m.fecha), ...(e.resumen.periodo_inicio ? [e.resumen.periodo_inicio] : [])].sort()
  const desde = toKey(addDays(fromKey(fechas[0]), -5))
  const hasta = toKey(addDays(fromKey(corte), 5))

  const [existentes, posteriores, planes, { categorias }, reglas, otrasCuentas] = await Promise.all([
    filasEntre(sb, [cuenta.id], desde, hasta),
    filasEntre(sb, [cuenta.id], toKey(addDays(fromKey(corte), 1)), '9999-12-31'),
    cuenta.type === 'credit' ? planesDe(sb, cuenta.id) : Promise.resolve([] as PlanExistente[]),
    listarCategorias(sb),
    reglasDe(sb),
    otrasCuentasDe(sb, cuenta.id),
  ])
  const sueltos = otrasCuentas.length ? await sueltosDe(sb, otrasCuentas.map((c) => c.id), desde, hasta) : []
  const observacion =
    posteriores
      .filter((f) => f.type === 'adjustment' && !f.installment_id && !(f.external_id ?? '').startsWith('edc:'))
      .map((f) => f.date)
      .sort()
      .pop() ?? null

  const ins = await sb
    .from('mcp_propuestas')
    .insert({ tipo: 'estado_cuenta', account_id: cuenta.id, client_id: clientId, entrada: e, plan: {} })
    .select('id, vence_en')
    .single()
  if (ins.error) {
    if (ins.error.code === '42501') throw new ErrorHerramienta(SOLO_LECTURA)
    falla('guardar la propuesta', ins.error)
  }
  const { id, vence_en } = ins.data as { id: string; vence_en: string }

  const plan = armarPropuesta(e, { cuenta, existentes, despuesDelCorte: suma(posteriores.map((f) => f.amount)), observacion, planes, categorias, reglas, otrasCuentas, sueltos }, id, String(vence_en))
  const up = await sb.from('mcp_propuestas').update({ plan }).eq('id', id)
  if (up.error) falla('guardar la propuesta', up.error)
  return plan.resumen!
}

const ERRORES_RPC: Record<string, string> = {
  propuesta_no_encontrada: 'No encontré esa propuesta. Vuelve a importar el estado.',
  propuesta_vencida: 'La propuesta venció (duran 24 horas). Vuelve a importar el estado.',
  propuesta_aplicada: 'Esa propuesta ya se aplicó. Si hay que repetirla, vuelve a importar: lo que ya existe no se duplica.',
  propuesta_descartada: 'Esa propuesta se descartó. Vuelve a importar el estado.',
  propuesta_deshecha: 'Esa propuesta ya se deshizo.',
  propuesta_pendiente: 'Esa propuesta todavía no se aplica: no hay nada que deshacer.',
  propuesta_posterior: 'Después de ésa importaste otro estado de la misma cuenta. Deshaz primero el más reciente (listar_propuestas).',
}

function fallaRpc(accion: string, error: { code?: string | null; message?: string | null }): never {
  const clave = String(error.message ?? '').trim()
  if (ERRORES_RPC[clave]) throw new ErrorHerramienta(ERRORES_RPC[clave])
  falla(accion, error)
}

async function leerPropuesta(sb: SupabaseClient, id: string) {
  const r = await sb.from('mcp_propuestas').select('id, estado, vence_en, plan, account_id').eq('id', id).maybeSingle()
  if (r.error) falla('leer la propuesta', r.error)
  if (!r.data) throw new ErrorHerramienta(ERRORES_RPC.propuesta_no_encontrada)
  return r.data as { id: string; estado: string; vence_en: string; plan: PlanImportacion; account_id: string }
}

async function cuentaDestino(sb: SupabaseClient, id: string | undefined): Promise<CuentaDestino | null> {
  if (!id) return null
  const r = await sb.from('accounts').select('id, name, type').eq('id', id).maybeSingle()
  if (r.error) falla('leer la cuenta', r.error)
  if (!r.data) throw new ErrorHerramienta('No encontré la cuenta de origen o destino. Usa listar_cuentas.')
  return r.data as CuentaDestino
}

export async function confirmarPropuesta(sb: SupabaseClient, e: EntradaConfirmar): Promise<SalidaConfirmar> {
  const p = await leerPropuesta(sb, e.propuesta_id)
  if (p.estado !== 'pendiente') throw new ErrorHerramienta(ERRORES_RPC[`propuesta_${p.estado}`] ?? 'La propuesta no está pendiente.')
  const plan = p.plan
  const [cuentaPagos, cuentaTransferencias] = await Promise.all([cuentaDestino(sb, e.cuenta_pagos), cuentaDestino(sb, e.cuenta_transferencias)])
  const contrapartes = [cuentaPagos?.id, cuentaTransferencias?.id].filter((x): x is string => !!x)
  const fechas = plan.renglones.map((r) => r.fecha).sort()
  const filasContraparte =
    contrapartes.length && fechas.length
      ? await filasEntre(sb, contrapartes, toKey(addDays(fromKey(fechas[0]), -3)), toKey(addDays(fromKey(fechas[fechas.length - 1]), 3)))
      : []
  const ops = armarOperaciones(plan, e, { cuentaPagos, cuentaTransferencias, filasContraparte })

  const r = await sb.rpc('aplicar_propuesta', { p_id: p.id, p_ops: ops })
  if (r.error) fallaRpc('aplicar la propuesta', r.error)
  const d = (r.data ?? {}) as Record<string, unknown>
  const largo = (k: string) => (Array.isArray(d[k]) ? (d[k] as unknown[]).length : 0)
  return {
    propuesta_id: p.id,
    creados: largo('transacciones'),
    ligados: largo('ligadas') + largo('adoptadas') + largo('transferidas'),
    msi_creados: largo('msi_creados'),
    msi_ligados: largo('msi_ligados'),
    msi_corregidos: largo('msi_corregidos'),
    ajuste: Number(d.ajuste) || 0,
    compensacion: Number(d.compensacion) || 0,
    saldo_nuevo: d.saldo_nuevo == null ? null : Number(d.saldo_nuevo),
    estado_guardado: d.estado_id != null,
  }
}

export async function descartarPropuesta(sb: SupabaseClient, id: string) {
  const r = await sb.from('mcp_propuestas').update({ estado: 'descartada' }).eq('id', id).eq('estado', 'pendiente').select('id, estado, vence_en')
  if (r.error) falla('descartar la propuesta', r.error)
  if (!Array.isArray(r.data) || r.data.length === 0) {
    const p = await leerPropuesta(sb, id)
    throw new ErrorHerramienta(ERRORES_RPC[`propuesta_${p.estado}`] ?? 'La propuesta no está pendiente.')
  }
  const f = r.data[0] as { id: string; vence_en: string }
  return { propuesta_id: f.id, estado: 'descartada' as const, vence_en: String(f.vence_en), resumen: null }
}

export async function deshacerImportacion(sb: SupabaseClient, id: string) {
  const r = await sb.rpc('deshacer_propuesta', { p_id: id })
  if (r.error) fallaRpc('deshacer la importación', r.error)
  const d = (r.data ?? {}) as { borradas?: number; saldo_nuevo?: number | string | null }
  return { propuesta_id: id, borrados: Number(d.borradas) || 0, saldo_nuevo: d.saldo_nuevo == null ? null : Number(d.saldo_nuevo) }
}

export async function verPropuesta(sb: SupabaseClient, id: string) {
  const p = await leerPropuesta(sb, id)
  return {
    propuesta_id: p.id,
    estado: p.estado as 'pendiente' | 'aplicada' | 'descartada' | 'deshecha',
    vence_en: String(p.vence_en),
    resumen: p.plan?.resumen ?? null,
  }
}

export const entradaListarPropuestas = z.object({ cuenta_id: z.string().uuid().optional() })
export const salidaListarPropuestas = z.object({
  propuestas: z.array(
    z.object({
      propuesta_id: z.string(),
      cuenta: z.string(),
      corte: z.string().nullable(),
      estado: z.enum(['pendiente', 'vencida', 'aplicada', 'descartada', 'deshecha']),
      renglones_nuevos: z.number().nullable(),
      creada_en: z.string(),
      aplicada_en: z.string().nullable(),
    }),
  ),
})
export type SalidaListarPropuestas = z.infer<typeof salidaListarPropuestas>

/** Las importaciones más recientes, para ver o deshacer una desde otra conversación. */
export async function listarPropuestas(sb: SupabaseClient, e: z.infer<typeof entradaListarPropuestas>, ahora = new Date()): Promise<SalidaListarPropuestas> {
  let q = sb
    .from('mcp_propuestas')
    .select('id, estado, creada_en, aplicada_en, vence_en, corte:plan->>corte, nuevos:plan->resumen->conteo->nuevos, accounts(name)')
    .order('creada_en', { ascending: false })
  if (e.cuenta_id) q = q.eq('account_id', e.cuenta_id)
  const r = await q.limit(50)
  if (r.error) falla('leer las propuestas', r.error)
  type Fila = {
    id: string
    estado: 'pendiente' | 'aplicada' | 'descartada' | 'deshecha'
    creada_en: string
    aplicada_en: string | null
    vence_en: string
    corte: string | null
    nuevos: number | string | null
    accounts: { name: string } | null
  }
  return {
    propuestas: ((r.data ?? []) as unknown as Fila[]).map((f) => ({
      propuesta_id: f.id,
      cuenta: f.accounts?.name ?? '',
      corte: f.corte ?? null,
      estado: f.estado === 'pendiente' && new Date(f.vence_en) < ahora ? 'vencida' : f.estado,
      renglones_nuevos: f.nuevos == null ? null : Number(f.nuevos),
      creada_en: String(f.creada_en),
      aplicada_en: f.aplicada_en ? String(f.aplicada_en) : null,
    })),
  }
}

export function textoListarPropuestas(s: SalidaListarPropuestas): string {
  if (!s.propuestas.length) return 'No has importado estados de cuenta.'
  const aplicadas = s.propuestas.filter((p) => p.estado === 'aplicada')
  return `${s.propuestas.length} propuestas; ${aplicadas.length} aplicadas${aplicadas.length ? `: ${aplicadas.map((p) => `${p.cuenta} al ${p.corte}`).join(', ')}` : ''}.`
}

/* ── Textos cortos para el usuario ───────────────────────────────────────── */

const mxn = (n: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(n)

export function textoImportar(s: SalidaImportar): string {
  const c = s.conteo
  const partes = [
    `Estado de ${s.cuenta} al ${s.corte}: ${c.renglones} renglones.`,
    `${c.nuevos} nuevos, ${c.coinciden + c.ya_importados} ya estaban${c.posibles_duplicados ? `, ${c.posibles_duplicados} posibles duplicados` : ''}${c.mensualidades_msi ? `, ${c.mensualidades_msi} mensualidades de MSI (no se registran)` : ''}.`,
  ]
  const crear = s.msi.filter((m) => m.accion === 'crear').length
  const ligar = s.msi.filter((m) => m.accion === 'ligar').length
  if (s.msi.length) partes.push(`MSI: ${crear} por crear, ${ligar} ya registrados.`)
  if (Math.abs(s.saldo.ajuste) >= 0.01) partes.push(`Ajuste al corte: ${mxn(s.saldo.ajuste)}.`)
  partes.push(`Saldo de hoy después: ${mxn(s.saldo.hoy_despues)}.`)
  partes.push('Nada se ha escrito: muéstrale esto al usuario y confirma sólo con su sí (confirmar_propuesta).')
  return partes.join(' ')
}

export function textoConfirmar(s: SalidaConfirmar): string {
  const partes = [`Listo: ${s.creados} movimientos creados, ${s.ligados} ligados a lo que ya tenías.`]
  if (s.msi_creados || s.msi_ligados || s.msi_corregidos) partes.push(`MSI: ${s.msi_creados} creados, ${s.msi_ligados} ligados, ${s.msi_corregidos} corregidos.`)
  if (s.ajuste) partes.push(`Ajuste al corte: ${mxn(s.ajuste)}.`)
  if (s.compensacion) partes.push(`Se conservó el saldo que fijaste (compensación ${mxn(s.compensacion)}).`)
  if (s.saldo_nuevo != null) partes.push(`Saldo de hoy: ${mxn(s.saldo_nuevo)}.`)
  partes.push('Si algo salió mal, deshacer_importacion lo revierte todo.')
  return partes.join(' ')
}
