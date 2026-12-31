// @vitest-environment jsdom
/**
 * «Pasarlo directo al préstamo de manera ágil»: un cargo que YA existe se divide,
 * se presta o se cobra sin capturarlo otra vez. Lo que no puede pasar nunca: que
 * se cree otro movimiento o se mueva un saldo.
 */
import '@/test/dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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

const T = '2026-11-01T18:00:00Z'
const grupo = (id: string, name: string) => ({ id, user_id: 'u-1', name, emoji: null, created_at: T, archived_at: null, invite_code: null, image_url: null })
const miembro = (id: string, group_id: string, name: string, yo = false) => ({ id, group_id, user_id: 'u-1', name, is_me: yo, member_user_id: yo ? 'u-1' : null, left_at: null, created_at: T })
const GRUPOS: Filas = {
  split_groups: [grupo('g-ana', 'Ana'), grupo('g-viaje', 'Viaje')],
  split_members: [
    miembro('yo-a', 'g-ana', 'Yo', true), miembro('ana', 'g-ana', 'Ana'),
    miembro('yo-v', 'g-viaje', 'Yo', true), miembro('beto', 'g-viaje', 'Beto'), miembro('caro', 'g-viaje', 'Caro'),
  ],
}
const gasto = (id: string, amount: number, extra: object = {}) => ({
  id, group_id: 'g-ana', user_id: 'u-1', description: 'Taqueria el paso', amount, paid_by_member_id: 'yo-a', split_method: 'equal',
  account_id: null, category_id: null, expense_date: '2026-11-02', created_at: T, ...extra,
})
const parte = (expense_id: string, member_id: string, amount: number) => ({ id: `${expense_id}-${member_id}`, expense_id, member_id, user_id: 'u-1', amount, weight: null, group_id: 'g-ana', created_at: T })
const prestamo = (id: string, name: string, amount: number, extra: object = {}) => ({ id, user_id: 'u-1', name, amount, notes: null, direction: 'owed_to_me', group_id: null, loan_date: '2026-10-01', created_at: T, paid_at: null, ...extra })
const CENA = { id: 'mov-1', amount: 900, date: '2026-11-02', description: 'MERPAGO*TAQUERIA EL PASO', category_id: 'com' }

async function abrir(cual: 'DividirMovimiento' | 'RecibirPago', movimiento: typeof CENA, tablas: Filas = GRUPOS, erroresAlEscribir = {}) {
  doble = crearSupabaseDoble({ tablas, erroresAlEscribir })
  const { AuthProvider } = await import('@/hooks/useAuth')
  const Hoja = cual === 'DividirMovimiento' ? (await import('./DividirMovimiento')).DividirMovimiento : (await import('./RecibirPago')).RecibirPago
  const onClose = vi.fn()
  render(
    <AuthProvider>
      <Hoja movimiento={movimiento} onClose={onClose} />
    </AuthProvider>,
  )
  await asentar(8)
  return onClose
}
const tocar = async (nombre: string | RegExp, rol: 'button' | 'radio' = 'button') => {
  await act(async () => {
    fireEvent.click(screen.getByRole(rol, { name: nombre }))
  })
  await asentar(4)
}
const altas = (tabla: string) => doble.llamadas.filter((l) => l.tabla === tabla && l.op === 'insert').map((l) => l.payload as Record<string, unknown>)
const bajas = () => doble.llamadas.filter((l) => l.op === 'delete').map((l) => l.tabla)
/** La regla de oro: el dinero ya estaba registrado. */
const sinMoverDinero = () => {
  expect(doble.llamadas.filter((l) => l.tabla === 'transactions' || l.tabla === 'accounts')).toEqual([])
}

describe('dividir un cargo que ya existe', () => {
  it('con la persona sugerida es un toque: mitad, ligado al cargo y sin otro movimiento', { timeout: 30_000 }, async () => {
    const cerrar = await abrir('DividirMovimiento', CENA, { ...GRUPOS, split_expenses: [gasto('viejo', 200, { expense_date: '2026-09-01' })], split_expense_shares: [parte('viejo', 'yo-a', 100), parte('viejo', 'ana', 100)] })
    expect(screen.getByRole('radio', { name: 'Ana' }).getAttribute('aria-checked')).toBe('true')
    await tocar('Me debe $450.00')
    expect(altas('split_expenses')).toEqual([expect.objectContaining({ group_id: 'g-ana', amount: 900, paid_by_member_id: 'yo-a', account_id: null, category_id: 'com', expense_date: '2026-11-02', description: 'Taqueria el paso' })])
    expect((altas('split_expense_shares')[0] as unknown as { member_id: string; amount: number }[]).map((s) => [s.member_id, s.amount])).toEqual([['yo-a', 450], ['ana', 450]])
    expect(altas('movimiento_enlaces')).toEqual([{ user_id: 'u-1', transaction_id: 'mov-1', expense_id: 'ins-1' }])
    sinMoverDinero()
    expect(cerrar).toHaveBeenCalled()

    const aviso = useToastStore.getState().toasts.at(-1)!
    expect(aviso).toMatchObject({ title: 'Ana te debe $450.00', message: 'Taqueria el paso. Tu parte: $450.00' })
    await act(async () => aviso.action!.onClick())
    await asentar(4)
    // El enlace se va en cascada con el gasto; el cargo no se toca.
    expect(bajas()).toEqual(['split_expenses'])
    sinMoverDinero()
  })

  it('«Otro monto» guarda sólo lo que te deben, no cuánto fue todo', { timeout: 30_000 }, async () => {
    await abrir('DividirMovimiento', CENA)
    await tocar('Ana', 'radio')
    await tocar('Otro monto', 'radio')
    await act(async () => {
      fireEvent.change(screen.getByLabelText('¿Cuánto te debe?'), { target: { value: '300' } })
    })
    expect(document.body.textContent).toMatch(/Tu parte: \$600\.00/)
    await tocar('Me debe $300.00')
    expect(altas('split_expenses')[0]).toMatchObject({ amount: 300 })
    expect((altas('split_expense_shares')[0] as unknown as { member_id: string }[]).map((s) => s.member_id)).toEqual(['ana'])
  })

  it('en un grupo de tres se parte entre todos', { timeout: 30_000 }, async () => {
    await abrir('DividirMovimiento', CENA)
    await tocar('Viaje', 'radio')
    await tocar('Me deben $600.00')
    expect(altas('split_expenses')[0]).toMatchObject({ group_id: 'g-viaje', amount: 900, paid_by_member_id: 'yo-v' })
    expect(altas('split_expense_shares')[0]).toHaveLength(3)
  })

  it('con alguien nuevo es un préstamo ligado, y pide el nombre', { timeout: 30_000 }, async () => {
    await abrir('DividirMovimiento', { ...CENA, amount: -900, description: 'SPEI ENVIADO', category_id: null as never })
    await tocar(/Otra persona/, 'radio')
    // Una transferencia propone «Todo»: suele ser un préstamo completo.
    await tocar('Me debe $900.00')
    expect(screen.getByRole('alert').textContent).toMatch(/Escribe a quién/)
    expect(doble.llamadas.filter((l) => l.op === 'insert')).toEqual([])
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Nombre de la persona'), { target: { value: 'Dani' } })
    })
    await tocar('Me debe $900.00')
    expect(altas('loans')).toEqual([expect.objectContaining({ name: 'Dani', amount: 900, direction: 'owed_to_me', loan_date: '2026-11-02' })])
    expect(altas('movimiento_enlaces')).toEqual([{ user_id: 'u-1', transaction_id: 'mov-1', loan_id: 'ins-1' }])
    sinMoverDinero()
  })

  it('no deja repartir más de lo que queda del cargo', { timeout: 30_000 }, async () => {
    await abrir('DividirMovimiento', CENA, {
      ...GRUPOS,
      movimiento_enlaces: [{ id: 'e1', transaction_id: 'mov-1', expense_id: null, loan_id: 'l1', loan_payment_id: null, settlement_id: null, loans: { name: 'Beto', amount: 600 } }],
    })
    expect(within(screen.getByRole('region', { name: 'Ya repartido' })).getByText('Beto')).toBeTruthy()
    await tocar('Ana', 'radio')
    await tocar('Me debe $450.00')
    expect(screen.getByRole('alert').textContent).toMatch(/quedan \$300\.00/)
    expect(doble.llamadas.filter((l) => l.op === 'insert')).toEqual([])
  })

  it('si ya lo tenías en Préstamos, lo liga en vez de repetirlo', { timeout: 30_000 }, async () => {
    await abrir('DividirMovimiento', CENA, { ...GRUPOS, split_expenses: [gasto('ya', 300)], split_expense_shares: [parte('ya', 'ana', 300)] })
    const seccion = screen.getByRole('region', { name: 'Ya está en Préstamos' })
    expect(seccion.textContent).toMatch(/Ana · te debe \$300\.00/)
    await tocar(/Es éste/)
    expect(altas('movimiento_enlaces')).toEqual([{ user_id: 'u-1', transaction_id: 'mov-1', expense_id: 'ya' }])
    expect(altas('split_expenses')).toEqual([])
  })

  it('si no se pudo ligar, no deja el gasto dividido a medias', { timeout: 30_000 }, async () => {
    const cerrar = await abrir('DividirMovimiento', CENA, GRUPOS, { movimiento_enlaces: { message: 'no', code: 'PGRST205' } })
    await tocar('Ana', 'radio')
    await tocar('Me debe $450.00')
    expect(bajas()).toEqual(['split_expenses'])
    expect(screen.getByRole('alert').textContent).toMatch(/migración 049/)
    expect(cerrar).not.toHaveBeenCalled()
  })
})

describe('te pagaron, o pagaste lo que debías', () => {
  const DEPOSITO = { id: 'dep', amount: 500, date: '2026-11-10', description: 'SPEI RECIBIDO DANI LOPEZ', category_id: null as never }

  it('propone a quien menciona el banco, abona a lo más viejo primero y no cuenta como ingreso', { timeout: 30_000 }, async () => {
    await abrir('RecibirPago', DEPOSITO, {
      loans: [prestamo('l2', 'Dani', 400, { created_at: '2026-10-20T18:00:00Z' }), prestamo('l1', 'Dani', 200, { created_at: '2026-10-01T18:00:00Z' }), prestamo('l3', 'Eva', 5000)],
    })
    expect(screen.getByRole('radio', { name: /Dani/ }).getAttribute('aria-checked')).toBe('true')
    await tocar('Dani me pagó $500.00')
    expect(altas('loan_payments').map((p) => [p.loan_id, p.amount])).toEqual([['l1', 200], ['l2', 300]])
    expect(altas('movimiento_enlaces')).toHaveLength(2)
    // El de $200 quedó pagado; al otro le faltan $100.
    expect(doble.llamadas.filter((l) => l.tabla === 'loans' && l.op === 'update')).toHaveLength(1)
    sinMoverDinero()
  })

  it('si el depósito es mayor que la deuda, el resto sigue siendo ingreso', { timeout: 30_000 }, async () => {
    await abrir('RecibirPago', DEPOSITO, { loans: [prestamo('l1', 'Dani', 200)] })
    expect(document.body.textContent).toMatch(/Los otros \$300\.00 siguen contando como ingreso/)
    await tocar('Dani me pagó $200.00')
    expect(altas('loan_payments')).toEqual([expect.objectContaining({ loan_id: 'l1', amount: 200 })])
  })

  it('sin nadie que te deba, lo dice', { timeout: 30_000 }, async () => {
    await abrir('RecibirPago', DEPOSITO, { loans: [prestamo('l1', 'Dani', 200, { direction: 'i_owe' })] })
    expect(screen.getByText('Nadie te debe')).toBeTruthy()
  })

  it('«Le pagué» sale cuando tú debes, y abona tu deuda', { timeout: 30_000 }, async () => {
    await abrir('DividirMovimiento', { ...CENA, amount: -900, description: 'SPEI ENVIADO DANI' }, { loans: [prestamo('l1', 'Dani', 700, { direction: 'i_owe' })] })
    expect(screen.getByRole('radio', { name: 'Le pagué' }).getAttribute('aria-checked')).toBe('true')
    await tocar('Le pagué $700.00')
    expect(altas('loan_payments')).toEqual([expect.objectContaining({ loan_id: 'l1', amount: 700 })])
    expect(altas('loans')).toEqual([])
    sinMoverDinero()
  })
})
