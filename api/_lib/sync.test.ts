import { describe, expect, it } from 'vitest'
import { diaEnMexico, esImportable, txToRow } from './sync'

const tx = (o: Record<string, unknown> = {}) =>
  ({
    id_transaction: 'syf-1',
    id_account: 'a',
    id_account_type: 't',
    id_credential: 'c',
    description: ' OXXO CENTRO ',
    amount: -120,
    currency: 'MXN',
    // 2026-11-05 19:30 en la Ciudad de México = 2026-11-06 01:30 UTC.
    dt_transaction: Date.UTC(2026, 10, 6, 1, 30) / 1000,
    ...o,
  }) as never

describe('Syncfy → movimientos', () => {
  it('fecha en hora de la Ciudad de México, no UTC', () => {
    expect(diaEnMexico(Date.UTC(2026, 10, 6, 1, 30) / 1000)).toBe('2026-11-05')
    expect(diaEnMexico(Date.UTC(2026, 10, 6, 7, 0) / 1000)).toBe('2026-11-06')
  })

  it('en tarjeta invierte el signo (compra = deuda arriba) y conserva el id del banco', () => {
    const fila = txToRow(tx(), 'u', { id: 'acc', type: 'credit' } as never, new Map())
    expect(fila).toMatchObject({ external_id: 'syf-1', amount: 120, date: '2026-11-05', type: 'sync', source: 'syncfy', description: 'OXXO CENTRO' })
    expect(txToRow(tx(), 'u', { id: 'acc', type: 'debit' } as never, new Map()).amount).toBe(-120)
  })

  it('no importa pendientes, borrados, deshabilitados ni otras monedas', () => {
    expect(esImportable(tx())).toBe(true)
    expect(esImportable(tx({ is_pending: 1 }))).toBe(false)
    expect(esImportable(tx({ is_deleted: 1 }))).toBe(false)
    expect(esImportable(tx({ is_disable: 1 }))).toBe(false)
    expect(esImportable(tx({ currency: 'USD' }))).toBe(false)
  })
})
