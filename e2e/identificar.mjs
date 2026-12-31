/**
 * «Por identificar» y las categorías, en un navegador real y a tamaño de
 * teléfono: que quepa, que se pueda tocar y que un toque mande lo correcto.
 *
 *   node e2e/identificar.mjs
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'

const PUERTO = 5203
const BASE = `http://127.0.0.1:${PUERTO}`
const SB = 'https://fake.supabase.co'
const SHOTS = 'e2e/capturas'
mkdirSync(SHOTS, { recursive: true })

/* ── Datos simulados ──────────────────────────────────────────────────────── */

const ahora = Math.floor(Date.now() / 1000)
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u-1', role: 'authenticated', exp: ahora + 3600 })}.firma`
const usuario = {
  id: 'u-1', aud: 'authenticated', role: 'authenticated', email: 'prueba@fortnight.test',
  app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z',
}
const sesion = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: ahora + 3600, user: usuario }

const cuenta = (o) => ({
  user_id: 'u-1', credit_limit: null, cut_day: null, payment_due_day: null, payment_grace_days: null,
  color: null, logo_domain: null, cost_type: null, apr: null, min_payment_pct: null, prepay_buffer: 0,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', source: 'manual', ...o,
})
const hace = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)
let k = 0
const mov = (account_id, amount, description, dias, extra = {}) => ({
  id: `m-${++k}`, user_id: 'u-1', account_id, amount, description, date: hace(dias), type: 'transaction', category_id: null,
  transfer_id: null, installment_id: null, source: 'mcp', external_id: null, created_at: `${hace(dias)}T18:00:00Z`, ...extra,
})
const TABLAS = {
  accounts: [
    cuenta({ id: 'a-1', name: 'Cuenta de débito con nombre largo', type: 'debit', balance: 860, sort_order: 0 }),
    cuenta({ id: 'a-2', name: 'Tarjeta', type: 'credit', balance: 23329, credit_limit: 40000, cut_day: 5, payment_due_day: 25, sort_order: 1 }),
  ],
  categories: ['Renta:fixed', 'Servicios:fixed', 'Suscripciones:fixed', 'Comida:variable', 'Social:variable', 'Transporte:variable', 'Salud:variable', 'Otros:variable', 'Salario:income'].map((x, i) => {
    const [name, kind] = x.split(':')
    return { id: `c-${i}`, user_id: 'u-1', name, kind, icon: null, color: null, created_at: '', padre_id: null }
  }),
  transactions: [
    mov('a-2', 6400, 'HOTEL LAS FLORES DEL CAMINO REAL', 20), mov('a-2', 1200.5, 'MERPAGO*TAQUERIA EL PASO', 12), mov('a-2', 45, 'OXXO NORTE', 3),
    mov('a-2', 32.5, 'OXXO SUR', 5), mov('a-2', 18, 'OXXO CENTRO', 9), mov('a-2', 109.9, 'UBR* PENDING.UBER.COM', 8), mov('a-1', 2500, 'SPEI RECIBIDO', 6),
    mov('a-2', 777, 'NEGOCIO DESCONOCIDO', 7), mov('a-1', -1500, 'PAGO TDC', 11), mov('a-2', -1500, 'SU PAGO GRACIAS', 10),
    mov('a-2', 300, 'FARMACIA CENTRO', 15, { category_id: 'c-6' }),
  ],
  comercio_reglas: [],
  user_config: [],
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
}

async function simularSupabase(context, escrituras) {
  await context.route(`${SB}/**`, async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    const url = new URL(req.url())
    const json = (status, cuerpo) =>
      route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) })

    if (url.pathname.startsWith('/auth/v1/user')) return json(200, usuario)
    if (url.pathname.startsWith('/auth/v1/token')) return json(200, sesion)
    if (url.pathname.startsWith('/auth/v1/')) return json(200, {})

    if (url.pathname.startsWith('/rest/v1/')) {
      const tabla = url.pathname.split('/')[3]
      if (req.method() !== 'GET' && req.method() !== 'HEAD') {
        const cuerpo = JSON.parse(req.postData() || 'null')
        escrituras.push({ metodo: req.method(), ruta: url.pathname.slice(9), cuerpo, filtro: url.search })
        if (url.pathname.includes('/rpc/')) return json(200, 'transfer-1')
        if (req.method() === 'POST' && tabla === 'categories') return json(201, { id: `nueva-${escrituras.length}`, created_at: '', icon: null, color: null, ...cuerpo })
        return json(200, [])
      }
      const filas = TABLAS[tabla] ?? []
      // `.single()` / `.maybeSingle()` piden un objeto, no un arreglo.
      if ((req.headers()['accept'] ?? '').includes('pgrst.object')) {
        return filas[0] ? json(200, filas[0]) : json(406, { code: 'PGRST116', message: 'sin filas', details: '', hint: '' })
      }
      return json(200, filas)
    }
    return json(200, {})
  })
  // La tipografía de Google no se alcanza desde aquí y la petición se queda colgada.
  await context.route('https://fonts.googleapis.com/**', (r) => r.abort())
  await context.route('https://fonts.gstatic.com/**', (r) => r.abort())
}

/* ── Servidor de desarrollo ───────────────────────────────────────────────── */

function arrancarVite() {
  const proc = spawn('node', ['node_modules/vite/bin/vite.js', '--port', String(PUERTO), '--host', '127.0.0.1', '--strictPort'], {
    env: { ...process.env, VITE_SUPABASE_URL: SB, VITE_SUPABASE_KEY: 'clave-falsa' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return new Promise((ok, fallo) => {
    const t = setTimeout(() => fallo(new Error('Vite no arrancó en 60 s')), 60_000)
    const ver = (d) => {
      if (String(d).includes('Local:')) { clearTimeout(t); ok(proc) }
    }
    proc.stdout.on('data', ver)
    proc.stderr.on('data', (d) => { if (/error/i.test(String(d))) console.error(String(d)) })
    proc.on('exit', (c) => fallo(new Error(`Vite salió con ${c}`)))
  })
}


let fallos = 0
const comprobar = (ok, m) => { if (!ok) fallos++; console.log(`    ${ok ? 'OK   ' : 'FALLA'} ${m}`) }

const servidor = await arrancarVite()
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })
try {
  for (const t of (process.env.SOLO ? [{ w: 380, h: 800 }] : [{ w: 320, h: 568 }, { w: 380, h: 800 }, { w: 1280, h: 800 }])) {
    console.log(`\n${t.w}×${t.h}`)
    const ctx = await browser.newContext({ viewport: { width: t.w, height: t.h }, deviceScaleFactor: 2, hasTouch: t.w < 1000 })
    await ctx.addInitScript(([clave, v]) => {
      localStorage.setItem(clave, v)
      localStorage.setItem('fortnight_tour_seen', '1')
    }, ['sb-fake-auth-token', JSON.stringify(sesion)])
    const escrituras = []
    await simularSupabase(ctx, escrituras)
    const page = await ctx.newPage()
    const errores = []
    page.on('pageerror', (e) => errores.push(e.message))
    const cabe = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
    const foto = (n) => page.screenshot({ path: `${SHOTS}/identificar-${n}-${t.w}.png` })

    await page.goto(`${BASE}/cuentas/identificar`, { waitUntil: 'domcontentloaded' })
    const lista = page.getByRole('list', { name: 'Movimientos por comercio' })
    await lista.waitFor({ timeout: 40_000 })
    await page.waitForTimeout(500)
    await foto('bandeja')
    const filas = await lista.locator(':scope > li').allInnerTexts()
    comprobar(filas.length === 6 && /Hotel las flores/.test(filas[0]), `6 comercios, primero el que más pesa (${filas.length})`)
    comprobar(filas.some((f) => /Oxxo/.test(f) && /3 movimientos/.test(f)), 'los tres Oxxo van juntos')
    comprobar(await cabe(), 'la bandeja no se desborda')
    const chicos = await page.evaluate(() => [...document.querySelectorAll('main button')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 39).map((b) => b.innerText.slice(0, 20)))
    comprobar(chicos.length === 0, `todo se puede tocar${chicos.length ? `: ${chicos.join(', ')}` : ''}`)
    // Presupuesto y metas se siembran solos en una cuenta vacía: no son de esta pantalla.
    const alMirar = escrituras.filter((e) => /^(transactions|categories|comercio_reglas|rpc\/(unir|separar))/.test(e.ruta)).map((e) => `${e.metodo} ${e.ruta}`)
    comprobar(alMirar.length === 0, `mirar no escribe nada${alMirar.length ? `: ${[...new Set(alMirar)].join(', ')}` : ''}`)

    await lista.locator(':scope > li', { hasText: 'Oxxo' }).getByRole('button', { name: 'Comida' }).click()
    await page.getByText('Oxxo → Comida').waitFor({ timeout: 10_000 })
    const parche = escrituras.find((e) => e.metodo === 'PATCH' && e.ruta === 'transactions')
    comprobar(parche?.cuerpo.category_id === 'c-3' && (parche.filtro.match(/m-/g) ?? []).length === 3, 'un toque pone Comida a los tres')
    comprobar(escrituras.some((e) => e.ruta === 'comercio_reglas' && e.cuerpo.comercio === 'oxxo'), 'y lo recuerda')
    comprobar(await page.getByRole('button', { name: 'Deshacer' }).isVisible(), 'se puede deshacer')
    await foto('aplicado')

    await page.getByRole('region', { name: 'Entre tus cuentas' }).getByRole('button', { name: 'Unir' }).click()
    await page.getByText('Movimientos unidos').waitFor({ timeout: 10_000 })
    comprobar(escrituras.some((e) => e.ruta === 'rpc/unir_transferencia'), 'el pago de la tarjeta se une')

    await lista.locator(':scope > li', { hasText: 'Negocio desconocido' }).getByRole('button', { name: 'Elegir categoría' }).click()
    const hoja = page.getByRole('dialog', { name: 'Negocio desconocido' })
    await hoja.waitFor()
    await page.waitForTimeout(500)
    await foto('elegir')
    const avisos = page.getByRole('alert')
    comprobar((await avisos.count()) <= 1, 'un solo aviso de «Deshacer» a la vez')
    const hojaCaja = await hoja.boundingBox()
    const avisoCaja = (await avisos.count()) ? await avisos.first().boundingBox() : null
    comprobar(t.w > 1000 || !avisoCaja || avisoCaja.y + avisoCaja.height <= hojaCaja.y + 60, 'el aviso no tapa las categorías')
    comprobar(await cabe(), 'elegir categoría no se desborda')
    await hoja.getByRole('button', { name: 'Nueva' }).click()
    const form = page.getByRole('dialog', { name: 'Nueva categoría' })
    await form.waitFor()
    await page.waitForTimeout(500)
    await foto('nueva')
    await form.getByLabel('Nombre').fill('Hogar')
    const boton = form.getByRole('button', { name: 'Crear categoría' })
    const caja = await boton.boundingBox()
    comprobar(caja && caja.y + caja.height <= t.h, 'el botón de crear se ve sin desplazar')
    await boton.click()
    await page.getByText('Negocio desconocido → Hogar').waitFor({ timeout: 10_000 })
    comprobar(escrituras.some((e) => e.ruta === 'categories' && e.cuerpo.name === 'Hogar'), 'crea la categoría y la aplica en el mismo paso')

    await page.goto(`${BASE}/cuentas/movimientos`, { waitUntil: 'domcontentloaded' })
    const buscar = page.getByRole('searchbox', { name: 'Buscar movimientos' })
    await buscar.waitFor({ timeout: 30_000 })
    await page.getByText('por identificar').first().waitFor({ timeout: 15_000 })
    await buscar.fill('hotel')
    await page.waitForTimeout(300)
    await foto('buscar')
    const texto = await page.evaluate(() => document.querySelector('main').innerText)
    comprobar(/HOTEL LAS FLORES/.test(texto) && !/OXXO/.test(texto), 'la búsqueda filtra')
    comprobar(await cabe(), 'Movimientos no se desborda')
    comprobar(errores.length === 0, `sin errores de página${errores.length ? `: ${errores[0]}` : ''}`)
    await ctx.close()
  }
} finally {
  await browser.close()
  servidor.kill()
}
console.log(fallos ? `\n✗ ${fallos} comprobación(es) fallaron.` : '\n✓ Identificar gastos funciona en todos los tamaños.')
process.exit(fallos ? 1 : 0)
