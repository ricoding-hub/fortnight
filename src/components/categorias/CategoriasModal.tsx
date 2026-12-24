import { createElement, useState } from 'react'
import { IconPencil, IconPlus } from '@tabler/icons-react'
import { CategoriaForm } from '@/components/categorias/CategoriaForm'
import { Modal } from '@/components/ui/Modal'
import type { NuevaCategoria } from '@/hooks/useCategories'
import { categoryColor, categoryIcon, KIND_LABEL, KIND_ORDER } from '@/lib/categories'
import type { Category } from '@/types'

interface CategoriasModalProps {
  categorias: Category[]
  onCrear: (c: NuevaCategoria) => Promise<Category>
  onActualizar: (id: string, patch: Partial<Omit<NuevaCategoria, 'kind'>>) => Promise<void>
  onClose: () => void
}

/** Todas tus categorías, para renombrarlas, cambiarles color o crear otra. */
export function CategoriasModal({ categorias, onCrear, onActualizar, onClose }: CategoriasModalProps) {
  const [form, setForm] = useState<{ editando: Category | null } | null>(null)
  const nombre = new Map(categorias.map((c) => [c.id, c.name]))

  return (
    <>
      <Modal open title="Tus categorías" onClose={onClose}>
        <button
          type="button"
          onClick={() => setForm({ editando: null })}
          className="mb-3 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border-strong text-sm font-semibold text-primary-deep hover:bg-primary-tint"
        >
          <IconPlus size={16} /> Nueva categoría
        </button>
        {[...KIND_ORDER].reverse().map((kind) => {
          const lista = categorias.filter((c) => c.kind === kind).sort((a, b) => a.name.localeCompare(b.name, 'es'))
          if (!lista.length) return null
          return (
            <section key={kind} className="mb-3">
              <h3 className="mb-1 text-xs font-semibold text-text-secondary">{KIND_LABEL[kind]}</h3>
              <ul className="divide-y divide-border rounded-xl border border-border">
                {lista.map((c) => {
                  const color = categoryColor(c)
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => setForm({ editando: c })}
                        className="flex min-h-[48px] w-full items-center gap-3 px-3 text-left hover:bg-bg-secondary/60"
                      >
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg" style={{ backgroundColor: `${color}1A`, color }}>
                          {createElement(categoryIcon(c), { size: 16, stroke: 1.75 })}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm font-medium text-text">
                          {c.name}
                          {c.padre_id && nombre.has(c.padre_id) && (
                            <span className="font-normal text-text-secondary"> · parte de {nombre.get(c.padre_id)}</span>
                          )}
                        </span>
                        <IconPencil size={15} className="shrink-0 text-text-secondary" />
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </Modal>
      {form && (
        <CategoriaForm
          categorias={categorias}
          editando={form.editando}
          onCrear={onCrear}
          onActualizar={onActualizar}
          onClose={() => setForm(null)}
        />
      )}
    </>
  )
}
