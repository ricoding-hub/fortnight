// @vitest-environment jsdom
/**
 * Una cuenta se guarda aunque a la base le falte una columna opcional.
 *
 * En v1.19 el alta mandaba `min_payment_pct` (migración 019) en toda cuenta, y
 * una base sin esa columna rechazaba el alta entera: «Hubo un problema al
 * guardar la cuenta». Ahora se guarda lo demás y se dice qué faltó.
 */
import '@/test/dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { crearSupabaseDoble } from '@/test/supabaseDoble'
import { asentar } from '@/test/espera'

let doble = crearSupabaseDoble()
vi.mock('@/lib/supabase', () => ({
  get supabase() {
    return doble.cliente
  },
}))
afterEach(cleanup)

/** La base no tiene estas columnas de `accounts`: responde como PostgREST. */
function sinColumnas(...faltan: string[]) {
  doble = crearSupabaseDoble({ tablas: { accounts: [] } })
  // `from` ya es un vi.fn: se guarda su implementación antes de envolverla.
  const real = doble.cliente.from.getMockImplementation()! as (t: string) => object
  doble.cliente.from.mockImplementation(((tabla: string) => {
    const q = real(tabla)
    if (tabla !== 'accounts') return q
    return new Proxy(q, {
      get(obj, k) {
        if (k !== 'insert' && k !== 'update') return Reflect.get(obj, k)
        return (fila: Record<string, unknown>) => {
          const falta = faltan.find((c) => c in fila)
          if (!falta) return (Reflect.get(obj, k) as (f: unknown) => unknown)(fila)
          const r = { data: null, error: { code: 'PGRST204', message: `Could not find the '${falta}' column of 'accounts' in the schema cache`, details: '', hint: '' } }
          const p = Promise.resolve(r)
          return Object.assign(p, { eq: () => p })
        }
      },
    })
  }) as typeof doble.cliente.from)
}

async function montar() {
  const { useAccounts } = await import('./useAccounts')
  const { AuthProvider } = await import('./useAuth')
  const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>
  const r = renderHook(() => useAccounts(), { wrapper })
  await asentar(6)
  return r
}

const altas = () => doble.llamadas.filter((l) => l.tabla === 'accounts' && l.op === 'insert').map((l) => l.payload as Record<string, unknown>)

describe('cuentas con columnas opcionales faltantes', () => {
  it('una cuenta de débito se crea aunque falte min_payment_pct', { timeout: 20_000 }, async () => {
    sinColumnas('min_payment_pct')
    const { result } = await montar()
    let sinGuardar: string[] = ['?']
    await act(async () => {
      sinGuardar = await result.current.create({ name: 'Plata Cajita', type: 'debit', balance: 10, min_payment_pct: null })
    })
    expect(altas()).toHaveLength(1)
    expect(altas()[0]).toMatchObject({ name: 'Plata Cajita', type: 'debit', balance: 10 })
    expect(altas()[0]).not.toHaveProperty('min_payment_pct')
    // null no lo eligió nadie: no hay nada que avisar.
    expect(sinGuardar).toEqual([])
  })

  it('si lo que falta lo eligió la persona, se guarda lo demás y se dice qué', { timeout: 20_000 }, async () => {
    sinColumnas('track_statement')
    const { result } = await montar()
    let sinGuardar: string[] = []
    await act(async () => {
      sinGuardar = await result.current.create({ name: 'Nu', type: 'credit', balance: 0, cut_day: 12, track_statement: true })
    })
    expect(altas()[0]).toMatchObject({ name: 'Nu', cut_day: 12 })
    expect(sinGuardar).toEqual(['el estado de cuenta (migración 039)'])
  })

  it('una columna que no es opcional sí falla, con su error', { timeout: 20_000 }, async () => {
    sinColumnas('name')
    const { result } = await montar()
    await expect(
      act(async () => {
        await result.current.create({ name: 'X', type: 'debit' })
      }),
    ).rejects.toMatchObject({ code: 'PGRST204' })
  })
})
