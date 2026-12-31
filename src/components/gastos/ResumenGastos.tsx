import { Link } from 'react-router-dom'
import { IconChartBar, IconChevronRight } from '@tabler/icons-react'
import { useHoy } from '@/hooks/useHoy'
import { useReporteGastos } from '@/hooks/useReporteGastos'
import { enPeriodo, porCategoria, SIN_CATEGORIA, totalDe, ultimosMeses } from '@/dominio/reporteGastos'
import { formatMXN } from '@/lib/format'
import { leerPrefsGastos } from '@/lib/gastosPrefs'
import { nombrePeriodo } from '@/lib/periodos'

/** Una línea en Inicio: lo que llevas gastado este mes y en qué más. Lleva al reporte. */
export function ResumenGastos() {
  const hoy = useHoy()
  const { cifra, msi, agrupar } = leerPrefsGastos()
  const [mes] = ultimosMeses(hoy, 1)
  const r = useReporteGastos(mes.desde, msi)
  if (r.loading || r.error) return null
  const partidas = enPeriodo(r.partidas, mes)
  const total = totalDe(partidas, cifra)
  if (total <= 0) return null
  const mayor = porCategoria(partidas, cifra, r.categorias, agrupar).find((c) => c.clave !== SIN_CATEGORIA)
  return (
    <Link to="/plan/gastos" className="mx-4 mb-1 flex min-h-[52px] items-center gap-3 rounded-xl bg-bg-elevated px-3 py-2 shadow-card">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-deep">
        <IconChartBar size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold text-text">
          {nombrePeriodo(mes, hoy)}: {formatMXN(total)} en gastos
        </span>
        {mayor && (
          <span className="block truncate text-xs text-text-secondary">
            Lo que más: {mayor.nombre}, {formatMXN(mayor.total)}
          </span>
        )}
      </span>
      <IconChevronRight size={16} className="shrink-0 text-text-secondary" />
    </Link>
  )
}
