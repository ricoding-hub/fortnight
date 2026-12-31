/**
 * Dividir, ligar y cobrar un movimiento que ya existe, en un navegador real y a
 * tamaño de teléfono. Lo que no puede pasar: que se cree otro movimiento.
 *
 *   node e2e/dividir.mjs
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'

const PUERTO = 5204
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
  id: `m-${++k}`, user_id: 'u-1', account_id, amount, description, date: hace(dias), type: 'transaction', category_id: 'c-1',
  transfer_id: null, installment_id: null, source: 'mcp', external_id: null, created_at: `${hace(dias)}T18:00:00Z`, ...extra,
})
const T = `${hace(60)}T18:00:00Z`
const grupo = (id, name) => ({ id, user_id: 'u-1', name, emoji: null, created_at: T, archived_at: null, invite_code: null, image_url: null })
const miembro = (id, group_id, name, yo = false) => ({ id, group_id, user_id: 'u-1', name, is_me: yo, member_user_id: yo ? 'u-1' : null, left_at: null, created_at: T })
const TABLAS = {
  accounts: [
    cuenta({ id: 'a-1', name: 'Débito', type: 'debit', balance: 860, sort_order: 0 }),
    cuenta({ id: 'a-2', name: 'Tarjeta', type: 'credit', balance: 23329, credit_limit: 40000, cut_day: 5, payment_due_day: 25, sort_order: 1 }),
  ],
  categories: [{ id: 'c-1', user_id: 'u-1', name: 'Comida', kind: 'variable', icon: null, color: null, created_at: '', padre_id: null }],
  transactions: [
    mov('a-2', 1240, 'RESTAURANTE LA TERRAZA DEL PUERTO', 4), mov('a-2', 3600, 'HOTEL LAS FLORES', 12), mov('a-2', 45, 'OXXO NORTE', 3),
    mov('a-1', 500, 'SPEI RECIBIDO DANIELA', 2, { category_id: null }),
  ],
  comercio_reglas: [], movimiento_enlaces: [], user_config: [],
  split_groups: [grupo('g-1', 'Daniela'), grupo('g-2', 'Viaje a la playa con todos')],
  split_members: [miembro('yo-1', 'g-1', 'Yo', true), miembro('dan', 'g-1', 'Daniela'), miembro('yo-2', 'g-2', 'Yo', true), miembro('beto', 'g-2', 'Beto'), miembro('caro', 'g-2', 'Carolina')],
  split_expenses: [{ id: 'x-1', group_id: 'g-1', user_id: 'u-1', description: 'Hotel flores', amount: 800, paid_by_member_id: 'yo-1', split_method: 'equal', account_id: null, category_id: null, expense_date: hace(12), created_at: T, split_members: { is_me: true, member_user_id: 'u-1' }, split_expense_shares: [{ member_id: 'dan', amount: 800 }] }],
  split_expense_shares: [{ id: 's-1', expense_id: 'x-1', member_id: 'dan', user_id: 'u-1', amount: 800, weight: null, group_id: 'g-1', created_at: T }],
  loans: [], loan_payments: [], split_settlements: [], split_activity: [], split_invites: [], profiles: [],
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
    const foto = (n) => page.screenshot({ path: `${SHOTS}/dividir-${n}-${t.w}.png` })

    await page.goto(`${BASE}/cuentas/identificar`, { waitUntil: 'domcontentloaded' })
    const posibles = page.getByRole('region', { name: 'Posibles divididos' })
    await posibles.waitFor({ timeout: 40_000 })
    await page.waitForTimeout(500)
    await posibles.scrollIntoViewIfNeeded()
    await foto('posibles')
    comprobar((await posibles.getByRole('listitem').count()) === 2, 'pregunta por el restaurante y el hotel, no por el Oxxo')
    comprobar(await cabe(), 'la bandeja no se desborda')

    const dinero = () => escrituras.filter((e) => /^(transactions|accounts)/.test(e.ruta))
    const altas = (t) => escrituras.filter((e) => e.metodo === 'POST' && e.ruta === t)

    // Dos toques: abrir y confirmar.
    await posibles.getByRole('listitem').filter({ hasText: 'terraza' }).getByRole('button', { name: 'Dividir' }).click()
    const hoja = page.getByRole('dialog', { name: 'Dividir o prestar' })
    const confirmar = hoja.getByRole('button', { name: /^Me debe/ })
    await confirmar.waitFor({ timeout: 15_000 })
    await page.waitForTimeout(500)
    await foto('hoja')
    comprobar(await cabe(), 'la hoja no se desborda')
    const caja = await confirmar.boundingBox()
    comprobar(caja && caja.y + caja.height <= t.h, 'el botón de confirmar se ve sin desplazar')
    const chicos = await hoja.evaluate((d) => [...d.querySelectorAll('button')].filter((x) => x.offsetParent && x.getBoundingClientRect().height < 32).map((x) => x.innerText.slice(0, 20)))
    comprobar(chicos.length === 0, `todo se puede tocar${chicos.length ? `: ${chicos.join(', ')}` : ''}`)
    comprobar(/Me debe \$620\.00/.test(await confirmar.innerText()), 'con Daniela sugerida, la mitad')
    await confirmar.click()
    await page.getByText('Daniela te debe $620.00').waitFor({ timeout: 10_000 })
    comprobar(altas('split_expenses').length === 1 && altas('split_expenses')[0].cuerpo.amount === 1240, 'crea un gasto dividido por el cargo')
    comprobar(altas('movimiento_enlaces').some((e) => e.cuerpo.transaction_id === 'm-1' && e.cuerpo.expense_id), 'y lo liga al cargo que ya existía')
    comprobar(dinero().length === 0, 'sin crear otro movimiento ni tocar saldos')
    comprobar(await page.getByRole('button', { name: 'Deshacer' }).isVisible(), 'se puede deshacer')

    // El hotel ya estaba en Préstamos: se liga, no se repite.
    await posibles.getByRole('listitem').filter({ hasText: 'Parece «Hotel flores»' }).getByRole('button', { name: 'Ver' }).click()
    const ya = page.getByRole('region', { name: 'Ya está en Préstamos' })
    await ya.waitFor({ timeout: 15_000 })
    await page.waitForTimeout(500)
    await foto('ligar')
    await ya.getByRole('button', { name: /Es éste/ }).click()
    await page.getByText('Ligado con Préstamos').waitFor({ timeout: 10_000 })
    comprobar(altas('split_expenses').length === 1 && altas('movimiento_enlaces').some((e) => e.cuerpo.transaction_id === 'm-2' && e.cuerpo.expense_id === 'x-1'), 'lo que ya estaba se liga sin repetirse')

    // Un depósito de quien te debe.
    await page.getByRole('list', { name: 'Movimientos por comercio' }).getByRole('button', { name: 'Me pagaron' }).click()
    const cobro = page.getByRole('dialog', { name: '¿Quién te pagó?' })
    const pago = cobro.getByRole('button', { name: /me pagó/ })
    await pago.waitFor({ timeout: 15_000 })
    await page.waitForTimeout(500)
    await foto('cobro')
    comprobar(await cabe(), 'la hoja de cobro no se desborda')
    await pago.click()
    await page.getByText(/Daniela te pagó/).waitFor({ timeout: 10_000 })
    comprobar(altas('split_settlements').length === 1 && dinero().length === 0, 'abona la deuda sin crear un ingreso')
    comprobar(errores.length === 0, `sin errores de página${errores.length ? `: ${errores[0]}` : ''}`)
    await ctx.close()
  }
} finally {
  await browser.close()
  servidor.kill()
}
console.log(fallos ? `\n✗ ${fallos} comprobación(es) fallaron.` : '\n✓ Dividir, ligar y cobrar funciona en todos los tamaños.')
process.exit(fallos ? 1 : 0)
