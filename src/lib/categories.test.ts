import { describe, expect, it } from 'vitest'
import { categoriaDePresupuesto, CATEGORIAS_SUGERIDAS, ICONOS_CATEGORIA, mismoNombre, sugeridasQueFaltan } from './categories'
import type { Category } from '@/types'

const cat = (id: string, name: string, padre_id: string | null = null): Category => ({ id, user_id: 'u', name, kind: 'variable', icon: null, color: null, created_at: '', padre_id })

describe('categorías', () => {
  it('compara nombres sin mayúsculas ni acentos', () => {
    expect(mismoNombre(' Súper ', 'super')).toBe(true)
    expect(sugeridasQueFaltan([{ name: 'VIAJES' }]).map((c) => c.name)).not.toContain('Viajes')
  })
  it('las sugeridas usan íconos que existen', () => {
    for (const s of CATEGORIAS_SUGERIDAS) expect(ICONOS_CATEGORIA[s.icon]).toBeTruthy()
  })
  it('en el presupuesto, la de abajo cuenta en la de arriba salvo que tenga su partida', () => {
    const m = new Map([cat('com', 'Comida'), cat('res', 'Restaurantes', 'com'), cat('via', 'Viajes')].map((c) => [c.id, c]))
    expect(categoriaDePresupuesto('res', m, new Set(['com']))).toBe('com')
    expect(categoriaDePresupuesto('res', m, new Set(['com', 'res']))).toBe('res')
    expect(categoriaDePresupuesto('via', m, new Set(['com']))).toBe('via')
  })
})
