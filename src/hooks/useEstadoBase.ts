import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/hooks/useAuth'

/**
 * ¿A la base le falta algo? Lo responde `fortnight_estado_esquema()`
 * (migración 040), que sólo lee el catálogo de Postgres.
 *
 * Existe porque correr las migraciones en desorden dejó la base con versiones
 * viejas de sus reglas: pagar una tarjeta fallaba con un genérico y no había
 * forma de verlo desde la app. Si la función no existe, falta la 040.
 */

export interface PuntoDeEstado {
  clave: string
  etiqueta: string
  ok: boolean
}

export interface EstadoBase {
  /** null mientras se revisa, o si no se pudo revisar (sin red). */
  necesitaReparar: boolean | null
  /** La función no existe: falta correr la 040. */
  sinDiagnostico: boolean
  puntos: PuntoDeEstado[]
  /** Migraciones con columnas que faltan, en orden ('019', '034'…). */
  faltan: string[]
  revisar: () => Promise<void>
}

const REGLAS: Record<string, string> = {
  tipos_de_movimiento: 'Pagos de tarjeta y cargos de MSI',
  saldo_al_editar: 'Editar un movimiento ajusta el saldo',
  crear_grupos: 'Crear grupos y conexiones',
}

export const MIGRACIONES: Record<string, string> = {
  '015': 'Orden y logo de las cuentas',
  '019': 'Pago mínimo y MSI sin intereses',
  '026': 'Foto de grupo y orden de préstamos',
  '030': 'Categoría en gastos compartidos',
  '031': 'Cargos de MSI ligados a su plan',
  '032': 'Gastos fijos y suscripciones',
  '033': 'Saldar un gasto compartido',
  '034': 'Fecha de los préstamos',
  '035': 'Orden de tus cuentas',
  '036': 'MSI por fechas y editar movimientos',
  '038': 'Pagos de tarjeta y estado de cuenta',
  '039': 'Estado de cuenta opcional',
  '042': 'Notificaciones push',
  '043': 'Avisos por tipo',
  '044': 'Conexión con Claude (MCP)',
  '045': 'Registrar desde Claude',
  '046': 'Importar estados de cuenta',
  '047': 'Corregir MSI con el banco',
  '048': 'Identificar gastos',
  '049': 'Dividir desde el movimiento',
  '050': 'Categoría de las compras a meses',
}

interface Respuesta {
  ok: boolean
  sinDiagnostico: boolean
  puntos: PuntoDeEstado[]
  faltan: string[]
}

let enCurso: Promise<Respuesta | null> | null = null

async function consultar(): Promise<Respuesta | null> {
  try {
    const { data, error } = await supabase.rpc('fortnight_estado_esquema')
    if (error) {
      // PGRST202 / 42883: la función no existe, o sea, falta la 040.
      if (error.code === 'PGRST202' || error.code === '42883' || /fortnight_estado_esquema/.test(error.message ?? '')) {
        return { ok: false, sinDiagnostico: true, puntos: [], faltan: [] }
      }
      return null
    }
    // La función devuelve un objeto jsonb; cualquier otra cosa no es respuesta.
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null
    const d = data as Record<string, unknown>
    const puntos = Object.entries(REGLAS).map(([clave, etiqueta]) => ({ clave, etiqueta, ok: d[clave] === true }))
    const migraciones = (d.migraciones ?? {}) as Record<string, boolean>
    const faltan = Object.keys(MIGRACIONES).filter((m) => migraciones[m] === false)
    for (const m of Object.keys(MIGRACIONES)) {
      if (m in migraciones) puntos.push({ clave: m, etiqueta: `${m} · ${MIGRACIONES[m]}`, ok: migraciones[m] === true })
    }
    return { ok: puntos.every((p) => p.ok), sinDiagnostico: false, puntos, faltan }
  } catch {
    // Sin red o un cliente sin `rpc`: no se sabe; no se muestra nada.
    return null
  }
}

/** Una revisión por sesión, compartida entre Inicio y Acerca de. */
function revisarUnaVez(forzar = false): Promise<Respuesta | null> {
  if (!enCurso || forzar) enCurso = consultar()
  return enCurso
}

export function useEstadoBase(): EstadoBase {
  const { user } = useAuth()
  const [r, setR] = useState<Respuesta | null>(null)

  useEffect(() => {
    if (!user) return
    let vivo = true
    void revisarUnaVez().then((x) => {
      if (vivo) setR(x)
    })
    return () => {
      vivo = false
    }
  }, [user])

  const revisar = useCallback(async () => {
    setR(await revisarUnaVez(true))
  }, [])

  return {
    necesitaReparar: r ? !r.ok : null,
    sinDiagnostico: r?.sinDiagnostico ?? false,
    puntos: r?.puntos ?? [],
    faltan: r?.faltan ?? [],
    revisar,
  }
}

/** Sólo para pruebas. */
export function olvidarEstadoBase() {
  enCurso = null
}
