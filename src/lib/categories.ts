import {
  IconBallFootball,
  IconBeach,
  IconBook,
  IconChefHat,
  IconCoffee,
  IconCoin,
  IconDeviceGamepad2,
  IconHanger,
  IconMovie,
  IconPaw,
  IconPlane,
  IconReceipt,
  IconSchool,
  IconShoppingBag,
  IconShoppingCart,
  IconTool,
  IconHome,
  IconBolt,
  IconRepeat,
  IconToolsKitchen2,
  IconUsers,
  IconCar,
  IconHeartbeat,
  IconDots,
  IconCash,
  IconTicket,
  IconGift,
  IconCategory,
  type Icon,
} from '@tabler/icons-react'
import { categoriaSugerida, CATEGORIAS_SUGERIDAS, COLORES_CATEGORIA, nombreComparable } from '@/dominio/categorias'
import type { Category, CategoryKind } from '@/types'

export { CATEGORIAS_SUGERIDAS, COLORES_CATEGORIA }

// Seeded categories carry no icon in the DB, so map by name. A category the
// user renames or adds later falls back to the generic icon.
const ICON_BY_NAME: Record<string, Icon> = {
  Renta: IconHome,
  Servicios: IconBolt,
  Suscripciones: IconRepeat,
  Comida: IconToolsKitchen2,
  Social: IconUsers,
  Transporte: IconCar,
  Salud: IconHeartbeat,
  Otros: IconDots,
  Salario: IconCash,
  Vales: IconTicket,
  Extra: IconGift,
}

/** Los que se pueden elegir. La clave se guarda en `categories.icon`. */
export const ICONOS_CATEGORIA: Record<string, Icon> = {
  comida: IconToolsKitchen2,
  restaurante: IconChefHat,
  cafe: IconCoffee,
  super: IconShoppingCart,
  compras: IconShoppingBag,
  ropa: IconHanger,
  viaje: IconPlane,
  playa: IconBeach,
  auto: IconCar,
  casa: IconHome,
  luz: IconBolt,
  suscripcion: IconRepeat,
  recibo: IconReceipt,
  dinero: IconCoin,
  salud: IconHeartbeat,
  personas: IconUsers,
  cine: IconMovie,
  juegos: IconDeviceGamepad2,
  deporte: IconBallFootball,
  mascota: IconPaw,
  libro: IconBook,
  escuela: IconSchool,
  herramienta: IconTool,
  regalo: IconGift,
}

/** ¿Son el mismo nombre? Sin mayúsculas ni acentos. */
export function mismoNombre(a: string, b: string): boolean {
  return nombreComparable(a) === nombreComparable(b)
}

/** Las sugeridas que todavía no tienes. */
export function sugeridasQueFaltan(categorias: readonly Pick<Category, 'name'>[]) {
  return CATEGORIAS_SUGERIDAS.filter((s) => !categorias.some((c) => mismoNombre(c.name, s.name)))
}

/**
 * La categoría a la que se le carga un gasto en el presupuesto: la suya si tiene
 * partida; si no, la de la que cuelga. Sin esto, separar «Restaurantes» de
 * «Comida» dejaba la partida de Comida en ceros.
 */
export function categoriaDePresupuesto(id: string, categorias: ReadonlyMap<string, Category>, conPartida: ReadonlySet<string>): string {
  if (conPartida.has(id)) return id
  const padre = categorias.get(id)?.padre_id
  return padre && conPartida.has(padre) ? padre : id
}

// Chip tint by kind: income mint, fixed Richeto blue, variable peach.
const COLOR_BY_KIND: Record<CategoryKind, string> = {
  fixed: '#2A4BFF',
  variable: '#FFB59E',
  income: '#2BB673',
}

export const KIND_LABEL: Record<CategoryKind, string> = {
  income: 'Ingresos',
  fixed: 'Fijos',
  variable: 'Variables',
}

/** Display order for grouped category lists. */
export const KIND_ORDER: CategoryKind[] = ['income', 'fixed', 'variable']

export function categoryIcon(category: Category | null | undefined): Icon {
  if (!category) return IconCategory
  // Una sugerida que se creó sin ícono (desde Claude, antes de v1.27) lo toma de su nombre.
  const clave = category.icon ?? categoriaSugerida(category.name)?.icon
  return (clave ? ICONOS_CATEGORIA[clave] : undefined) ?? ICON_BY_NAME[category.name] ?? IconCategory
}

export function categoryColor(category: Category | null | undefined): string {
  if (!category) return '#6b6375'
  return category.color ?? categoriaSugerida(category.name)?.color ?? COLOR_BY_KIND[category.kind]
}

/** Lo que no cabe en la gráfica con color propio. */
export const COLOR_OTRAS = '#A9ACBC'
export const COLOR_SIN_CATEGORIA = '#6B7194'

/**
 * El color de cada categoría en una gráfica. El suyo si lo tiene; si no, o si ya
 * lo usa otra de las que se ven, el siguiente libre de la paleta. Se recorre en
 * orden de nombre y no de tamaño: cambiar de mes o de filtro no repinta nada.
 */
export function coloresDeGrafica(visibles: readonly Pick<Category, 'id' | 'name' | 'color'>[]): Map<string, string> {
  const usados = new Set<string>()
  const mapa = new Map<string, string>()
  for (const c of [...visibles].sort((a, b) => a.name.localeCompare(b.name, 'es') || a.id.localeCompare(b.id))) {
    const propio = c.color ?? categoriaSugerida(c.name)?.color
    const color = propio && !usados.has(propio) ? propio : (COLORES_CATEGORIA.find((x) => !usados.has(x)) ?? COLOR_OTRAS)
    usados.add(color)
    mapa.set(c.id, color)
  }
  return mapa
}
