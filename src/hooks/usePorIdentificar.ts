import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAccounts } from '@/hooks/useAccounts'
import { useAuth } from '@/hooks/useAuth'
import { useEnlaces } from '@/hooks/useEnlaces'
import { supabase } from '@/lib/supabase'
import { avisarCambioEnTarjetas } from '@/lib/avisoTarjetas'
import { toKey } from '@/lib/calendar'
import { esTablaFaltante } from '@/lib/esquema'
import {
  agruparPorComercio,
  claveComercio,
  emparejarPropios,
  faltaIdentificar,
  historialDeCategorias,
  type GrupoComercio,
  type ParPropio,
} from '@/dominio/comercios'
import { clasificar } from '@/dominio/movimiento'
import { posibleDividido } from '@/dominio/sugerencias'
import { guardarDescartados, guardarUmbral, leerDescartados, leerUmbral } from '@/lib/dividirPrefs'
import type { Transaction } from '@/types'

const PAGINA = 1000
const LOTE = 100
/** Hasta cuándo tiene caso preguntar si algo se dividió: unos dos estados de cuenta. */
const DIAS_POSIBLES = 120
const COLUMNAS = 'id, account_id, amount, date, description, type, category_id, transfer_id, installment_id, source'

export type MovIdentificar = Pick<
  Transaction,
  'id' | 'account_id' | 'amount' | 'date' | 'description' | 'type' | 'category_id' | 'transfer_id' | 'installment_id' | 'source'
>

/** Un año atrás: lo más viejo ya no cambia ningún reporte que alguien mire. */
function desdeHaceUnAno(): string {
  const d = new Date()
  d.setFullYear(d.getFullYear() - 1)
  return toKey(d)
}

/** Los dos movimientos vuelven a ser sueltos. No cambia ningún saldo. */
export async function separarTransferencia(transferId: string): Promise<void> {
  const { error } = await supabase.rpc('separar_transferencia', { p_transfer: transferId })
  if (error) throw error
  avisarCambioEnTarjetas()
}

async function ponerCategoria(ids: readonly string[], categoryId: string | null): Promise<void> {
  for (let i = 0; i < ids.length; i += LOTE) {
    const { error } = await supabase.from('transactions').update({ category_id: categoryId }).in('id', ids.slice(i, i + LOTE))
    if (error) throw error
  }
}

/**
 * La bandeja «Por identificar»: lo que no dice en qué fue, agrupado por comercio,
 * y el dinero que sólo cambió de cuenta.
 *
 * Nada se aplica solo. Cada acción devuelve cómo deshacerla.
 */
export function usePorIdentificar() {
  const { user } = useAuth()
  const { data: accounts, loading: cargandoCuentas } = useAccounts()
  const [movs, setMovs] = useState<MovIdentificar[]>([])
  const [reglas, setReglas] = useState<Map<string, string>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [channelKey] = useState(() => crypto.randomUUID())
  const enlaces = useEnlaces()
  const [umbral, setUmbral] = useState(leerUmbral)
  const [descartados, setDescartados] = useState(leerDescartados)
  const espera = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cargar = useCallback(async () => {
    if (!user) return
    const filas: MovIdentificar[] = []
    for (let i = 0; i < 20; i++) {
      const { data, error: err } = await supabase
        .from('transactions')
        .select(COLUMNAS)
        .neq('type', 'adjustment')
        .gte('date', desdeHaceUnAno())
        .order('date', { ascending: false })
        .order('id', { ascending: true })
        .range(i * PAGINA, i * PAGINA + PAGINA - 1)
      if (err) {
        setError(err)
        setLoading(false)
        return
      }
      const pagina = (data ?? []) as unknown as MovIdentificar[]
      filas.push(...pagina)
      if (pagina.length < PAGINA) break
    }
    const r = await supabase.from('comercio_reglas').select('comercio, category_id')
    // Sin la migración 048 no hay reglas; lo demás funciona igual.
    if (r.error && !esTablaFaltante(r.error)) setError(r.error)
    else setError(null)
    setReglas(new Map(((r.data ?? []) as { comercio: string; category_id: string }[]).map((x) => [x.comercio, x.category_id])))
    setMovs(filas)
    setLoading(false)
  }, [user])

  useEffect(() => {
    if (!user) return
    // cargar sólo llama a setState después de un await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void cargar()
    const c = supabase
      .channel(`por-identificar:${channelKey}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions', filter: `user_id=eq.${user.id}` }, () => {
        // Aplicar a 17 movimientos manda 17 avisos: con uno al final basta.
        if (espera.current) clearTimeout(espera.current)
        espera.current = setTimeout(() => void cargar(), 700)
      })
      .subscribe()
    return () => {
      if (espera.current) clearTimeout(espera.current)
      void supabase.removeChannel(c)
    }
  }, [user, channelKey, cargar])

  const cuentas = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])
  const pares = useMemo(() => emparejarPropios(movs, cuentas), [movs, cuentas])
  const enPar = useMemo(() => new Set(pares.flatMap((p) => [p.salida.id, p.entrada.id])), [pares])
  // Lo que parece moverse entre tus cuentas se resuelve arriba, no dos veces.
  // Y lo que fue todo de otra persona (un préstamo, un pago que te hicieron) no
  // es gasto ni ingreso: no hay categoría que ponerle.
  const { de: enlacesDe, parte: parteDe } = enlaces
  const grupos = useMemo(
    () => agruparPorComercio(movs.filter((m) => !enPar.has(m.id) && !parteDe(m).cubierto), cuentas),
    [movs, cuentas, enPar, parteDe],
  )
  const posibles = useMemo(() => {
    const desde = new Date()
    desde.setDate(desde.getDate() - DIAS_POSIBLES)
    const limite = toKey(desde)
    const antes = new Set(movs.filter((m) => enlacesDe(m.id).some((e) => e.tipo === 'gasto')).map((m) => claveComercio(m.description)).filter(Boolean))
    return movs.flatMap((m) => {
      if (m.date < limite || descartados.has(m.id) || enPar.has(m.id) || enlacesDe(m.id).length) return []
      const clase = clasificar(m, cuentas.get(m.account_id))
      if (clase !== 'gasto' && !(clase === 'cargo-msi' && Number(m.amount) > 0)) return []
      const motivo = posibleDividido(m, { umbral, antes })
      return motivo ? [{ mov: m, motivo }] : []
    })
  }, [movs, cuentas, enPar, enlacesDe, umbral, descartados])
  const historial = useMemo(() => historialDeCategorias(movs), [movs])
  const avance = useMemo(() => {
    let faltan = 0
    let listos = 0
    for (const m of movs) {
      const cuenta = cuentas.get(m.account_id)
      if (parteDe(m).cubierto) continue
      if (faltaIdentificar(m, cuenta)) faltan++
      else if (m.category_id && faltaIdentificar({ ...m, category_id: null }, cuenta)) listos++
    }
    return { faltan, listos }
  }, [movs, cuentas, parteDe])

  const cambiarLocal = (ids: ReadonlySet<string>, patch: Partial<MovIdentificar>) =>
    setMovs((prev) => prev.map((m) => (ids.has(m.id) ? { ...m, ...patch } : m)))

  async function recordarRegla(clave: string, categoryId: string | null): Promise<void> {
    if (!user || !clave) return
    const { error: err } = categoryId
      ? await supabase
          .from('comercio_reglas')
          .upsert({ user_id: user.id, comercio: clave, category_id: categoryId, updated_at: new Date().toISOString() }, { onConflict: 'user_id,comercio' })
      : await supabase.from('comercio_reglas').delete().eq('user_id', user.id).eq('comercio', clave)
    // Recordar es comodidad: si la tabla no existe todavía, la categoría ya quedó puesta.
    if (err && !esTablaFaltante(err)) throw err
    setReglas((prev) => {
      const m = new Map(prev)
      if (categoryId) m.set(clave, categoryId)
      else m.delete(clave)
      return m
    })
  }

  /** Pone la categoría a uno o varios grupos. Devuelve cómo deshacerlo. */
  async function identificar(
    cambios: readonly { grupo: GrupoComercio<MovIdentificar>; categoryId: string; ids?: readonly string[]; recordar?: boolean }[],
  ): Promise<() => Promise<void>> {
    const previas = new Map(cambios.map((c) => [c.grupo.clave, reglas.get(c.grupo.clave) ?? null]))
    const porCategoria = new Map<string, string[]>()
    for (const c of cambios) {
      const ids = c.ids ?? c.grupo.movs.map((m) => m.id)
      porCategoria.set(c.categoryId, [...(porCategoria.get(c.categoryId) ?? []), ...ids])
    }
    const todos = new Set([...porCategoria.values()].flat())
    for (const [cat, ids] of porCategoria) cambiarLocal(new Set(ids), { category_id: cat })
    try {
      for (const [cat, ids] of porCategoria) await ponerCategoria(ids, cat)
      for (const c of cambios) if (c.recordar) await recordarRegla(c.grupo.clave, c.categoryId)
    } catch (err) {
      await cargar()
      throw err
    }
    return async () => {
      await ponerCategoria([...todos], null)
      cambiarLocal(todos, { category_id: null })
      for (const c of cambios) if (c.recordar) await recordarRegla(c.grupo.clave, previas.get(c.grupo.clave) ?? null)
    }
  }

  /** Une pares: dejan de contar como gasto e ingreso. Los saldos no cambian. */
  async function unir(lista: readonly ParPropio<MovIdentificar>[]): Promise<() => Promise<void>> {
    const hechos: string[] = []
    try {
      for (const p of lista) {
        const { data, error: err } = await supabase.rpc('unir_transferencia', { p_salida: p.salida.id, p_entrada: p.entrada.id })
        if (err) throw err
        const id = String(data)
        hechos.push(id)
        cambiarLocal(new Set([p.salida.id, p.entrada.id]), { type: 'transfer', transfer_id: id, category_id: null })
      }
    } finally {
      if (hechos.length) avisarCambioEnTarjetas()
    }
    return async () => {
      for (const id of hechos) await separarTransferencia(id)
      await cargar()
    }
  }

  /** Fue entre mis cuentas, pero la otra mitad no está registrada. */
  async function marcarPropios(lista: readonly MovIdentificar[]): Promise<() => Promise<void>> {
    const hechos: string[] = []
    for (const m of lista) {
      const id = crypto.randomUUID()
      const { error: err } = await supabase.from('transactions').update({ type: 'transfer', transfer_id: id, category_id: null }).eq('id', m.id)
      if (err) {
        await cargar()
        throw err
      }
      hechos.push(id)
      cambiarLocal(new Set([m.id]), { type: 'transfer', transfer_id: id, category_id: null })
    }
    avisarCambioEnTarjetas()
    return async () => {
      for (const id of hechos) await separarTransferencia(id)
      await cargar()
    }
  }

  function cambiarUmbral(n: number) {
    setUmbral(n)
    guardarUmbral(n)
  }

  /** «Fue sólo mío»: no se vuelve a preguntar por ese cargo. */
  function noFueDividido(id: string): () => void {
    const poner = (f: (s: Set<string>) => void) =>
      setDescartados((prev) => {
        const s = new Set(prev)
        f(s)
        guardarDescartados(s)
        return s
      })
    poner((s) => s.add(id))
    return () => poner((s) => s.delete(id))
  }

  return {
    grupos,
    posibles,
    umbral,
    cambiarUmbral,
    noFueDividido,
    enlaces,
    pares,
    reglas,
    historial,
    avance,
    cuentas,
    loading: loading || cargandoCuentas || enlaces.loading,
    error,
    identificar,
    unir,
    marcarPropios,
  }
}

/** Cuántos movimientos no dicen en qué fueron. Para el aviso de Inicio y de Cuentas. */
export function useConteoPorIdentificar(cuentas: readonly { id: string; type: string }[]): number {
  const { user } = useAuth()
  const { parte } = useEnlaces()
  const [filas, setFilas] = useState<Pick<MovIdentificar, 'id' | 'account_id' | 'amount' | 'date' | 'description' | 'type' | 'category_id'>[]>([])

  useEffect(() => {
    if (!user) return
    let vivo = true
    void supabase
      .from('transactions')
      .select('id, account_id, amount, date, description, type, category_id')
      .is('category_id', null)
      .in('type', ['transaction', 'sync', 'installment'])
      .gte('date', desdeHaceUnAno())
      .limit(PAGINA)
      .then(({ data }) => {
        // Es un aviso: si falla, simplemente no sale.
        if (vivo && Array.isArray(data)) setFilas(data as typeof filas)
      })
    return () => {
      vivo = false
    }
  }, [user])

  return useMemo(() => {
    const tipo = new Map(cuentas.map((c) => [c.id, c]))
    return filas.filter((m) => faltaIdentificar(m, tipo.get(m.account_id)) && !parte(m).cubierto).length
  }, [filas, cuentas, parte])
}
