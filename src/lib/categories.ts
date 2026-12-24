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
import type { Category, CategoryKind } from '@/types'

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

/** Colores que se distinguen entre sí y del texto; ≥ 3:1 sobre blanco. */
export const COLORES_CATEGORIA = ['#2A4BFF', '#6F4FE0', '#C2417C', '#C4532D', '#9A6B00', '#1F8F58', '#0E7C86', '#5A5F73'] as const

/**
 * Las que más faltan al leer un estado de cuenta. Se ofrecen, no se crean solas.
 * `padre`: el nombre de la categoría de la que cuelgan, si existe.
 */
export const CATEGORIAS_SUGERIDAS: readonly { name: string; kind: CategoryKind; icon: string; color: string; padre?: string }[] = [
  { name: 'Restaurantes', kind: 'variable', icon: 'restaurante', color: '#C4532D', padre: 'Comida' },
  { name: 'Viajes', kind: 'variable', icon: 'viaje', color: '#0E7C86' },
  { name: 'Compras', kind: 'variable', icon: 'compras', color: '#C2417C' },
  { name: 'Intereses y comisiones', kind: 'variable', icon: 'recibo', color: '#5A5F73' },
]

const sinAcentos = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()

/** ¿Son el mismo nombre? Sin mayúsculas ni acentos. */
export function mismoNombre(a: string, b: string): boolean {
  return sinAcentos(a) === sinAcentos(b)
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
  return (category.icon ? ICONOS_CATEGORIA[category.icon] : undefined) ?? ICON_BY_NAME[category.name] ?? IconCategory
}

export function categoryColor(category: Category | null | undefined): string {
  if (!category) return '#6b6375'
  return category.color ?? COLOR_BY_KIND[category.kind]
}
