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

const CONEXIONES: Record<string, { permiso: 'lectura' | 'escritura' }> = { c1: { permiso: 'lectura' }, c2: { permiso: 'escritura' } }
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
    // Las herramientas eligen columnas (docs/mcp.md): una columna nueva no se expone sola.
    for (const a of archivos) expect(readFileSync(a, 'utf8'), a).not.toMatch(/select\(\s*['"`]\*/)
  })
})

/**
 * Una base en memoria con lo que usan las herramientas de escritura. Insertar
 * un movimiento mueve el saldo, como el trigger de la base. `negar` imita a la
 * política de la 045 (42501) para probar la última línea de defensa.
 */
function baseSimulada(o: { negar?: boolean } = {}) {
  const tablas: Record<string, Record<string, unknown>[]> = {
    accounts: [
      { id: '11111111-1111-4111-8111-111111111111', name: 'BBVA', type: 'debit', balance: 1000, source: 'manual' },
      { id: '22222222-2222-4222-8222-222222222222', name: 'Nu', type: 'credit', balance: 4000, source: 'manual' },
      { id: '33333333-3333-4333-8333-333333333333', name: 'Banorte', type: 'debit', balance: 50, source: 'syncfy' },
    ],
    categories: [
      { id: 'cat-comida', name: 'Comida', kind: 'variable' },
      { id: 'cat-renta', name: 'Renta', kind: 'fixed' },
      { id: 'cat-salario', name: 'Salario', kind: 'income' },
    ],
    transactions: [],
  }
  const consulta = (tabla: string) => {
    let filas = [...tablas[tabla]]
    const q = {
      select: () => q,
      eq: (col: string, v: unknown) => ((filas = filas.filter((f) => f[col] === v)), q),
      neq: (col: string, v: unknown) => ((filas = filas.filter((f) => f[col] !== v)), q),
      gte: (col: string, v: string) => ((filas = filas.filter((f) => String(f[col]) >= v)), q),
      lte: (col: string, v: string) => ((filas = filas.filter((f) => String(f[col]) <= v)), q),
      limit: async (n: number) => ({ data: filas.slice(0, n), error: null }),
      order: async () => ({ data: filas, error: null }),
      maybeSingle: async () => ({ data: filas[0] ?? null, error: null }),
    }
    return q
  }
  const cliente = {
    from: (tabla: string) => ({
      ...consulta(tabla),
      insert: (fila: Record<string, unknown>) => ({
        select: () => ({
          single: async () => {
            if (o.negar) return { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } }
            const nueva = { id: `t-${tablas.transactions.length + 1}`, ...fila }
            tablas.transactions.push(nueva)
            const cuenta = tablas.accounts.find((a) => a.id === fila.account_id)!
            cuenta.balance = Math.round((Number(cuenta.balance) + Number(fila.amount)) * 100) / 100
            return { data: { id: nueva.id }, error: null }
          },
        }),
      }),
    }),
  }
  return { cliente: cliente as never, tablas }
}

describe('herramientas de escritura', () => {
  const BBVA = '11111111-1111-4111-8111-111111111111'
  const NU = '22222222-2222-4222-8222-222222222222'
  const crear = (o: { negar?: boolean } = {}) => {
    const db = baseSimulada(o)
    const ep = crearEndpoint({
      token: { llaves, emisor: EMISOR, conexion, entorno: () => [] },
      servidor: { cliente: () => db.cliente, hoy: () => '2026-12-16' },
    })
    return { ep, db }
  }
  const tk = (cliente: string) => token({ client_id: cliente, aud: ['authenticated', URL_MCP], fortnight_recurso: URL_MCP })
  const llamar = async (ep: ReturnType<typeof crearEndpoint>, t: string, name: string, args: unknown) =>
    (await rpc(ep, 'tools/call', { name, arguments: args }, t, 9)).datos.result

  it('anuncia las herramientas con sus anotaciones', async () => {
    const { ep } = crear()
    const lista = await rpc(ep, 'tools/list', {}, await tk('c2'))
    const por = Object.fromEntries(lista.datos.result.tools.map((h: { name: string }) => [h.name, h]))
    expect(Object.keys(por).sort()).toEqual([
      'actualizar_saldo',
      'buscar_movimientos',
      'clasificar_movimientos',
      'confirmar_propuesta',
      'descartar_propuesta',
      'deshacer_importacion',
      'importar_estado_de_cuenta',
      'listar_categorias',
      'listar_cuentas',
      'listar_msi',
      'listar_por_identificar',
      'listar_propuestas',
      'registrar_movimiento',
      'resumen_de_gastos',
      'ver_propuesta',
    ])
    expect(por.importar_estado_de_cuenta.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false })
    expect(por.deshacer_importacion.annotations).toMatchObject({ destructiveHint: true })
    expect(por.listar_por_identificar.annotations).toMatchObject({ readOnlyHint: true })
    expect(por.clasificar_movimientos.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false })
    expect(por.buscar_movimientos.annotations).toMatchObject({ readOnlyHint: true })
    expect(por.listar_msi.annotations).toMatchObject({ readOnlyHint: true })
    expect(por.registrar_movimiento.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false })
    expect(por.actualizar_saldo.annotations).toMatchObject({ readOnlyHint: false, idempotentHint: true })
    expect(por.listar_categorias.annotations).toMatchObject({ readOnlyHint: true })
  })

  it('un gasto en débito resta, con categoría por nombre sin acentos ni mayúsculas', async () => {
    const { ep, db } = crear()
    const r = await llamar(ep, await tk('c2'), 'registrar_movimiento', { cuenta_id: BBVA, tipo: 'gasto', monto: 125.5, categoria: 'COMIDA', descripcion: 'Tacos' })
    expect(r.isError).toBeFalsy()
    expect(db.tablas.transactions[0]).toMatchObject({ user_id: 'u-1', account_id: BBVA, amount: -125.5, category_id: 'cat-comida', description: 'Tacos', type: 'transaction', date: '2026-12-16' })
    expect(r.structuredContent).toMatchObject({ movimiento: { cuenta: 'BBVA', tipo: 'gasto', monto: 125.5, categoria: 'Comida' }, saldo_nuevo: 874.5 })
    expect(r.content[0].text).toMatch(/Gasto de \$125\.50 registrado en BBVA/)
  })

  it('en tarjeta, una compra sube la deuda y un abono la baja', async () => {
    const { ep, db } = crear()
    const t = await tk('c2')
    await llamar(ep, t, 'registrar_movimiento', { cuenta_id: NU, tipo: 'gasto', monto: 300 })
    const abono = await llamar(ep, t, 'registrar_movimiento', { cuenta_id: NU, tipo: 'ingreso', monto: 1000, fecha: '2026-12-10' })
    expect(db.tablas.transactions.map((x) => x.amount)).toEqual([300, -1000])
    expect(abono.structuredContent.saldo_nuevo).toBe(3300)
  })

  it('con la misma llave de idempotencia no se duplica', async () => {
    const { ep, db } = crear()
    const t = await tk('c2')
    const args = { cuenta_id: BBVA, tipo: 'gasto', monto: 89, descripcion: 'Farmacia', llave_idempotencia: 'ticket-0001' }
    const a = await llamar(ep, t, 'registrar_movimiento', args)
    const b = await llamar(ep, t, 'registrar_movimiento', args)
    expect(db.tablas.transactions).toHaveLength(1)
    expect(db.tablas.transactions[0]).toMatchObject({ external_id: 'mcp:ticket-0001', amount: -89 })
    expect(a.structuredContent.ya_existia).toBe(false)
    expect(b.structuredContent).toMatchObject({ ya_existia: true, movimiento: { id: a.structuredContent.movimiento.id } })
    expect(b.content[0].text).toMatch(/Ya estaba registrado/)
  })

  it('un movimiento igual a ±2 días es posible duplicado; con forzar se registra', async () => {
    const { ep, db } = crear()
    const t = await tk('c2')
    await llamar(ep, t, 'registrar_movimiento', { cuenta_id: BBVA, tipo: 'gasto', monto: 50, fecha: '2026-12-15' })
    const otra = await llamar(ep, t, 'registrar_movimiento', { cuenta_id: BBVA, tipo: 'gasto', monto: 50, fecha: '2026-12-16' })
    expect(otra.isError).toBe(true)
    expect(otra.content[0].text).toMatch(/Posible duplicado.*forzar/)
    expect(db.tablas.transactions).toHaveLength(1)
    const forzada = await llamar(ep, t, 'registrar_movimiento', { cuenta_id: BBVA, tipo: 'gasto', monto: 50, fecha: '2026-12-16', forzar: true })
    expect(forzada.isError).toBeFalsy()
    expect(db.tablas.transactions).toHaveLength(2)
  })

  it('un reembolso en tarjeta baja la deuda y conserva la categoría del gasto', async () => {
    const { ep, db } = crear()
    const r = await llamar(ep, await tk('c2'), 'registrar_movimiento', { cuenta_id: NU, tipo: 'reembolso', monto: 120, categoria: 'Comida' })
    expect(r.isError).toBeFalsy()
    expect(db.tablas.transactions[0]).toMatchObject({ amount: -120, category_id: 'cat-comida' })
    expect(r.content[0].text).toMatch(/Reembolso de \$120\.00/)
  })

  it('importar un estado de cuenta pide permiso de escritura', async () => {
    const { ep } = crear()
    const r = await llamar(ep, await tk('c1'), 'importar_estado_de_cuenta', {
      cuenta_id: NU,
      resumen: { fecha_corte: '2026-12-06', saldo_total: 100 },
      movimientos: [{ fecha: '2026-11-05', descripcion: 'X', monto: 10, naturaleza: 'compra' }],
    })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toMatch(/sólo lectura/)
  })

  it('una conversación con la definición vieja sigue sirviendo después de publicar una versión', async () => {
    const { ep, db } = crear()
    const t = await tk('c2')
    const { tools } = (await rpc(ep, 'tools/list', {}, t, 13)).datos.result as { tools: { name: string; inputSchema: unknown; outputSchema?: unknown }[] }
    // Un campo nuevo en la respuesta no puede hacer que el cliente la rechace.
    for (const h of tools) {
      expect(h.outputSchema, h.name).toBeTruthy()
      expect(JSON.stringify(h.outputSchema), h.name).not.toMatch(/"additionalProperties":false/)
    }
    // Lo demás se sigue publicando: tipos, campos y descripciones.
    const importar = tools.find((h) => h.name === 'importar_estado_de_cuenta')!
    expect(importar.outputSchema).toMatchObject({ type: 'object', properties: { conteo: { type: 'object', required: expect.arrayContaining(['nuevos']) } } })
    // Una opción que el cliente no conocía llega como texto.
    const confirmar = tools.find((h) => h.name === 'confirmar_propuesta')!
    expect(confirmar.inputSchema).toMatchObject({ properties: { corregir_msi: { type: 'boolean' } } })
    await llamar(ep, t, 'registrar_movimiento', { cuenta_id: BBVA, tipo: 'gasto', monto: 50, fecha: '2026-12-15' })
    const r = await llamar(ep, t, 'registrar_movimiento', { cuenta_id: BBVA, tipo: 'gasto', monto: 50, fecha: '2026-12-15', forzar: 'true' })
    expect(r.isError).toBeFalsy()
    expect(db.tablas.transactions).toHaveLength(2)
    expect((await llamar(ep, t, 'registrar_movimiento', { cuenta_id: BBVA, tipo: 'gasto', monto: 60, forzar: 'quizá' })).isError).toBe(true)
  })

  it('el prompt para importar estados de cuenta está publicado', async () => {
    const { ep } = crear()
    const t = await tk('c1')
    const lista = await rpc(ep, 'prompts/list', {}, t, 11)
    expect(lista.datos.result.prompts.map((p: { name: string }) => p.name)).toContain('importar-estado-de-cuenta')
    const p = await rpc(ep, 'prompts/get', { name: 'importar-estado-de-cuenta' }, t, 12)
    expect(p.datos.result.messages[0].content.text).toMatch(/msi_mensualidad/)
  })

  it('actualizar_saldo guarda la diferencia como ajuste y no hace nada si ya cuadra', async () => {
    const { ep, db } = crear()
    const t = await tk('c2')
    const r = await llamar(ep, t, 'actualizar_saldo', { cuenta_id: BBVA, saldo: 820.25 })
    expect(r.structuredContent).toEqual({ cuenta: 'BBVA', saldo_anterior: 1000, saldo_nuevo: 820.25, ajuste: -179.75 })
    expect(db.tablas.transactions[0]).toMatchObject({ amount: -179.75, type: 'adjustment', date: '2026-12-16' })
    const igual = await llamar(ep, t, 'actualizar_saldo', { cuenta_id: BBVA, saldo: 820.25 })
    expect(igual.structuredContent.ajuste).toBe(0)
    expect(db.tablas.transactions).toHaveLength(1)
  })

  it('una conexión de sólo lectura no escribe, y lo explica', async () => {
    const { ep, db } = crear()
    const r = await llamar(ep, await tk('c1'), 'registrar_movimiento', { cuenta_id: BBVA, tipo: 'gasto', monto: 10 })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toMatch(/sólo lectura.*Leer y registrar/)
    expect(db.tablas.transactions).toHaveLength(0)
    // Pero sí lee categorías.
    expect((await llamar(ep, await tk('c1'), 'listar_categorias', {})).structuredContent.categorias).toHaveLength(3)
  })

  it('si la base lo niega (permiso cambiado a medio camino), el mensaje es el mismo y sin texto crudo', async () => {
    const { ep } = crear({ negar: true })
    const r = await llamar(ep, await tk('c2'), 'registrar_movimiento', { cuenta_id: BBVA, tipo: 'gasto', monto: 10 })
    expect(r.isError).toBe(true)
    expect(r.content[0].text).toMatch(/sólo lectura/)
    expect(r.content[0].text).not.toMatch(/row-level|42501/)
  })

  it('rechaza cuentas sincronizadas, fechas futuras, categorías de otro tipo y montos inválidos', async () => {
    const { ep, db } = crear()
    const t = await tk('c2')
    const sync = await llamar(ep, t, 'registrar_movimiento', { cuenta_id: '33333333-3333-4333-8333-333333333333', tipo: 'gasto', monto: 10 })
    expect(sync.content[0].text).toMatch(/se sincroniza/)
    const futura = await llamar(ep, t, 'registrar_movimiento', { cuenta_id: BBVA, tipo: 'gasto', monto: 10, fecha: '2026-12-17' })
    expect(futura.content[0].text).toMatch(/futura/)
    const cat = await llamar(ep, t, 'registrar_movimiento', { cuenta_id: BBVA, tipo: 'gasto', monto: 10, categoria: 'Salario' })
    expect(cat.content[0].text).toMatch(/no es una categoría de gasto.*Comida, Renta/)
    const otra = await llamar(ep, t, 'registrar_movimiento', { cuenta_id: '44444444-4444-4444-8444-444444444444', tipo: 'gasto', monto: 10 })
    expect(otra.content[0].text).toMatch(/No encontré esa cuenta/)
    for (const monto of [0, -5, 1.234]) {
      const r = await rpc(ep, 'tools/call', { name: 'registrar_movimiento', arguments: { cuenta_id: BBVA, tipo: 'gasto', monto } }, t, 10)
      expect(r.datos.error ?? r.datos.result?.isError, `monto ${monto}`).toBeTruthy()
    }
    expect(db.tablas.transactions).toHaveLength(0)
  })

  it('ninguna herramienta acepta user_id', async () => {
    const { ep } = crear()
    const lista = await rpc(ep, 'tools/list', {}, await tk('c2'))
    for (const h of lista.datos.result.tools) expect(JSON.stringify(h.inputSchema), h.name).not.toMatch(/user_id/)
  })
})

describe('subscriptions/listen', () => {
  it('se rechaza en el acto: sin estado no hay a quién avisar y Vercel lo cortaba a los 60 s', async () => {
    const ep = crearEndpoint({
      token: { llaves, emisor: EMISOR, conexion, entorno: () => [] },
      servidor: { cliente: () => baseSimulada().cliente, hoy: () => '2026-12-16' },
    })
    const t = await token({ client_id: 'c1', aud: ['authenticated', URL_MCP], fortnight_recurso: URL_MCP })
    const r = await ep.POST(
      new Request('https://fortnight-ricoding.vercel.app/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2026-07-28',
          'Mcp-Method': 'subscriptions/listen',
          Authorization: `Bearer ${t}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'subscriptions/listen',
          params: {
            notifications: { toolsListChanged: true },
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientInfo': { name: 'prueba', version: '1' },
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      }),
    )
    const texto = await Promise.race([r.text(), new Promise<string>((s) => setTimeout(() => s('ABIERTO'), 1500))])
    expect(texto).not.toBe('ABIERTO')
    expect(texto).toMatch(/Subscription limit reached/)
  })
})
