import { DividirMovimiento } from '@/components/split/DividirMovimiento'
import { RecibirPago } from '@/components/split/RecibirPago'
import { useUiStore } from '@/store/uiStore'

/** La hoja de dividir o cobrar, abierta desde el detalle de un movimiento o «Por identificar». */
export function RepartirHost() {
  const repartir = useUiStore((s) => s.repartir)
  const cerrar = useUiStore((s) => s.cerrarRepartir)
  if (!repartir) return null
  const Hoja = repartir.sentido === 'entro' ? RecibirPago : DividirMovimiento
  return <Hoja key={repartir.movimiento.id} movimiento={repartir.movimiento} onClose={cerrar} />
}
