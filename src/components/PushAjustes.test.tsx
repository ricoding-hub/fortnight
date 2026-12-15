// @vitest-environment jsdom
/** Perfil → «Notificaciones en este teléfono» y el aviso de Inicio para activarlas. */
import '@/test/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { EstadoPush } from '@/lib/push'

const push = {
  estado: 'apagado' as EstadoPush,
  activar: vi.fn(async (): Promise<EstadoPush> => 'activo'),
  probar: vi.fn(async () => ({ enviados: 1, fallidos: 0 })),
}
vi.mock('@/lib/push', () => ({
  estadoPush: async () => push.estado,
  activarPush: () => push.activar(),
  desactivarPush: async () => 'apagado',
  probarPush: () => push.probar(),
}))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

afterEach(cleanup)
beforeEach(() => {
  window.localStorage.clear()
  push.activar.mockClear()
  push.probar.mockClear()
})

async function montar(Componente: () => React.ReactElement | null) {
  render(<Componente />)
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}

describe('Perfil: notificaciones en este teléfono', () => {
  it('en iPhone sin instalar explica cómo, sin interruptor', async () => {
    push.estado = 'instala-primero'
    const { PushAjustes } = await import('./PushAjustes')
    await montar(PushAjustes)
    expect(screen.getByText(/Agregar a inicio/)).toBeTruthy()
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('bloqueadas: dice dónde activarlas', async () => {
    push.estado = 'bloqueado'
    const { PushAjustes } = await import('./PushAjustes')
    await montar(PushAjustes)
    expect(screen.getByText(/Ajustes del teléfono/)).toBeTruthy()
  })

  it('apagadas: el interruptor las activa, y luego se puede mandar una de prueba', async () => {
    push.estado = 'apagado'
    const { PushAjustes } = await import('./PushAjustes')
    await montar(PushAjustes)
    const sw = screen.getByRole('switch', { name: 'Notificaciones en este teléfono' })
    expect(sw.getAttribute('aria-checked')).toBe('false')
    await act(async () => {
      fireEvent.click(sw)
    })
    expect(push.activar).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Enviar una de prueba/ }))
    })
    expect(push.probar).toHaveBeenCalledTimes(1)
  })
})

describe('Inicio: aviso para activarlas', () => {
  it('sale cuando se pueden activar, y «Activar» pide el permiso en el mismo toque', async () => {
    push.estado = 'apagado'
    const { AvisoPush } = await import('./AvisoPush')
    await montar(AvisoPush)
    expect(screen.getByText(/Activa las notificaciones/)).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Activar' }))
    })
    expect(push.activar).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/Activa las notificaciones/)).toBeNull()
  })

  it('con × no vuelve a salir', async () => {
    push.estado = 'apagado'
    const { AvisoPush } = await import('./AvisoPush')
    await montar(AvisoPush)
    fireEvent.click(screen.getByRole('button', { name: 'No mostrar otra vez' }))
    expect(screen.queryByText(/Activa las notificaciones/)).toBeNull()
    cleanup()
    await montar(AvisoPush)
    expect(screen.queryByText(/Activa las notificaciones/)).toBeNull()
  })

  it('no sale si ya están activas o el teléfono no puede', async () => {
    const { AvisoPush } = await import('./AvisoPush')
    for (const e of ['activo', 'instala-primero', 'no-soportado', 'bloqueado'] as EstadoPush[]) {
      push.estado = e
      await montar(AvisoPush)
      expect(screen.queryByText(/Activa las notificaciones/)).toBeNull()
      cleanup()
    }
  })
})
