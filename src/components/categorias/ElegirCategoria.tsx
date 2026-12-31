import { createElement, useState } from 'react'
import clsx from 'clsx'
import { IconArrowsLeftRight, IconPlus } from '@tabler/icons-react'
import { Modal } from '@/components/ui/Modal'
import { categoryColor, categoryIcon } from '@/lib/categories'
import type { Category } from '@/types'

interface ElegirCategoriaProps {
  titulo: string
  /** Debajo del título: cuántos movimientos y cuánto suman. */
  detalle: string
  categorias: Category[]
  sentido: 'gasto' | 'ingreso'
  sugerida?: string | null
  /** null: no hay un comercio que recordar (movimiento sin descripción). */
  comercio: string | null
  onElegir: (c: Category, recordar: boolean) => void
  onNueva: (recordar: boolean) => void
  /** «Fue entre mis cuentas»: ni gasto ni ingreso. Ausente en una compra a meses. */
  onPropio?: () => void
  onClose: () => void
}

/** Una cuadrícula de categorías: un toque y listo. */
export function ElegirCategoria({ titulo, detalle, categorias, sentido, sugerida, comercio, onElegir, onNueva, onPropio, onClose }: ElegirCategoriaProps) {
  const [recordar, setRecordar] = useState(true)
  const lista = categorias
    .filter((c) => (sentido === 'ingreso' ? c.kind === 'income' : c.kind !== 'income'))
    .sort((a, b) => Number(b.id === sugerida) - Number(a.id === sugerida) || a.name.localeCompare(b.name, 'es'))
  const conMemoria = !!comercio

  return (
    <Modal open title={titulo} onClose={onClose}>
      <p className="mb-3 text-[13px] text-text-secondary">{detalle}</p>
      <div className="grid grid-cols-3 gap-2">
        {lista.map((c) => {
          const color = categoryColor(c)
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onElegir(c, conMemoria && recordar)}
              className={clsx(
                'flex min-h-[76px] flex-col items-center justify-center gap-1.5 rounded-xl border px-1.5 py-2 text-center transition-colors active:scale-[0.98]',
                c.id === sugerida ? 'border-primary bg-primary-tint' : 'border-border bg-bg-elevated hover:bg-bg-secondary',
              )}
            >
              <span className="grid h-8 w-8 place-items-center rounded-lg" style={{ backgroundColor: `${color}1A`, color }}>
                {createElement(categoryIcon(c), { size: 17, stroke: 1.75 })}
              </span>
              <span className="line-clamp-2 text-[11.5px] font-semibold leading-tight text-text">{c.name}</span>
            </button>
          )
        })}
        {sentido === 'gasto' && (
          <button
            type="button"
            onClick={() => onNueva(conMemoria && recordar)}
            className="flex min-h-[76px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border-strong px-1.5 py-2 text-primary-deep transition-colors hover:bg-primary-tint"
          >
            <IconPlus size={20} />
            <span className="text-[11.5px] font-semibold leading-tight">Nueva</span>
          </button>
        )}
      </div>

      {conMemoria && (
        <label className="mt-4 flex min-h-[44px] items-center gap-3 rounded-xl bg-bg-secondary/60 px-3.5 text-[13px] text-text">
          <input type="checkbox" checked={recordar} onChange={(e) => setRecordar(e.target.checked)} className="h-5 w-5 accent-[var(--color-primary)]" />
          <span className="min-w-0 flex-1 py-2">
            Usarla siempre con <span className="font-semibold">{comercio}</span>
          </span>
        </label>
      )}
      {onPropio && (
        <button
          type="button"
          onClick={onPropio}
          className="mt-2 flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border border-border px-3.5 text-left text-[13px] font-semibold text-text transition-colors hover:bg-bg-secondary"
        >
          <IconArrowsLeftRight size={16} className="shrink-0 text-text-secondary" />
          Fue entre mis cuentas, no cuenta
        </button>
      )}
    </Modal>
  )
}
