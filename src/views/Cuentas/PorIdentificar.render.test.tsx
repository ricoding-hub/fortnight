// @vitest-environment jsdom
/**
 * «Necesito saber en qué se fueron mis gastos»: la bandeja que agrupa por
 * comercio, sugiere categoría y se resuelve de un toque. Nada se aplica solo.
 */
import '@/test/dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useToastStore } from '@/hooks/useToast'
import { crearSupabaseDoble, type Filas } from '@/test/supabaseDoble'
import { asentar } from '@/test/espera'

let doble = crearSupabaseDoble()
vi.mock('@/lib/supabase', () => ({
  get supabase() {
    return doble.cliente
  },
}))

afterEach(() => {
  cleanup()
  useToastStore.setState({ toasts: [] })
})

const CUENTAS = [
  { id: 'deb', user_id: 'u-1', name: 'Débito', type: 'debit', balance: 1000, sort_order: 0, source: 'manual', created_at: '', updated_at: '' },
  { id: 'tar', user_id: 'u-1', name: 'Tarjeta', type: 'credit', balance: 5000, sort_order: 1, source: 'manual', created_at: '', updated_at: '' },
]
const cat = (id: string, name: string, kind = 'variable') => ({ id, user_id: 'u-1', name, kind, icon: null, color: null, created_at: '' })
const CATS = [cat('com', 'Comida'), cat('tra', 'Transporte'), cat('suel', 'Salario', 'income')]
const ayer = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
const mov = (id: string, account_id: string, amount: number, description: string | null, extra: object = {}) => ({
  id, account_id, amount, description, date: ayer, type: 'transaction', category_id: null, transfer_id: null, installment_id: null, source: 'mcp', ...extra,
})

async function montar(transactions: unknown[], mas: Filas = {}, erroresAlEscribir = {}) {
  doble = crearSupabaseDoble({ tablas: { accounts: CUENTAS, categories: CATS, transactions, comercio_reglas: [], ...mas }, erroresAlEscribir })
  const { PorIdentificar } = await import('@/views/Cuentas/PorIdentificar')
  const { AuthProvider } = await import('@/hooks/useAuth')
  render(
    <AuthProvider>
      <MemoryRouter>
        <PorIdentificar />
      </MemoryRouter>
    </AuthProvider>,
  )
  await asentar(8)
}
const tocar = async (el: HTMLElement) => {
  await act(async () => {
    fireEvent.click(el)
  })
  await asentar(4)
}
const escritas = (tabla: string) => doble.llamadas.filter((l) => l.tabla === tabla)

describe('bandeja «Por identificar»', () => {
  it('agrupa por comercio, aplica la sugerencia a todos, la recuerda y se puede deshacer', { timeout: 30_000 }, async () => {
    await montar([mov('m1', 'tar', 30, 'OXXO SUR'), mov('m2', 'tar', 45, 'OXXO NORTE'), mov('m3', 'tar', 80, 'Otra cosa', { category_id: 'tra' })])
    expect(screen.getByText('2 movimientos sin categoría · $75.00')).toBeTruthy()
    expect(screen.getAllByText('Oxxo')).toHaveLength(1)
    // Mirar no escribe.
    expect(doble.llamadas).toEqual([])

    await tocar(screen.getByRole('button', { name: 'Comida' }))
    expect(escritas('transactions')).toEqual([{ tabla: 'transactions', op: 'update', payload: { category_id: 'com' } }])
    expect(escritas('comercio_reglas')[0]).toMatchObject({ op: 'upsert', payload: { comercio: 'oxxo', category_id: 'com' } })
    expect(screen.getByText('Todo identificado')).toBeTruthy()

    const aviso = useToastStore.getState().toasts.at(-1)!
    expect(aviso.title).toBe('Oxxo → Comida')
    await act(async () => aviso.action!.onClick())
    await asentar(4)
    expect(escritas('transactions').at(-1)).toMatchObject({ payload: { category_id: null } })
    expect(escritas('comercio_reglas').at(-1)?.op).toBe('delete')
    expect(screen.getByText('Oxxo')).toBeTruthy()
  })

  it('si la categoría no existe, la crea y la aplica en el mismo toque', { timeout: 30_000 }, async () => {
    await montar([mov('m1', 'tar', 900, 'HOTEL LAS FLORES')])
    const fila = screen.getByRole('list', { name: 'Movimientos por comercio' })
    await tocar(within(fila).getByRole('button', { name: 'Viajes' }))
    expect(escritas('categories')[0]).toMatchObject({ op: 'insert', payload: { name: 'Viajes', kind: 'variable', user_id: 'u-1' } })
    expect(escritas('transactions')[0]).toMatchObject({ op: 'update', payload: { category_id: 'ins-1' } })
  })

  it('Restaurantes se ofrece como parte de Comida', { timeout: 30_000 }, async () => {
    await montar([mov('m1', 'tar', 200, 'TAQUERIA EL PASO')])
    const sugeridas = screen.getByRole('region', { name: 'Categorías sugeridas' })
    await tocar(within(sugeridas).getByRole('button', { name: /Restaurantes/ }))
    expect(escritas('categories')[0]).toMatchObject({ op: 'insert', payload: { name: 'Restaurantes', padre_id: 'com' } })
  })

  it('un pago de débito a la tarjeta se ofrece unir, no categorizar', { timeout: 30_000 }, async () => {
    await montar([mov('s', 'deb', -1200, 'PAGO TDC'), mov('e', 'tar', -1200, 'SU PAGO')])
    const pares = screen.getByRole('region', { name: 'Entre tus cuentas' })
    expect(within(pares).getByText('Débito')).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'Movimientos por comercio' })).toBeNull()
    await tocar(within(pares).getByRole('button', { name: 'Unir' }))
    expect(doble.cliente.rpc).toHaveBeenCalledWith('unir_transferencia', { p_salida: 's', p_entrada: 'e' })
  })

  it('un depósito no se adivina: se elige, entre categorías de ingreso', { timeout: 30_000 }, async () => {
    await montar([mov('m1', 'deb', 500, 'OXXO DEVOLUCION')])
    expect(screen.queryByRole('button', { name: 'Comida' })).toBeNull()
    await tocar(screen.getByRole('button', { name: 'Elegir categoría' }))
    const hoja = screen.getByRole('dialog')
    expect(within(hoja).getByRole('button', { name: 'Salario' })).toBeTruthy()
    expect(within(hoja).queryByRole('button', { name: 'Comida' })).toBeNull()
    await tocar(within(hoja).getByRole('button', { name: /Fue entre mis cuentas/ }))
    expect(escritas('transactions')[0].payload).toMatchObject({ type: 'transfer', category_id: null })
  })

  it('corregir uno solo no cambia lo que se recuerda', { timeout: 30_000 }, async () => {
    await montar([mov('m1', 'tar', 30, 'OXXO SUR'), mov('m2', 'tar', 45, 'OXXO NORTE')])
    await tocar(screen.getByRole('button', { name: /Oxxo/ }))
    await tocar(screen.getAllByRole('button', { name: 'Sólo éste' })[0])
    const hoja = screen.getByRole('dialog')
    expect(within(hoja).queryByRole('checkbox')).toBeNull()
    await tocar(within(hoja).getByRole('button', { name: 'Transporte' }))
    expect(escritas('comercio_reglas')).toEqual([])
    expect(screen.getByText(/^1 movimiento sin categoría/)).toBeTruthy()
  })

  it('pregunta por los que suelen dividirse, abre la hoja y recuerda «Sólo mío»', { timeout: 30_000 }, async () => {
    const { useUiStore } = await import('@/store/uiStore')
    localStorage.clear()
    await montar([mov('m1', 'tar', 900, 'TAQUERIA EL PASO', { category_id: 'com' }), mov('m2', 'tar', 90, 'TAQUERIA EL PASO', { category_id: 'com' }), mov('m3', 'tar', 900, 'FARMACIA CENTRO', { category_id: 'com' })])
    const seccion = screen.getByRole('region', { name: 'Posibles divididos' })
    expect(within(seccion).getAllByRole('listitem')).toHaveLength(1)
    await tocar(within(seccion).getByRole('button', { name: 'Dividir' }))
    expect(useUiStore.getState().repartir).toMatchObject({ sentido: 'salio', movimiento: { id: 'm1', amount: 900 } })
    useUiStore.setState({ repartir: null })
    await tocar(within(seccion).getByRole('button', { name: 'Sólo mío' }))
    expect(screen.queryByRole('region', { name: 'Posibles divididos' })).toBeNull()
    expect(localStorage.getItem('fortnight:dividir:no')).toBe('["m1"]')
    expect(doble.llamadas).toEqual([])
    localStorage.clear()
  })

  it('señala primero lo que ya tenías en Préstamos, aunque el comercio no lo parezca', { timeout: 30_000 }, async () => {
    localStorage.clear()
    const gasto = (id: string, yo: boolean) => ({
      id, description: 'Regalo de Ana', amount: 452, expense_date: ayer, paid_by_member_id: 'p', split_members: { is_me: yo, member_user_id: null }, split_expense_shares: [{ member_id: 'p', amount: 226 }, { member_id: 'a', amount: 226 }],
    })
    const movs = [mov('m1', 'tar', 900, 'TAQUERIA EL PASO', { category_id: 'com' }), mov('m2', 'tar', 452.18, 'TIENDA EN LINEA', { category_id: 'com' })]
    await montar(movs, { split_expenses: [gasto('g1', true)] })
    const filas = within(screen.getByRole('region', { name: 'Posibles divididos' })).getAllByRole('listitem')
    expect(filas[0].textContent).toMatch(/Tienda en linea.*Parece «Regalo de Ana» de Préstamos.*Ver/)
    expect(filas[1].textContent).toMatch(/Taqueria/)
    cleanup()
    // Si lo pagó otra persona, no es un cargo mío.
    await montar(movs, { split_expenses: [gasto('g1', false)] })
    expect(within(screen.getByRole('region', { name: 'Posibles divididos' })).getAllByRole('listitem')).toHaveLength(1)
  })

  it('lo que fue todo de otra persona ya no pide categoría', { timeout: 30_000 }, async () => {
    const enlace = { id: 'e', transaction_id: 'm1', expense_id: null, loan_id: 'l', loan_payment_id: null, settlement_id: null, loans: { name: 'Ana', amount: 500 } }
    await montar([mov('m1', 'deb', -500, 'SPEI ENVIADO ANA'), mov('m2', 'tar', 30, 'OXXO SUR')], { movimiento_enlaces: [enlace] })
    expect(screen.getByText('1 movimiento sin categoría · $30.00')).toBeTruthy()
    expect(screen.queryByText(/Spei enviado ana/i)).toBeNull()
  })

  it('si no se pudo guardar, lo dice y no lo da por hecho', { timeout: 30_000 }, async () => {
    await montar([mov('m1', 'tar', 30, 'OXXO SUR')], {}, { transactions: { message: 'sin permiso', code: '42501' } })
    await tocar(screen.getByRole('button', { name: 'Comida' }))
    expect(useToastStore.getState().toasts.at(-1)?.type).toBe('error')
    expect(screen.getByText('Oxxo')).toBeTruthy()
  })
})
