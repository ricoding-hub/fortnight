/**
 * Servidor MCP de Fortnight: https://fortnight-ricoding.vercel.app/api/mcp
 *
 * Claude, ChatGPT o Gemini se conectan con la cuenta del usuario (OAuth 2.1 de
 * Supabase) y usan sus herramientas con el token del usuario: RLS decide qué
 * ven. Ver docs/mcp.md.
 */
import { crearEndpoint } from './_lib/mcp/endpoint.js'

const endpoint = crearEndpoint()

export const GET = endpoint.GET
export const POST = endpoint.POST
export const DELETE = endpoint.DELETE
export const OPTIONS = endpoint.OPTIONS
