import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAccounts } from '@/hooks/useAccounts'
import { useAuth } from '@/hooks/useAuth'
import { useCategories } from '@/hooks/useCategories'
import { useEnlaces } from '@/hooks/useEnlaces'
import { useHoy } from '@/hooks/useHoy'
import { cuentasSinDetalle, partidasDeGasto, type CuentaReporte, type ModoMsi, type MovReporte, type Periodo, type PlanReporte } from '@/dominio/reporteGastos'
import { esColumnaFaltante } from '@/lib/esquema'
import { supabase } from '@/lib/supabase'

const PAGINA = 1000
const COLUMNAS = 'id, account_id, amount, date, description, type, category_id, installment_id, external_id'

/**
 * Los datos del reporte de gastos. Las cuentas las hace src/dominio, igual que en
 * el servidor MCP: aquí sólo se leen.
 *
 * `desde` limita los movimientos. Los cargos de compras a meses se piden todos:
 * su mensualidad de hoy puede venir de una compra de hace un año.
 */
export function useReporteGastos(desde: string, msi: ModoMsi) {
  const { user } = useAuth()
  const hoy = useHoy()
  const { data: accounts, loading: cargandoCuentas } = useAccounts()
  const { data: categories, loading: cargandoCategorias, crear, actualizar } = useCategories()
  const enlaces = useEnlaces()
  const [movs, setMovs] = useState<MovReporte[]>([])
  const [planes, setPlanes] = useState<PlanReporte[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [channelKey] = useState(() => crypto.randomUUID())
  const espera = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cargar = useCallback(async () => {
    if (!user) return
    const filas: MovReporte[] = []
    for (let i = 0; i < 20; i++) {
      const { data, error: err } = await supabase
        .from('transactions')
        .select(COLUMNAS)
        .or(`date.gte.${desde},type.eq.installment`)
        .order('date', { ascending: false })
        .order('id', { ascending: true })
        .range(i * PAGINA, i * PAGINA + PAGINA - 1)
      if (err) {
        setError(err)
        setLoading(false)
        return
      }
      const pagina = (data ?? []) as unknown as MovReporte[]
      filas.push(...pagina)
      if (pagina.length < PAGINA) break
    }
    const p = await supabase.from('installments').select('*')
    if (p.error) {
      setError(p.error)
      setLoading(false)
      return
    }
    setError(null)
    setMovs(filas)
    setPlanes((p.data ?? []) as PlanReporte[])
    setLoading(false)
  }, [user, desde])

  useEffect(() => {
    if (!user) return
    // cargar sólo llama a setState después de un await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void cargar()
    const c = supabase.channel(`reporte-gastos:${channelKey}`)
    for (const table of ['transactions', 'installments']) {
      c.on('postgres_changes', { event: '*', schema: 'public', table, filter: `user_id=eq.${user.id}` }, () => {
        if (espera.current) clearTimeout(espera.current)
        espera.current = setTimeout(() => void cargar(), 700)
      })
    }
    c.subscribe()
    return () => {
      if (espera.current) clearTimeout(espera.current)
      void supabase.removeChannel(c)
    }
  }, [user, channelKey, cargar])

  const categorias = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories])
  const cuentas = useMemo<CuentaReporte[]>(
    () => accounts.map((a) => ({ id: a.id, name: a.name, type: a.type, cut_day: a.cut_day, payment_due_day: a.payment_due_day, payment_grace_days: a.payment_grace_days ?? null })),
    [accounts],
  )
  const partidas = useMemo(
    () => partidasDeGasto({ movs, planes, cuentas, categorias, enlaces: enlaces.data, hoy }, msi),
    [movs, planes, cuentas, categorias, enlaces.data, hoy, msi],
  )
  const sinDetalle = useCallback((p: Periodo) => cuentasSinDetalle(movs, cuentas, p), [movs, cuentas])

  /** En qué fue una compra a meses. También en su cargo, para que no la vuelva a pedir la bandeja. */
  async function categoriaDePlan(planId: string, movId: string | null, categoryId: string): Promise<void> {
    const antes = { movs, planes }
    setPlanes((prev) => prev.map((p) => (p.id === planId ? { ...p, category_id: categoryId } : p)))
    setMovs((prev) => prev.map((m) => (m.id === movId ? { ...m, category_id: categoryId } : m)))
    const p = await supabase.from('installments').update({ category_id: categoryId }).eq('id', planId)
    // Sin la migración 050 basta con el cargo, si lo tiene.
    const falta = esColumnaFaltante(p.error)
    const m = movId ? await supabase.from('transactions').update({ category_id: categoryId }).eq('id', movId) : null
    const err = m?.error ?? (falta && movId ? null : p.error)
    if (err) {
      setMovs(antes.movs)
      setPlanes(antes.planes)
      throw falta ? new Error('Para ponerle categoría a esta compra a meses falta correr la migración 050 en Supabase.') : err
    }
  }

  return {
    partidas,
    categorias,
    listaCategorias: categories,
    crearCategoria: crear,
    actualizarCategoria: actualizar,
    cuentas,
    enlaces: enlaces.data,
    hoy,
    sinDetalle,
    categoriaDePlan,
    loading: loading || cargandoCuentas || cargandoCategorias || enlaces.loading,
    error,
  }
}
