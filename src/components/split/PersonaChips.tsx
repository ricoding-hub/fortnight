import { useState } from 'react'
import clsx from 'clsx'
import { IconPlus } from '@tabler/icons-react'
import { Avatar } from '@/components/ui/Avatar'
import type { BalanceEntry } from '@/hooks/usePeopleBalances'

interface PersonaChipsProps {
  etiqueta: string
  /** Ya en el orden sugerido. */
  personas: readonly BalanceEntry[]
  elegida: string | null
  onElegir: (key: string) => void
  /** «Otra persona»: ausente si no aplica (nadie nuevo te puede pagar una deuda). */
  onOtra?: () => void
  otraActiva?: boolean
  /** Texto corto bajo el nombre, p. ej. lo que te debe. */
  detalle?: (e: BalanceEntry) => string | null
}

const VISIBLES = 4

/** Con quién: las personas y grupos que ya tienes, la más probable primero. */
export function PersonaChips({ etiqueta, personas, elegida, onElegir, onOtra, otraActiva, detalle }: PersonaChipsProps) {
  const [todas, setTodas] = useState(false)
  const recorte = todas ? personas : personas.filter((p, i) => i < VISIBLES || p.key === elegida)
  const ocultas = personas.length - recorte.length
  return (
    <div role="radiogroup" aria-label={etiqueta} className="flex flex-wrap gap-2">
      {recorte.map((p) => {
        const activa = p.key === elegida
        const d = detalle?.(p)
        return (
          <button
            key={p.key}
            type="button"
            role="radio"
            aria-checked={activa}
            // Sin esto se leía la inicial del avatar: «A Ana».
            aria-label={d ? `${p.name}, ${d}` : p.name}
            onClick={() => onElegir(p.key)}
            className={clsx(
              'flex min-h-[44px] max-w-full items-center gap-2 rounded-full border py-1 pl-1.5 pr-3.5 text-left transition-colors',
              activa ? 'border-primary-deep bg-primary-soft' : 'border-border bg-bg-elevated hover:bg-bg-secondary',
            )}
          >
            <Avatar name={p.name} avatarUrl={p.avatarUrl} imageUrl={p.imageUrl} isGroup={p.kind === 'group'} size={30} className="!rounded-full" />
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-semibold leading-tight text-text">{p.name}</span>
              {d && <span className="block truncate text-[11px] leading-tight text-text-secondary">{d}</span>}
            </span>
          </button>
        )
      })}
      {ocultas > 0 && (
        <button type="button" onClick={() => setTodas(true)} className="min-h-[44px] rounded-full px-3 text-[13px] font-bold text-primary-deep">
          {ocultas} más
        </button>
      )}
      {onOtra && (
        <button
          type="button"
          role="radio"
          aria-checked={!!otraActiva}
          onClick={onOtra}
          className={clsx(
            'flex min-h-[44px] items-center gap-1 rounded-full border border-dashed px-3.5 text-[13px] font-semibold',
            otraActiva ? 'border-primary-deep bg-primary-soft text-primary-deep' : 'border-border-strong text-text',
          )}
        >
          <IconPlus size={15} /> Otra persona
        </button>
      )}
    </div>
  )
}
