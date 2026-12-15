// @vitest-environment jsdom
/**
 * /oauth/consent: un cliente de IA pide conectarse a Fortnight (MCP, Fase 0).
 * La conexión se guarda ANTES de aprobar: sin ella el servidor MCP rechaza el token.
 */
import '@/test/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const orden: string[] = []
const oauth = {
  getAuthorizationDetails: vi.fn(),
  approveAuthorization: vi.fn(async () => (orden.push('approve'), { data: { redirect_url: 'https://claude.ai/api/mcp/auth_callback?code=abc' }, error: null })),
  denyAuthorization: vi.fn(async () => ({ data: { redirect_url: 'https://claude.ai/api/mcp/auth_callback?error=access_denied' }, error: null })),
}
let errorUpsert: { message: string; code: string } | null = null
const upsert = vi.fn(async () => (orden.push('upsert'), { error: errorUpsert }))
vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { oauth }, from: () => ({ upsert }) },
}))
let sesion: { user: { id: string } } | null = { user: { id: 'u-1' } }
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ session: sesion, loading: false }) }))

const DETALLES = {
  authorization_id: 'auth_1234567890',
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
  client: { id: 'cliente-claude', name: 'Claude', uri: 'https://claude.ai', logo_uri: '' },
  user: { id: 'u-1', email: 'richy@fortnight.test' },
  scope: 'email',
}

const assign = vi.fn()
beforeEach(() => {
  orden.length = 0
  errorUpsert = null
  sesion = { user: { id: 'u-1' } }
  assign.mockReset()
  upsert.mockClear()
  oauth.approveAuthorization.mockClear()
  oauth.denyAuthorization.mockClear()
  oauth.getAuthorizationDetails.mockReset().mockResolvedValue({ data: DETALLES, error: null })
  window.localStorage.clear()
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, assign } })
})
afterEach(cleanup)

async function abrir(ruta = '/oauth/consent?authorization_id=auth_1234567890') {
  const { ConsentimientoOAuth } = await import('./ConsentimientoOAuth')
  render(
    <MemoryRouter initialEntries={[ruta]}>
      <Routes>
        <Route path="/oauth/consent" element={<ConsentimientoOAuth />} />
        <Route path="/login" element={<p>pantalla de login</p>} />
      </Routes>
    </MemoryRouter>,
  )
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}

describe('consentimiento de un cliente de IA', () => {
  it('sin sesión guarda la solicitud y manda a iniciar sesión', async () => {
    sesion = null
    await abrir()
    expect(screen.getByText('pantalla de login')).toBeTruthy()
    const { destinoPendiente } = await import('@/lib/pendingRedirect')
    expect(destinoPendiente()).toBe('/oauth/consent?authorization_id=auth_1234567890')
  })

  it('un enlace sin authorization_id válido no pide nada a Supabase', async () => {
    await abrir('/oauth/consent?authorization_id=../../evil')
    expect(screen.getByText(/no es válido/)).toBeTruthy()
    expect(oauth.getAuthorizationDetails).not.toHaveBeenCalled()
  })

  it('muestra el cliente, el dominio al que regresa y viene en sólo lectura', async () => {
    await abrir()
    expect(screen.getByText('Conectar Claude con Fortnight')).toBeTruthy()
    expect(screen.getByText('claude.ai')).toBeTruthy()
    expect(screen.getByText(/richy@fortnight\.test/)).toBeTruthy()
    expect((screen.getByDisplayValue('lectura') as HTMLInputElement).checked).toBe(true)
  })

  it('permitir guarda la conexión con el permiso elegido y después aprueba', async () => {
    await abrir()
    fireEvent.click(screen.getByText('Leer y registrar'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Permitir' }))
    })
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'u-1', client_id: 'cliente-claude', client_nombre: 'Claude', redirect_host: 'claude.ai', permiso: 'escritura', revocada_en: null }),
      { onConflict: 'user_id,client_id' },
    )
    expect(oauth.approveAuthorization).toHaveBeenCalledWith('auth_1234567890', { skipBrowserRedirect: true })
    expect(orden).toEqual(['upsert', 'approve'])
    expect(assign).toHaveBeenCalledWith('https://claude.ai/api/mcp/auth_callback?code=abc')
  })

  it('si no se pudo guardar la conexión, no aprueba', async () => {
    errorUpsert = { message: 'boom', code: '42501' }
    await abrir()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Permitir' }))
    })
    expect(oauth.approveAuthorization).not.toHaveBeenCalled()
    expect(assign).not.toHaveBeenCalled()
  })

  it('no permitir rechaza y regresa al cliente', async () => {
    await abrir()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'No permitir' }))
    })
    expect(oauth.denyAuthorization).toHaveBeenCalledWith('auth_1234567890', { skipBrowserRedirect: true })
    expect(upsert).not.toHaveBeenCalled()
    expect(assign).toHaveBeenCalledWith('https://claude.ai/api/mcp/auth_callback?error=access_denied')
  })

  it('si ya lo había aprobado, regresa al cliente sin preguntar', async () => {
    oauth.getAuthorizationDetails.mockResolvedValue({ data: { redirect_url: 'https://claude.ai/cb?code=xyz' }, error: null })
    await abrir()
    expect(assign).toHaveBeenCalledWith('https://claude.ai/cb?code=xyz')
  })

  it('una solicitud vencida lo explica', async () => {
    oauth.getAuthorizationDetails.mockResolvedValue({ data: null, error: { message: 'not found' } })
    await abrir()
    expect(screen.getByText(/venció o ya se usó/)).toBeTruthy()
  })
})
