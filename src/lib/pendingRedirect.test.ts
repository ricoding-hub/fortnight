// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  destinoPendiente,
  esIdDeAutorizacion,
  guardarConsentimientoPendiente,
  guardarGrupoPendiente,
  guardarInvitacionPendiente,
  olvidarConsentimientoPendiente,
  olvidarGrupoPendiente,
} from './pendingRedirect'

afterEach(() => localStorage.clear())

describe('destinoPendiente', () => {
  it('sin nada guardado, no hay destino', () => {
    expect(destinoPendiente()).toBeNull()
  })

  it('lleva a la invitación de grupo guardada', () => {
    guardarGrupoPendiente('abc-123', 1_000)
    expect(destinoPendiente(2_000)).toBe('/join/abc-123')
  })

  it('acepta el formato viejo (el código tal cual)', () => {
    localStorage.setItem('fortnight_pending_join', 'viejo')
    expect(destinoPendiente()).toBe('/join/viejo')
  })

  it('el grupo gana sobre la invitación a la app', () => {
    guardarInvitacionPendiente('tok', 1_000)
    guardarGrupoPendiente('grp', 1_000)
    expect(destinoPendiente(2_000)).toBe('/join/grp')
    olvidarGrupoPendiente()
    expect(destinoPendiente(2_000)).toBe('/invite/tok')
  })

  it('un enlace de hace más de un día ya no redirige', () => {
    guardarGrupoPendiente('grp', 0)
    expect(destinoPendiente(25 * 60 * 60 * 1000)).toBeNull()
    expect(localStorage.getItem('fortnight_pending_join')).toBeNull()
  })

  it('no lo borra al leerlo: lo borra la pantalla que lo procesa', () => {
    guardarGrupoPendiente('grp', 1_000)
    destinoPendiente(2_000)
    expect(destinoPendiente(3_000)).toBe('/join/grp')
  })
})

describe('consentimiento OAuth pendiente (MCP)', () => {
  it('sólo acepta un authorization_id con forma de id', () => {
    expect(esIdDeAutorizacion('auth_1234567890')).toBe(true)
    expect(esIdDeAutorizacion('a1b2c3d4-e5f6-7890-abcd-ef1234567890')).toBe(true)
    expect(esIdDeAutorizacion('corto')).toBe(false)
    expect(esIdDeAutorizacion('../../evil')).toBe(false)
    expect(esIdDeAutorizacion('https://evil.example/x')).toBe(false)
    expect(esIdDeAutorizacion('x'.repeat(129))).toBe(false)
    expect(esIdDeAutorizacion(null)).toBe(false)
  })

  it('un id inválido ni se guarda', () => {
    guardarConsentimientoPendiente('//evil.example', 1_000)
    expect(destinoPendiente(2_000)).toBeNull()
  })

  it('regresa a la pantalla de consentimiento y gana sobre las invitaciones', () => {
    guardarGrupoPendiente('grp', 1_000)
    guardarConsentimientoPendiente('auth_1234567890', 1_000)
    expect(destinoPendiente(2_000)).toBe('/oauth/consent?authorization_id=auth_1234567890')
    olvidarConsentimientoPendiente()
    expect(destinoPendiente(2_000)).toBe('/join/grp')
  })

  it('vence a los 15 minutos: la solicitud de Supabase ya no serviría', () => {
    guardarConsentimientoPendiente('auth_1234567890', 0)
    expect(destinoPendiente(14 * 60_000)).toBe('/oauth/consent?authorization_id=auth_1234567890')
    expect(destinoPendiente(16 * 60_000)).toBeNull()
  })
})
