import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from 'jose'
import { INSTRUCCIONES, MAX_ELEMENTOS_ENTRADA } from './servidor'
import { crearEndpoint } from './endpoint'
import { crearVerificador } from './token'
import { entornoFaltante, URL_MCP, VERSION } from './config'

const EMISOR = 'https://proyecto.supabase.co/auth/v1'
type Llave = Awaited<ReturnType<typeof generateKeyPair>>['privateKey']
let llaves: JWTVerifyGetKey
let privada: Llave
let ajena: Llave

beforeAll(async () => {
  const par = await generateKeyPair('ES256')
  privada = par.privateKey
  const jwk = { ...(await exportJWK(par.publicKey)), kid: 'k1', alg: 'ES256' }
  llaves = createLocalJWKSet({ keys: [jwk] })
  ajena = (await generateKeyPair('ES256')).privateKey
})

async function token(claims: Record<string, unknown>, o: { llave?: Llave; exp?: string | number; iss?: string } = {}) {
  return new SignJWT({ role: 'authenticated', ...claims })
    .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
    .setIssuer(o.iss ?? EMISOR)
    .setSubject('u-1')
    .setIssuedAt()
    .setExpirationTime(o.exp ?? '1h')
    .sign(o.llave ?? privada)
}

const CONEXIONES: Record<string, { permiso: 'lectura' | 'escritura' }> = { c1: { permiso: 'lectura' } }
const conexion = async (t: string) => {
  const cliente = JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).client_id as string
  return CONEXIONES[cliente] ?? null
}
const verificador = () => crearVerificador({ llaves, emisor: EMISOR, conexion, entorno: () => [] })
const req = new Request('https://fortnight-ricoding.vercel.app/api/mcp')

describe('verificación del token del MCP', () => {
  it('sin URL o llave pública en el entorno: 401 y lo dice en los logs, sin valores', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const v = crearVerificador({ llaves, emisor: EMISOR, conexion, entorno: () => ['SUPABASE_PUBLISHABLE_KEY (o SUPABASE_ANON_KEY o VITE_SUPABASE_KEY)'] })
    const t = await token({ client_id: 'c1', aud: ['authenticated', URL_MCP] })
    expect(await v(req, t)).toBeUndefined()
    expect(log).toHaveBeenCalledTimes(1)
    expect(String(log.mock.calls[0][0])).toMatch(/SUPABASE_PUBLISHABLE_KEY/)
    expect(String(log.mock.calls[0][0])).not.toContain(t)
    log.mockRestore()
  })

  it('entornoFaltante nombra lo que falta y acepta los respaldos VITE_', () => {
    vi.stubEnv('SUPABASE_URL', '')
    vi.stubEnv('VITE_SUPABASE_URL', '')
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', '')
    vi.stubEnv('SUPABASE_ANON_KEY', '')
    vi.stubEnv('VITE_SUPABASE_KEY', '')
    expect(entornoFaltante()).toHaveLength(2)
    vi.stubEnv('VITE_SUPABASE_URL', 'https://proyecto.supabase.co')
    vi.stubEnv('VITE_SUPABASE_KEY', 'llave-publica')
    expect(entornoFaltante()).toEqual([])
    vi.unstubAllEnvs()
  })

  it('acepta un token OAuth para este servidor con conexión activa', async () => {
    const t = await token({ client_id: 'c1', aud: ['authenticated', URL_MCP], fortnight_recurso: URL_MCP })
    const info = await verificador()(req, t)
    expect(info).toMatchObject({ clientId: 'c1', scopes: ['lectura'], extra: { userId: 'u-1', permiso: 'lectura' } })
  })

  it('basta con aud en arreglo o con el claim propio (plan B)', async () => {
    expect(await verificador()(req, await token({ client_id: 'c1', aud: ['authenticated', URL_MCP] }))).toBeTruthy()
    expect(await verificador()(req, await token({ client_id: 'c1', aud: 'authenticated', fortnight_recurso: URL_MCP }))).toBeTruthy()
  })

  it('rechaza una sesión de la PWA (sin client_id)', async () => {
    expect(await verificador()(req, await token({ aud: 'authenticated' }))).toBeUndefined()
  })

  it('rechaza un token para otro recurso', async () => {
    expect(await verificador()(req, await token({ client_id: 'c1', aud: 'authenticated' }))).toBeUndefined()
    expect(await verificador()(req, await token({ client_id: 'c1', aud: ['https://otro.example/mcp'], fortnight_recurso: 'https://otro.example/mcp' }))).toBeUndefined()
  })

  it('rechaza otro emisor, un token vencido o firmado con otra llave', async () => {
    const base = { client_id: 'c1', fortnight_recurso: URL_MCP }
    expect(await verificador()(req, await token(base, { iss: 'https://otro.supabase.co/auth/v1' }))).toBeUndefined()
    expect(await verificador()(req, await token(base, { exp: Math.floor(Date.now() / 1000) - 3600 }))).toBeUndefined()
    expect(await verificador()(req, await token(base, { llave: ajena }))).toBeUndefined()
    expect(await verificador()(req, 'no-es-un-jwt')).toBeUndefined()
  })

  it('rechaza una conexión revocada o que no existe', async () => {
    expect(await verificador()(req, await token({ client_id: 'c-revocada', fortnight_recurso: URL_MCP }))).toBeUndefined()
  })
})

/** Un cliente de Supabase simulado: sólo lo que usa listar_cuentas. */
function clienteSimulado(filas: Record<string, unknown>[]) {
  const usados: string[] = []
  const cliente = {
    from: (tabla: string) => {
      usados.push(tabla)
      const q = {
        select: (cols: string) => (usados.push(cols), q),
        order: async () => ({ data: filas, error: null }),
      }
      return q
    },
  }
  return { cliente: cliente as never, usados }
}

/** Una llamada JSON-RPC al endpoint, como la hace un cliente MCP (respuesta JSON o SSE). */
async function rpc(ep: ReturnType<typeof crearEndpoint>, metodo: string, params: unknown, bearer?: string, id = 1) {
  const r = await ep.POST(
    new Request('https://fortnight-ricoding.vercel.app/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-11-25',
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method: metodo, params }),
    }),
  )
  const texto = await r.text()
  const datos = r.headers.get('content-type')?.includes('text/event-stream')
    ? JSON.parse(texto.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join(''))
    : texto ? JSON.parse(texto) : null
  return { status: r.status, headers: r.headers, datos }
}

describe('endpoint /api/mcp', () => {
  const FILAS = [
    { id: 'a1', name: 'BBVA', type: 'debit', balance: '1500.5', credit_limit: null, cut_day: null, payment_due_day: null, payment_grace_days: null, external_id: 'syncfy-1', syncfy_credential_id: 'cred', user_id: 'u-1' },
    { id: 'a2', name: 'Nu', type: 'credit', balance: 4000, credit_limit: 20000, cut_day: 12, payment_due_day: 2, payment_grace_days: null, track_statement: true },
  ]
  const crear = () => {
    const sim = clienteSimulado(FILAS)
    const ep = crearEndpoint({
      token: { llaves, emisor: EMISOR, conexion, entorno: () => [] },
      servidor: { cliente: () => sim.cliente, hoy: () => '2026-12-15' },
    })
    return { ep, sim }
  }

  it('sin token: 401 con el desafío que apunta a la metadata', async () => {
    const { ep } = crear()
    const r = await rpc(ep, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'prueba', version: '1' } })
    expect(r.status).toBe(401)
    expect(r.headers.get('www-authenticate')).toMatch(/resource_metadata="https:\/\/fortnight-ricoding\.vercel\.app\/\.well-known\/oauth-protected-resource\/api\/mcp"/)
  })

  it('un token de la PWA también recibe 401', async () => {
    const { ep } = crear()
    const r = await rpc(ep, 'tools/list', {}, await token({ aud: 'authenticated' }))
    expect(r.status).toBe(401)
  })

  it('initialize → tools/list → listar_cuentas, con las fechas del dominio y sin datos de Syncfy', async () => {
    const { ep, sim } = crear()
    const t = await token({ client_id: 'c1', aud: ['authenticated', URL_MCP], fortnight_recurso: URL_MCP })
    const ini = await rpc(ep, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'prueba', version: '1' } }, t)
    expect(ini.status).toBe(200)
    expect(ini.datos.result.serverInfo).toMatchObject({ name: 'fortnight', version: VERSION })
    expect(ini.datos.result.instructions).toMatch(/Fortnight/)

    const lista = await rpc(ep, 'tools/list', {}, t, 2)
    const herramienta = lista.datos.result.tools.find((h: { name: string }) => h.name === 'listar_cuentas')
    expect(herramienta.annotations).toMatchObject({ readOnlyHint: true })
    expect(herramienta.outputSchema).toBeTruthy()

    const llamada = await rpc(ep, 'tools/call', { name: 'listar_cuentas', arguments: {} }, t, 3)
    const res = llamada.datos.result
    expect(res.isError).toBeFalsy()
    expect(res.structuredContent.totales).toEqual({ efectivo: 1500.5, deuda: 4000 })
    const nu = res.structuredContent.cuentas.find((c: { nombre: string }) => c.nombre === 'Nu')
    expect(nu).toMatchObject({ tipo: 'credito', limite: 20000, dia_corte: 12, proximo_corte: '2027-01-12', proxima_fecha_limite: '2027-01-02', sigue_estado_de_cuenta: true })
    const texto = JSON.stringify(res)
    expect(texto).not.toMatch(/syncfy|external_id|user_id|u-1/)
    expect(res.content[0].text).toMatch(/Efectivo \$1,500\.50/)
    // Sólo se pide lo necesario: nunca columnas de Syncfy.
    expect(sim.usados.join(' ')).not.toMatch(/external_id|syncfy/)
  })

  it('una llamada con argumentos enormes se corta antes de tocar la base', async () => {
    const { ep, sim } = crear()
    const t = await token({ client_id: 'c1', aud: ['authenticated', URL_MCP], fortnight_recurso: URL_MCP })
    const enorme = { relleno: Array.from({ length: MAX_ELEMENTOS_ENTRADA + 1 }, (_, i) => i) }
    const r = await rpc(ep, 'tools/call', { name: 'listar_cuentas', arguments: enorme }, t, 4)
    const fallo = r.datos.error ?? (r.datos.result?.isError ? r.datos.result : null)
    expect(fallo).toBeTruthy()
    expect(sim.usados).toHaveLength(0)
  })

  it('la metadata RFC 9728 dice el recurso y el servidor de autorización', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://proyecto.supabase.co')
    const { ep } = crear()
    const r = await ep.GET(new Request('https://fortnight-ricoding.vercel.app/api/mcp?metadata=1'))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({
      resource: URL_MCP,
      authorization_servers: [EMISOR],
      bearer_methods_supported: ['header'],
      resource_name: 'Fortnight',
    })
    vi.unstubAllEnvs()
  })
})

describe('reglas del MCP', () => {
  it('las instrucciones miden menos de 1,500 caracteres', () => {
    expect(INSTRUCCIONES.length).toBeLessThan(1500)
  })

  it('la versión anunciada es la de package.json', () => {
    expect(VERSION).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version)
  })

  it('ningún archivo del MCP usa la llave de service role', () => {
    const archivos: string[] = ['api/mcp.ts']
    const recorrer = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f)
        if (statSync(p).isDirectory()) recorrer(p)
        else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) archivos.push(p)
      }
    }
    recorrer('api/_lib/mcp')
    for (const a of archivos) expect(readFileSync(a, 'utf8'), a).not.toMatch(/SERVICE_ROLE|service_role|crearAdmin|requireUser/)
  })
})
