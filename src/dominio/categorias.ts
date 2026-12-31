/**
 * Las categorías que más faltan al leer un estado de cuenta, completas. Las usan
 * la PWA (se ofrecen, no se crean solas) y el servidor MCP al crear una de ellas.
 */

/**
 * Ocho tonos que se distinguen entre sí también con daltonismo, en este orden
 * (validados sobre blanco: separación deután/protán ≥ 8 entre vecinos). Los de
 * v1.25 no pasaban: el rosa y el verde se confundían.
 */
export const COLORES_CATEGORIA = ['#2A4BFF', '#E8662A', '#00A888', '#D99100', '#D6568F', '#008A17', '#7A5BEA', '#B23A3A'] as const

export interface CategoriaSugerida {
  name: string
  kind: 'fixed' | 'variable'
  /** Clave de ICONOS_CATEGORIA (src/lib/categories.ts). */
  icon: string
  color: string
  /** El nombre de la categoría de la que es parte, si existe. */
  padre?: string
}

export const CATEGORIAS_SUGERIDAS: readonly CategoriaSugerida[] = [
  { name: 'Restaurantes', kind: 'variable', icon: 'restaurante', color: '#E8662A', padre: 'Comida' },
  { name: 'Viajes', kind: 'variable', icon: 'viaje', color: '#00A888' },
  { name: 'Compras', kind: 'variable', icon: 'compras', color: '#D6568F' },
  { name: 'Intereses y comisiones', kind: 'variable', icon: 'recibo', color: '#B23A3A' },
]

/** Un nombre comparable: sin mayúsculas ni acentos. */
export const nombreComparable = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase()

export const categoriaSugerida = (nombre: string): CategoriaSugerida | undefined =>
  CATEGORIAS_SUGERIDAS.find((c) => nombreComparable(c.name) === nombreComparable(nombre))
