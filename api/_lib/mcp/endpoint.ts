import { withMcpAuth } from 'mcp-handler'
import { metadataRecurso, RUTA_METADATA } from './config.js'
import { crearServidorMcp, type DependenciasServidor } from './servidor.js'
import { crearVerificador, type DependenciasToken } from './token.js'

const CORS_METADATA = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': '*',
}

/**
 * /api/mcp: el servidor MCP (Streamable HTTP sin estado) detrás de la
 * verificación del token, y la metadata RFC 9728 en ?metadata=1 (vercel.json
 * reescribe /.well-known/oauth-protected-resource/... hacia aquí para no gastar
 * otra función de Vercel).
 */
export function crearEndpoint(dep: { token?: DependenciasToken; servidor?: DependenciasServidor } = {}) {
  const mcp = withMcpAuth(crearServidorMcp(dep.servidor), crearVerificador(dep.token), {
    required: true,
    resourceMetadataPath: RUTA_METADATA,
  })
  const esMetadata = (req: Request) => new URL(req.url).searchParams.has('metadata')
  return {
    GET: (req: Request) =>
      esMetadata(req)
        ? Response.json(metadataRecurso(), { headers: { ...CORS_METADATA, 'Cache-Control': 'public, max-age=3600' } })
        : mcp(req),
    POST: (req: Request) => mcp(req),
    DELETE: (req: Request) => mcp(req),
    OPTIONS: () => new Response(null, { status: 204, headers: CORS_METADATA }),
  }
}
