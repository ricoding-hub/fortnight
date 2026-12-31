/**
 * Qué es un movimiento, según su tipo y la cuenta en la que está.
 *
 * El signo solo no alcanza: en débito, negativo es un gasto; en una tarjeta,
 * negativo es un pago (o un reembolso) y positivo es una compra. Hasta v1.16
 * varias pantallas sumaban por signo crudo, y una compra con tarjeta contaba
 * como ingreso y un pago como gasto. Toda la app (y el servidor MCP) decide aquí.
 */
export type ClaseMovimiento =
  | 'ingreso'
  | 'gasto'
  | 'reembolso'
  | 'pago-tarjeta'
  | 'transferencia'
  | 'ajuste'
  | 'cargo-msi'

export interface MovimientoClasificable {
  amount: number | string
  type: string
}
export interface CuentaClasificable {
  type: string
}
export interface CategoriaClasificable {
  kind: string
}

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

export function clasificar(
  tx: MovimientoClasificable,
  cuenta?: CuentaClasificable | null,
  categoria?: CategoriaClasificable | null,
): ClaseMovimiento {
  if (tx.type === 'adjustment') return 'ajuste'
  if (tx.type === 'installment') return 'cargo-msi'
  const credito = cuenta?.type === 'credit'
  // Una transferencia que SUBE la deuda es un retiro de la tarjeta a otra cuenta
  // tuya, no un pago.
  if (tx.type === 'transfer') return credito && num(tx.amount) <= 0 ? 'pago-tarjeta' : 'transferencia'
  const monto = num(tx.amount)
  if (credito) {
    if (monto > 0) return 'gasto'
    // Antes, la única forma de pagar la tarjeta era un «Ingreso» con categoría
    // de ingreso (Salario, Vales…). Eso, o sin categoría, es un pago. Con una
    // categoría de gasto es una devolución de una compra.
    return !categoria || categoria.kind === 'income' ? 'pago-tarjeta' : 'reembolso'
  }
  return monto < 0 ? 'gasto' : 'ingreso'
}
