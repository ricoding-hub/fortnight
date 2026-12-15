// @vitest-environment jsdom
/**
 * Perfil → Notificaciones: un interruptor por tipo de aviso (migración 043).
 * Richy quería la renta, los servicios y sus fechas de pago, pero no el corte
 * ni las suscripciones.
 */
import '@/test/dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { crearSupabaseDoble, type Filas } from '@/test/supabaseDoble'
import { asentar } from '@/test/espera'

let doble = crearSupabaseDoble()
vi.mock('@/lib/supabase', () => ({
  get supabase() {
    return doble.cliente
  },
}))
vi.mock('@/lib/push', () => ({
  estadoPush: async () => 'apagado',
  activarPush: async () => 'activo',
  desactivarPush: async () => 'apagado',
  probarPush: async () => ({ enviados: 1, fallidos: 0 }),
  sincronizarPush: async () => {},
  bajaAlCerrarSesion: async () => {},
  ponerInsignia: () => {},
}))
afterEach(cleanup)

const config = (o: Record<string, unknown> = {}) => ({
  user_id: 'u-1', pay_freq: 'catorcenal', pay_amount: 9000, pay_reference: null, notif_payday: true, notif_due_card: true,
  notif_email: true, notif_goal: true, notif_mission: false, pet_floating: true, updated_at: '2026-12-01T00:00:00Z', ...o,
})

async function montar(tablas: Filas) {
  doble = crearSupabaseDoble({ tablas })
  const { Profile } = await import('./Profile')
  const { AuthProvider } = await import('@/hooks/useAuth')
  render(
    <AuthProvider>
      <MemoryRouter>
        <Profile />
      </MemoryRouter>
    </AuthProvider>,
  )
  await asentar(10)
}

const interruptor = (nombre: string) => document.getElementById(`toggle-${nombre}`) as HTMLInputElement | null

describe('avisos por tipo en Perfil', () => {
  it('agrupa por tipo; el corte viene apagado y ya no están meta ni misión', { timeout: 20_000 }, async () => {
    await montar({ user_config: [config({ notif_tarjeta_pago: true, notif_tarjeta_corte: false, notif_gastos_fijos: true, notif_suscripciones: true, notif_prestamos: true })] })
    for (const t of ['Fecha límite de pago', 'Fecha de corte', 'Gastos fijos', 'Suscripciones', 'Día de cobro', 'Préstamos y gastos compartidos', 'Correo electrónico']) {
      expect(screen.getByText(t)).toBeTruthy()
    }
    expect(screen.queryByText('Avance de meta')).toBeNull()
    expect(screen.queryByText('Misión diaria')).toBeNull()
    expect(interruptor('notif_tarjeta_corte')?.checked).toBe(false)
    expect(interruptor('notif_gastos_fijos')?.checked).toBe(true)
  })

  it('sin la 043, hereda «Pago próximo» apagado', { timeout: 20_000 }, async () => {
    await montar({ user_config: [config({ notif_due_card: false })] })
    expect(interruptor('notif_tarjeta_pago')?.checked).toBe(false)
    expect(interruptor('notif_gastos_fijos')?.checked).toBe(false)
    expect(interruptor('notif_suscripciones')?.checked).toBe(false)
  })

  it('apagar «Suscripciones» se guarda', { timeout: 20_000 }, async () => {
    await montar({ user_config: [config({ notif_tarjeta_pago: true, notif_tarjeta_corte: false, notif_gastos_fijos: true, notif_suscripciones: true })] })
    await act(async () => {
      fireEvent.click(interruptor('notif_suscripciones')!)
    })
    await asentar(40, 25)
    const guardados = doble.llamadas.filter((l) => l.tabla === 'user_config' && l.op === 'upsert').map((l) => l.payload as Record<string, unknown>)
    expect(guardados.at(-1)).toMatchObject({ notif_suscripciones: false, notif_gastos_fijos: true, notif_tarjeta_pago: true })
  })
})
