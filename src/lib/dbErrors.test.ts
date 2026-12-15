import { describe, expect, it } from 'vitest'
import { columnaDelError, explicarError, textoDeAviso } from './dbErrors'

describe('errores de la base, con su causa', () => {
  it('sin red (iOS dice «Load failed»)', () => {
    const x = explicarError({ code: '', message: 'TypeError: Load failed' })
    expect(x.tipo).toBe('red')
    expect(x.detalle).toMatch(/Sin conexión/)
    expect(explicarError(new TypeError('Failed to fetch')).tipo).toBe('red')
  })

  it('sesión vencida', () => {
    expect(explicarError({ code: 'PGRST301', message: 'JWT expired' }).tipo).toBe('sesion')
    expect(explicarError(new Error('Not authenticated')).tipo).toBe('sesion')
  })

  it('una columna que falta nombra su migración', () => {
    const x = explicarError({ code: 'PGRST204', message: "Could not find the 'min_payment_pct' column of 'accounts' in the schema cache" })
    expect(x).toMatchObject({ tipo: 'esquema', migracion: '019', codigo: 'PGRST204' })
    expect(x.detalle).toMatch(/migración 019/)
    expect(explicarError({ code: '42703', message: 'column "loan_date" of relation "loans" does not exist' }).migracion).toBe('034')
  })

  it('la regla de tipos sin «transfer» manda a reparar (lo que tumbaba los pagos)', () => {
    const x = explicarError({ code: '23514', message: 'new row for relation "transactions" violates check constraint "transactions_type_check"' })
    expect(x).toMatchObject({ tipo: 'regla', migracion: '040' })
    expect(textoDeAviso(x)).toMatch(/Estado de la base.*\(código 23514\)/)
  })

  it('permiso, duplicado, sólo lectura y proyecto restringido', () => {
    expect(explicarError({ code: '42501', message: 'new row violates row-level security policy' }).tipo).toBe('permiso')
    expect(explicarError({ code: '42501', message: 'account_not_owned' }).detalle).toMatch(/no es tuya/)
    expect(explicarError({ code: '23505', message: 'duplicate key' }).tipo).toBe('duplicado')
    expect(explicarError({ code: '25006', message: 'cannot execute INSERT in a read-only transaction' }).tipo).toBe('solo-lectura')
    expect(explicarError({ code: '', message: 'Service for this project is restricted' }).tipo).toBe('proyecto')
  })

  it('los mensajes propios (ya en español) se respetan; lo desconocido no se inventa', () => {
    expect(explicarError(new Error('La fecha del pago no puede ser futura')).detalle).toBe('La fecha del pago no puede ser futura')
    const x = explicarError({ code: 'XX000', message: 'internal error' })
    expect(x.tipo).toBe('otro')
    expect(textoDeAviso(x)).toMatch(/código XX000/)
  })

  it('lee la columna de los distintos formatos', () => {
    expect(columnaDelError("Could not find the 'kind' column of 'subscriptions' in the schema cache")).toEqual({ columna: 'kind', tabla: 'subscriptions' })
    expect(columnaDelError('column subscriptions.kind does not exist')).toEqual({ tabla: 'subscriptions', columna: 'kind' })
    expect(columnaDelError('column "kind" does not exist')).toEqual({ tabla: null, columna: 'kind' })
  })
})
