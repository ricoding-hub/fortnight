import { createElement, useState } from 'react'
import clsx from 'clsx'
import { IconCheck } from '@tabler/icons-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Segmented } from '@/components/ui/Segmented'
import { Select } from '@/components/ui/Select'
import { useToast } from '@/hooks/useToast'
import type { NuevaCategoria } from '@/hooks/useCategories'
import { categoryColor, COLORES_CATEGORIA, ICONOS_CATEGORIA } from '@/lib/categories'
import type { Category } from '@/types'

interface CategoriaFormProps {
  categorias: Category[]
  /** Ausente al crear. */
  editando?: Category | null
  onCrear: (c: NuevaCategoria) => Promise<Category>
  onActualizar: (id: string, patch: Partial<Omit<NuevaCategoria, 'kind'>>) => Promise<void>
  onClose: () => void
  /** La categoría recién creada, para usarla en el mismo toque. */
  onCreada?: (c: Category) => void
}

/** Crear o cambiar una categoría de gasto. */
export function CategoriaForm({ categorias, editando, onCrear, onActualizar, onClose, onCreada }: CategoriaFormProps) {
  const toast = useToast()
  const [name, setName] = useState(editando?.name ?? '')
  const [kind, setKind] = useState<'variable' | 'fixed'>(editando?.kind === 'fixed' ? 'fixed' : 'variable')
  const [icon, setIcon] = useState<string>(editando?.icon ?? '')
  const [color, setColor] = useState<string>(editando ? categoryColor(editando) : COLORES_CATEGORIA[0])
  const [padre, setPadre] = useState(editando?.padre_id ?? '')
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)

  const esIngreso = editando?.kind === 'income'
  const tieneHijas = !!editando && categorias.some((c) => c.padre_id === editando.id)
  const posiblesPadres = categorias.filter((c) => c.kind !== 'income' && !c.padre_id && c.id !== editando?.id)

  async function guardar(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) {
      setError('Escribe un nombre')
      return
    }
    setGuardando(true)
    try {
      const comun = { name, icon: icon || null, color, padre_id: padre || null }
      if (editando) {
        await onActualizar(editando.id, comun)
        toast.success('Categoría guardada')
      } else {
        const nueva = await onCrear({ ...comun, kind })
        toast.success('Categoría creada', nueva.name)
        onCreada?.(nueva)
      }
      onClose()
    } catch (err) {
      // Los avisos propios (nombre repetido) van junto al campo; lo de la base, con su causa.
      if (err instanceof Error && !('code' in err)) setError(err.message)
      else toast.fallo('No se guardó la categoría', err)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Modal
      open
      title={editando ? 'Editar categoría' : 'Nueva categoría'}
      onClose={onClose}
      footer={
        <Button type="submit" form="form-categoria" loading={guardando}>
          {editando ? 'Guardar' : 'Crear categoría'}
        </Button>
      }
    >
      <form id="form-categoria" onSubmit={(e) => void guardar(e)} className="flex flex-col gap-4 pb-1">
        <Input
          label="Nombre"
          value={name}
          maxLength={40}
          error={error || undefined}
          onChange={(e) => {
            setName(e.target.value)
            setError('')
          }}
          placeholder="Viajes"
        />
        {!editando && (
          <Segmented
            ariaLabel="Tipo de gasto"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'variable', label: 'Variable' },
              { value: 'fixed', label: 'Fijo' },
            ]}
          />
        )}
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-text">Ícono</legend>
          <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8">
            {Object.entries(ICONOS_CATEGORIA).map(([clave, Icono]) => (
              <button
                key={clave}
                type="button"
                aria-label={clave}
                aria-pressed={icon === clave}
                onClick={() => setIcon(icon === clave ? '' : clave)}
                className={clsx(
                  'grid h-11 place-items-center rounded-xl border transition-colors',
                  icon === clave ? 'border-transparent text-white' : 'border-border bg-bg-elevated text-text-secondary hover:bg-bg-secondary',
                )}
                style={icon === clave ? { backgroundColor: color } : undefined}
              >
                {createElement(Icono, { size: 18, stroke: 1.75 })}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-text">Color</legend>
          <div className="flex flex-wrap gap-2">
            {COLORES_CATEGORIA.map((c, i) => (
              <button
                key={c}
                type="button"
                aria-label={`Color ${i + 1}`}
                aria-pressed={color === c}
                onClick={() => setColor(c)}
                className={clsx('grid h-11 w-11 place-items-center rounded-full text-white', color === c && 'ring-2 ring-text ring-offset-2')}
                style={{ backgroundColor: c }}
              >
                {color === c && <IconCheck size={18} stroke={2.5} />}
              </button>
            ))}
          </div>
        </fieldset>
        {!esIngreso && !tieneHijas && (
          <div>
            <Select label="Es parte de (opcional)" value={padre} onChange={(e) => setPadre(e.target.value)}>
              <option value="">Ninguna</option>
              {posiblesPadres.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <p className="mt-1.5 text-[12px] leading-snug text-text-secondary">
              Sus gastos también cuentan en el presupuesto de esa categoría.
            </p>
          </div>
        )}
      </form>
    </Modal>
  )
}
