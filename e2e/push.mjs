#!/usr/bin/env node
/**
 * Notificaciones push en un navegador de verdad (Chromium, build de producción).
 *
 *   · el service worker generado importa public/push-sw.js;
 *   · un push entregado por el protocolo de Chrome muestra la notificación con
 *     su título, su etiqueta y su ruta, y uno mal formado también muestra algo;
 *   · el mensaje del service worker al tocar una notificación navega;
 *   · activar desde Perfil pide la llave y no truena.
 *
 * Necesita el build hecho con un Supabase falso:
 *   VITE_SUPABASE_URL=https://fake.supabase.co VITE_SUPABASE_KEY=x npm run build
 *
 * Uso:  node e2e/push.mjs
 */
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'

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
const TABLAS = {
  accounts: [cuenta({ id: 'a-1', name: 'BBVA débito', type: 'debit', balance: 860, sort_order: 0 })],
  user_config: [{ user_id: 'u-1', pay_amount: 9000, pay_freq: 'quincenal', notif_due_card: true, notif_payday: true, notif_prestamos: true, updated_at: '2026-10-01T00:00:00Z' }],
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
}

async function simularSupabase(context) {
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

/* ── Servidor: el build de producción (el service worker sólo existe ahí) ── */

function arrancarPreview() {
  const proc = spawn('node', ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PUERTO), '--host', '127.0.0.1', '--strictPort'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return new Promise((ok, fallo) => {
    const t = setTimeout(() => fallo(new Error('vite preview no arrancó en 30 s')), 30_000)
    proc.stdout.on('data', (d) => { if (String(d).includes('Local:')) { clearTimeout(t); ok(proc) } })
    proc.on('exit', (c) => fallo(new Error(`vite preview salió con ${c}`)))
  })
}

let fallos = 0
const comprobar = (ok, m) => { if (!ok) fallos++; console.log(`    ${ok ? 'OK   ' : 'FALLA'} ${m}`) }

const servidor = await arrancarPreview()
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['notifications'], baseURL: BASE })
  await ctx.addInitScript(([k, v]) => {
    localStorage.setItem(k, v)
    localStorage.setItem('fortnight_tour_seen', '1')
  }, ['sb-fake-auth-token', JSON.stringify(sesion)])
  await simularSupabase(ctx)
  // La API de push no existe en `vite preview`: se simula.
  const llamadasApi = []
  await ctx.route('**/api/push/**', async (route) => {
    const accion = new URL(route.request().url()).pathname.split('/').pop()
    llamadasApi.push(accion)
    const cuerpo = accion === 'clave'
      ? { publica: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U' }
      : { ok: true, enviados: 1, fallidos: 0 }
    return route.fulfill({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) })
  })
  const page = await ctx.newPage()
  const errores = []
  page.on('pageerror', (e) => errores.push(e.message))

  console.log('\nPush en Chromium (build de producción)')
  const sw = await page.request.get(`${BASE}/push-sw.js`)
  comprobar(sw.ok() && (await sw.text()).includes("addEventListener('push'"), 'push-sw.js se sirve con el manejador de push')

  await page.goto(`${BASE}/perfil`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('text=Notificaciones en este teléfono', { timeout: 30_000 })
  const listo = await page.evaluate(() => navigator.serviceWorker.ready.then((r) => !!r.active))
  comprobar(listo, 'el service worker está activo')
  const importa = await page.evaluate(async () => (await (await fetch('/sw.js')).text()).includes('push-sw.js'))
  comprobar(importa, 'el service worker generado importa push-sw.js')

  // Un push de verdad al service worker, por el protocolo de Chrome.
  const cdp = await ctx.newCDPSession(page)
  const registros = []
  cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => registros.push(...e.registrations))
  await cdp.send('ServiceWorker.enable')
  await page.waitForTimeout(500)
  const reg = registros.find((r) => r.scopeURL.startsWith(BASE) && !r.isDeleted)
  comprobar(!!reg, 'el registro del service worker está disponible')
  await cdp.send('ServiceWorker.deliverPushMessage', {
    origin: BASE,
    registrationId: reg.registrationId,
    data: JSON.stringify({ title: 'Hoy vence: Nu', body: 'Hoy vence el pago de tu tarjeta Nu.', url: '/cuentas', tag: 'payment_due:nu', badge: 2 }),
  })
  let notis = []
  for (let i = 0; i < 20 && !notis.length; i++) {
    await page.waitForTimeout(250)
    notis = await page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, url: n.data && n.data.url })))
  }
  comprobar(notis.length === 1 && notis[0].title === 'Hoy vence: Nu' && notis[0].url === '/cuentas' && notis[0].tag === 'payment_due:nu', `el push muestra la notificación (${JSON.stringify(notis[0] ?? null)})`)

  // Un push mal formado igual muestra algo (iOS quita el permiso si no).
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: BASE, registrationId: reg.registrationId, data: 'texto suelto' })
  await page.waitForTimeout(800)
  const todas = await page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => n.title))
  comprobar(todas.length === 2 && todas.includes('Fortnight'), 'un push sin formato también muestra una notificación')

  // Tocar una notificación con la app abierta navega a su pantalla.
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { tipo: 'fortnight:navegar', url: '/cuentas' } })))
  await page.waitForURL((u) => u.pathname === '/cuentas', { timeout: 5_000 }).catch(() => {})
  comprobar(new URL(page.url()).pathname === '/cuentas', 'el mensaje del service worker lleva a la pantalla del aviso')

  // Activar desde Perfil (Chromium sin servicio de push real: la suscripción
  // puede fallar; lo que importa es que pida la llave y no truene).
  await page.goto(`${BASE}/perfil`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('text=Notificaciones en este teléfono')
  await page.getByRole('switch', { name: 'Notificaciones en este teléfono' }).click()
  await page.waitForTimeout(2500)
  comprobar(llamadasApi.includes('clave'), `activar pide la llave pública (${llamadasApi.join(', ')})`)
  const texto = await page.evaluate(() => document.body.innerText)
  const resultado = llamadasApi.includes('suscribir') ? 'suscribió' : /No se activaron las notificaciones/.test(texto) ? 'avisó el error con su causa' : 'nada'
  comprobar(resultado !== 'nada', `activar ${resultado}`)
  await page.screenshot({ path: `${SHOTS}/push-perfil.png` })

  comprobar(errores.length === 0, `sin errores de página${errores.length ? ': ' + errores[0] : ''}`)
  await ctx.close()
} finally {
  await browser.close()
  servidor.kill()
}
console.log(fallos === 0 ? '\n✓ Las notificaciones push funcionan en el navegador.' : `\n✗ ${fallos} comprobación(es) fallaron.`)
process.exit(fallos === 0 ? 0 : 1)
