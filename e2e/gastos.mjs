/**
 * El reporte de gastos en un navegador real, a tamaño de teléfono y de laptop:
 * que quepa, que todo se pueda tocar y que las cifras cuadren entre sí.
 *
 *   node e2e/gastos.mjs
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'

const PUERTO = 5205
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
// Fechas por mes y no por días: el reporte se agrupa por mes.
const hoy = new Date()
const dos = (n) => String(n).padStart(2, '0')
const enMes = (atras, dia) => {
  const d = new Date(hoy.getFullYear(), hoy.getMonth() - atras, 1)
  const tope = atras === 0 ? hoy.getDate() : new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(Math.min(dia, tope))}`
}
let k = 0
const mov = (account_id, amount, description, atras, dia, category_id, extra = {}) => ({
  id: `m-${++k}`, user_id: 'u-1', account_id, amount, description, date: enMes(atras, dia), type: 'transaction', category_id,
  transfer_id: null, installment_id: null, source: 'mcp', external_id: null, created_at: `${enMes(atras, dia)}T18:00:00Z`, ...extra,
})
const TABLAS = {
  accounts: [
    cuenta({ id: 'a-1', name: 'Cuenta de débito con nombre largo', type: 'debit', balance: 860, sort_order: 0 }),
    cuenta({ id: 'a-2', name: 'Tarjeta', type: 'credit', balance: 23329, credit_limit: 40000, cut_day: 1, payment_due_day: 20, sort_order: 1 }),
  ],
  categories: ['Comida', 'Restaurantes', 'Viajes', 'Compras', 'Transporte', 'Salud', 'Intereses y comisiones', 'Servicios'].map((name, i) => ({
    id: `c-${i}`, user_id: 'u-1', name, kind: 'variable', icon: null, color: null, created_at: '', padre_id: name === 'Restaurantes' ? 'c-0' : null,
  })),
  transactions: [0, 1, 2, 3, 4, 5].flatMap((a) => [
    mov('a-2', 900 + a * 210, 'SUPER DEL CENTRO', a, 3, 'c-0'), mov('a-2', 1400 - a * 90, 'RESTAURANTE LA TERRAZA DEL PUERTO', a, 6, 'c-1'),
    mov('a-2', a === 2 ? 7800 : 300, 'HOTEL LAS FLORES', a, 8, 'c-2'), mov('a-2', 650, 'TIENDA EN LINEA', a, 2, 'c-3'), mov('a-2', 410, 'UBER TRIP', a, 4, 'c-4'),
    mov('a-2', 180, 'FARMACIA CENTRO', a, 5, 'c-5'), mov('a-2', 95, 'Intereses del periodo', a, 1, 'c-6'), mov('a-2', 520, 'NEGOCIO DESCONOCIDO', a, 7, null),
    mov('a-2', -3000, 'SU PAGO', a, 9, null),
  ]).concat([mov('a-1', -4200, null, 0, 5, null, { type: 'adjustment', source: 'manual' })]),
  installments: [{ id: 'p-1', user_id: 'u-1', name: 'Computadora para el trabajo', account_id: 'a-2', total_amount: 12000, monthly_amount: 1000, months_total: 12, months_paid: 0, start_date: enMes(5, 10), created_at: `${enMes(5, 10)}T18:00:00Z`, updated_at: '', month_status: { _v: 2 }, billing_offset: 0, status: 'active', is_zero_interest: true, category_id: null }],
  comercio_reglas: [], movimiento_enlaces: [], card_statements: [],
  user_config: [{ user_id: 'u-1', pay_amount: 9000, pay_freq: 'catorcenal', pay_reference: enMes(3, 12), updated_at: '' }],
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
        if (req.method() === 'POST' && (req.headers()['accept'] ?? '').includes('pgrst.object')) return json(201, { id: `nueva-${escrituras.length}`, created_at: '', ...cuerpo })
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
    const foto = (n) => page.screenshot({ path: `${SHOTS}/gastos-${n}-${t.w}.png` })

    const pesos = (s) => Number((s.match(/-?\$[\d,]+\.\d{2}/)?.[0] ?? 'NaN').replace(/[$,]/g, ''))
    await page.goto(`${BASE}/plan`, { waitUntil: 'domcontentloaded' })
    const grafica = page.getByRole('region', { name: 'Gasto por periodo' })
    await grafica.waitFor({ timeout: 40_000 })
    await page.waitForTimeout(600)
    await foto('mes')
    const total = async () => pesos(await grafica.locator('[aria-live] p').nth(1).innerText())
    const barras = grafica.getByRole('group', { name: 'Gasto por periodo' }).getByRole('button')
    const categorias = page.getByRole('region', { name: 'Por categoría' })
    comprobar(new URL(page.url()).pathname === '/plan/gastos', 'Plan abre en Gastos')
    comprobar((await barras.count()) === 6, 'seis meses')
    comprobar(await cabe(), 'el reporte no se desborda')
    const pestanas = await page.evaluate(() => [...document.querySelectorAll('main a[href^="/plan/"]')].filter((a) => a.scrollWidth > a.clientWidth + 1).map((a) => a.innerText))
    comprobar(pestanas.length === 0, `las cuatro pestañas se leen completas${pestanas.length ? `: ${pestanas.join(', ')}` : ''}`)
    const chicos = await page.evaluate(() => [...document.querySelectorAll('main section button, main section a')].filter((x) => x.offsetParent && x.getBoundingClientRect().height < 39).map((x) => x.innerText.slice(0, 20)))
    comprobar(chicos.length === 0, `todo se puede tocar${chicos.length ? `: ${chicos.join(', ')}` : ''}`)

    const enMesActual = await total()
    const mas = categorias.getByRole('button', { name: /^Ver \d+ más/ })
    if (await mas.count()) await mas.click()
    const suma = (await categorias.getByRole('listitem').allInnerTexts()).reduce((s, x) => s + pesos(x), 0)
    comprobar(Math.abs(suma - enMesActual) < 0.01, `las categorías suman el total (${suma} = ${enMesActual})`)

    comprobar(/Dinero sin detalle/.test(await page.evaluate(() => document.querySelector('main').innerText)), 'dice qué cuenta no tiene detalle')

    await barras.nth(3).click()
    await page.waitForTimeout(300)
    await foto('viaje')
    comprobar(/p=\d{4}-\d{2}/.test(page.url()) && (await total()) > 10_000, 'tocar una barra lleva a ese mes')
    comprobar(/más que tu promedio/.test(await grafica.innerText()), 'y lo compara con el promedio')
    await categorias.getByRole('button', { name: /^Viajes/ }).click()
    await page.waitForTimeout(300)
    comprobar((await total()) === 7800, 'una categoría filtra la gráfica y el total')
    await foto('categoria')
    await page.getByRole('button', { name: 'Quitar filtro Viajes' }).click()

    await page.getByRole('button', { name: 'Filtros' }).click()
    const hoja = page.getByRole('dialog', { name: 'Filtros y preferencias' })
    await hoja.waitFor()
    await page.waitForTimeout(500)
    await foto('filtros')
    comprobar(await cabe(), 'los filtros no se desbordan')
    await hoja.getByRole('radio', { name: 'Una catorcena' }).click()
    await hoja.getByRole('radio', { name: '12 meses' }).click()
    await hoja.getByRole('button', { name: 'Ver el reporte' }).click()
    await page.waitForTimeout(600)
    await foto('catorcena')
    comprobar((await barras.count()) === 26, `un año por catorcena son 26 barras (${await barras.count()})`)
    comprobar(await cabe(), 'con 26 barras tampoco se desborda')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await grafica.waitFor({ timeout: 30_000 })
    comprobar((await barras.count()) === 26, 'la preferencia se recuerda')

    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
    const resumen = page.locator('a[href="/plan/gastos"]').filter({ hasText: 'en gastos' })
    await resumen.waitFor({ timeout: 30_000 })
    await foto('inicio')
    comprobar(pesos(await resumen.innerText()) === enMesActual, 'Inicio dice la misma cifra')
    comprobar(await cabe(), 'Inicio no se desborda')
    comprobar(errores.length === 0, `sin errores de página${errores.length ? `: ${errores[0]}` : ''}`)
    await ctx.close()
  }
} finally {
  await browser.close()
  servidor.kill()
}
console.log(fallos ? `\n✗ ${fallos} comprobación(es) fallaron.` : '\n✓ El reporte de gastos funciona en todos los tamaños.')
process.exit(fallos ? 1 : 0)
