import { useMemo, useState } from 'react'
import { IconLink, IconX } from '@tabler/icons-react'
import { PersonaChips } from '@/components/split/PersonaChips'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Segmented } from '@/components/ui/Segmented'
import { SkeletonRow } from '@/components/ui/Skeleton'
import { useRepartir, type Deshacer, type MovRepartible } from '@/hooks/useRepartir'
import { useToast } from '@/hooks/useToast'
import { nombreComercio, tipoDeComercio } from '@/dominio/comercios'
import { mencionaA, type Coincidencia } from '@/dominio/sugerencias'
import { formatMXN } from '@/lib/format'
import { isMoneyInput, moneyNum } from '@/lib/money'
import { fechaCorta } from '@/lib/movementDates'

type Modo = 'mitad' | 'todo' | 'parte' | 'pague'
const r2 = (n: number) => Math.round(n * 100) / 100

interface DividirMovimientoProps {
  movimiento: MovRepartible
  onClose: () => void
}

/**
 * Pasar un cargo que ya existe a Préstamos.
 *
 * Con la persona sugerida son dos toques: abrir y confirmar. No crea otro
 * movimiento: antes había que capturar la cena otra vez, y el gasto se quedaba
 * completo como tuyo.
 */
export function DividirMovimiento({ movimiento: m, onClose }: DividirMovimientoProps) {
  const toast = useToast()
  const r = useRepartir()
  const total = r2(Math.abs(Number(m.amount)))
  const comercio = nombreComercio(m.description)
  // Una transferencia sin comercio suele ser un préstamo completo, no una cuenta a medias.
  const esTransferencia = !tipoDeComercio(m.description) && /\b(spei|transf\w*|traspaso|env[ií]o|dep[oó]sito a)\b/i.test(m.description ?? '')

  const personas = useMemo(() => {
    const orden = r.personasPara(m)
    // Si el banco escribió su nombre, es esa persona.
    return [...orden].sort((a, b) => Number(mencionaA(m.description, b.name)) - Number(mencionaA(m.description, a.name)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.entries, r.enlaces.data, m])
  const coincidencias = r.coincidencias(m)
  const enlaces = r.enlaces.de(m.id)
  const libre = r2(total - r.enlaces.parte(m).deOtros)

  const [elegida, setElegida] = useState<string | null>(null)
  const [otra, setOtra] = useState(false)
  const [nombre, setNombre] = useState('')
  const [modoElegido, setModo] = useState<Modo | null>(null)
  const [monto, setMonto] = useState('')
  const [concepto, setConcepto] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)

  // La sugerida viene puesta mientras no elijas otra.
  const entry = otra ? null : (personas.find((p) => p.key === elegida) ?? personas[0] ?? null)
  const escribiendo = otra || (!r.loading && personas.length === 0)
  const debo = entry && entry.kind === 'person' && entry.net < -0.005 ? r2(-entry.net) : 0
  const modo: Modo = modoElegido === 'pague' && !debo ? 'mitad' : (modoElegido ?? (esTransferencia ? (debo ? 'pague' : 'todo') : 'mitad'))
  const esGrupo = entry?.kind === 'group'
  const quien = entry?.name ?? (nombre.trim() || 'Esa persona')

  const sugerido = modo === 'pague' ? Math.min(debo, libre) : 0
  const escrito = monto !== '' ? moneyNum(monto) : modo === 'pague' ? sugerido : NaN
  const integrantes = entry?.memberBalances?.length ?? 2
  const deOtros = modo === 'mitad' ? r2(total - total / integrantes) : modo === 'todo' ? total : Number.isFinite(escrito) ? r2(escrito) : 0

  async function terminar(titulo: string, detalle: string, accion: () => Promise<Deshacer>) {
    if (enviando) return
    setEnviando(true)
    setError('')
    try {
      const deshacer = await accion()
      toast.deshacer(titulo, detalle, () => {
        void deshacer().then(
          () => toast.info('Deshecho'),
          (err) => toast.fallo('No se pudo deshacer', err),
        )
      })
      onClose()
    } catch (err) {
      // Lo nuestro (monto que no cabe, nombre vacío) va aquí mismo; lo de la base, con su causa.
      if (err instanceof Error && !('code' in err)) setError(err.message)
      else toast.fallo('No se guardó', err)
      setEnviando(false)
    }
  }

  function confirmar(e: React.FormEvent) {
    e.preventDefault()
    if (escribiendo && !nombre.trim()) return setError('Escribe a quién')
    if ((modo === 'parte' || modo === 'pague') && !(deOtros > 0)) return setError('Escribe un monto válido, por ejemplo 500')
    if (monto !== '' && !isMoneyInput(monto)) return setError('Escribe un monto válido, por ejemplo 500')
    if (deOtros > libre + 0.01) return setError(`De este cargo quedan ${formatMXN(libre)} por repartir`)
    if (modo === 'pague' && entry) {
      void terminar(`Le pagaste a ${entry.name}`, `${formatMXN(deOtros)}. No cuenta como gasto`, async () => (await r.saldar(m, entry, 'le-pague', deOtros)).deshacer)
      return
    }
    const reparto = modo === 'parte' ? ({ modo, monto: deOtros } as const) : ({ modo: modo === 'todo' ? 'todo' : 'mitad' } as const)
    void terminar(
      esGrupo ? `Dividido con ${quien}` : `${quien} te debe ${formatMXN(deOtros)}`,
      `${comercio}. Tu parte: ${formatMXN(r2(libre - deOtros))}`,
      async () => (await r.dividir(m, entry ? { entry } : { nombre }, reparto, concepto ?? undefined)).deshacer,
    )
  }

  const ligar = (c: Coincidencia) =>
    void terminar('Ligado con Préstamos', `${c.con} te debe ${formatMXN(c.deOtros)} de este cargo`, () => r.ligar(m, c))

  return (
    <Modal
      open
      title="Dividir o prestar"
      onClose={onClose}
      footer={
        r.loading || libre <= 0.005 ? undefined : (
          <div className="flex flex-col gap-2">
            {error && <p role="alert" className="text-xs font-semibold text-debt-ink">• {error}</p>}
            {/* Si parece que ya estaba en Préstamos, el botón grande no invita a repetirlo. */}
            <Button type="submit" form="form-dividir" loading={enviando} variant={coincidencias.length && !elegida && !otra && !modoElegido ? 'secondary' : 'primary'}>
              {modo === 'pague' ? `Le pagué ${formatMXN(deOtros)}` : esGrupo ? `Me deben ${formatMXN(deOtros)}` : `Me debe ${formatMXN(deOtros)}`}
            </Button>
          </div>
        )
      }
    >
      <div className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-bg-secondary/60 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-bold text-text">{comercio}</p>
          <p className="text-xs text-text-secondary">{fechaCorta(m.date)}</p>
        </div>
        <p className="shrink-0 text-lg font-extrabold tabular-nums text-text">{formatMXN(total)}</p>
      </div>

      {r.loading ? (
        <SkeletonRow />
      ) : (
        <>
          {enlaces.length > 0 && (
            <section className="mb-4" aria-label="Ya repartido">
              <h3 className="mb-1.5 text-xs font-semibold text-text-secondary">Ya repartido</h3>
              <ul className="divide-y divide-border rounded-xl border border-border">
                {enlaces.map((e) => (
                  <li key={e.id} className="flex items-center gap-2 py-1 pl-3.5 pr-1">
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-text">{e.nombre ?? 'Pago entre personas'}</span>
                    <span className="text-[13px] font-bold tabular-nums text-text">{formatMXN(e.monto)}</span>
                    <button
                      type="button"
                      aria-label={`Quitar la relación con ${e.nombre ?? 'este pago'}`}
                      onClick={() => void r.enlaces.desligar(e.id).catch((err) => toast.fallo('No se quitó', err))}
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-text-secondary hover:bg-bg-secondary"
                    >
                      <IconX size={15} />
                    </button>
                  </li>
                ))}
              </ul>
              {libre <= 0.005 && <p className="mt-2 text-[13px] text-text-secondary">Nada de este cargo es tuyo: no cuenta como gasto.</p>}
            </section>
          )}

          {coincidencias.length > 0 && (
            <section className="mb-4 rounded-xl bg-primary-tint p-3.5" aria-label="Ya está en Préstamos">
              <h3 className="text-[13px] font-bold text-text">¿Es algo que ya tenías en Préstamos?</h3>
              <ul className="mt-1.5 flex flex-col gap-1.5">
                {coincidencias.map((c) => (
                  <li key={`${c.tipo}:${c.id}`} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 text-[13px] leading-snug text-text">
                      <span className="block truncate font-semibold">{c.descripcion}</span>
                      <span className="block text-xs text-text-secondary">
                        {c.con} · te debe {formatMXN(c.deOtros)} · {fechaCorta(c.fecha)}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={enviando}
                      onClick={() => ligar(c)}
                      className="flex min-h-[44px] shrink-0 items-center gap-1 rounded-full bg-bg-elevated px-3.5 text-[13px] font-bold text-primary-deep shadow-sm disabled:opacity-50"
                    >
                      <IconLink size={14} /> Es éste
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {libre > 0.005 && (
            <form id="form-dividir" onSubmit={confirmar} className="flex flex-col gap-4 pb-1" noValidate>
              <div>
                <p className="mb-2 text-sm font-medium text-text">¿Con quién?</p>
                <PersonaChips
                  etiqueta="Con quién"
                  personas={personas}
                  elegida={entry?.key ?? null}
                  onElegir={(k) => {
                    setElegida(k)
                    setOtra(false)
                    setError('')
                  }}
                  onOtra={() => {
                    setOtra(true)
                    setError('')
                  }}
                  otraActiva={escribiendo}
                />
                {escribiendo && (
                  <Input
                    aria-label="Nombre de la persona"
                    placeholder="Nombre"
                    autoComplete="off"
                    className="mt-2 w-full"
                    value={nombre}
                    onChange={(e) => {
                      setNombre(e.target.value)
                      setError('')
                    }}
                  />
                )}
              </div>

              <Segmented<Modo>
                ariaLabel="Cuánto te debe"
                ancho="content"
                value={modo}
                onChange={(v) => {
                  setModo(v)
                  setMonto('')
                  setError('')
                }}
                options={[
                  { value: 'mitad', label: esGrupo ? 'Entre todos' : 'Mitad' },
                  { value: 'todo', label: 'Todo' },
                  { value: 'parte', label: 'Otro monto' },
                  ...(debo ? [{ value: 'pague' as const, label: 'Le pagué' }] : []),
                ]}
              />

              {(modo === 'parte' || modo === 'pague') && (
                <Input
                  label={modo === 'pague' ? `Le debías ${formatMXN(debo)}. ¿Cuánto le pagaste?` : esGrupo ? '¿Cuánto te deben entre todos?' : '¿Cuánto te debe?'}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0.00"
                  value={monto !== '' ? monto : modo === 'pague' ? String(sugerido) : ''}
                  onChange={(e) => {
                    setMonto(e.target.value)
                    setError('')
                  }}
                />
              )}

              {modo !== 'pague' && (
                <Input label="Concepto" autoComplete="off" maxLength={80} value={concepto ?? comercio} onChange={(e) => setConcepto(e.target.value)} />
              )}

              <p className="text-[13px] leading-snug text-text-secondary">
                {modo === 'pague' ? (
                  <>Pagar lo que debías no cuenta como gasto. Tus saldos no cambian.</>
                ) : (
                  <>
                    Tu parte: <span className="font-bold text-text">{formatMXN(Math.max(0, r2(libre - deOtros)))}</span>. Tus saldos no cambian.
                    {entry?.groupId && ' Lo verán en Préstamos quienes estén conectados.'}
                  </>
                )}
              </p>
            </form>
          )}
        </>
      )}
    </Modal>
  )
}
