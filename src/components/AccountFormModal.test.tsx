// @vitest-environment jsdom
/**
 * Los ajustes de una tarjeta: el pago mínimo (%) y el estado de cuenta
 * calculado, que va apagado por omisión (modo ligero).
 */
import '@/test/dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AccountFormModal } from './AccountFormModal'
import type { Account } from '@/types'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
afterEach(cleanup)

const NU = {
  id: 'nu', user_id: 'u-1', name: 'Nu', type: 'credit', balance: 4000, credit_limit: 20000, cut_day: 12,
  payment_due_day: 2, payment_grace_days: null, min_payment_pct: null, color: null, logo_domain: null,
  source: 'manual', sort_order: 1, created_at: '', updated_at: '',
} as unknown as Account

function abrir(account: Account = NU) {
  const onUpdate = vi.fn(async (_id: string, _patch: Record<string, unknown>) => {
    void _id
    void _patch
  })
  render(
    <AccountFormModal mode={{ kind: 'edit', account }} onClose={() => {}} onCreate={async () => {}} onUpdate={onUpdate} onDelete={async () => {}} />,
  )
  return onUpdate
}

const guardar = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
  })
}

describe('pago mínimo de la tarjeta', () => {
  it('se guarda como porcentaje', async () => {
    const onUpdate = abrir()
    fireEvent.change(screen.getByLabelText('Pago mínimo (% del saldo)'), { target: { value: '3,5' } })
    await guardar()
    expect(onUpdate).toHaveBeenCalledWith('nu', expect.objectContaining({ min_payment_pct: 3.5 }))
  })

  it('vacío y sin cambios no se manda (se supone 1.5 %)', async () => {
    const onUpdate = abrir()
    await guardar()
    expect(onUpdate).toHaveBeenCalled()
    expect(onUpdate.mock.calls[0][1]).not.toHaveProperty('min_payment_pct')
  })

  it('borrar un porcentaje guardado lo deja en blanco', async () => {
    const onUpdate = abrir({ ...NU, min_payment_pct: 5 } as Account)
    fireEvent.change(screen.getByLabelText('Pago mínimo (% del saldo)'), { target: { value: '' } })
    await guardar()
    expect(onUpdate).toHaveBeenCalledWith('nu', expect.objectContaining({ min_payment_pct: null }))
  })

  it('un porcentaje imposible no se guarda', async () => {
    const onUpdate = abrir()
    fireEvent.change(screen.getByLabelText('Pago mínimo (% del saldo)'), { target: { value: '150' } })
    await guardar()
    expect(screen.getByText('Un porcentaje entre 0.1 y 100')).toBeTruthy()
    expect(onUpdate).not.toHaveBeenCalled()
  })
})

describe('estado de cuenta calculado', () => {
  it('va apagado por omisión y no se manda si no cambia', async () => {
    const onUpdate = abrir()
    expect(screen.getByRole('switch', { name: 'Calcular mi estado de cuenta' }).getAttribute('aria-checked')).toBe('false')
    await guardar()
    expect(onUpdate.mock.calls[0][1]).not.toHaveProperty('track_statement')
  })

  it('encenderlo lo guarda y explica cuándo sirve', async () => {
    const onUpdate = abrir()
    fireEvent.click(screen.getByRole('switch', { name: 'Calcular mi estado de cuenta' }))
    expect(screen.getByText(/Sólo sale bien si registras todos los movimientos/)).toBeTruthy()
    await guardar()
    expect(onUpdate).toHaveBeenCalledWith('nu', expect.objectContaining({ track_statement: true }))
  })
})

describe('alta de cuenta de débito (la de la captura)', () => {
  function crear(onCreate: (a: Record<string, unknown>) => Promise<string[] | void>) {
    render(
      <AccountFormModal mode={{ kind: 'create', type: 'debit' }} onClose={() => {}} onCreate={onCreate as never} onUpdate={async () => {}} onDelete={async () => {}} />,
    )
  }
  async function llenarYCrear() {
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Plata Cajita' } })
    fireEvent.change(screen.getByLabelText('Saldo'), { target: { value: '10' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Crear cuenta' }))
    })
  }

  it('no manda columnas de tarjeta que no usa (pago mínimo, estado de cuenta)', async () => {
    const onCreate = vi.fn(async (_a: Record<string, unknown>) => {
      void _a
    })
    crear(onCreate)
    await llenarYCrear()
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Plata Cajita', type: 'debit', balance: 10 }))
    expect(onCreate.mock.calls[0][0]).not.toHaveProperty('min_payment_pct')
    expect(onCreate.mock.calls[0][0]).not.toHaveProperty('track_statement')
  })

  it('si Supabase lo rechaza, dice la causa y el código (no «Hubo un problema»)', async () => {
    crear(async () => {
      throw { code: '23514', message: 'new row for relation "transactions" violates check constraint "transactions_type_check"' }
    })
    await llenarYCrear()
    const alerta = screen.getByRole('alert')
    expect(alerta.textContent).toMatch(/no acepta este tipo de movimiento/)
    expect(alerta.textContent).toMatch(/código 23514/)
  })

  it('sin conexión lo dice así', async () => {
    crear(async () => {
      throw { code: '', message: 'TypeError: Load failed' }
    })
    await llenarYCrear()
    expect(screen.getByRole('alert').textContent).toMatch(/Sin conexión con el servidor/)
  })
})
