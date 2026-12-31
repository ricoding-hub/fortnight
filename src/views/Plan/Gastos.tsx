import { createElement, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { IconAdjustmentsHorizontal, IconCalendarEvent, IconCategory, IconChevronLeft, IconChevronRight, IconFileImport, IconReceipt, IconX } from '@tabler/icons-react'
import clsx from 'clsx'
import { CategoriaForm } from '@/components/categorias/CategoriaForm'
import { ElegirCategoria } from '@/components/categorias/ElegirCategoria'
import { FiltrosGastos, type FiltrosActivos } from '@/components/gastos/FiltrosGastos'
import { GraficaGastos, type Columna } from '@/components/gastos/GraficaGastos'
import { Card } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { Segmented } from '@/components/ui/Segmented'
import { useConfig } from '@/hooks/useConfig'
import { useHoy } from '@/hooks/useHoy'
import { useReporteGastos } from '@/hooks/useReporteGastos'
import { useToast } from '@/hooks/useToast'
import { sugerirCategoria } from '@/dominio/comercios'
import { enPeriodo, filtrarPartidas, porCategoria, porComercio, promedio, SIN_CATEGORIA, totalDe, type Partida } from '@/dominio/reporteGastos'
import { categoryIcon, coloresDeGrafica, COLOR_OTRAS, COLOR_SIN_CATEGORIA } from '@/lib/categories'
import { formatMXN } from '@/lib/format'
import { guardarPrefsGastos, leerPrefsGastos, type PrefsGastos } from '@/lib/gastosPrefs'
import { fechaCorta } from '@/lib/movementDates'
import { payFreqOf } from '@/lib/paydays'
import { etiquetaEje, NOMBRE_PERIODO, nombrePeriodo, periodosDe } from '@/lib/periodos'
import type { Category } from '@/types'

/** Cuántas categorías llevan color propio; el resto va en «Otras». */
const CON_COLOR = 5
const OTRAS = 'otras'
const RENGLONES = 6

/** El primer día que puede pedir cualquier rango: un año y pico. */
function haceUnAno(hoy: string): string {
  const [y, m] = hoy.split('-').map(Number)
  const d = new Date(y, m - 1 - 13, 1, 12)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}

/**
 * En qué se va el dinero. Todo se toca: una barra elige el periodo, una categoría
 * o un comercio filtran lo demás, y al final están los movimientos.
 *
 * Los filtros viven en la dirección (se puede volver atrás y compartir entre tus
 * dispositivos); cómo te gusta verlo se recuerda en este navegador.
 */
export function Gastos() {
  const toast = useToast()
  const navigate = useNavigate()
  const hoy = useHoy()
  const { data: config } = useConfig()
  const [params, setParams] = useSearchParams()
  const [prefs, setPrefs] = useState(leerPrefsGastos)
  const [verFiltros, setVerFiltros] = useState(false)
  const [todos, setTodos] = useState({ categorias: false, comercios: false, partidas: false })
  const [eligiendo, setEligiendo] = useState<Partida | null>(null)
  const [creandoPara, setCreandoPara] = useState<Partida | null>(null)
  const r = useReporteGastos(haceUnAno(hoy), prefs.msi)
  const { cifra } = prefs

  const freq = payFreqOf(config?.pay_freq)
  const periodos = useMemo(() => {
    const p = periodosDe(prefs.por, prefs.rango, freq, config?.pay_reference, hoy)
    return p.length ? p : periodosDe('mes', prefs.rango, freq, null, hoy)
  }, [prefs.por, prefs.rango, freq, config?.pay_reference, hoy])
  const periodo = periodos.find((p) => p.clave === params.get('p')) ?? periodos[periodos.length - 1]
  const indice = periodos.indexOf(periodo)

  const filtros: FiltrosActivos = { cuenta: params.get('cuenta') ?? '', categoria: params.get('cat') ?? '', persona: params.get('con') ?? '', texto: params.get('q') ?? '' }
  const comercio = params.get('com') ?? ''

  function poner(cambios: Record<string, string>) {
    setParams(
      (prev) => {
        const n = new URLSearchParams(prev)
        for (const [k, v] of Object.entries(cambios)) {
          if (v) n.set(k, v)
          else n.delete(k)
        }
        return n
      },
      { replace: true },
    )
  }
  function cambiarPrefs(p: Partial<PrefsGastos>) {
    const n = { ...prefs, ...p }
    setPrefs(n)
    guardarPrefsGastos(n)
    // Otra división del tiempo: el periodo elegido ya no existe.
    if (p.por || p.rango) poner({ p: '' })
  }
  const elegirPeriodo = (clave: string) => poner({ p: clave === periodos[periodos.length - 1].clave ? '' : clave })

  function ponerCategoria(p: Partida, c: Category) {
    void r.categoriaDePlan(p.plan_id!, p.mov_id, c.id).then(
      () => toast.success(`${p.nombre} → ${c.name}`),
      (err) => toast.fallo('No se guardó la categoría', err),
    )
  }

  // Al filtrar, las listas vuelven a empezar cortas.
  const firma = params.toString()
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTodos({ categorias: false, comercios: false, partidas: false })
  }, [firma])

  const nombreCuenta = useMemo(() => {
    const m = new Map(r.cuentas.map((c) => [c.id, c.name]))
    return (id: string | null) => (id ? (m.get(id) ?? '') : '')
  }, [r.cuentas])

  const rango = useMemo(
    () => filtrarPartidas(r.partidas, { desde: periodos[0].desde, hasta: periodos[periodos.length - 1].hasta }, r.categorias),
    [r.partidas, r.categorias, periodos],
  )
  const { cuenta, categoria, persona, texto } = filtros
  const filtradas = useMemo(
    () => filtrarPartidas(rango, { cuenta, categoria, comercio, persona, texto }, r.categorias, nombreCuenta),
    [rango, cuenta, categoria, comercio, persona, texto, r.categorias, nombreCuenta],
  )
  const delPeriodo = useMemo(() => enPeriodo(filtradas, periodo), [filtradas, periodo])
  const total = totalDe(delPeriodo, cifra)
  const medio = useMemo(() => promedio(filtradas, periodos, periodo.clave, cifra, hoy), [filtradas, periodos, periodo.clave, cifra, hoy])

  // Los colores salen del rango SIN filtrar: filtrar no debe repintar nada.
  const { principales, colores } = useMemo(() => {
    const top = porCategoria(rango, cifra, r.categorias, prefs.agrupar).filter((x) => x.clave !== SIN_CATEGORIA && x.total > 0).slice(0, CON_COLOR)
    return { principales: top.map((x) => x.clave), colores: coloresDeGrafica(top.map((x) => r.categorias.get(x.clave)!)) }
  }, [rango, cifra, r.categorias, prefs.agrupar])
  const colorDe = (clave: string) => (clave === SIN_CATEGORIA ? COLOR_SIN_CATEGORIA : (colores.get(clave) ?? COLOR_OTRAS))

  const columnas = useMemo<Columna[]>(
    () =>
      periodos.map((p) => {
        const suyas = enPeriodo(filtradas, p)
        const cats = porCategoria(suyas, cifra, r.categorias, prefs.agrupar)
        const de = (clave: string) => cats.find((c) => c.clave === clave)?.total ?? 0
        const otras = cats.filter((c) => c.clave !== SIN_CATEGORIA && !principales.includes(c.clave)).reduce((s, c) => s + c.total, 0)
        return {
          periodo: p,
          nombre: nombrePeriodo(p, hoy),
          eje: etiquetaEje(p),
          total: totalDe(suyas, cifra),
          tramos: [
            ...principales.map((clave) => ({ clave, nombre: r.categorias.get(clave)?.name ?? '', color: colores.get(clave) ?? COLOR_OTRAS, total: de(clave) })),
            { clave: OTRAS, nombre: 'Otras', color: COLOR_OTRAS, total: otras },
            { clave: SIN_CATEGORIA, nombre: 'Sin categoría', color: COLOR_SIN_CATEGORIA, total: de(SIN_CATEGORIA) },
          ],
        }
      }),
    [periodos, filtradas, cifra, r.categorias, prefs.agrupar, principales, colores, hoy],
  )
  const leyenda = (columnas[0]?.tramos ?? []).filter((t) => columnas.some((c) => c.tramos.find((x) => x.clave === t.clave)!.total > 0))

  const categorias = porCategoria(delPeriodo, cifra, r.categorias, prefs.agrupar)
  const comercios = porComercio(delPeriodo, cifra)
  const sinDetalle = r.sinDetalle(periodo).filter((c) => !cuenta || c.cuenta_id === cuenta)
  const personas = useMemo(() => {
    const m = new Map<string, string>()
    for (const e of r.enlaces) if (e.tipo === 'gasto' || e.tipo === 'prestamo') m.set(e.grupo_id ?? e.nombre ?? '', (e.tipo === 'gasto' ? e.con : e.nombre) ?? 'Alguien')
    m.delete('')
    return [...m].map(([id, nombre]) => ({ id, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
  }, [r.enlaces])

  const etiquetas = [
    cuenta && { clave: 'cuenta', texto: nombreCuenta(cuenta) || 'Cuenta' },
    categoria && { clave: 'cat', texto: categoria === SIN_CATEGORIA ? 'Sin categoría' : (r.categorias.get(categoria)?.name ?? 'Categoría') },
    comercio && { clave: 'com', texto: comercios[0]?.nombre ?? comercio },
    persona && { clave: 'con', texto: `Con ${personas.find((p) => p.id === persona)?.nombre ?? 'alguien'}` },
    texto && { clave: 'q', texto: `«${texto}»` },
  ].filter((x): x is { clave: string; texto: string } => !!x)

  if (r.loading) {
    return (
      <div className="flex flex-col gap-3 px-4 pt-3">
        <div className="h-24 rounded-2xl shimmer" />
        <div className="h-56 rounded-2xl shimmer" />
      </div>
    )
  }
  if (r.error) {
    return (
      <div className="p-4">
        <Card className="border-debt/20 bg-debt/5">
          <p className="text-sm font-medium text-debt-ink">No se pudieron cargar tus gastos. Revisa tu conexión.</p>
        </Card>
      </div>
    )
  }

  const cambio = medio ? (total - medio) / medio : null
  const enCurso = periodo.hasta >= hoy

  return (
    <div className="flex flex-col gap-3 px-4 pb-24 pt-2 animate-[fade-in_300ms_ease-out]">
      <div id="tour-gastos-cifra" className="flex items-center gap-2">
        <Segmented
          className="flex-1"
          ariaLabel="Qué cifra ver"
          value={cifra}
          onChange={(c) => cambiarPrefs({ cifra: c })}
          options={[
            { value: 'toca', label: 'Me toca' },
            { value: 'pague', label: 'Pagué' },
          ]}
        />
        <button
          type="button"
          onClick={() => setVerFiltros(true)}
          className="flex min-h-[48px] items-center gap-1.5 rounded-xl bg-bg-secondary px-3.5 text-[13px] font-bold text-text"
        >
          <IconAdjustmentsHorizontal size={17} /> Filtros
        </button>
      </div>

      {etiquetas.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Filtros activos" role="group">
          {etiquetas.map((e) => (
            <button
              key={e.clave}
              type="button"
              aria-label={`Quitar filtro ${e.texto}`}
              onClick={() => poner({ [e.clave]: '' })}
              className="flex min-h-[40px] max-w-full items-center gap-1.5 rounded-full bg-primary-soft pl-3.5 pr-2.5 text-[13px] font-semibold text-primary-deep"
            >
              <span className="truncate">{e.texto}</span>
              <IconX size={14} className="shrink-0" />
            </button>
          ))}
        </div>
      )}

      <section id="tour-gastos-grafica" className="rounded-2xl bg-bg-elevated p-4 shadow-card" aria-label="Gasto por periodo">
        <div className="mb-4 flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label="Periodo anterior"
            disabled={indice <= 0}
            onClick={() => elegirPeriodo(periodos[indice - 1].clave)}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-bg-secondary text-text disabled:opacity-35"
          >
            <IconChevronLeft size={18} />
          </button>
          <div className="min-w-0 text-center" aria-live="polite">
            <p className="text-[13px] font-semibold text-text-secondary">
              {nombrePeriodo(periodo, hoy)}
              {enCurso && ', hasta hoy'}
            </p>
            <p className="font-display text-[28px] font-bold leading-tight tabular-nums text-text">{formatMXN(total)}</p>
            {cambio != null && medio != null && (
              <p className="text-[12.5px] text-text-secondary">
                {/* Un periodo a medias siempre va por debajo: decir «menos» sería falso alivio. */}
                {enCurso && cambio <= 0
                  ? `Tu promedio es ${formatMXN(medio)}`
                  : Math.abs(cambio) < 0.01
                    ? `Igual que tu promedio de ${formatMXN(medio)}`
                    : `${Math.round(Math.abs(cambio) * 100)}% ${cambio > 0 ? 'más' : 'menos'} que tu promedio de ${formatMXN(medio)}`}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="Periodo siguiente"
            disabled={indice >= periodos.length - 1}
            onClick={() => elegirPeriodo(periodos[indice + 1].clave)}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-bg-secondary text-text disabled:opacity-35"
          >
            <IconChevronRight size={18} />
          </button>
        </div>
        <GraficaGastos columnas={columnas} elegida={periodo.clave} onElegir={elegirPeriodo} promedio={medio} leyenda={leyenda} />
      </section>

      {delPeriodo.length === 0 ? (
        <EmptyState
          icon={IconReceipt}
          title="Sin gastos con detalle"
          description={etiquetas.length ? 'Quita un filtro o elige otro periodo.' : 'En este periodo no hay compras registradas. Importa el estado de cuenta para ver en qué se fue.'}
        />
      ) : (
        <>
          <section id="tour-gastos-categorias" className="rounded-2xl bg-bg-elevated py-3.5 shadow-card" aria-label="Por categoría">
            <h2 className="px-4 text-sm font-bold text-text">Por categoría</h2>
            <ul className="mt-1">
              {(todos.categorias ? categorias : categorias.slice(0, RENGLONES)).map((c) => {
                const cat = r.categorias.get(c.clave)
                const color = colorDe(c.clave)
                const activa = categoria === c.clave
                return (
                  <li key={c.clave}>
                    <button
                      type="button"
                      aria-pressed={activa}
                      onClick={() => poner({ cat: activa ? '' : c.clave, com: '' })}
                      className={clsx('flex min-h-[52px] w-full items-center gap-3 px-4 py-1.5 text-left transition-colors', activa ? 'bg-primary-tint' : 'hover:bg-bg-secondary/50')}
                    >
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl" style={{ backgroundColor: `${color}1F`, color }}>
                        {createElement(cat ? categoryIcon(cat) : IconCategory, { size: 17, stroke: 1.9 })}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-[13.5px] font-semibold text-text">{c.nombre}</span>
                          <span className="shrink-0 text-[13.5px] font-bold tabular-nums text-text">{formatMXN(c.total)}</span>
                        </span>
                        <span className="mt-1 flex items-center gap-2">
                          <span aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-full bg-bg-secondary">
                            <span className="block h-full rounded-full" style={{ width: `${Math.min(100, c.parte * 100)}%`, backgroundColor: color }} />
                          </span>
                          <span className="w-9 shrink-0 text-right text-[11.5px] tabular-nums text-text-secondary">{Math.round(c.parte * 100)}%</span>
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            <VerMas total={categorias.length} abiertas={todos.categorias} onVer={() => setTodos((t) => ({ ...t, categorias: true }))} />
            {!categoria && categorias.some((c) => c.clave === SIN_CATEGORIA) && (
              <Link to="/cuentas/identificar" className="mx-4 mt-1 flex min-h-[44px] items-center justify-between text-[13px] font-bold text-primary-deep">
                Identificar lo que no tiene categoría <IconChevronRight size={16} />
              </Link>
            )}
          </section>

          {!comercio && comercios.length > 1 && (
            <section className="rounded-2xl bg-bg-elevated py-3.5 shadow-card" aria-label="Por comercio">
              <h2 className="px-4 text-sm font-bold text-text">Por comercio</h2>
              <ul className="mt-1">
                {(todos.comercios ? comercios : comercios.slice(0, RENGLONES)).map((c) => (
                  <li key={c.clave}>
                    <button type="button" onClick={() => poner({ com: c.clave })} className="flex min-h-[44px] w-full items-center gap-3 px-4 text-left hover:bg-bg-secondary/50">
                      <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-text">
                        {c.nombre}
                        {c.partidas > 1 && <span className="text-text-secondary"> · {c.partidas}</span>}
                      </span>
                      <span className="shrink-0 text-[13.5px] font-bold tabular-nums text-text">{formatMXN(c.total)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <VerMas total={comercios.length} abiertas={todos.comercios} onVer={() => setTodos((t) => ({ ...t, comercios: true }))} />
            </section>
          )}

          <section className="rounded-2xl bg-bg-elevated py-3.5 shadow-card" aria-label="Movimientos">
            <h2 className="px-4 text-sm font-bold text-text">
              {delPeriodo.length === 1 ? '1 gasto' : `${delPeriodo.length} gastos`}
            </h2>
            <ul className="mt-1 divide-y divide-border">
              {(todos.partidas ? delPeriodo : delPeriodo.slice(0, RENGLONES)).map((p) => (
                <FilaPartida
                  key={p.id}
                  partida={p}
                  cifra={cifra}
                  cuenta={nombreCuenta(p.cuenta_id)}
                  onAbrir={() => navigate(p.plan_id ? `/cuentas/msi?msi=${p.plan_id}` : `/cuentas/movimientos?ver=${p.mov_id}`)}
                  onCategoria={p.plan_id && !p.categoria_id ? () => setEligiendo(p) : null}
                />
              ))}
            </ul>
            <VerMas total={delPeriodo.length} abiertas={todos.partidas} onVer={() => setTodos((t) => ({ ...t, partidas: true }))} />
          </section>
        </>
      )}

      {sinDetalle.length > 0 && !categoria && !comercio && !persona && !texto && (
        <section className="rounded-2xl bg-warning-light p-4" aria-label="Sin detalle">
          <h2 className="text-sm font-bold text-text">Dinero sin detalle</h2>
          <p className="mt-0.5 text-[12.5px] leading-snug text-text-secondary">
            Estas cuentas cambiaron sólo con ajustes de saldo. No se suma arriba: puede haber pagos de tarjeta o depósitos mezclados.
          </p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {sinDetalle.map((c) => (
              <li key={c.cuenta_id} className="flex items-baseline justify-between gap-3 text-[13px]">
                <span className="min-w-0 truncate font-semibold text-text">{c.nombre}</span>
                <span className="shrink-0 tabular-nums text-text">
                  {c.tipo === 'credit' ? 'debes' : 'bajó'} {formatMXN(c.monto)}
                  {c.tipo === 'credit' && ' más'}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 flex items-start gap-2 text-[12.5px] leading-snug text-text">
            <IconFileImport size={16} className="mt-px shrink-0" />
            Pásale a Claude el estado de cuenta o capturas de los movimientos y dile «impórtalo a Fortnight».
          </p>
        </section>
      )}

      {verFiltros && (
        <FiltrosGastos
          filtros={filtros}
          onFiltros={(f) => poner({ ...(f.cuenta !== undefined ? { cuenta: f.cuenta } : {}), ...(f.categoria !== undefined ? { cat: f.categoria, com: '' } : {}), ...(f.persona !== undefined ? { con: f.persona } : {}), ...(f.texto !== undefined ? { q: f.texto } : {}) })}
          prefs={prefs}
          onPrefs={cambiarPrefs}
          cuentas={r.cuentas}
          categorias={r.listaCategorias.filter((c) => c.kind !== 'income').sort((a, b) => a.name.localeCompare(b.name, 'es'))}
          personas={personas}
          nombrePago={config?.pay_reference ? NOMBRE_PERIODO[freq] : null}
          hayPartes={r.listaCategorias.some((c) => c.padre_id)}
          onClose={() => setVerFiltros(false)}
        />
      )}
      {eligiendo && (
        <ElegirCategoria
          titulo={eligiendo.nombre}
          detalle="Compra a meses. La categoría vale para todas sus mensualidades"
          categorias={r.listaCategorias}
          sentido="gasto"
          sugerida={sugerirCategoria(eligiendo.nombre, { categorias: r.listaCategorias })?.categoryId}
          comercio={null}
          onElegir={(c) => {
            ponerCategoria(eligiendo, c)
            setEligiendo(null)
          }}
          onNueva={() => {
            setCreandoPara(eligiendo)
            setEligiendo(null)
          }}
          onClose={() => setEligiendo(null)}
        />
      )}
      {creandoPara && (
        <CategoriaForm
          categorias={r.listaCategorias}
          onCrear={r.crearCategoria}
          onActualizar={r.actualizarCategoria}
          onCreada={(c) => ponerCategoria(creandoPara, c)}
          onClose={() => setCreandoPara(null)}
        />
      )}
    </div>
  )
}

function VerMas({ total, abiertas, onVer }: { total: number; abiertas: boolean; onVer: () => void }) {
  if (abiertas || total <= RENGLONES) return null
  return (
    <button type="button" onClick={onVer} className="min-h-[44px] w-full text-[13px] font-bold text-primary-deep">
      Ver {total - RENGLONES} más
    </button>
  )
}

function FilaPartida({ partida: p, cifra, cuenta, onAbrir, onCategoria }: { partida: Partida; cifra: 'toca' | 'pague'; cuenta: string; onAbrir: () => void; onCategoria: (() => void) | null }) {
  const dividido = p.pague !== p.toca
  const detalle = [fechaCorta(p.fecha), cuenta, p.numero && `mensualidad ${p.numero}`, p.pague < 0 && 'reembolso', dividido && cifra === 'toca' && `pagaste ${formatMXN(p.pague)}`].filter(Boolean).join(' · ')
  return (
    <li className="flex items-center gap-1 pr-4">
      <button type="button" onClick={onAbrir} className="flex min-h-[52px] min-w-0 flex-1 items-center gap-3 py-1.5 pl-4 text-left hover:bg-bg-secondary/50">
        {p.plan_id && <IconCalendarEvent size={16} aria-hidden className="shrink-0 text-text-secondary" />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-medium text-text">{p.nombre}</span>
          <span className="block truncate text-xs text-text-secondary">{detalle}</span>
        </span>
        <span className={clsx('shrink-0 text-[13.5px] font-bold tabular-nums', p[cifra] < 0 ? 'text-asset-ink' : 'text-text')}>{formatMXN(p[cifra])}</span>
      </button>
      {onCategoria && (
        <button type="button" onClick={onCategoria} className="min-h-[40px] shrink-0 rounded-full bg-primary-soft px-3 text-[12.5px] font-bold text-primary-deep">
          Categoría
        </button>
      )}
    </li>
  )
}
