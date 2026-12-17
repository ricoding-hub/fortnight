// @vitest-environment jsdom
/**
 * Un movimiento que registró un asistente de IA (source = 'mcp', migración 045)
 * se distingue a simple vista en Movimientos; los demás no cambian.
 */
import '@/test/dom'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { TransactionRow } from './TransactionRow'
import type { Account, Category, Transaction } from '@/types'

afterEach(cleanup)

const BBVA = { id: 'a1', name: 'BBVA', type: 'debit', balance: 1000 } as unknown as Account
const COMIDA = { id: 'c1', name: 'Comida', kind: 'variable', icon: null, color: null } as unknown as Category
const mov = (source: Transaction['source']) =>
  ({
    id: 't1', user_id: 'u-1', account_id: 'a1', amount: -125.5, category_id: 'c1', description: 'Tacos',
    type: 'transaction', date: '2026-12-16', created_at: '', source, external_id: null, installment_id: null,
  }) as unknown as Transaction

describe('TransactionRow', () => {
  it('marca lo que registró un asistente de IA', () => {
    render(<TransactionRow transaction={mov('mcp')} account={BBVA} category={COMIDA} onDelete={async () => {}} />)
    expect(screen.getByTitle('Registrado por un asistente de IA').textContent).toMatch(/IA/)
    expect(screen.getByText('Comida')).toBeTruthy()
  })

  it('lo manual queda igual que siempre', () => {
    render(<TransactionRow transaction={mov('manual')} account={BBVA} category={COMIDA} onDelete={async () => {}} />)
    expect(screen.queryByTitle('Registrado por un asistente de IA')).toBeNull()
  })
})
