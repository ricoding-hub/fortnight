import { esTablaFaltante } from '@/lib/esquema'
import { supabase } from '@/lib/supabase'

/** A qué se liga un movimiento. Exactamente uno. */
export type DestinoEnlace = { expense_id: string } | { loan_id: string } | { loan_payment_id: string } | { settlement_id: string }

const EVENTO = 'fortnight:enlaces'

/** Las pantallas abiertas vuelven a leer los enlaces (el tiempo real no cubre los borrados en cascada). */
export function avisarCambioEnEnlaces(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENTO))
}
export function alCambiarEnlaces(f: () => void): () => void {
  window.addEventListener(EVENTO, f)
  return () => window.removeEventListener(EVENTO, f)
}

/**
 * Dice de quién es (en parte) un movimiento que YA existe. No crea movimientos ni
 * mueve saldos.
 */
export async function ligarMovimiento(userId: string, transactionId: string, destino: DestinoEnlace): Promise<void> {
  const { error } = await supabase.from('movimiento_enlaces').insert({ user_id: userId, transaction_id: transactionId, ...destino })
  if (error) {
    if (esTablaFaltante(error)) throw new Error('Para dividir un movimiento falta correr la migración 049 en Supabase.')
    if (error.code === '23505') throw new Error('Eso ya está ligado a otro movimiento.')
    throw error
  }
  avisarCambioEnEnlaces()
}

/**
 * Lo mismo cuando el enlace es un extra: el gasto y su movimiento ya se
 * guardaron y son correctos sin él (así funcionaba antes de la migración 049).
 */
export async function ligarSiSePuede(userId: string, transactionId: string, destino: DestinoEnlace): Promise<void> {
  try {
    await ligarMovimiento(userId, transactionId, destino)
  } catch {
    // Sin enlace se ve como siempre: dos registros sin relación.
  }
}
