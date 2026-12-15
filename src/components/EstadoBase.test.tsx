// @vitest-environment jsdom
/**
 * «Estado de la base»: dice qué le falta a la base y da el SQL para repararla,
 * un archivo a la vez y la 040 al final.
 */
import '@/test/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

const rpc = vi.fn()
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a), auth: { refreshSession: vi.fn(async () => ({})) } } }))
vi.mock('@/hooks/useAuth', () => {
  const user = { id: 'u-1' }
  return { useAuth: () => ({ user }) }
})

afterEach(cleanup)
beforeEach(async () => {
  rpc.mockReset()
  window.localStorage.clear()
  const { olvidarEstadoBase } = await import('@/hooks/useEstadoBase')
  olvidarEstadoBase()
})

async function montar() {
  const { default: EstadoBase } = await import('./EstadoBase')
  render(<EstadoBase />)
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}

const sano = {
  version: 40, tipos_de_movimiento: true, saldo_al_editar: true, crear_grupos: true,
  migraciones: { '015': true, '019': true, '026': true, '030': true, '031': true, '032': true, '033': true, '034': true, '035': true, '036': true, '038': true, '039': true },
}

describe('Estado de la base', () => {
  it('sin la función de diagnóstico, pide correr la 040 y la copia', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.fortnight_estado_esquema' } })
    const writeText = vi.fn(async () => {})
    Object.assign(navigator, { clipboard: { writeText } })
    await montar()
    expect(screen.getByText(/le falta la reparación 040/)).toBeTruthy()
    expect(screen.getByText(/1\. 040_reparar_orden\.sql/)).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: /Copiar/ })[0])
    })
    // El SQL se carga aparte (su propio chunk): se espera a que llegue.
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1), { timeout: 5000 })
    expect(String((writeText.mock.calls[0] as unknown[])[0])).toMatch(/create or replace function public\.fortnight_estado_esquema/)
  })

  it('con reglas viejas y columnas faltantes, lista lo que falla y los pasos en orden', async () => {
    rpc.mockResolvedValue({ data: { ...sano, tipos_de_movimiento: false, migraciones: { ...sano.migraciones, '034': false } }, error: null })
    await montar()
    expect(screen.getByText(/faltan actualizaciones, o quedaron en desorden/)).toBeTruthy()
    expect(screen.getByText(/1\. 034_loan_date\.sql/)).toBeTruthy()
    expect(screen.getByText(/2\. 040_reparar_orden\.sql/)).toBeTruthy()
    expect(screen.getByText(/3\. 041_asegurar_columnas\.sql/)).toBeTruthy()
    expect(screen.getByText('Pagos de tarjeta y cargos de MSI').className).toMatch(/font-semibold/)
  })

  it('al día, lo dice; y muestra el último error con su código', async () => {
    window.localStorage.setItem('fortnight:ultimo-error', JSON.stringify({
      tipo: 'regla', detalle: 'Tu base no acepta este tipo de movimiento.', codigo: '23514', original: '23514: check', contexto: 'No se registró el pago', cuando: '2026-12-15T18:00:00Z',
    }))
    rpc.mockResolvedValue({ data: sano, error: null })
    await montar()
    expect(screen.getByText('Tu base está al día.')).toBeTruthy()
    expect(screen.getByText(/No se registró el pago/)).toBeTruthy()
    expect(screen.getByText(/código 23514/)).toBeTruthy()
  })

  it('sin red no se inventa nada', async () => {
    rpc.mockRejectedValue(new TypeError('Load failed'))
    await montar()
    expect(screen.getByText('Revisando tu base…')).toBeTruthy()
  })
})
