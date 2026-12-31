import type { Cifra, ModoMsi } from '@/dominio/reporteGastos'
import { RANGOS, type Granularidad, type Rango } from '@/lib/periodos'

/** Cómo te gusta ver el reporte. Por navegador; nunca guarda montos ni filtros. */
export interface PrefsGastos {
  cifra: Cifra
  por: Granularidad
  rango: Rango
  msi: ModoMsi
  agrupar: boolean
}

const CLAVE = 'fortnight:gastos'
export const PREFS_GASTOS: PrefsGastos = { cifra: 'toca', por: 'mes', rango: 6, msi: 'mensualidad', agrupar: false }

export function leerPrefsGastos(): PrefsGastos {
  try {
    const x = JSON.parse(window.localStorage.getItem(CLAVE) ?? '{}') as Partial<Record<keyof PrefsGastos, unknown>>
    return {
      cifra: x.cifra === 'pague' ? 'pague' : 'toca',
      por: x.por === 'pago' ? 'pago' : 'mes',
      rango: RANGOS.find((r) => r === x.rango) ?? PREFS_GASTOS.rango,
      msi: x.msi === 'completa' ? 'completa' : 'mensualidad',
      agrupar: x.agrupar === true,
    }
  } catch {
    return PREFS_GASTOS
  }
}

export function guardarPrefsGastos(p: PrefsGastos): void {
  try {
    window.localStorage.setItem(CLAVE, JSON.stringify(p))
  } catch {
    // Sin almacenamiento se usa lo de siempre.
  }
}
