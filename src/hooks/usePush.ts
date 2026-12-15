import { useCallback, useEffect, useState } from 'react'
import { activarPush, desactivarPush, estadoPush, probarPush, type EstadoPush } from '@/lib/push'

/** El estado de las notificaciones de este teléfono, y cómo cambiarlo. */
export function usePush() {
  const [estado, setEstado] = useState<EstadoPush | null>(null)
  const [ocupado, setOcupado] = useState(false)

  useEffect(() => {
    let vivo = true
    void estadoPush()
      .then((e) => vivo && setEstado(e))
      .catch(() => vivo && setEstado('no-soportado'))
    return () => {
      vivo = false
    }
  }, [])

  const correr = useCallback(async (fn: () => Promise<EstadoPush>) => {
    setOcupado(true)
    try {
      const e = await fn()
      setEstado(e)
      return e
    } finally {
      setOcupado(false)
    }
  }, [])

  return {
    estado,
    ocupado,
    activar: useCallback(() => correr(activarPush), [correr]),
    desactivar: useCallback(() => correr(desactivarPush), [correr]),
    probar: probarPush,
  }
}
