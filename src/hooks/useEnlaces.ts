import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '@/hooks/useAuth'
import { COLUMNAS_ENLACE, leerEnlace, parteReal, type Enlace, type ParteReal } from '@/dominio/sugerencias'
import { alCambiarEnlaces, avisarCambioEnEnlaces } from '@/lib/enlaces'
import { supabase } from '@/lib/supabase'

const NINGUNO: Enlace[] = []

/**
 * De quién es cada movimiento: los gastos divididos, préstamos y pagos entre
 * personas ligados a él. Sin la migración 049 no hay ninguno y todo sigue igual.
 */
export function useEnlaces() {
  const { user } = useAuth()
  const [data, setData] = useState<Enlace[]>([])
  const [loading, setLoading] = useState(true)

  const cargar = useCallback(async () => {
    if (!user) return
    const { data: filas, error } = await supabase.from('movimiento_enlaces').select(COLUMNAS_ENLACE).limit(1000)
    // Un fallo no borra lo que ya se sabía: tu parte volvería a ser todo el cargo.
    if (!error) setData(((filas ?? []) as unknown as Record<string, unknown>[]).map(leerEnlace).filter((e): e is Enlace => e != null))
    setLoading(false)
  }, [user])

  useEffect(() => {
    if (!user) return
    // cargar sólo llama a setState después de un await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void cargar()
    return alCambiarEnlaces(() => void cargar())
  }, [user, cargar])

  const porMovimiento = useMemo(() => {
    const m = new Map<string, Enlace[]>()
    for (const e of data) m.set(e.transaction_id, [...(m.get(e.transaction_id) ?? []), e])
    return m
  }, [data])

  const de = useCallback((id: string): Enlace[] => porMovimiento.get(id) ?? NINGUNO, [porMovimiento])
  const parte = useCallback((m: { id: string; amount: number | string }): ParteReal => parteReal(m.amount, porMovimiento.get(m.id) ?? NINGUNO), [porMovimiento])

  /** Quita la relación; el gasto o préstamo y el movimiento se quedan. */
  async function desligar(id: string): Promise<void> {
    const antes = data
    setData((prev) => prev.filter((e) => e.id !== id))
    const { error } = await supabase.from('movimiento_enlaces').delete().eq('id', id)
    if (error) {
      setData(antes)
      throw error
    }
    avisarCambioEnEnlaces()
  }

  return { data, loading: user ? loading : false, de, parte, desligar, refetch: cargar }
}
