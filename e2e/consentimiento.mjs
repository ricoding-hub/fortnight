#!/usr/bin/env node
/**
 * Pantalla /oauth/consent (MCP, Fase 0) en un navegador de verdad.
 *
 *   · con sesión muestra el cliente, el dominio y «Sólo lectura» elegido;
 *   · «Permitir» guarda la conexión con el permiso y luego aprueba en Supabase;
 *   · regresa a la URL que da Supabase;
 *   · sin errores de página; captura a 390 px.
 *
 * Necesita el build hecho con un Supabase falso:
 *   VITE_SUPABASE_URL=https://fake.supabase.co VITE_SUPABASE_KEY=x npm run build
 *
 * Uso:  node e2e/consentimiento.mjs
 */
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'

const PUERTO = 5204
const BASE = `http://127.0.0.1:${PUERTO}`
const SB = 'https://fake.supabase.co'
const SHOTS = 'e2e/capturas'
const ID = 'auth_1234567890'
const REGRESO = 'https://claude.ai/api/mcp/auth_callback?code=abc'
mkdirSync(SHOTS, { recursive: true })

const ahora = Math.floor(Date.now() / 1000)
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u-1', role: 'authenticated', exp: ahora + 3600 })}.firma`
const usuario = {
  id: 'u-1', aud: 'authenticated', role: 'authenticated', email: 'prueba@fortnight.test',
  app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z',
}
const sesion = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: ahora + 3600, user: usuario }
const DETALLES = {
  authorization_id: ID,
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
  client: { id: 'cliente-claude', name: 'Claude', uri: 'https://claude.ai', logo_uri: '' },
  user: { id: 'u-1', email: 'prueba@fortnight.test' },
  scope: 'email',
}
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }

const orden = []
let cuerpoConexion = null

async function simularSupabase(context) {
  await context.route(`${SB}/**`, async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    const url = new URL(req.url())
    const json = (status, cuerpo) =>
      route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) })
    if (url.pathname === `/auth/v1/oauth/authorizations/${ID}`) return json(200, DETALLES)
    if (url.pathname === `/auth/v1/oauth/authorizations/${ID}/consent`) {
      orden.push(`consent:${JSON.parse(req.postData() ?? '{}').action}`)
      return json(200, { redirect_url: REGRESO })
    }
    if (url.pathname.startsWith('/auth/v1/user')) return json(200, usuario)
    if (url.pathname.startsWith('/auth/v1/token')) return json(200, sesion)
    if (url.pathname.startsWith('/auth/v1/')) return json(200, {})
    if (url.pathname === '/rest/v1/mcp_conexiones' && req.method() === 'POST') {
      orden.push('conexion')
      cuerpoConexion = JSON.parse(req.postData() ?? 'null')
      return route.fulfill({ status: 201, headers: CORS, body: '' })
    }
    if (url.pathname.startsWith('/rest/v1/')) return json(200, [])
    return json(200, {})
  })
  await context.route('https://fonts.googleapis.com/**', (r) => r.abort())
  await context.route('https://fonts.gstatic.com/**', (r) => r.abort())
  // El regreso al cliente: no salimos a internet, sólo lo registramos.
  await context.route('https://claude.ai/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>de vuelta en el cliente</p>' }))
}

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
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, baseURL: BASE, serviceWorkers: 'block' })
  await ctx.addInitScript(([k, v]) => {
    localStorage.setItem(k, v)
    localStorage.setItem('fortnight_tour_seen', '1')
  }, ['sb-fake-auth-token', JSON.stringify(sesion)])
  await simularSupabase(ctx)
  const page = await ctx.newPage()
  const errores = []
  page.on('pageerror', (e) => errores.push(e.message))

  console.log('\nConsentimiento OAuth en Chromium (build de producción)')
  await page.goto(`${BASE}/oauth/consent?authorization_id=${ID}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('text=Conectar Claude con Fortnight', { timeout: 30_000 })
  comprobar(await page.isVisible('text=claude.ai'), 'muestra el dominio al que regresa')
  comprobar(await page.locator('input[value="lectura"]').isChecked(), 'viene en sólo lectura')
  await page.screenshot({ path: `${SHOTS}/consentimiento.png` })

  await page.getByText('Leer y registrar').click()
  await page.waitForTimeout(400) // que termine la transición de color
  comprobar(await page.locator('input[value="escritura"]').isChecked(), 'cambia a leer y registrar')
  await page.screenshot({ path: `${SHOTS}/consentimiento-escritura.png` })
  await Promise.all([
    page.waitForURL(REGRESO, { timeout: 15_000 }),
    page.getByRole('button', { name: 'Permitir', exact: true }).click(),
  ])
  comprobar(orden.join(',') === 'conexion,consent:approve', `guarda la conexión y luego aprueba (${orden.join(',')})`)
  comprobar(cuerpoConexion?.permiso === 'escritura' && cuerpoConexion?.client_id === 'cliente-claude', 'la conexión lleva el cliente y el permiso elegido')
  comprobar(page.url() === REGRESO, 'regresa al cliente')
  comprobar(errores.length === 0, `sin errores de página${errores.length ? `: ${errores.join(' | ')}` : ''}`)
} finally {
  await browser.close()
  servidor.kill()
}
console.log(fallos ? `\n✗ ${fallos} falla(s)` : '\n✓ consentimiento: sin fallas')
process.exit(fallos ? 1 : 0)
