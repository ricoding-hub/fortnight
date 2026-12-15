import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
const { sinColumnasFaltantes } = await import('./esquema')

const faltaColumna = (col: string, tabla = 'accounts') => ({
  error: { code: 'PGRST204', message: `Could not find the '${col}' column of '${tabla}' in the schema cache`, details: '', hint: '', name: 'PostgrestError' },
})

describe('guardar aunque falte una columna opcional', () => {
  it('quita la columna que nombra el error y reintenta, las veces que haga falta', async () => {
    const vistos: Record<string, unknown>[] = []
    const intento = vi.fn(async (f: Record<string, unknown>) => {
      vistos.push(f)
      if ('min_payment_pct' in f) return faltaColumna('min_payment_pct')
      if ('track_statement' in f) return faltaColumna('track_statement')
      return { error: null }
    })
    const r = await sinColumnasFaltantes(intento as never, { name: 'Plata', min_payment_pct: null, track_statement: false }, ['min_payment_pct', 'track_statement'])
    expect(r).toEqual({ error: null, omitidas: ['min_payment_pct', 'track_statement'] })
    expect(vistos.at(-1)).toEqual({ name: 'Plata' })
  })

  it('una columna que no es opcional no se quita: el error sale tal cual', async () => {
    const intento = vi.fn(async () => faltaColumna('name'))
    const r = await sinColumnasFaltantes(intento as never, { name: 'Plata' }, ['min_payment_pct'])
    expect(r.error?.code).toBe('PGRST204')
    expect(intento).toHaveBeenCalledTimes(1)
  })

  it('otros errores no se reintentan', async () => {
    const intento = vi.fn(async () => ({ error: { code: '23514', message: 'check', details: '', hint: '', name: 'PostgrestError' } }))
    const r = await sinColumnasFaltantes(intento as never, { name: 'x', min_payment_pct: 2 }, ['min_payment_pct'])
    expect(r.error?.code).toBe('23514')
    expect(intento).toHaveBeenCalledTimes(1)
  })
})
