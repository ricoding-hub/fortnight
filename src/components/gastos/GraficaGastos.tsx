import clsx from 'clsx'
import type { Periodo } from '@/dominio/reporteGastos'
import { formatMXN } from '@/lib/format'

export interface Tramo {
  clave: string
  nombre: string
  color: string
  total: number
}
export interface Columna {
  periodo: Periodo
  /** «Noviembre»: se lee en voz alta y en el recuadro. */
  nombre: string
  eje: string
  total: number
  /** De abajo hacia arriba, siempre en el mismo orden. */
  tramos: Tramo[]
}

interface GraficaGastosProps {
  columnas: readonly Columna[]
  elegida: string
  onElegir: (clave: string) => void
  promedio: number | null
  leyenda: readonly Omit<Tramo, 'total'>[]
}

const ALTO = 148

/** Un tope «redondo» para el eje, cuya mitad también lo sea, sin dejar la gráfica medio vacía. */
function tope(max: number): number {
  if (max <= 0) return 1000
  const base = 10 ** Math.floor(Math.log10(max))
  return [1, 1.5, 2, 3, 4, 6, 8, 10].map((x) => x * base).find((x) => x >= max) ?? max
}
const corto = (n: number) => (n >= 1000 ? `$${(n / 1000).toLocaleString('es-MX', { maximumFractionDigits: 1 })}k` : `$${Math.round(n)}`)

/**
 * Gasto por periodo, apilado por categoría.
 *
 * Cada columna es un botón y no una figura de una librería: en un teléfono la
 * zona que se toca es la columna completa, no la barra, y con teclado o lector de
 * pantalla se recorre igual. El color nunca va solo: está la leyenda, y la lista
 * de abajo dice lo mismo con números.
 */
export function GraficaGastos({ columnas, elegida, onElegir, promedio, leyenda }: GraficaGastosProps) {
  const max = tope(Math.max(promedio ?? 0, ...columnas.map((c) => c.total)))
  const muchas = columnas.length > 8
  // Con muchas columnas se rotula una de cada tantas, y siempre la elegida.
  const cada = Math.ceil(columnas.length / 6)
  return (
    <figure className="m-0">
      <div className="flex gap-2">
        <div aria-hidden className="relative w-9 shrink-0 text-right text-[10px] tabular-nums text-text-secondary" style={{ height: ALTO }}>
          {[1, 0.5, 0].map((f) => (
            <span key={f} className="absolute right-0 -translate-y-1/2" style={{ top: ALTO * (1 - f) }}>
              {corto(max * f)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0" style={{ height: ALTO }}>
            {[0, 0.5, 1].map((f) => (
              <span key={f} className="absolute inset-x-0 h-px bg-border" style={{ top: ALTO * f }} />
            ))}
          </div>
          <div className={clsx('relative flex', muchas ? 'gap-0.5' : 'gap-1.5')} role="group" aria-label="Gasto por periodo">
            {columnas.map((c, i) => {
              const activa = c.periodo.clave === elegida
              const visibles = c.tramos.filter((t) => t.total > 0)
              const suma = visibles.reduce((s, t) => s + t.total, 0)
              const alto = Math.max(0, (Math.max(0, c.total) / max) * ALTO)
              return (
                <button
                  key={c.periodo.clave}
                  type="button"
                  aria-pressed={activa}
                  aria-label={`${c.nombre}: ${formatMXN(c.total)}`}
                  onClick={() => onElegir(c.periodo.clave)}
                  className="group relative flex min-w-0 flex-1 flex-col items-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
                >
                  <span className="flex w-full items-end justify-center" style={{ height: ALTO }}>
                    <span
                      className={clsx(
                        'flex w-full max-w-6 flex-col-reverse gap-0.5 overflow-hidden rounded-t transition-opacity motion-reduce:transition-none',
                        activa ? 'opacity-100' : 'opacity-45 group-hover:opacity-75',
                      )}
                      style={{ height: alto }}
                    >
                      {visibles.map((t) => (
                        <span key={t.clave} style={{ backgroundColor: t.color, flex: `${t.total / suma} 1 0%` }} />
                      ))}
                    </span>
                  </span>
                  <span
                    className={clsx(
                      'mt-1.5 h-4 whitespace-nowrap text-[10.5px] leading-4',
                      activa ? 'font-bold text-text' : 'font-medium text-text-secondary',
                      muchas && !activa && (columnas.length - 1 - i) % cada !== 0 && 'invisible',
                    )}
                  >
                    {c.eje}
                  </span>
                  {/* Con ratón, el detalle sin tener que elegirla. */}
                  <span
                    aria-hidden
                    className={clsx(
                      'pointer-events-none absolute bottom-full z-20 mb-1 hidden w-max max-w-56 rounded-lg border border-border bg-bg-elevated px-3 py-2 text-left text-[11.5px] shadow-lift lg:group-hover:block',
                      i < columnas.length / 2 ? 'left-0' : 'right-0',
                    )}
                  >
                    <span className="block font-bold text-text">
                      {c.nombre} · {formatMXN(c.total)}
                    </span>
                    {[...visibles].sort((a, b) => b.total - a.total).map((t) => (
                      <span key={t.clave} className="mt-0.5 flex items-center gap-1.5 text-text-secondary">
                        <span className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: t.color }} />
                        <span className="min-w-0 flex-1 truncate">{t.nombre}</span>
                        <span className="tabular-nums">{formatMXN(t.total)}</span>
                      </span>
                    ))}
                  </span>
                </button>
              )
            })}
          </div>
          {promedio != null && promedio > 0 && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 border-t-[1.5px] border-dashed border-text-secondary/70"
              style={{ top: ALTO * (1 - promedio / max) }}
            >
              <span className="absolute left-0 -translate-y-full rounded bg-bg-elevated/85 px-1 text-[10px] font-semibold text-text-secondary">promedio {corto(promedio)}</span>
            </span>
          )}
        </div>
      </div>
      <figcaption className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-text-secondary">
        {leyenda.map((t) => (
          <span key={t.clave} className="flex items-center gap-1.5">
            <span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: t.color }} />
            {t.nombre}
          </span>
        ))}
      </figcaption>
    </figure>
  )
}
