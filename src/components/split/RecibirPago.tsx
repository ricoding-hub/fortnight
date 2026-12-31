import { useMemo, useState } from 'react'
import { IconUsers } from '@tabler/icons-react'
import { PersonaChips } from '@/components/split/PersonaChips'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { SkeletonRow } from '@/components/ui/Skeleton'
import { useRepartir, type MovRepartible } from '@/hooks/useRepartir'
import { useToast } from '@/hooks/useToast'
import { nombreComercio } from '@/dominio/comercios'
import { mencionaA } from '@/dominio/sugerencias'
import { formatMXN } from '@/lib/format'
import { isMoneyInput, moneyNum } from '@/lib/money'
import { fechaCorta } from '@/lib/movementDates'

const r2 = (n: number) => Math.round(n * 100) / 100

/** Un depósito que fue alguien pagándote lo que te debía: no es un ingreso. */
export function RecibirPago({ movimiento: m, onClose }: { movimiento: MovRepartible; onClose: () => void }) {
  const toast = useToast()
  const r = useRepartir()
  const total = r2(Math.abs(Number(m.amount)))
  const libre = r2(total - r.enlaces.parte(m).deOtros)

  // En un grupo de varios no se sabe quién fue: eso se liquida desde el grupo.
  const personas = useMemo(
    () =>
      r.entries
        .filter((e) => e.kind === 'person' && e.net > 0.005)
        .sort(
          (a, b) =>
            Number(mencionaA(m.description, b.name)) - Number(mencionaA(m.description, a.name)) ||
            Number(Math.abs(b.net - libre) <= 1) - Number(Math.abs(a.net - libre) <= 1) ||
            b.net - a.net,
        ),
    [r.entries, m.description, libre],
  )
  const [elegida, setElegida] = useState<string | null>(null)
  const [monto, setMonto] = useState('')
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  const entry = personas.find((p) => p.key === elegida) ?? personas[0] ?? null
  const sugerido = entry ? r2(Math.min(entry.net, libre)) : 0
  const valor = monto !== '' ? moneyNum(monto) : sugerido

  async function confirmar(e: React.FormEvent) {
    e.preventDefault()
    if (!entry || enviando) return
    if ((monto !== '' && !isMoneyInput(monto)) || !(valor > 0)) return setError('Escribe un monto válido, por ejemplo 500')
    if (valor > libre + 0.01) return setError(`El depósito es de ${formatMXN(libre)}`)
    setEnviando(true)
    try {
      const { aplicado, deshacer } = await r.saldar(m, entry, 'me-pago', valor)
      toast.deshacer(`${entry.name} te pagó ${formatMXN(aplicado)}`, 'No cuenta como ingreso', () => {
        void deshacer().then(
          () => toast.info('Deshecho'),
          (err) => toast.fallo('No se pudo deshacer', err),
        )
      })
      onClose()
    } catch (err) {
      if (err instanceof Error && !('code' in err)) setError(err.message)
      else toast.fallo('No se guardó', err)
      setEnviando(false)
    }
  }

  return (
    <Modal
      open
      title="¿Quién te pagó?"
      onClose={onClose}
      footer={
        entry && libre > 0.005 ? (
          <div className="flex flex-col gap-2">
            {error && <p role="alert" className="text-xs font-semibold text-debt-ink">• {error}</p>}
            <Button type="submit" form="form-recibir" loading={enviando}>
              {entry.name} me pagó {formatMXN(Number.isFinite(valor) ? valor : 0)}
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-bg-secondary/60 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-bold text-text">{nombreComercio(m.description)}</p>
          <p className="text-xs text-text-secondary">{fechaCorta(m.date)}</p>
        </div>
        <p className="shrink-0 text-lg font-extrabold tabular-nums text-asset-ink">+{formatMXN(total)}</p>
      </div>
      {r.loading ? (
        <SkeletonRow />
      ) : libre <= 0.005 ? (
        <p className="pb-2 text-[13px] text-text-secondary">Este depósito ya está ligado a lo que te debían. No cuenta como ingreso.</p>
      ) : !entry ? (
        <EmptyState icon={IconUsers} title="Nadie te debe" description="Registra primero el préstamo en Préstamos y luego liga aquí el pago." />
      ) : (
        <form id="form-recibir" onSubmit={(e) => void confirmar(e)} className="flex flex-col gap-4 pb-1" noValidate>
          <PersonaChips
            etiqueta="Quién te pagó"
            personas={personas}
            elegida={entry.key}
            onElegir={(k) => {
              setElegida(k)
              setMonto('')
              setError('')
            }}
            detalle={(e) => `te debe ${formatMXN(e.net)}`}
          />
          <Input
            label="¿Cuánto de esto es lo que te debía?"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={monto !== '' ? monto : String(sugerido)}
            onChange={(e) => {
              setMonto(e.target.value)
              setError('')
            }}
          />
          <p className="text-[13px] leading-snug text-text-secondary">
            {valor < libre - 0.005 ? `Los otros ${formatMXN(r2(libre - valor))} siguen contando como ingreso. ` : ''}Tus saldos no cambian.
          </p>
        </form>
      )}
    </Modal>
  )
}
