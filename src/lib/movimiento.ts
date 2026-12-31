import { clasificar, type ClaseMovimiento } from '@/dominio/movimiento'
import type { Account, Category, Transaction } from '@/types'

// La regla vive en src/dominio: la usa también el servidor MCP.
export { clasificar, type ClaseMovimiento }

type Mov = Pick<Transaction, 'amount' | 'type'> & { transfer_id?: string | null }

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/** Cuánto cambia tu patrimonio con este movimiento (una deuda que sube lo baja). */
export function efectoEnPatrimonio(tx: Pick<Transaction, 'amount'>, cuenta?: Pick<Account, 'type'> | null): number {
  const monto = num(tx.amount)
  return cuenta?.type === 'credit' ? -monto : monto
}

/**
 * El monto a guardar en una cuenta para que el dinero salga o entre. En una
 * tarjeta, pagar con ella SUBE su deuda (positivo) y recibir la baja: los
 * préstamos y gastos compartidos usaban el signo de débito y una compra con
 * tarjeta bajaba la deuda.
 */
export function montoEnCuenta(cuenta: Pick<Account, 'type'> | null | undefined, sentido: 'sale' | 'entra', monto: number): number {
  const m = Math.abs(monto)
  if (cuenta?.type === 'credit') return sentido === 'sale' ? m : -m
  return sentido === 'sale' ? -m : m
}

export interface ResumenMovimientos {
  ingresos: number
  gastos: number
  pagosTarjeta: number
  cambioPatrimonio: number
  /** Ingresos, gastos y reembolsos: lo que cuenta como «registrar movimientos». */
  registros: number
}

/**
 * Ingresos, gastos y pagos de tarjeta desde `desde` (inclusive). Un pago de
 * tarjeta cuenta una vez aunque tenga dos partes. Los reembolsos restan gasto.
 */
export function resumenDeMovimientos(
  txs: readonly (Mov & Pick<Transaction, 'date' | 'account_id' | 'category_id'>)[],
  cuentas: ReadonlyMap<string, Pick<Account, 'type'>>,
  categorias: ReadonlyMap<string, Pick<Category, 'kind'>>,
  desde?: string,
): ResumenMovimientos {
  let ingresos = 0
  let gastos = 0
  let pagosTarjeta = 0
  let cambioPatrimonio = 0
  let registros = 0
  for (const tx of txs) {
    if (desde && tx.date < desde) continue
    const cuenta = cuentas.get(tx.account_id)
    const cat = tx.category_id ? categorias.get(tx.category_id) : null
    const clase = clasificar(tx, cuenta, cat)
    const monto = Math.abs(num(tx.amount))
    cambioPatrimonio += efectoEnPatrimonio(tx, cuenta)
    if (clase === 'ingreso') {
      ingresos += monto
      registros++
    } else if (clase === 'gasto') {
      gastos += monto
      registros++
    } else if (clase === 'reembolso') {
      gastos -= monto
      registros++
    } else if (clase === 'pago-tarjeta') {
      pagosTarjeta += monto
    }
  }
  const r2 = (n: number) => Math.round(n * 100) / 100
  return {
    ingresos: r2(ingresos),
    gastos: r2(Math.max(0, gastos)),
    pagosTarjeta: r2(pagosTarjeta),
    cambioPatrimonio: r2(cambioPatrimonio),
    registros,
  }
}

/** Texto corto para una clase, para filas y detalles. */
export const ETIQUETA_CLASE: Record<ClaseMovimiento, string> = {
  ingreso: 'Ingreso',
  gasto: 'Gasto',
  reembolso: 'Reembolso',
  'pago-tarjeta': 'Pago de tarjeta',
  transferencia: 'Entre tus cuentas',
  ajuste: 'Ajuste de saldo',
  'cargo-msi': 'Compra a meses',
}

/**
 * El título de un movimiento entre cuentas propias. La mitad de débito de un
 * pago hecho en la app dice «Pago a …»; lo demás es dinero que cambió de cuenta.
 */
export function tituloDePago(clase: ClaseMovimiento, descripcion?: string | null): string {
  return clase === 'transferencia' && !/^pago a /i.test(descripcion ?? '') ? 'Entre tus cuentas' : 'Pago de tarjeta'
}
