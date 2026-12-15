import { useState } from 'react'
import { IconBellRinging, IconX } from '@tabler/icons-react'
import { usePush } from '@/hooks/usePush'
import { useToast } from '@/hooks/useToast'

const CERRADO = 'fortnight:aviso-push-cerrado'

function cerradoAntes(): boolean {
  try {
    return window.localStorage.getItem(CERRADO) === '1'
  } catch {
    return false
  }
}

/**
 * Una línea en Inicio para activar las notificaciones push. Sólo sale si el
 * teléfono puede recibirlas y no están activas; con × no vuelve a salir.
 * «Activar» pide el permiso en el mismo toque, como exige iOS.
 */
export function AvisoPush() {
  const { estado, ocupado, activar } = usePush()
  const toast = useToast()
  const [cerrado, setCerrado] = useState(cerradoAntes)

  if (cerrado || estado !== 'apagado') return null

  const cerrar = () => {
    setCerrado(true)
    try {
      window.localStorage.setItem(CERRADO, '1')
    } catch {
      /* sin almacenamiento */
    }
  }

  async function encender() {
    try {
      const e = await activar()
      if (e === 'activo') toast.success('Notificaciones activadas', 'Te avisaremos de tus pagos y préstamos.')
      if (e === 'bloqueado') toast.warning('Notificaciones bloqueadas', 'Puedes activarlas en los ajustes del teléfono.')
    } catch (err) {
      toast.fallo('No se activaron las notificaciones', err)
    }
  }

  return (
    <div className="mx-4 mb-1 flex min-h-[40px] items-center gap-2 rounded-xl bg-primary-soft/60 pl-3 text-[12.5px] font-semibold text-text">
      <IconBellRinging size={15} className="shrink-0 text-primary-deep" />
      <span className="min-w-0 flex-1">Activa las notificaciones para no olvidar tus pagos</span>
      <button
        type="button"
        onClick={() => void encender()}
        disabled={ocupado}
        className="min-h-[40px] px-1 font-bold text-primary-deep"
      >
        Activar
      </button>
      <button type="button" onClick={cerrar} aria-label="No mostrar otra vez" className="grid min-h-[40px] w-10 place-items-center text-text-tertiary">
        <IconX size={15} />
      </button>
    </div>
  )
}
