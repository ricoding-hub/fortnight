import { useCallback, useEffect, useState } from 'react'
import type { PostgrestError } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/hooks/useAuth'
import { mismoNombre } from '@/lib/categories'
import { sinColumnasFaltantes } from '@/lib/esquema'
import type { Category, CategoryKind } from '@/types'

export interface NuevaCategoria {
  name: string
  kind: CategoryKind
  icon?: string | null
  color?: string | null
  padre_id?: string | null
}

const EMPTY: Category[] = []

export function useCategories() {
  const { user } = useAuth()
  const [data, setData] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<PostgrestError | null>(null)
  const [channelKey] = useState(() => crypto.randomUUID())

  const fetchCategories = useCallback(async () => {
    if (!user) return
    const { data: rows, error: err } = await supabase
      .from('categories')
      .select('*')
      .order('kind', { ascending: true })
      .order('name', { ascending: true })
    if (err) setError(err)
    else {
      setError(null)
      setData((rows ?? []) as Category[])
    }
    setLoading(false)
  }, [user])

  useEffect(() => {
    if (!user) return
    // fetchCategories only calls setState after an await — not a synchronous effect setState.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchCategories()

    const channel = supabase
      .channel(`categories:${channelKey}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'categories',
          filter: `user_id=eq.${user.id}`,
        },
        () => void fetchCategories(),
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [user, channelKey, fetchCategories])

  function validarNombre(name: string, menosId?: string): string {
    const limpio = name.trim().replace(/\s+/g, ' ')
    if (!limpio) throw new Error('Escribe un nombre')
    if (limpio.length > 40) throw new Error('El nombre es muy largo (máximo 40 letras)')
    if (data.some((c) => c.id !== menosId && mismoNombre(c.name, limpio))) throw new Error(`Ya tienes una categoría «${limpio}»`)
    return limpio
  }

  /** Crea una categoría y la devuelve, para poder usarla en el mismo toque. */
  async function crear(c: NuevaCategoria): Promise<Category> {
    if (!user) throw new Error('Not authenticated')
    const fila = {
      user_id: user.id,
      name: validarNombre(c.name),
      kind: c.kind,
      icon: c.icon ?? null,
      color: c.color ?? null,
      ...(c.padre_id ? { padre_id: c.padre_id } : {}),
    }
    let creada: Category | null = null
    // Sin la migración 048 se crea igual, sin colgar de otra.
    const { error: err } = await sinColumnasFaltantes(
      async (f) => {
        const r = await supabase.from('categories').insert(f).select('*').single()
        creada = (r.data as Category | null) ?? null
        return { error: r.error }
      },
      fila,
      ['padre_id'],
    )
    if (err || !creada) throw err ?? new Error('No se pudo crear la categoría')
    const nueva = creada as Category
    setData((prev) => (prev.some((x) => x.id === nueva.id) ? prev : [...prev, nueva]))
    return nueva
  }

  /** Cambia nombre, color, ícono o de cuál cuelga. El tipo no: movería presupuestos. */
  async function actualizar(id: string, patch: Partial<Omit<NuevaCategoria, 'kind'>>): Promise<void> {
    const cambios = { ...patch, ...(patch.name !== undefined ? { name: validarNombre(patch.name, id) } : {}) }
    const antes = data
    setData((prev) => prev.map((c) => (c.id === id ? { ...c, ...cambios } : c)))
    const { error: err } = await sinColumnasFaltantes((f) => supabase.from('categories').update(f).eq('id', id), cambios, ['padre_id'])
    if (err) {
      setData(antes)
      throw err
    }
  }

  return {
    data: user ? data : EMPTY,
    loading: user ? loading : false,
    error,
    crear,
    actualizar,
  }
}
