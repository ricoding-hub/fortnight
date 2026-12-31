import { createElement, useMemo, useState } from 'react'
import { IconArrowRight, IconCategory, IconCheck, IconChevronDown, IconPlus, IconSparkles, IconTags, IconUsers } from '@tabler/icons-react'
import clsx from 'clsx'
import { CategoriaForm } from '@/components/categorias/CategoriaForm'
import { CategoriasModal } from '@/components/categorias/CategoriasModal'
import { ElegirCategoria } from '@/components/categorias/ElegirCategoria'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { SkeletonRow } from '@/components/ui/Skeleton'
import { useCategories } from '@/hooks/useCategories'
import { usePorIdentificar, type MovIdentificar } from '@/hooks/usePorIdentificar'
import { useToast } from '@/hooks/useToast'
import { useUiStore } from '@/store/uiStore'
import { nombreComercio, sugerirCategoria, type GrupoComercio, type ParPropio, type SugerenciaCategoria } from '@/dominio/comercios'
import { categoryColor, categoryIcon, mismoNombre, sugeridasQueFaltan, CATEGORIAS_SUGERIDAS } from '@/lib/categories'
import { UMBRALES } from '@/lib/dividirPrefs'
import { formatMXN } from '@/lib/format'
import { fechaCorta } from '@/lib/movementDates'
import type { Category } from '@/types'

type Grupo = GrupoComercio<MovIdentificar>

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

/** Lo que se está eligiendo: todo el comercio o uno solo de sus movimientos. */
interface Eleccion {
  grupo: Grupo
  ids: string[]
  total: number
}

/**
 * En qué se fue el dinero, resuelto de lo que más pesa a lo que menos.
 *
 * Cada comercio aparece una vez aunque tenga catorce cargos, con la categoría
 * que parece tocarle: aceptarla es un toque y se recuerda para lo que llegue
 * después. Todo se puede deshacer.
 */
export function PorIdentificar() {
  const toast = useToast()
  const { data: categorias, crear, actualizar } = useCategories()
  const p = usePorIdentificar()
  const [abierto, setAbierto] = useState<string | null>(null)
  const [eleccion, setEleccion] = useState<Eleccion | null>(null)
  const [nueva, setNueva] = useState<{ eleccion: Eleccion; recordar: boolean } | null>(null)
  const [verCategorias, setVerCategorias] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [todosPosibles, setTodosPosibles] = useState(false)
  const abrirRepartir = useUiStore((s) => s.abrirRepartir)

  const porId = useMemo(() => new Map(categorias.map((c) => [c.id, c])), [categorias])
  const sugerencias = useMemo(() => {
    const m = new Map<string, SugerenciaCategoria>()
    for (const g of p.grupos) {
      // Un depósito no se adivina: puede ser sueldo, un pago que te hicieron o un reembolso.
      const s = g.sentido === 'gasto' ? sugerirCategoria(g.movs[0].description, { categorias, reglas: p.reglas, historial: p.historial }) : null
      if (s) m.set(g.id, s)
    }
    return m
  }, [p.grupos, p.reglas, p.historial, categorias])

  const listos = p.grupos.filter((g) => sugerencias.get(g.id)?.categoryId)
  const movsListos = listos.reduce((s, g) => s + g.movs.length, 0)
  // Sólo se ofrece crear lo que de verdad usaría algo de esta lista.
  const faltantes = useMemo(() => {
    const pedidas = new Map<string, number>()
    for (const g of p.grupos) {
      const s = sugerencias.get(g.id)
      if (s && !s.categoryId) pedidas.set(s.nombre, (pedidas.get(s.nombre) ?? 0) + g.movs.length)
    }
    return sugeridasQueFaltan(categorias)
      .map((c) => ({ ...c, movs: pedidas.get(c.name) ?? 0 }))
      .filter((c) => c.movs > 0 || (c.name === 'Restaurantes' && p.grupos.length > 0))
  }, [p.grupos, sugerencias, categorias])

  const total = p.avance.faltan + p.avance.listos
  const montoPendiente = p.grupos.reduce((s, g) => s + (g.sentido === 'gasto' ? g.total : 0), 0)
  const seguros = p.pares.filter((x) => !x.dudoso)

  /** Hace algo reversible y ofrece deshacerlo. */
  async function hacer(titulo: string, detalle: string | undefined, accion: () => Promise<() => Promise<void>>) {
    setOcupado(true)
    try {
      const deshacer = await accion()
      toast.deshacer(titulo, detalle, () => {
        void deshacer().then(
          () => toast.info('Deshecho'),
          (err) => toast.fallo('No se pudo deshacer', err),
        )
      })
    } catch (err) {
      toast.fallo('No se guardó', err)
    } finally {
      setOcupado(false)
    }
  }

  function aplicar(e: Eleccion, c: Category, recordar: boolean) {
    setEleccion(null)
    void hacer(`${e.grupo.nombre} → ${c.name}`, `${plural(e.ids.length, 'movimiento', 'movimientos')}${recordar && e.grupo.clave ? '. Se usará con los que lleguen' : ''}`, () =>
      p.identificar([{ grupo: e.grupo, categoryId: c.id, ids: e.ids, recordar: recordar && !!e.grupo.clave }]),
    )
  }

  const deGrupo = (g: Grupo): Eleccion => ({ grupo: g, ids: g.movs.map((m) => m.id), total: g.total })

  async function crearSugeridas(lista: typeof faltantes) {
    setOcupado(true)
    try {
      for (const s of lista) {
        const padre = s.padre ? categorias.find((c) => mismoNombre(c.name, s.padre!) && !c.padre_id) : undefined
        await crear({ name: s.name, kind: s.kind, icon: s.icon, color: s.color, padre_id: padre?.id ?? null })
      }
      toast.success(lista.length === 1 ? 'Categoría creada' : 'Categorías creadas', lista.map((s) => s.name).join(', '))
    } catch (err) {
      toast.fallo('No se crearon las categorías', err)
    } finally {
      setOcupado(false)
    }
  }

  /** Aceptar una sugerencia; si su categoría no existe, se crea en el mismo toque. */
  async function aceptar(g: Grupo, s: SugerenciaCategoria) {
    const c = s.categoryId ? porId.get(s.categoryId) : undefined
    if (c) return aplicar(deGrupo(g), c, true)
    const molde = CATEGORIAS_SUGERIDAS.find((x) => x.name === s.nombre)
    if (!molde) return setEleccion(deGrupo(g))
    try {
      const creada = await crear({ name: molde.name, kind: molde.kind, icon: molde.icon, color: molde.color })
      aplicar(deGrupo(g), creada, true)
    } catch (err) {
      toast.fallo('No se creó la categoría', err)
    }
  }

  if (p.loading) {
    return (
      <div className="space-y-1 pt-2">
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
      </div>
    )
  }

  if (p.error) {
    return (
      <div className="p-4">
        <Card className="border-debt/20 bg-debt/5">
          <p className="text-sm font-medium text-debt-ink">No se pudieron cargar tus movimientos. Revisa tu conexión.</p>
        </Card>
      </div>
    )
  }

  const vacio = p.grupos.length === 0 && p.pares.length === 0
  const repartir = (m: MovIdentificar, sentido: 'salio' | 'entro') =>
    abrirRepartir({ movimiento: { id: m.id, amount: m.amount, date: m.date, description: m.description, category_id: m.category_id }, sentido })
  const posiblesVisibles = todosPosibles ? p.posibles : p.posibles.slice(0, 4)

  return (
    <div className="flex flex-col gap-3 px-4 pb-24 pt-2 animate-[fade-in_300ms_ease-out]">
      <section className="rounded-2xl bg-bg-elevated p-4 shadow-card">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold text-text">Por identificar</h2>
            <p className="mt-0.5 text-[13px] text-text-secondary">
              {vacio
                ? 'Todo lo del último año tiene categoría'
                : `${plural(p.avance.faltan, 'movimiento', 'movimientos')} sin categoría${montoPendiente > 0 ? ` · ${formatMXN(montoPendiente)}` : ''}`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setVerCategorias(true)}
            className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-bg-secondary px-3 text-[12.5px] font-bold text-text"
          >
            <IconTags size={15} /> Categorías
          </button>
        </div>
        {total > 0 && (
          <div className="mt-3">
            <ProgressBar value={(p.avance.listos / total) * 100} color="asset" label={`${p.avance.listos} de ${total} identificados`} showLabel />
          </div>
        )}
        {listos.length > 1 && (
          <Button
            className="mt-3"
            disabled={ocupado}
            onClick={() =>
              void hacer(`${plural(movsListos, 'movimiento identificado', 'movimientos identificados')}`, `${listos.length} comercios`, () =>
                p.identificar(listos.map((g) => ({ grupo: g, categoryId: sugerencias.get(g.id)!.categoryId!, recordar: true }))),
              )
            }
          >
            <IconSparkles size={17} /> Aceptar las {movsListos} sugerencias
          </Button>
        )}
      </section>

      {faltantes.length > 0 && (
        <section className="rounded-2xl bg-primary-tint p-4" aria-label="Categorías sugeridas">
          <p className="text-[13px] font-semibold text-text">Te faltan categorías para ver mejor tus gastos</p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {faltantes.map((c) => (
              <button
                key={c.name}
                type="button"
                disabled={ocupado}
                onClick={() => void crearSugeridas([c])}
                className="flex min-h-[40px] items-center gap-1 rounded-full bg-bg-elevated px-3 text-[12.5px] font-semibold text-primary-deep shadow-sm disabled:opacity-50"
              >
                <IconPlus size={14} /> {c.name}
                {c.movs > 0 && <span className="font-medium text-text-secondary">· {c.movs}</span>}
              </button>
            ))}
          </div>
          {faltantes.length > 1 && (
            <button
              type="button"
              disabled={ocupado}
              onClick={() => void crearSugeridas(faltantes)}
              className="mt-2 min-h-[40px] text-[13px] font-bold text-primary-deep disabled:opacity-50"
            >
              Agregar las {faltantes.length}
            </button>
          )}
        </section>
      )}

      {p.pares.length > 0 && (
        <section aria-label="Entre tus cuentas" className="rounded-2xl bg-bg-elevated shadow-card">
          <div className="flex items-center justify-between gap-2 px-4 pt-3.5">
            <div>
              <h3 className="text-sm font-bold text-text">Parece que se movió entre tus cuentas</h3>
              <p className="text-[12px] text-text-secondary">Al unirlos dejan de contar como gasto. Tus saldos no cambian.</p>
            </div>
            {seguros.length > 1 && (
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void hacer(`${seguros.length} pares unidos`, undefined, () => p.unir(seguros))}
                className="min-h-[40px] shrink-0 text-[13px] font-bold text-primary-deep disabled:opacity-50"
              >
                Unir {seguros.length}
              </button>
            )}
          </div>
          <ul className="mt-1 divide-y divide-border">
            {p.pares.map((x) => (
              <FilaPar key={x.salida.id} par={x} cuentas={p.cuentas} ocupado={ocupado} onUnir={() => void hacer('Movimientos unidos', 'Ya no cuentan como gasto', () => p.unir([x]))} />
            ))}
          </ul>
        </section>
      )}

      {p.posibles.length > 0 && (
        <section aria-label="Posibles divididos" className="rounded-2xl bg-bg-elevated shadow-card">
          <div className="flex items-start justify-between gap-3 px-4 pt-3.5">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-text">¿Los pagaste por varios?</h3>
              <p className="text-[12px] text-text-secondary">{plural(p.posibles.length, 'cargo por revisar', 'cargos por revisar')}</p>
            </div>
            <label className="shrink-0 text-[12px] font-semibold text-text-secondary">
              Desde{' '}
              <select
                value={p.umbral}
                onChange={(e) => p.cambiarUmbral(Number(e.target.value))}
                className="h-10 rounded-lg border border-border bg-bg-elevated px-2 text-[13px] font-bold text-text"
              >
                {[...new Set<number>([...UMBRALES, p.umbral])].sort((a, b) => a - b).map((n) => (
                  <option key={n} value={n}>
                    ${n.toLocaleString('es-MX')}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <ul className="mt-1 divide-y divide-border">
            {posiblesVisibles.map(({ mov, motivo, parecido }) => (
              <li key={mov.id} className="flex items-center gap-1.5 py-2 pl-4 pr-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-text">{nombreComercio(mov.description)}</span>
                  <span className="block truncate text-xs text-text-secondary">
                    {formatMXN(Math.abs(Number(mov.amount)))} · {fechaCorta(mov.date)}
                    {motivo === 'antes' && ' · ya lo has dividido'}
                  </span>
                  {parecido && <span className="block truncate text-xs font-semibold text-primary-deep">Parece «{parecido}» de Préstamos</span>}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const deshacer = p.noFueDividido(mov.id)
                    toast.deshacer('Fue sólo tuyo', 'No se vuelve a preguntar', deshacer)
                  }}
                  className="min-h-[40px] shrink-0 rounded-full px-2.5 text-[13px] font-semibold text-text-secondary hover:bg-bg-secondary"
                >
                  Sólo mío
                </button>
                <button
                  type="button"
                  onClick={() => repartir(mov, 'salio')}
                  className="min-h-[40px] shrink-0 rounded-full bg-primary-soft px-3.5 text-[13px] font-bold text-primary-deep"
                >
                  {parecido ? 'Ver' : 'Dividir'}
                </button>
              </li>
            ))}
          </ul>
          {p.posibles.length > posiblesVisibles.length && (
            <button type="button" onClick={() => setTodosPosibles(true)} className="min-h-[44px] w-full border-t border-border text-[13px] font-bold text-primary-deep">
              Ver {p.posibles.length - posiblesVisibles.length} más
            </button>
          )}
        </section>
      )}

      {vacio ? (
        <EmptyState icon={IconCheck} title="Todo identificado" description="Cuando importes un estado de cuenta, lo que no se reconozca aparece aquí." />
      ) : (
        p.grupos.length > 0 && (
          <ul className="overflow-hidden rounded-2xl bg-bg-elevated shadow-card" aria-label="Movimientos por comercio">
            {p.grupos.map((g) => {
              const s = sugerencias.get(g.id)
              const c = s?.categoryId ? porId.get(s.categoryId) : undefined
              const color = categoryColor(c)
              const expandido = abierto === g.id
              const fechas = g.movs.length === 1 ? fechaCorta(g.movs[0].date) : `${g.movs.length} movimientos`
              return (
                <li key={g.id} className="border-b border-border last:border-b-0">
                  <button
                    type="button"
                    aria-expanded={expandido}
                    onClick={() => setAbierto(expandido ? null : g.id)}
                    className="flex w-full items-center gap-3 px-4 pb-1.5 pt-3 text-left"
                  >
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl" style={{ backgroundColor: `${color}18`, color }}>
                      {createElement(c ? categoryIcon(c) : IconCategory, { size: 17, stroke: 1.75 })}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-text">{g.nombre}</span>
                      <span className="block truncate text-xs text-text-secondary">
                        {fechas} · {[...new Set(g.movs.map((m) => p.cuentas.get(m.account_id)?.name ?? ''))].filter(Boolean).slice(0, 2).join(', ')}
                      </span>
                    </span>
                    <span className={clsx('shrink-0 text-sm font-bold tabular-nums', g.sentido === 'ingreso' ? 'text-asset-ink' : 'text-text')}>
                      {g.sentido === 'ingreso' ? '+' : ''}
                      {formatMXN(g.total)}
                    </span>
                    <IconChevronDown size={16} className={clsx('shrink-0 text-text-tertiary transition-transform motion-reduce:transition-none', expandido && 'rotate-180')} />
                  </button>
                  <div className="flex flex-wrap gap-2 pb-3 pl-16 pr-4">
                    {s && (
                      <button
                        type="button"
                        disabled={ocupado}
                        onClick={() => void aceptar(g, s)}
                        className="flex min-h-[40px] items-center gap-1.5 rounded-full bg-primary-soft px-3.5 text-[13px] font-bold text-primary-deep transition-colors hover:bg-primary-muted disabled:opacity-50"
                      >
                        {c ? <IconCheck size={15} stroke={2.4} /> : <IconPlus size={15} stroke={2.4} />} {s.nombre}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => setEleccion(deGrupo(g))}
                      className="min-h-[40px] rounded-full border border-border px-3.5 text-[13px] font-semibold text-text transition-colors hover:bg-bg-secondary disabled:opacity-50"
                    >
                      {s ? 'Otra' : 'Elegir categoría'}
                    </button>
                    {g.movs.length === 1 && (
                      <button
                        type="button"
                        disabled={ocupado}
                        onClick={() => repartir(g.movs[0], g.sentido === 'gasto' ? 'salio' : 'entro')}
                        className="flex min-h-[40px] items-center gap-1.5 rounded-full border border-border px-3.5 text-[13px] font-semibold text-text transition-colors hover:bg-bg-secondary disabled:opacity-50"
                      >
                        <IconUsers size={15} /> {g.sentido === 'gasto' ? 'Dividir' : 'Me pagaron'}
                      </button>
                    )}
                  </div>
                  {expandido && (
                    <ul className="border-t border-border bg-bg-tinted">
                      {g.movs.map((m) => (
                        <li key={m.id} className="flex items-center gap-2 py-1 pl-16 pr-4 text-[12.5px]">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-text">{m.description ?? 'Sin descripción'}</span>
                            <span className="block text-text-secondary">
                              {fechaCorta(m.date)} · {formatMXN(Math.abs(Number(m.amount)))}
                            </span>
                          </span>
                          {g.movs.length > 1 && (
                            <button
                              type="button"
                              onClick={() => repartir(m, g.sentido === 'gasto' ? 'salio' : 'entro')}
                              className="min-h-[40px] shrink-0 px-2 text-[12.5px] font-bold text-primary-deep"
                            >
                              {g.sentido === 'gasto' ? 'Dividir' : 'Me pagaron'}
                            </button>
                          )}
                          {g.movs.length > 1 && (
                            <button
                              type="button"
                              disabled={ocupado}
                              onClick={() => setEleccion({ grupo: g, ids: [m.id], total: Math.abs(Number(m.amount)) })}
                              className="min-h-[40px] shrink-0 px-2 text-[12.5px] font-bold text-primary-deep disabled:opacity-50"
                            >
                              Sólo éste
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
        )
      )}

      {eleccion && (
        <ElegirCategoria
          titulo={eleccion.grupo.nombre}
          detalle={`${plural(eleccion.ids.length, 'movimiento', 'movimientos')} · ${formatMXN(eleccion.total)}`}
          categorias={categorias}
          sentido={eleccion.grupo.sentido}
          sugerida={sugerencias.get(eleccion.grupo.id)?.categoryId}
          // Corregir uno solo no cambia lo que se recuerda del comercio.
          comercio={eleccion.grupo.clave && eleccion.ids.length === eleccion.grupo.movs.length ? eleccion.grupo.nombre : null}
          onElegir={(c, recordar) => aplicar(eleccion, c, recordar)}
          onNueva={(recordar) => {
            setNueva({ eleccion, recordar })
            setEleccion(null)
          }}
          onPropio={() => {
            const { grupo, ids } = eleccion
            setEleccion(null)
            void hacer('Fue entre tus cuentas', 'Ya no cuenta como gasto ni ingreso', () => p.marcarPropios(grupo.movs.filter((m) => ids.includes(m.id))))
          }}
          onClose={() => setEleccion(null)}
        />
      )}
      {nueva && (
        <CategoriaForm
          categorias={categorias}
          onCrear={crear}
          onActualizar={actualizar}
          onCreada={(c) => aplicar(nueva.eleccion, c, nueva.recordar)}
          onClose={() => setNueva(null)}
        />
      )}
      {verCategorias && <CategoriasModal categorias={categorias} onCrear={crear} onActualizar={actualizar} onClose={() => setVerCategorias(false)} />}
    </div>
  )
}

function FilaPar({
  par,
  cuentas,
  ocupado,
  onUnir,
}: {
  par: ParPropio<MovIdentificar>
  cuentas: ReadonlyMap<string, { name: string }>
  ocupado: boolean
  onUnir: () => void
}) {
  const de = cuentas.get(par.salida.account_id)?.name ?? 'Cuenta'
  const a = cuentas.get(par.entrada.account_id)?.name ?? 'Cuenta'
  const fecha = par.dias === 0 ? fechaCorta(par.salida.date) : `${fechaCorta(par.salida.date)} y ${fechaCorta(par.entrada.date)}`
  return (
    <li className="flex items-center gap-2 py-2.5 pl-4 pr-3">
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-[13px] font-semibold text-text">
          <span className="truncate">{de}</span>
          <IconArrowRight size={13} className="shrink-0 text-text-secondary" aria-label="a" />
          <span className="max-w-[45%] shrink-0 truncate">{a}</span>
        </span>
        <span className="block text-xs text-text-secondary">
          {formatMXN(Math.abs(Number(par.salida.amount)))} · {fecha}
          {par.dudoso && ' · hay otro del mismo monto'}
        </span>
      </span>
      <button
        type="button"
        disabled={ocupado}
        onClick={onUnir}
        className="min-h-[40px] shrink-0 rounded-full bg-primary-soft px-4 text-[13px] font-bold text-primary-deep disabled:opacity-50"
      >
        Unir
      </button>
    </li>
  )
}
