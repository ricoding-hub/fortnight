import { corteMas, primerCorteDesde, venceDelCorte, type CicloTarjeta } from './cicloTarjeta.js'
import { diasEntre, normalizarDescripcion, similitud, type ResultadoLinea } from './conciliacion.js'
import { fromKey, toKey } from './fechas.js'
import { cargoObjetivo, calendarioMsi } from './msi.js'

/**
 * MSI de un estado de cuenta → planes de Fortnight, sin contar nada dos veces.
 *
 * Cada banco dibuja el MSI distinto (Santander no lista la compra; BBVA la
 * lista con otro monto; Plata no lista las mensualidades; «Núm. de pago» a veces
 * es la mensualidad actual y a veces las pagadas). Quien extrae el estado lo
 * normaliza a dos datos que significan lo mismo en todos:
 *
 *   · `mensualidad_actual`: el número de la mensualidad que se cobra EN ESTE
 *     corte (0 si este corte no cobra ninguna).
 *   · `saldo_tras_corte`: el capital que sigue debiéndose DESPUÉS de este corte.
 *
 * En la app el capital de un plan entra a la tarjeta una sola vez, como el
 * cargo del plan (`type = 'installment'`). Las mensualidades nunca son
 * movimientos.
 */

export interface PlanEstado {
  descripcion: string
  fecha_compra: string
  monto_original: number
  meses: number
  /** Monto de la mensualidad (la del corte, o la regular). */
  mensualidad: number
  mensualidad_actual: number
  saldo_tras_corte: number
  tasa_cero?: boolean
  /** Índice del renglón con la compra, si el estado la lista. */
  linea_compra?: number | null
}

export interface PlanExistente {
  id: string
  name: string
  total_amount: number | string
  monthly_amount: number | string
  months_total: number
  months_paid?: number | null
  start_date: string
  created_at?: string | null
  status?: 'active' | 'paid'
  month_status?: Record<string, unknown> | null
  billing_offset?: number | null
  clave?: string | null
  /** ¿Su capital ya entró a la tarjeta? (tiene un movimiento `installment`). Sin dato, se supone que sí. */
  tiene_cargo?: boolean
}

export type AccionMsi = 'ligar' | 'crear' | 'terminado'

export interface CargoPlan {
  monto: number
  fecha: string
  /** `linea`: el renglón de la compra se inserta como cargo. `fila`: se adopta una fila existente. `calculado`: no está en la lista. */
  origen: 'linea' | 'fila' | 'calculado'
  linea?: number
  fila_id?: string
}

/** Los números del plan según el banco, para corregir uno que ya existía. */
export interface CorreccionMsi {
  total: number
  mensual: number
  meses: number
  inicio: string
  billing_offset: number
}

export interface ResultadoMsi {
  i: number
  clave: string
  accion: AccionMsi
  installment_id?: string
  nombre: string
  total: number
  mensual: number
  meses: number
  inicio: string
  cero: boolean
  billing_offset: number
  cargo?: CargoPlan
  /** Sólo al ligar: lo que habría que cambiarle al plan para que diga lo mismo que el banco. */
  correccion?: CorreccionMsi
  /** Capital que el banco dice que se debe al corte, con la mensualidad de este corte. */
  banco_debe: number
  avisos: string[]
}

const r2 = (n: number) => Math.round(n * 100) / 100
const centavos = (n: number) => Math.round(n * 100)

/**
 * `msi:<cuenta>:<fecha compra>:<centavos del original>:<meses>`, y `:<n>` desde
 * la segunda compra idéntica del mismo día (dos planes reales, no uno repetido).
 */
export function claveMsi(cuentaId: string, p: Pick<PlanEstado, 'fecha_compra' | 'monto_original' | 'meses'>, repeticion = 0): string {
  const base = `msi:${cuentaId}:${p.fecha_compra}:${centavos(p.monto_original)}:${Math.round(p.meses)}`
  return repeticion > 0 ? `${base}:${repeticion}` : base
}

/**
 * Los números con los que el plan da el pendiente del banco.
 *
 * El «monto original» no siempre sirve: si el banco aplicó una bonificación al
 * capital (Buen Fin), original − lo cobrado es más de lo que de verdad se debe.
 * Entonces el total es lo cobrado más lo que falta, y el plan termina antes. Si
 * el pendiente es MAYOR que lo esperado no se toca nada: suele ser una
 * mensualidad mal leída, y sólo se avisa.
 */
export function cifrasDelBanco(p: PlanEstado): { total: number; meses: number; bonificado: number; de_mas: number } {
  const meses = Math.max(1, Math.round(p.meses))
  const actual = Math.min(meses, Math.max(0, Math.round(p.mensualidad_actual)))
  const total = r2(p.monto_original)
  const esperado = actual >= meses ? 0 : Math.max(0, r2(total - p.mensualidad * actual))
  const diferencia = r2(esperado - p.saldo_tras_corte)
  if (diferencia <= 1) return { total, meses, bonificado: 0, de_mas: diferencia < -1 ? r2(-diferencia) : 0 }
  const faltan = p.saldo_tras_corte <= 0.005 ? 0 : Math.max(1, Math.ceil(r2(p.saldo_tras_corte / p.mensualidad) - 0.01))
  return {
    total: r2(p.mensualidad * actual + p.saldo_tras_corte),
    meses: Math.min(meses, Math.max(1, actual + faltan)),
    bonificado: diferencia,
    de_mas: 0,
  }
}

/** El nombre del plan sin el ruido del banco («12M S/INT», «A 12 MSI», «; TD ***9999»). */
export function nombrePlan(descripcion: string): string {
  const limpio = descripcion
    .replace(/;\s*(tarjeta digital|td)\b(\s*\*+\s*\d+)?|\b(tarjeta digital|td)\s*\*+\s*\d+/gi, '')
    .replace(/\b\d{1,2}\s*M\s*S\s*\/\s*INT\b/gi, '')
    .replace(/\bA\s+\d{1,2}\s+MSI\b/gi, '')
    .replace(/\b\d{1,2}\s+DE\s+\d{1,2}\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  return (limpio || descripcion.trim()).slice(0, 120)
}

/**
 * El número de mensualidad que la app le asigna al corte `corte` (±3 días: el
 * banco mueve los cortes por fines de semana). null si la tarjeta no tiene ciclo.
 */
export function mensualidadEnCorte(ciclo: CicloTarjeta | null, compra: string, corte: string, offset = 0): number | null {
  if (!ciclo || ciclo.type !== 'credit') return null
  const primero = primerCorteDesde(ciclo, fromKey(compra))
  if (!primero) return null
  for (let k = 0; k < 130; k++) {
    const c = corteMas(ciclo, primero, k)
    if (!c) return null
    const key = toKey(c)
    if (diasEntre(key, corte) <= 3) return k + 1 - offset
    if (key > corte) return k - offset
  }
  return null
}

interface Entrada {
  cuentaId: string
  /** El ciclo de la tarjeta según el estado (corte real del banco). */
  ciclo: CicloTarjeta | null
  corte: string
  planes: PlanEstado[]
  existentes: PlanExistente[]
  /** Resultado de conciliar los renglones (para saber si la compra ya existía). */
  lineas: ResultadoLinea[]
  /** Fecha de cada renglón (índice → fecha), para fechar el cargo. */
  fechaDeLinea: (i: number) => string | null
  /** Tipo de cada fila coincidente (id → type, installment_id). */
  filas: Map<string, { type: string; installment_id?: string | null }>
}

const dia = (x: string) => String(x).slice(0, 10)

/**
 * ¿Qué plan de Fortnight es cada MSI del banco? Uno a uno, por reglas de la más
 * segura a la menos, y en cada regla gana la pareja más cercana (no la primera).
 *
 * Quien captura un plan a mano le pone SU nombre («MP - Primo»), redondea el
 * total y a veces pone la fecha en que lo registró. Por eso el nombre es lo
 * último que se mira, y con el mismo total y los mismos meses se aceptan hasta
 * 45 días de diferencia. También se compara contra el renglón de la compra: el
 * banco puede listar el plan ya con la bonificación restada, y el usuario
 * capturó lo que pagó.
 */
function emparejar(e: Entrada, claves: string[]): Map<number, PlanExistente> {
  const pareja = new Map<number, PlanExistente>()
  const usados = new Set<string>()
  const unir = (i: number, x: PlanExistente) => {
    pareja.set(i, x)
    usados.add(x.id)
  }
  const lineaDe = (p: PlanEstado) => (p.linea_compra != null ? e.lineas.find((l) => l.i === p.linea_compra) : undefined)

  // 1. La misma llave: se importó antes.
  e.planes.forEach((_, i) => {
    const x = e.existentes.find((x) => !usados.has(x.id) && x.clave === claves[i])
    if (x) unir(i, x)
  })
  // 2. La compra de la lista ya es el cargo de un plan.
  e.planes.forEach((p, i) => {
    if (pareja.has(i)) return
    const fila = lineaDe(p)?.fila_id
    const plan = fila ? e.filas.get(fila)?.installment_id : null
    const x = plan ? e.existentes.find((x) => !usados.has(x.id) && x.id === plan) : undefined
    if (x) unir(i, x)
  })

  /** `distancia` devuelve null si no son el mismo plan. */
  const porRegla = (distancia: (p: PlanEstado, x: PlanExistente) => number | null) => {
    const candidatos: { i: number; x: PlanExistente; d: number }[] = []
    e.planes.forEach((p, i) => {
      if (pareja.has(i)) return
      for (const x of e.existentes) {
        if (usados.has(x.id) || Math.round(Number(x.months_total)) !== Math.round(p.meses)) continue
        const d = distancia(p, x)
        if (d != null) candidatos.push({ i, x, d })
      }
    })
    candidatos.sort((a, b) => a.d - b.d)
    for (const c of candidatos) if (!pareja.has(c.i) && !usados.has(c.x.id)) unir(c.i, c.x)
  }

  // 3. Mismo total. Un plan que ya trae llave es de OTRA compra del banco: sólo
  //    se acepta si es casi idéntico (la fecha se leyó distinto esta vez).
  porRegla((p, x) => {
    const dif = Math.abs(Number(x.total_amount) - p.monto_original)
    const dias = diasEntre(dia(x.start_date), p.fecha_compra)
    if (x.clave ? dif > 0.05 || dias > 3 : dif > 1 || dias > 45) return null
    return dias + dif
  })
  // 4. Mismo total que el renglón de la compra.
  porRegla((p, x) => {
    const monto = lineaDe(p)?.monto
    if (monto == null || x.clave) return null
    const dif = Math.abs(Number(x.total_amount) - Math.abs(monto))
    const dias = diasEntre(dia(x.start_date), p.fecha_compra)
    return dif > 1 || dias > 10 ? null : dias + dif
  })
  // 5. Misma mensualidad y nombre parecido.
  porRegla((p, x) => {
    if (x.clave || Math.abs(Number(x.monthly_amount) - p.mensualidad) > 1) return null
    const parecido = similitud(normalizarDescripcion(x.name), normalizarDescripcion(p.descripcion))
    return parecido >= 0.5 ? diasEntre(dia(x.start_date), p.fecha_compra) : null
  })
  return pareja
}

/** Planea qué hacer con cada MSI del estado. */
export function planearMsi(e: Entrada): ResultadoMsi[] {
  const vistas = new Map<string, number>()
  const claves = e.planes.map((p) => {
    const k = claveMsi(e.cuentaId, p)
    const n = vistas.get(k) ?? 0
    vistas.set(k, n + 1)
    return claveMsi(e.cuentaId, p, n)
  })
  const parejas = emparejar(e, claves)

  return e.planes.map((p, i) => {
    const avisos: string[] = []
    const actual = Math.max(0, Math.round(p.mensualidad_actual))
    const banco_debe = r2(p.saldo_tras_corte + (actual > 0 ? p.mensualidad : 0))
    const cifras = cifrasDelBanco(p)
    if (cifras.de_mas > 0 && (p.tasa_cero ?? true)) {
      avisos.push(`El banco dice que faltan ${p.saldo_tras_corte.toFixed(2)}, ${cifras.de_mas.toFixed(2)} más de lo que da la mensualidad ${actual} de ${Math.round(p.meses)}: revisa mensualidad_actual.`)
    }
    const base = {
      i,
      clave: claves[i],
      nombre: nombrePlan(p.descripcion),
      total: cifras.total,
      mensual: r2(p.mensualidad),
      meses: cifras.meses,
      inicio: p.fecha_compra,
      cero: p.tasa_cero ?? true,
      banco_debe,
    }

    // Mensualidades que se recorren: lo que la app diría en este corte menos lo que cobra el banco.
    let offset = 0
    const nApp = mensualidadEnCorte(e.ciclo, p.fecha_compra, e.corte, 0)
    const recorre = nApp == null ? 0 : nApp - actual
    if (recorre > 0) offset = Math.min(12, recorre)

    // El renglón de la compra es el cargo del plan: se inserta como tal, o se
    // convierte la fila si ya estaba capturada como gasto.
    const lineaCompra = p.linea_compra != null ? e.lineas.find((l) => l.i === p.linea_compra) : undefined
    const filaCompra = lineaCompra?.fila_id ? e.filas.get(lineaCompra.fila_id) : undefined
    let compra: CargoPlan | undefined
    if (lineaCompra && (lineaCompra.estado === 'nuevo' || lineaCompra.estado === 'posible_duplicado')) {
      compra = { monto: Math.abs(lineaCompra.monto ?? 0), fecha: e.fechaDeLinea(lineaCompra.i) ?? p.fecha_compra, origen: 'linea', linea: lineaCompra.i }
    } else if (lineaCompra?.fila_id && filaCompra && !filaCompra.installment_id && (filaCompra.type === 'transaction' || filaCompra.type === 'sync')) {
      compra = { monto: Math.abs(lineaCompra.monto ?? 0), fecha: e.fechaDeLinea(lineaCompra.i) ?? p.fecha_compra, origen: 'fila', fila_id: lineaCompra.fila_id, linea: lineaCompra.i }
    }

    const existente = parejas.get(i)
    if (existente) {
      const suyo = Math.max(0, Math.round(Number(existente.billing_offset) || 0))
      const inicioSuyo = dia(existente.start_date)
      const n = mensualidadEnCorte(e.ciclo, inicioSuyo, e.corte, suyo)
      const difiere =
        Math.abs(Number(existente.total_amount) - base.total) > 1 ||
        Math.abs(Number(existente.monthly_amount) - base.mensual) > 1 ||
        Math.round(Number(existente.months_total)) !== base.meses ||
        (actual > 0 && n != null && n !== actual)
      const correccion = difiere ? { total: base.total, mensual: base.mensual, meses: base.meses, inicio: base.inicio, billing_offset: offset } : undefined
      if (correccion) {
        avisos.push(
          `Tu plan «${existente.name}» dice ${Number(existente.total_amount).toFixed(2)} a ${Math.round(Number(existente.months_total))} meses` +
            `${n != null && n > 0 ? ` y en este corte iría en la ${n}` : ''}; el banco cobra la ${actual} y después faltan ${p.saldo_tras_corte.toFixed(2)}. Se puede corregir (corregir_msi).`,
        )
      }
      return {
        ...base,
        nombre: existente.name,
        accion: 'ligar' as const,
        installment_id: existente.id,
        billing_offset: suyo,
        // Sólo si el plan no tenía cargo: con uno, la compra contaría dos veces.
        ...(compra && existente.tiene_cargo === false ? { cargo: compra } : {}),
        ...(correccion ? { correccion } : {}),
        avisos,
      }
    }

    if (cifras.bonificado > 0) {
      avisos.push(`El banco bonificó ${cifras.bonificado.toFixed(2)} al capital: el plan se registra con lo que de verdad falta (${p.saldo_tras_corte.toFixed(2)} después de este corte, hasta la mensualidad ${cifras.meses}).`)
    }
    if (banco_debe <= 0.005) {
      return { ...base, accion: 'terminado' as const, billing_offset: 0, avisos }
    }

    if (recorre < 0) avisos.push(`El banco va adelantado (mensualidad ${actual}; por fecha sería la ${nApp}). Revisa la fecha de compra.`)
    if (recorre > 12) avisos.push(`El plan empieza a cobrarse ${recorre} cortes después de la compra; se dejó en 12.`)

    let cargo: CargoPlan
    if (compra) {
      cargo = compra
    } else {
      // La compra no está en la lista: se carga lo que el banco dice que se debe.
      const plan = {
        total_amount: base.total,
        monthly_amount: base.mensual,
        months_total: base.meses,
        months_paid: 0,
        start_date: p.fecha_compra,
        created_at: null as unknown as string,
        month_status: { _v: 2 },
        billing_offset: offset,
      }
      const calculado = cargoObjetivo(plan, e.ciclo, e.corte)
      if (Math.abs(calculado - banco_debe) > 1) {
        avisos.push(`Por fechas, Fortnight esperaría ${calculado.toFixed(2)} pendientes; el banco dice ${banco_debe.toFixed(2)}. Se usa la cifra del banco.`)
      }
      cargo = { monto: banco_debe, fecha: p.fecha_compra, origen: 'calculado' }
    }
    if (cargo.origen !== 'calculado' && Math.abs(cargo.monto - p.monto_original) > 1) {
      avisos.push(`La compra en la lista (${cargo.monto.toFixed(2)}) no es el monto del plan (${r2(p.monto_original).toFixed(2)}); el banco lo ajustó con abonos.`)
    }
    return { ...base, accion: 'crear' as const, billing_offset: offset, cargo, avisos }
  })
}

/** Lo que la app calcula hoy como pendiente de un plan ya existente (para comparar con el banco). */
export function restanteEnApp(plan: PlanExistente, ciclo: CicloTarjeta | null, hoy: string): number {
  return calendarioMsi(
    {
      total_amount: Number(plan.total_amount),
      monthly_amount: Number(plan.monthly_amount),
      months_total: plan.months_total,
      months_paid: Number(plan.months_paid) || 0,
      start_date: plan.start_date,
      created_at: plan.created_at ?? (null as unknown as string),
      month_status: plan.month_status ?? null,
      billing_offset: plan.billing_offset ?? 0,
      status: plan.status,
    },
    ciclo,
    hoy,
  ).restante
}

export interface CicloSugerido {
  cut_day: number
  payment_due_day: number | null
  payment_grace_days: number | null
}

/**
 * La configuración de la tarjeta que reproduce el corte y la fecha límite del
 * estado. Primero con día de pago; si no da la fecha real (Plata: corte el 1 y
 * pago 34 días después, en el mes siguiente al siguiente), con días de gracia.
 */
export function cicloSugerido(corte: string, limite: string): CicloSugerido {
  const c = fromKey(corte)
  const dia = fromKey(limite).getDate()
  const conDia: CicloTarjeta = { type: 'credit', cut_day: c.getDate(), payment_due_day: dia, payment_grace_days: null }
  if (toKey(venceDelCorte(conDia, c).vence) === limite) {
    return { cut_day: c.getDate(), payment_due_day: dia, payment_grace_days: null }
  }
  return { cut_day: c.getDate(), payment_due_day: null, payment_grace_days: Math.max(1, Math.min(365, diasEntre(corte, limite))) }
}
