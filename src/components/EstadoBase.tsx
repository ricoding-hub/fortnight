import { useState } from 'react'
import { IconCheck, IconCopy, IconRefresh, IconX } from '@tabler/icons-react'
import clsx from 'clsx'
import { textoDeAviso } from '@/lib/dbErrors'
import { leerUltimoError } from '@/lib/ultimoError'
import { Card } from '@/components/ui/Card'
import { useEstadoBase } from '@/hooks/useEstadoBase'
import { useToast } from '@/hooks/useToast'

/**
 * «Estado de la base» (Perfil → Acerca de). Va en su propio chunk: trae el SQL
 * de reparación, y nadie lo necesita para usar la app.
 *
 * Las migraciones se aplican solas al publicar (GitHub Actions →
 * scripts/aplicar-migraciones.sh). Copiar el SQL queda plegado como respaldo:
 * cada archivo por separado, en orden, y la 040 al final — pegados juntos, un
 * archivo viejo que falla (p. ej. la 031 con pagos ya guardados) tiraría todo.
 */
const SQL = import.meta.glob(
  ['../../supabase/migrations/019_*.sql', '../../supabase/migrations/03?_*.sql', '../../supabase/migrations/04?_*.sql'],
  { query: '?raw', import: 'default' },
) as Record<string, () => Promise<string>>

function cargador(numero: string): (() => Promise<string>) | null {
  const ruta = Object.keys(SQL).find((r) => r.split('/').pop()?.startsWith(`${numero}_`))
  return ruta ? SQL[ruta] : null
}

function nombreDe(numero: string): string {
  const ruta = Object.keys(SQL).find((r) => r.split('/').pop()?.startsWith(`${numero}_`))
  return ruta?.split('/').pop() ?? `${numero}.sql`
}

export default function EstadoBase() {
  const estado = useEstadoBase()
  const toast = useToast()
  const [revisando, setRevisando] = useState(false)
  const [manual, setManual] = useState<{ nombre: string; texto: string } | null>(null)
  const ultimo = leerUltimoError()

  async function copiar(numero: string) {
    const cargar = cargador(numero)
    if (!cargar) return
    const texto = await cargar()
    try {
      await navigator.clipboard.writeText(texto)
      setManual(null)
      toast.success(`${nombreDe(numero)} copiado`, 'Pégalo en Supabase → SQL Editor y toca Run.')
    } catch {
      // Sin permiso de portapapeles: se muestra para copiarlo a mano.
      setManual({ nombre: nombreDe(numero), texto })
    }
  }

  async function revisar() {
    setRevisando(true)
    await estado.revisar()
    setRevisando(false)
  }

  // Las columnas de la 015, 019 y 026 las asegura la 041; las demás van con su
  // propio archivo, y al final las reparaciones.
  const pasos = [...estado.faltan.filter((m) => !['015', '019', '026'].includes(m)), '040', '041']

  return (
    <Card className="flex flex-col gap-3 text-[13px] leading-relaxed text-text-secondary">
      {estado.necesitaReparar == null ? (
        <p>Revisando tu base…</p>
      ) : !estado.necesitaReparar ? (
        <p className="flex items-center gap-2 font-semibold text-asset-deep">
          <IconCheck size={16} stroke={2.5} /> Tu base está al día.
        </p>
      ) : (
        <>
          <p className="font-semibold text-text">
            {estado.sinDiagnostico
              ? 'A tu base le falta la reparación 040.'
              : 'A tu base le faltan actualizaciones, o quedaron en desorden.'}
          </p>
          <p>
            Las actualizaciones de la base se aplican solas al publicar una versión nueva. Si esto sigue en ✗ después
            de actualizar la app, avísale a quien mantiene Fortnight.
          </p>
          <details className="rounded-xl bg-bg-secondary px-3 py-2">
            <summary className="min-h-[36px] cursor-pointer py-2 text-[12.5px] font-bold text-text">Hacerlo a mano</summary>
            <p className="pb-2 text-[12px]">
              Sólo si te lo piden: corre cada archivo en Supabase → SQL Editor, uno por uno y en este orden. Nunca de la
              más nueva a la más vieja.
            </p>
            <ol className="flex flex-col gap-2 pb-1">
              {pasos.map((n, i) => (
                <li key={n} className="flex items-center justify-between gap-3 rounded-xl bg-bg-elevated px-3 py-2">
                  <span className="min-w-0">
                    <span className="font-mono text-[12px] font-bold text-text">
                      {i + 1}. {nombreDe(n)}
                    </span>
                    {n === '040' && <span className="block text-[11.5px]">Reinstala las reglas correctas. Se puede correr las veces que sea.</span>}
                    {n === '041' && <span className="block text-[11.5px]">Agrega las columnas viejas que falten. Se puede correr las veces que sea.</span>}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copiar(n)}
                    className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-[12.5px] font-bold text-white"
                  >
                    <IconCopy size={14} /> Copiar
                  </button>
                </li>
              ))}
            </ol>
          </details>
          {manual && (
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-semibold text-text">Copia {manual.nombre} a mano:</span>
              <textarea
                readOnly
                value={manual.texto}
                onFocus={(e) => e.currentTarget.select()}
                className="h-32 rounded-lg border border-border bg-bg-elevated p-2 font-mono text-[11px]"
              />
            </label>
          )}
        </>
      )}

      {estado.puntos.length > 0 && (
        <ul className="flex flex-col gap-1">
          {estado.puntos.map((p) => (
            <li key={p.clave} className="flex items-center gap-2 text-[12.5px]">
              {p.ok ? (
                <IconCheck size={14} stroke={2.5} className="text-asset-deep" />
              ) : (
                <IconX size={14} stroke={2.5} className="text-debt" />
              )}
              <span className={clsx(!p.ok && 'font-semibold text-text')}>{p.etiqueta}</span>
            </li>
          ))}
        </ul>
      )}

      <button
        type="button"
        onClick={() => void revisar()}
        disabled={revisando}
        className="flex min-h-[40px] items-center gap-1.5 self-start text-[12.5px] font-bold text-primary-deep"
      >
        <IconRefresh size={14} className={clsx(revisando && 'animate-spin motion-reduce:animate-none')} />
        {revisando ? 'Revisando…' : 'Revisar de nuevo'}
      </button>

      {ultimo && (
        <div className="rounded-xl bg-bg-secondary px-3 py-2 text-[12px]">
          <p className="font-semibold text-text">Último error al guardar</p>
          <p>
            {ultimo.contexto} · {new Date(ultimo.cuando).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}
          </p>
          <p>{textoDeAviso(ultimo)}</p>
          {ultimo.original && <p className="mt-1 break-words font-mono text-[10.5px] text-text-tertiary">{ultimo.original}</p>}
        </div>
      )}
    </Card>
  )
}
