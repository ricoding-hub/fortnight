import { diasEntre, normalizarDescripcion } from './conciliacion.js'
import { clasificar } from './movimiento.js'

/**
 * En qué se fue el dinero: reconocer el comercio detrás de una descripción del
 * banco, sugerirle categoría y encontrar el dinero que sólo cambió de cuenta.
 *
 * Todo son SUGERENCIAS: nada de aquí escribe. Lo usan la bandeja «Por
 * identificar» de la PWA y el servidor MCP. Reglas de la carpeta en fechas.ts.
 */

/* ── El comercio ──────────────────────────────────────────────────────────── */

/** Pasarelas que van antes del nombre real: «MERPAGO*TACOS» es «tacos». */
const PASARELA = /^(merpago|mercadopago|mercado pago|paypal|pay pal|pp|conekta|clip mx|clip|sr pago|stripe|openpay|payu|zettle|izettle|sumup|sq|ebanx|dlo|toku)\s+(?=\S)/

/**
 * Un mismo comercio con muchos nombres. El orden importa: Uber Eats es comida y
 * Uber es transporte, y el banco los escribe casi igual.
 */
const ALIAS: readonly { patron: RegExp; clave: string; nombre: string }[] = [
  { patron: /\b(uber|ubr)\b.*\beats\b/, clave: 'uber eats', nombre: 'Uber Eats' },
  { patron: /\b(uber|ubr)\b/, clave: 'uber', nombre: 'Uber' },
  { patron: /\bdidi\b.*\b(food|comida|entrega)/, clave: 'didi food', nombre: 'DiDi Food' },
  { patron: /\bdidi\b/, clave: 'didi', nombre: 'DiDi' },
  { patron: /\brappi/, clave: 'rappi', nombre: 'Rappi' },
  { patron: /\b(amazon|amzn)\b/, clave: 'amazon', nombre: 'Amazon' },
  { patron: /\boxxo ?gas/, clave: 'oxxo gas', nombre: 'Oxxo Gas' },
  { patron: /\boxxo/, clave: 'oxxo', nombre: 'Oxxo' },
  { patron: /\b(7|seven) eleven\b/, clave: '7 eleven', nombre: '7-Eleven' },
  { patron: /\bstarbucks\b/, clave: 'starbucks', nombre: 'Starbucks' },
  { patron: /\bairbnb\b/, clave: 'airbnb', nombre: 'Airbnb' },
  { patron: /\bwal ?mart\b/, clave: 'walmart', nombre: 'Walmart' },
  { patron: /\bcostco\b/, clave: 'costco', nombre: 'Costco' },
  { patron: /\b(mercado ?libre|mercadolib)/, clave: 'mercado libre', nombre: 'Mercado Libre' },
  { patron: /\b(itunes\w*|apple c\w*|apple com)\b/, clave: 'apple', nombre: 'Apple' },
  { patron: /\bnetflix\b/, clave: 'netflix', nombre: 'Netflix' },
  { patron: /\bspotify\b/, clave: 'spotify', nombre: 'Spotify' },
  { patron: /\bplaystation\b/, clave: 'playstation', nombre: 'PlayStation' },
  { patron: /\bcinepolis\b/, clave: 'cinepolis', nombre: 'Cinépolis' },
  { patron: /\bcinemex\b/, clave: 'cinemex', nombre: 'Cinemex' },
]

const RUIDO = /\b(tarjeta digital|pending|a \d{1,2} msi|\d{1,2} msi|ecom|com mx)\b/g

function limpia(descripcion: string | null | undefined): string {
  const base = normalizarDescripcion(descripcion).replace(RUIDO, ' ').replace(/\s+/g, ' ').trim()
  const sin = base.replace(PASARELA, '').trim()
  return sin || base
}

/**
 * La clave con la que se agrupa y se recuerda un comercio. Vacía si la
 * descripción no dice nada (un movimiento sin nota no es «el mismo» que otro).
 */
export function claveComercio(descripcion: string | null | undefined): string {
  const d = limpia(descripcion)
  const alias = ALIAS.find((a) => a.patron.test(d))
  if (alias) return alias.clave
  return d.length >= 2 ? d.slice(0, 80).trim() : ''
}

/** El nombre para mostrar: «MERPAGO*LA ESQUINA» → «La esquina». */
export function nombreComercio(descripcion: string | null | undefined): string {
  const d = limpia(descripcion)
  const alias = ALIAS.find((a) => a.patron.test(d))
  if (alias) return alias.nombre
  if (!d) return 'Sin descripción'
  return d.charAt(0).toUpperCase() + d.slice(1)
}

/* ── La categoría ─────────────────────────────────────────────────────────── */

export interface CategoriaDominio {
  id: string
  name: string
  kind: string
}

/**
 * Tipos de comercio, del más específico al más general, con los nombres de
 * categoría que aceptan: el primero es el ideal; los demás, lo más cercano que
 * trae una cuenta nueva. Sin ninguno se sugiere CREAR el ideal: meter un hotel
 * en «Otros» o en «Renta» sería adivinar de más.
 */
const TIPOS: readonly { patron: RegExp; categorias: readonly string[] }[] = [
  {
    patron: /\b(interes|intereses|comision|comisiones|anualidad)\b|\bpenaliza|\bpago tardio\b|^iva\b/,
    categorias: ['Intereses y comisiones', 'Intereses', 'Comisiones'],
  },
  {
    patron:
      /\b(uber eats|didi food|rappi|starbucks|restaurant\w*|restaurante\w*|rest|taco|tacos|taqueria|tamal|tamales|pizza\w*|sushi|burger\w*|hamburgues\w*|cafe|cafeteria|coffee|mariscos|alitas|wings|torta|tortas|pozole\w*|birria\w*|cocina|comedor|fonda|antojitos|pollo|pollos|chilaquil\w*|asador|carnes asadas|elotes|helados|neveria|panaderia|pasteleria|bistro|grill|foods?)\b/,
    categorias: ['Restaurantes', 'Comida'],
  },
  {
    patron:
      /\b(hotel\w*|hostal|hostel|airbnb|booking|expedia|despegar|trivago|volaris|viva ?aerobus|aeromexico|primera plus|etn|flixbus|autobuses|hospedaje|estancias?|tours?|tur|aeropuerto)\b/,
    categorias: ['Viajes'],
  },
  {
    patron:
      /\b(uber|didi|cabify|indriver|taxi\w*|metro|metrobus\w*|gasol\w*|megagas|oxxo gas|pemex|estaciona\w*|parking|parquimetro|caseta|peaje|televia|autolavado|car wash|pase urbano|ecobici)\b/,
    categorias: ['Transporte'],
  },
  {
    patron:
      /\b(farmacia\w*|farm|far|f ahorro|similares|doctor\w*|medic\w*|dentista|dental|hospital|clinica|laboratorio\w*|optica|gimnasio|gym|smart ?fit)\b/,
    categorias: ['Salud'],
  },
  {
    patron: /\b(netflix|spotify|disney|hbo|max|icloud|apple|youtube|prime video|playstation|xbox|nintendo|steam|claude|anthropic|openai|chatgpt|suscripcion|membresia)\b/,
    categorias: ['Suscripciones'],
  },
  {
    patron: /\b(telcel|telmex|izzi|totalplay|megacable|movistar|cfe|recarga|internet|gas natural|servicio de agua)\b/,
    categorias: ['Servicios'],
  },
  {
    patron: /\b(cinepolis|cinemex|bar|cantina|antro|cerveceria|boletos|tickets|ticketmaster|boletia|eventbrite|teatro|museo)\b/,
    categorias: ['Social'],
  },
  {
    patron:
      /\b(amazon|mercado libre|tiktok|shein|temu|aliexpress|liverpool|palacio de hierro|coppel|elektra|sears|zara|bershka|pull bear|stradivarius|nike|adidas|costco|sams|home depot|ikea|best buy|steren|miniso)\b/,
    categorias: ['Compras'],
  },
  {
    patron: /\b(oxxo|7 eleven|super|superama|supermercado|walmart|soriana|chedraui|aurrera|bodega aurrera|la comer|heb|abarrotes|fruteria|carniceria|mercado)\b/,
    categorias: ['Comida', 'Despensa', 'Súper'],
  },
]

const igual = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()

export interface SugerenciaCategoria {
  /** null: la categoría ideal no existe todavía; `nombre` dice cuál crear. */
  categoryId: string | null
  nombre: string
  /** De dónde sale: lo que ya elegiste gana sobre lo que dice el diccionario. */
  por: 'regla' | 'historial' | 'diccionario'
}

export interface FuentesCategoria {
  categorias: readonly CategoriaDominio[]
  /** clave del comercio → categoría (tabla comercio_reglas). */
  reglas?: ReadonlyMap<string, string>
  /** clave del comercio → categoría que más le has puesto (`historialDeCategorias`). */
  historial?: ReadonlyMap<string, string>
}

/** La categoría de gasto que parece tocarle, o null si no hay nada que decir. */
export function sugerirCategoria(descripcion: string | null | undefined, f: FuentesCategoria): SugerenciaCategoria | null {
  const clave = claveComercio(descripcion)
  if (!clave) return null
  const porId = (id: string | undefined, por: SugerenciaCategoria['por']): SugerenciaCategoria | null => {
    const c = id ? f.categorias.find((x) => x.id === id) : undefined
    return c ? { categoryId: c.id, nombre: c.name, por } : null
  }
  const propia = porId(f.reglas?.get(clave), 'regla') ?? porId(f.historial?.get(clave), 'historial')
  if (propia) return propia
  const tipo = TIPOS.find((t) => t.patron.test(clave))
  if (!tipo) return null
  for (const nombre of tipo.categorias) {
    const c = f.categorias.find((x) => x.kind !== 'income' && igual(x.name) === igual(nombre))
    if (c) return { categoryId: c.id, nombre: c.name, por: 'diccionario' }
  }
  return { categoryId: null, nombre: tipo.categorias[0], por: 'diccionario' }
}

/**
 * Qué categoría le pones a cada comercio, según lo ya clasificado. Sólo cuando
 * es clara: al menos 6 de cada 10 veces la misma.
 */
export function historialDeCategorias(
  movs: readonly { description: string | null; category_id: string | null }[],
): Map<string, string> {
  const cuentas = new Map<string, Map<string, number>>()
  for (const m of movs) {
    if (!m.category_id) continue
    const clave = claveComercio(m.description)
    if (!clave) continue
    const c = cuentas.get(clave) ?? new Map<string, number>()
    c.set(m.category_id, (c.get(m.category_id) ?? 0) + 1)
    cuentas.set(clave, c)
  }
  const r = new Map<string, string>()
  for (const [clave, c] of cuentas) {
    const total = [...c.values()].reduce((a, b) => a + b, 0)
    const [id, n] = [...c.entries()].sort((a, b) => b[1] - a[1])[0]
    if (n / total >= 0.6) r.set(clave, id)
  }
  return r
}

/* ── Lo que falta identificar ─────────────────────────────────────────────── */

export interface MovimientoDominio {
  id: string
  account_id: string
  amount: number | string
  date: string
  description: string | null
  type: string
  category_id: string | null
  transfer_id?: string | null
}

export interface CuentaDominio {
  id: string
  name: string
  type: string
}

/** ¿Le falta decir en qué fue? Compras, gastos, depósitos y compras a meses sin categoría. */
export function faltaIdentificar(m: MovimientoDominio, cuenta: Pick<CuentaDominio, 'type'> | undefined): boolean {
  if (m.category_id || !cuenta || !(Math.abs(Number(m.amount)) > 0)) return false
  const clase = clasificar(m, cuenta)
  if (clase === 'cargo-msi') return Number(m.amount) > 0
  return clase === 'gasto' || clase === 'ingreso'
}

export interface GrupoComercio<M extends MovimientoDominio = MovimientoDominio> {
  /** Única en la lista. Un movimiento sin descripción va solo. */
  id: string
  /** La clave para recordar la elección; vacía si no hay comercio que recordar. */
  clave: string
  nombre: string
  sentido: 'gasto' | 'ingreso'
  movs: M[]
  /** Suma sin signo. */
  total: number
}

/** Junta por comercio lo que falta identificar, de lo que más pesa a lo que menos. */
export function agruparPorComercio<M extends MovimientoDominio>(
  movs: readonly M[],
  cuentas: ReadonlyMap<string, Pick<CuentaDominio, 'type'>>,
): GrupoComercio<M>[] {
  const grupos = new Map<string, GrupoComercio<M>>()
  for (const m of movs) {
    const cuenta = cuentas.get(m.account_id)
    if (!faltaIdentificar(m, cuenta)) continue
    const sentido = clasificar(m, cuenta) === 'ingreso' ? 'ingreso' : 'gasto'
    const clave = claveComercio(m.description)
    const id = clave ? `${sentido}:${clave}` : `${sentido}:#${m.id}`
    const g = grupos.get(id) ?? { id, clave, nombre: nombreComercio(m.description), sentido, movs: [], total: 0 }
    g.movs.push(m)
    g.total = Math.round((g.total + Math.abs(Number(m.amount))) * 100) / 100
    grupos.set(id, g)
  }
  for (const g of grupos.values()) g.movs.sort((a, b) => b.date.localeCompare(a.date))
  return [...grupos.values()].sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre))
}

/* ── Entre mis cuentas ────────────────────────────────────────────────────── */

export interface ParPropio<M extends MovimientoDominio = MovimientoDominio> {
  salida: M
  entrada: M
  tipo: 'pago-tarjeta' | 'traspaso' | 'disposicion'
  dias: number
  /** Hay otro movimiento por el mismo monto que también podría ser: que decida la persona. */
  dudoso: boolean
}

const centavos = (m: MovimientoDominio) => Math.round(Math.abs(Number(m.amount)) * 100)

/**
 * El mismo dinero visto desde dos cuentas propias: salió de una y entró a otra
 * por el mismo monto exacto, con pocos días de diferencia. Sin unirlos, pagar la
 * tarjeta desde débito cuenta como un gasto más, encima de las compras.
 *
 * Uno a uno; gana la pareja más cercana. Lo que ya tiene categoría o ya es una
 * transferencia no se toca: alguien ya dijo qué era.
 */
export function emparejarPropios<M extends MovimientoDominio>(
  movs: readonly M[],
  cuentas: ReadonlyMap<string, Pick<CuentaDominio, 'type'>>,
): ParPropio<M>[] {
  const libres = movs.filter((m) => (m.type === 'transaction' || m.type === 'sync') && !m.transfer_id && !m.category_id && centavos(m) > 0)
  const credito = (m: M) => cuentas.get(m.account_id)?.type === 'credit'
  const conocida = (m: M) => cuentas.has(m.account_id)
  const salidas = libres.filter((m) => conocida(m) && (credito(m) ? Number(m.amount) > 0 : Number(m.amount) < 0))
  const entradas = new Map<number, M[]>()
  for (const m of libres) {
    if (!conocida(m) || !(credito(m) ? Number(m.amount) < 0 : Number(m.amount) > 0)) continue
    const c = centavos(m)
    entradas.set(c, [...(entradas.get(c) ?? []), m])
  }

  const candidatos: { s: M; e: M; tipo: ParPropio['tipo']; dias: number }[] = []
  for (const s of salidas) {
    for (const e of entradas.get(centavos(s)) ?? []) {
      if (e.account_id === s.account_id) continue
      // De tarjeta a tarjeta no hay traspaso: son una compra y un pago cualquiera.
      if (credito(s) && credito(e)) continue
      const tipo = credito(e) ? 'pago-tarjeta' : credito(s) ? 'disposicion' : 'traspaso'
      const dias = diasEntre(s.date, e.date)
      // Una compra con tarjeta y un depósito del mismo monto suelen ser
      // casualidad: a la disposición se le pide el mismo día o el siguiente.
      if (dias > (tipo === 'disposicion' ? 1 : 3)) continue
      candidatos.push({ s, e, tipo, dias })
    }
  }
  const veces = new Map<string, number>()
  for (const c of candidatos) for (const id of [c.s.id, c.e.id]) veces.set(id, (veces.get(id) ?? 0) + 1)

  candidatos.sort((a, b) => a.dias - b.dias || b.s.date.localeCompare(a.s.date) || a.s.id.localeCompare(b.s.id) || a.e.id.localeCompare(b.e.id))
  const usados = new Set<string>()
  const pares: ParPropio<M>[] = []
  for (const c of candidatos) {
    if (usados.has(c.s.id) || usados.has(c.e.id)) continue
    usados.add(c.s.id)
    usados.add(c.e.id)
    pares.push({ salida: c.s, entrada: c.e, tipo: c.tipo, dias: c.dias, dudoso: (veces.get(c.s.id) ?? 0) > 1 || (veces.get(c.e.id) ?? 0) > 1 })
  }
  return pares
}

/** El tipo de comercio según el diccionario («Restaurantes», «Viajes»…), exista o no la categoría. */
export function tipoDeComercio(descripcion: string | null | undefined): string | null {
  const clave = claveComercio(descripcion)
  return clave ? (TIPOS.find((t) => t.patron.test(clave))?.categorias[0] ?? null) : null
}
