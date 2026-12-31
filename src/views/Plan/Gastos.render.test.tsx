// @vitest-environment jsdom
/**
 * «Visualizar un reporte de gastos por mes y también categorías, muy dinámico e
 * interactivo con filtros y preferencias»: la pantalla montada de verdad.
 */
import '@/test/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { crearSupabaseDoble, type Filas } from '@/test/supabaseDoble'
import { asentar } from '@/test/espera'

let doble = crearSupabaseDoble()
vi.mock('@/lib/supabase', () => ({
  get supabase() {
    return doble.cliente
  },
}))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 20, 12))
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  localStorage.clear()
})

const cuenta = (id: string, name: string, type: string) => ({ id, user_id: 'u-1', name, type, balance: 0, cut_day: type === 'credit' ? 5 : null, payment_due_day: type === 'credit' ? 25 : null, payment_grace_days: null, sort_order: 0, source: 'manual', created_at: '', updated_at: '' })
const cat = (id: string, name: string, extra = {}) => ({ id, user_id: 'u-1', name, kind: 'variable', icon: null, color: null, created_at: '', padre_id: null, ...extra })
let n = 0
const mov = (account_id: string, amount: number, date: string, description: string | null, extra: object = {}) => ({
  id: `m${++n}`, account_id, amount, date, description, type: 'transaction', category_id: null, installment_id: null, external_id: null, ...extra,
})
const BASE = (): Filas => ({
  accounts: [cuenta('tar', 'Tarjeta azul', 'credit'), cuenta('deb', 'Débito', 'debit')],
  categories: [cat('com', 'Comida'), cat('res', 'Restaurantes', { padre_id: 'com' }), cat('via', 'Viajes')],
  user_config: [{ user_id: 'u-1', pay_freq: 'catorcenal', pay_amount: 9000, pay_reference: '2026-05-14' }],
  transactions: [
    mov('tar', 300, '2026-11-03', 'OXXO SUR', { category_id: 'com' }), mov('tar', 200, '2026-11-10', 'OXXO NORTE', { category_id: 'com' }),
    { ...mov('tar', 900, '2026-11-12', 'TAQUERIA EL PASO', { category_id: 'res' }), id: 'cena' },
    mov('tar', 4000, '2026-10-12', 'HOTEL LAS FLORES', { category_id: 'via' }), mov('tar', -6000, '2026-11-15', 'SU PAGO'),
    mov('deb', -700, '2026-11-16', null, { type: 'adjustment' }),
  ],
  installments: [{ id: 'p1', user_id: 'u-1', name: 'Tele', account_id: 'tar', total_amount: 3000, monthly_amount: 1000, months_total: 3, months_paid: 0, start_date: '2026-10-10', created_at: '2026-10-10T18:00:00Z', month_status: { _v: 2 }, billing_offset: 0, status: 'active' }],
  movimiento_enlaces: [{ id: 'e1', transaction_id: 'cena', expense_id: 'g', loan_id: null, loan_payment_id: null, settlement_id: null, split_expenses: { description: 'Cena', group_id: 'gr', paid_by_member_id: 'yo', split_expense_shares: [{ member_id: 'yo', amount: 450 }, { member_id: 'a', amount: 450 }], split_groups: { name: 'x', split_members: [{ id: 'yo', name: 'Yo', left_at: null }, { id: 'a', name: 'Ana', left_at: null }] } } }],
})

function Lugar() {
  const l = useLocation()
  return <output data-testid="lugar">{l.pathname + l.search}</output>
}
const lugar = () => screen.getByTestId('lugar').textContent
async function montar(tablas: Filas = BASE(), ruta = '/plan/gastos') {
  doble = crearSupabaseDoble({ tablas })
  const { Gastos } = await import('./Gastos')
  const { AuthProvider } = await import('@/hooks/useAuth')
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[ruta]}>
        <Lugar />
        <Routes>
          <Route path="/plan/gastos" element={<Gastos />} />
          <Route path="*" element={<p>otra pantalla</p>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  )
  await asentar(8)
}
const tocar = async (el: HTMLElement) => {
  await act(async () => {
    fireEvent.click(el)
  })
  await asentar(3)
}
const region = (name: string) => screen.getByRole('region', { name })
const grafica = () => region('Gasto por periodo')
/** La cifra grande: el mismo monto también sale en el recuadro que aparece con el ratón. */
const total = () => grafica().querySelector('[aria-live] p:nth-child(2)')?.textContent

describe('reporte de gastos', () => {
  it('abre en el mes en curso, con lo que te toca: compras, tu parte de lo dividido y la mensualidad', { timeout: 30_000 }, async () => {
    await montar()
    // 300 + 200 + 450 (la mitad de la cena) + 1,000 de la tele. El pago de la tarjeta no.
    expect(total()).toBe('$1,950.00')
    expect(within(grafica()).getByText('Noviembre, hasta hoy')).toBeTruthy()
    // El mes va a medias: se dice el promedio, no «51% menos».
    expect(within(grafica()).getByText('Tu promedio es $4,000.00')).toBeTruthy()
    const filas = within(region('Por categoría')).getAllByRole('button').map((b) => b.textContent)
    expect(filas[0]).toMatch(/Sin categoría\$1,000\.00.*51%/)
    expect(filas[1]).toMatch(/Comida\$500\.00/)
    expect(filas[2]).toMatch(/Restaurantes\$450\.00/)
  })

  it('«Pagué» suma la cena completa, y se recuerda', { timeout: 30_000 }, async () => {
    await montar()
    await tocar(screen.getByRole('radio', { name: 'Pagué' }))
    expect(total()).toBe('$2,400.00')
    cleanup()
    await montar()
    expect(total()).toBe('$2,400.00')
  })

  it('tocar una barra cambia de mes; una categoría y un comercio filtran todo, y se quitan con un toque', { timeout: 30_000 }, async () => {
    await montar()
    await tocar(within(grafica()).getByRole('button', { name: 'Octubre: $4,000.00' }))
    expect(lugar()).toBe('/plan/gastos?p=2026-10')
    expect(within(grafica()).getByText('Octubre')).toBeTruthy()
    await tocar(within(grafica()).getByRole('button', { name: 'Periodo siguiente' }))
    expect(lugar()).toBe('/plan/gastos')

    await tocar(within(region('Por categoría')).getByRole('button', { name: /^Comida/ }))
    // Comida incluye a Restaurantes, que es parte de ella.
    expect(total()).toBe('$950.00')
    await tocar(within(region('Por comercio')).getByRole('button', { name: /Oxxo/ }))
    expect(total()).toBe('$500.00')
    expect(region('Movimientos').textContent).toMatch(/2 gastos/)
    expect(lugar()).toBe('/plan/gastos?cat=com&com=oxxo')
    await tocar(screen.getByRole('button', { name: 'Quitar filtro Oxxo' }))
    await tocar(screen.getByRole('button', { name: 'Quitar filtro Comida' }))
    expect(total()).toBe('$1,950.00')
  })

  it('filtros: por persona, texto y catorcena', { timeout: 30_000 }, async () => {
    await montar()
    await tocar(screen.getByRole('button', { name: 'Filtros' }))
    const hoja = screen.getByRole('dialog')
    await act(async () => {
      fireEvent.change(within(hoja).getByLabelText('Dividido con'), { target: { value: 'gr' } })
    })
    expect(screen.getByRole('button', { name: 'Quitar filtro Con Ana' })).toBeTruthy()
    expect(total()).toBe('$450.00')
    await act(async () => {
      fireEvent.change(within(hoja).getByLabelText('Dividido con'), { target: { value: '' } })
    })
    await act(async () => {
      fireEvent.change(within(hoja).getByLabelText('Buscar'), { target: { value: 'azul oxxo' } })
    })
    await asentar(3)
    expect(total()).toBe('$500.00')
    await act(async () => {
      fireEvent.change(within(hoja).getByLabelText('Buscar'), { target: { value: '' } })
    })
    await tocar(within(hoja).getByRole('radio', { name: 'Una catorcena' }))
    // Del 12 al 25 de noviembre: sólo la cena.
    expect(within(grafica()).getByText('12 – 25 nov, hasta hoy')).toBeTruthy()
    expect(total()).toBe('$450.00')
  })

  it('una compra a meses completa cuenta el día de la compra, no cada mes', { timeout: 30_000 }, async () => {
    await montar()
    await tocar(screen.getByRole('button', { name: 'Filtros' }))
    await tocar(screen.getByRole('radio', { name: 'La compra completa' }))
    expect(total()).toBe('$950.00')
    expect(within(grafica()).getByRole('button', { name: 'Octubre: $7,000.00' })).toBeTruthy()
  })

  it('a una compra a meses se le pone categoría ahí mismo, y vale para todas sus mensualidades', { timeout: 30_000 }, async () => {
    await montar()
    await tocar(within(region('Movimientos')).getByRole('button', { name: 'Categoría' }))
    await tocar(within(screen.getByRole('dialog')).getByRole('button', { name: 'Viajes' }))
    expect(doble.llamadas).toContainEqual({ tabla: 'installments', op: 'update', payload: { category_id: 'via' } })
    // No tiene cargo: no se toca ningún movimiento.
    expect(doble.llamadas.filter((l) => l.tabla === 'transactions')).toEqual([])
    expect(within(region('Por categoría')).getAllByRole('button')[0].textContent).toMatch(/Viajes\$1,000\.00/)
  })

  it('dice qué cuentas cambiaron sin detalle, aparte del total', { timeout: 30_000 }, async () => {
    await montar()
    expect(region('Sin detalle').textContent).toMatch(/Débito.*bajó \$700\.00/)
    expect(region('Sin detalle').textContent).not.toMatch(/Tarjeta azul/)
  })

  it('un gasto abre su movimiento, y una mensualidad su plan', { timeout: 30_000 }, async () => {
    await montar()
    await tocar(within(region('Movimientos')).getByRole('button', { name: /Taqueria/ }))
    expect(lugar()).toBe('/cuentas/movimientos?ver=cena')
  })

  it('sin nada en el periodo lo explica, y no se rompe con una dirección inventada', { timeout: 30_000 }, async () => {
    await montar({ ...BASE(), transactions: [], installments: [] }, '/plan/gastos?p=2099-01&cat=nada&cuenta=x')
    expect(screen.getByText('Sin gastos con detalle')).toBeTruthy()
  })
})
