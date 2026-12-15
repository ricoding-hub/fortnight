import { useState } from 'react'
import { IconBellRinging, IconSend } from '@tabler/icons-react'
import clsx from 'clsx'
import { usePush } from '@/hooks/usePush'
import { useToast } from '@/hooks/useToast'

/**
 * «Notificaciones en este teléfono», arriba de los interruptores de Perfil.
 * Cada estado dice qué hacer: en iPhone sólo funcionan con la app instalada.
 */
export function PushAjustes() {
  const { estado, ocupado, activar, desactivar, probar } = usePush()
  const toast = useToast()
  const [probando, setProbando] = useState(false)
  const activo = estado === 'activo'

  async function alternar() {
    try {
      const e = activo ? await desactivar() : await activar()
      if (e === 'activo') toast.success('Notificaciones activadas', 'Te avisaremos de tus pagos y préstamos.')
      if (e === 'bloqueado') toast.warning('Notificaciones bloqueadas', 'Actívalas en los ajustes del teléfono.')
    } catch (err) {
      toast.fallo('No se activaron las notificaciones', err)
    }
  }

  async function mandarPrueba() {
    setProbando(true)
    try {
      const r = await probar()
      if (r.enviados > 0) toast.success('Prueba enviada', 'Te debe llegar en unos segundos.')
      else toast.warning('No llegó a ningún teléfono', 'Apágalas y vuelve a activarlas.')
    } catch (err) {
      toast.fallo('No se mandó la prueba', err)
    } finally {
      setProbando(false)
    }
  }

  const detalle =
    estado == null
      ? 'Revisando…'
      : estado === 'activo'
        ? 'Te llegan aunque la app esté cerrada.'
        : estado === 'apagado'
          ? 'Fechas de pago, préstamos y tu día de cobro, aunque la app esté cerrada.'
          : estado === 'instala-primero'
            ? 'En iPhone sólo funcionan con Fortnight instalada: Compartir → Agregar a inicio, y ábrela desde ahí.'
            : estado === 'bloqueado'
              ? 'Las bloqueaste. Actívalas en Ajustes del teléfono → Fortnight → Notificaciones.'
              : 'Este navegador no las soporta.'

  const puedeCambiar = estado === 'activo' || estado === 'apagado'

  return (
    <div className="flex flex-col gap-2 border-b border-bg-secondary px-3.5 py-3.5">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary-soft text-primary-deep">
          <IconBellRinging size={16} stroke={2} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold text-text">Notificaciones en este teléfono</p>
          <p className="text-[11px] leading-snug text-text-tertiary">{detalle}</p>
        </div>
        {puedeCambiar && (
          <button
            type="button"
            role="switch"
            aria-checked={activo}
            aria-label="Notificaciones en este teléfono"
            disabled={ocupado}
            onClick={() => void alternar()}
            className={clsx(
              'relative inline-block h-[26px] w-11 shrink-0 rounded-full transition-colors motion-reduce:transition-none',
              activo ? 'bg-asset' : 'bg-bg-secondary',
              ocupado && 'opacity-60',
            )}
          >
            <span
              className={clsx(
                'absolute top-[2px] block h-[22px] w-[22px] rounded-full bg-white shadow-[0_2px_4px_rgba(0,0,0,0.2)] transition-all motion-reduce:transition-none',
                activo ? 'left-[20px]' : 'left-[2px]',
              )}
            />
          </button>
        )}
      </div>
      {activo && (
        <button
          type="button"
          onClick={() => void mandarPrueba()}
          disabled={probando}
          className="flex min-h-[36px] items-center gap-1.5 self-start pl-12 text-[12.5px] font-bold text-primary-deep"
        >
          <IconSend size={14} /> {probando ? 'Enviando…' : 'Enviar una de prueba'}
        </button>
      )}
    </div>
  )
}
