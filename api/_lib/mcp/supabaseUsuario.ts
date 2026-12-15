import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { llavePublica, supabaseUrl } from './config.js'

/**
 * Un cliente de Supabase por petición, con el token del usuario.
 *
 * Así RLS y los triggers siguen mandando: el servidor MCP no ve nada que el
 * usuario no vea en la app. En este camino está prohibida la llave de service
 * role (una prueba lo revisa en cada archivo del MCP).
 */
export function supabaseDelUsuario(token: string): SupabaseClient {
  return createClient(supabaseUrl(), llavePublica(), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}
