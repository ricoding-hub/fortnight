import { UMBRAL_DIVIDIR } from '@/dominio/sugerencias'

/**
 * Preferencias de «¿Los pagaste por varios?»: desde qué monto preguntar y a
 * cuáles ya dijiste que no.
 *
 * Por navegador, con try/catch como addPrefs: `localStorage` puede lanzar y la
 * pantalla tiene que funcionar igual. Sólo se guardan ids, nunca importes.
 */
const UMBRAL = 'fortnight:dividir:desde'
const NO = 'fortnight:dividir:no'
const MAX = 500

export const UMBRALES = [100, 250, 500, 1000] as const

export function leerUmbral(): number {
  try {
    const n = Number(window.localStorage.getItem(UMBRAL))
    return n > 0 ? n : UMBRAL_DIVIDIR
  } catch {
    return UMBRAL_DIVIDIR
  }
}

export function guardarUmbral(n: number): void {
  try {
    window.localStorage.setItem(UMBRAL, String(n))
  } catch {
    // Sin almacenamiento se usa el de siempre.
  }
}

export function leerDescartados(): Set<string> {
  try {
    const x: unknown = JSON.parse(window.localStorage.getItem(NO) ?? '[]')
    return new Set(Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : [])
  } catch {
    return new Set()
  }
}

export function guardarDescartados(ids: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(NO, JSON.stringify([...ids].slice(-MAX)))
  } catch {
    // Volverá a preguntar; no pasa nada.
  }
}
