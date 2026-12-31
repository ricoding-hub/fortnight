import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Segmented } from '@/components/ui/Segmented'
import { Select } from '@/components/ui/Select'
import type { PrefsGastos } from '@/lib/gastosPrefs'
import { RANGOS } from '@/lib/periodos'
import { SIN_CATEGORIA } from '@/dominio/reporteGastos'

export interface FiltrosActivos {
  cuenta: string
  categoria: string
  persona: string
  texto: string
}

interface FiltrosGastosProps {
  filtros: FiltrosActivos
  onFiltros: (f: Partial<FiltrosActivos>) => void
  prefs: PrefsGastos
  onPrefs: (p: Partial<PrefsGastos>) => void
  cuentas: readonly { id: string; name: string }[]
  categorias: readonly { id: string; name: string }[]
  personas: readonly { id: string; nombre: string }[]
  /** «Catorcena», o null si no hay fecha de cobro de la cual partir. */
  nombrePago: string | null
  /** Hay categorías que son parte de otra: tiene caso agruparlas. */
  hayPartes: boolean
  onClose: () => void
}

/** Qué ver y cómo verlo. Las preferencias se recuerdan; los filtros van en la dirección. */
export function FiltrosGastos({ filtros, onFiltros, prefs, onPrefs, cuentas, categorias, personas, nombrePago, hayPartes, onClose }: FiltrosGastosProps) {
  return (
    <Modal open title="Filtros y preferencias" onClose={onClose} footer={<Button onClick={onClose}>Ver el reporte</Button>}>
      <div className="flex flex-col gap-4 pb-1">
        <Input type="search" label="Buscar" placeholder="Comercio, categoría o cuenta" value={filtros.texto} onChange={(e) => onFiltros({ texto: e.target.value })} />
        <Select label="Cuenta" value={filtros.cuenta} onChange={(e) => onFiltros({ cuenta: e.target.value })}>
          <option value="">Todas</option>
          {cuentas.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select label="Categoría" value={filtros.categoria} onChange={(e) => onFiltros({ categoria: e.target.value })}>
          <option value="">Todas</option>
          <option value={SIN_CATEGORIA}>Sin categoría</option>
          {categorias.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        {personas.length > 0 && (
          <Select label="Dividido con" value={filtros.persona} onChange={(e) => onFiltros({ persona: e.target.value })}>
            <option value="">Todos</option>
            {personas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </Select>
        )}

        <hr className="border-border" />

        <div>
          <p className="mb-1.5 text-sm font-medium text-text">Cada barra es</p>
          {nombrePago ? (
            <Segmented
              ariaLabel="Cada barra es"
              value={prefs.por}
              onChange={(por) => onPrefs({ por })}
              options={[
                { value: 'mes', label: 'Un mes' },
                { value: 'pago', label: `Una ${nombrePago.toLowerCase()}`.replace('Una mes', 'Un mes') },
              ]}
            />
          ) : (
            <p className="text-[13px] text-text-secondary">Un mes. Para verlo por catorcena, pon tu fecha de cobro en Perfil.</p>
          )}
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium text-text">Cuánto atrás</p>
          <Segmented
            ariaLabel="Cuánto atrás"
            value={String(prefs.rango)}
            onChange={(r) => onPrefs({ rango: RANGOS.find((x) => String(x) === r) ?? 6 })}
            options={RANGOS.map((r) => ({ value: String(r), label: `${r} meses` }))}
          />
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium text-text">Compras a meses</p>
          <Segmented
            ariaLabel="Compras a meses"
            value={prefs.msi}
            onChange={(msi) => onPrefs({ msi })}
            options={[
              { value: 'mensualidad', label: 'Cada mensualidad' },
              { value: 'completa', label: 'La compra completa' },
            ]}
          />
          <p className="mt-1.5 text-[12px] leading-snug text-text-secondary">
            {prefs.msi === 'mensualidad' ? 'Cuenta lo que entró a cada corte de tu tarjeta.' : 'Cuenta todo el día que compraste.'}
          </p>
        </div>
        {hayPartes && (
          <label className="flex min-h-[44px] items-center gap-3 rounded-xl bg-bg-secondary/60 px-3.5 text-[13px] text-text">
            <input type="checkbox" checked={prefs.agrupar} onChange={(e) => onPrefs({ agrupar: e.target.checked })} className="h-5 w-5 accent-[var(--color-primary)]" />
            Juntar cada categoría con la que la contiene
          </label>
        )}
      </div>
    </Modal>
  )
}
