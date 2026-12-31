import { useMemo } from 'react'
import { useAuth } from '@/hooks/useAuth'
import { useEnlaces } from '@/hooks/useEnlaces'
import { loanRemaining, useLoans } from '@/hooks/useLoans'
import { usePeopleBalances, type BalanceEntry } from '@/hooks/usePeopleBalances'
import { memberIsMe, useSplitGroups } from '@/hooks/useSplitGroups'
import { claveComercio, nombreComercio } from '@/dominio/comercios'
import { ordenarPersonas, yaCapturados, type Coincidencia, type YaCapturado } from '@/dominio/sugerencias'
import { avisarCambioEnEnlaces, ligarMovimiento } from '@/lib/enlaces'
import { supabase } from '@/lib/supabase'
import { grupoDirectoPorContacto, grupoParaPrestamo } from '@/lib/loanContacts'
import type { Transaction } from '@/types'

export type MovRepartible = Pick<Transaction, 'id' | 'amount' | 'date' | 'description' | 'category_id'>
/** Cómo se reparte con una persona. En `parte`, lo que ella te debe. */
export type Reparto = { modo: 'mitad' } | { modo: 'todo' } | { modo: 'parte'; monto: number }
export type Deshacer = () => Promise<void>

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Pasar un movimiento que ya existe a Préstamos: dividirlo, prestarlo, o cobrar y
 * pagar lo que se debía. Nunca crea otro movimiento ni mueve un saldo, y cada
 * acción devuelve cómo deshacerla.
 *
 * Carga préstamos y grupos, así que sólo se monta con la hoja abierta.
 */
export function useRepartir() {
  const { user } = useAuth()
  const loans = useLoans()
  const split = useSplitGroups({ loans: loans.data, paymentsByLoan: loans.paymentsByLoan })
  const enlaces = useEnlaces()
  const { entries } = usePeopleBalances({
    active: loans.active,
    paid: loans.paid,
    paymentsByLoan: loans.paymentsByLoan,
    splitGroups: split.groups,
    profiles: split.profiles,
    displayName: split.displayName,
    userId: user?.id,
  })

  /** Con quién y qué dividiste, para sugerir a la persona y saber qué ya está capturado. */
  const { historial, capturados } = useMemo(() => {
    const ligados = new Set(enlaces.data.map((e) => e.ref))
    const historial: { persona: string; descripcion: string; fecha: string }[] = []
    const capturados: YaCapturado[] = []
    for (const e of entries) {
      for (const m of e.movements) {
        if (m.kind !== 'expense' || !m.expense) continue
        historial.push({ persona: e.key, descripcion: m.description, fecha: m.date })
        // Sólo lo que pagaste tú (te deben algo) puede ser un movimiento tuyo.
        if (m.myEffect <= 0 || ligados.has(m.id)) continue
        capturados.push({ tipo: 'gasto', id: m.id, descripcion: m.description, con: e.name, total: Number(m.expense.amount), deOtros: r2(m.myEffect), fecha: m.expense.expense_date })
      }
      for (const l of [...e.loans, ...e.paidLoans]) {
        const fecha = (l.loan_date ?? l.created_at).slice(0, 10)
        historial.push({ persona: e.key, descripcion: l.notes ?? '', fecha })
        if (l.direction !== 'owed_to_me' || ligados.has(l.id)) continue
        capturados.push({ tipo: 'prestamo', id: l.id, descripcion: l.notes || l.name, con: l.name, total: Number(l.amount), deOtros: Number(l.amount), fecha })
      }
    }
    return { historial, capturados }
  }, [entries, enlaces.data])

  function personasPara(m: MovRepartible): BalanceEntry[] {
    const orden = ordenarPersonas(claveComercio(m.description), entries.map((e) => e.key), historial)
    const porClave = new Map(entries.map((e) => [e.key, e]))
    return orden.map((k) => porClave.get(k)!)
  }

  const coincidencias = (m: MovRepartible): Coincidencia[] => yaCapturados(m, capturados)

  function miembros(groupId: string) {
    const g = split.groups.find((x) => x.group.id === groupId)
    const yo = g?.activeMembers.find((x) => memberIsMe(x, user?.id))
    if (!g || !yo) throw new Error('No se encontró la conexión. Vuelve a intentarlo.')
    return { g, yo, otros: g.activeMembers.filter((x) => x.id !== yo.id) }
  }

  /**
   * Te deben una parte de este cargo. Con una conexión o un grupo es un gasto
   * dividido; con alguien sin conexión, un préstamo.
   *
   * «Parte» guarda sólo lo que te deben: en una conexión conectada la otra persona
   * ve el gasto, y no tiene por qué ver cuánto fue todo.
   */
  async function dividir(m: MovRepartible, con: { entry: BalanceEntry } | { nombre: string }, reparto: Reparto, concepto?: string): Promise<{ deOtros: number; deshacer: Deshacer }> {
    const total = r2(Math.abs(Number(m.amount)))
    const libre = r2(total - enlaces.parte(m).deOtros)
    const descripcion = concepto?.trim() || nombreComercio(m.description)
    const entry = 'entry' in con ? con.entry : null

    if (entry?.groupId) {
      const { yo, otros } = miembros(entry.groupId)
      const entre = otros.length + 1
      const esperado = reparto.modo === 'parte' ? reparto.monto : reparto.modo === 'todo' ? total : r2(total - total / entre)
      if (esperado > libre + 0.01) throw new Error(`De este cargo sólo quedan $${libre.toFixed(2)} por repartir.`)
      const id = await split.addExpense(entry.groupId, {
        description: descripcion,
        amount: reparto.modo === 'parte' ? r2(reparto.monto) : total,
        paidByMemberId: yo.id,
        method: 'equal',
        inputs: (reparto.modo === 'mitad' ? [yo, ...otros] : otros).map((x) => ({ memberId: x.id })),
        categoryId: m.category_id,
        date: m.date.slice(0, 10),
        movimientoId: m.id,
      })
      return {
        deOtros: esperado,
        deshacer: async () => {
          await split.deleteExpense(id)
          avisarCambioEnEnlaces()
        },
      }
    }

    const nombre = (entry?.contactName ?? entry?.name ?? ('nombre' in con ? con.nombre : '')).trim()
    if (!nombre) throw new Error('Escribe a quién')
    const monto = reparto.modo === 'todo' ? total : reparto.modo === 'mitad' ? r2(total / 2) : r2(reparto.monto)
    if (monto > libre + 0.01) throw new Error(`De este cargo sólo quedan $${libre.toFixed(2)} por repartir.`)
    const id = await loans.create(
      {
        name: nombre,
        amount: monto,
        direction: 'owed_to_me',
        notes: descripcion,
        loan_date: m.date.slice(0, 10),
        group_id: grupoParaPrestamo(nombre, grupoDirectoPorContacto(split.groups, user?.id, split.displayName)),
      },
      m.id,
    )
    return {
      deOtros: monto,
      deshacer: async () => {
        if (id) await loans.deleteLoan(id)
        avisarCambioEnEnlaces()
      },
    }
  }

  /**
   * Este movimiento fue saldar una deuda: te pagaron (entró) o pagaste (salió).
   * Abona a los préstamos más viejos primero y lo que sobra al saldo compartido.
   */
  async function saldar(m: MovRepartible, entry: BalanceEntry, sentido: 'me-pago' | 'le-pague', monto: number): Promise<{ aplicado: number; deshacer: Deshacer }> {
    const pedido = r2(Math.min(monto, Math.abs(Number(m.amount))))
    if (!(pedido > 0)) throw new Error('Escribe un monto mayor a 0')
    if (entry.groupId) {
      const { yo, otros } = miembros(entry.groupId)
      const contacto = otros[0]
      const hecho = await split.addSettlement(entry.groupId, {
        fromMemberId: sentido === 'me-pago' ? contacto.id : yo.id,
        toMemberId: sentido === 'me-pago' ? yo.id : contacto.id,
        amount: pedido,
        note: nombreComercio(m.description),
        movimientoId: m.id,
      })
      await loans.refetch()
      return {
        aplicado: pedido,
        deshacer: async () => {
          for (const id of hecho.saldados) await loans.unmarkPaid(id)
          for (const id of hecho.abonos) await loans.deletePayment(id)
          if (hecho.liquidacionId) await split.deleteSettlement(hecho.liquidacionId)
          avisarCambioEnEnlaces()
        },
      }
    }

    const abiertos = entry.loans
      .filter((l) => l.direction === (sentido === 'me-pago' ? 'owed_to_me' : 'i_owe'))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
    let resta = pedido
    const abonos: string[] = []
    const saldados: string[] = []
    for (const l of abiertos) {
      if (resta <= 0.005) break
      const falta = r2(loanRemaining(l, loans.paymentsByLoan[l.id] ?? []))
      const aplica = r2(Math.min(resta, falta))
      if (aplica <= 0) continue
      const id = await loans.addPayment(l.id, aplica, { note: nombreComercio(m.description), movimientoId: m.id })
      if (id) abonos.push(id)
      if (falta - aplica <= 0.005) {
        await loans.markPaid(l.id)
        saldados.push(l.id)
      }
      resta = r2(resta - aplica)
    }
    if (!abonos.length) throw new Error(sentido === 'me-pago' ? `${entry.name} no te debe nada.` : `No le debes nada a ${entry.name}.`)
    return {
      aplicado: r2(pedido - resta),
      deshacer: async () => {
        for (const id of saldados) await loans.unmarkPaid(id)
        for (const id of abonos) await loans.deletePayment(id)
        avisarCambioEnEnlaces()
      },
    }
  }

  /** Lo que ya habías capturado ES este movimiento: se ligan, sin repetir nada. */
  async function ligar(m: MovRepartible, c: Coincidencia): Promise<Deshacer> {
    if (!user) throw new Error('Not authenticated')
    await ligarMovimiento(user.id, m.id, c.tipo === 'gasto' ? { expense_id: c.id } : { loan_id: c.id })
    return async () => {
      const { error } = await supabase
        .from('movimiento_enlaces')
        .delete()
        .eq('transaction_id', m.id)
        .eq(c.tipo === 'gasto' ? 'expense_id' : 'loan_id', c.id)
      if (error) throw error
      avisarCambioEnEnlaces()
    }
  }

  return {
    loading: loans.loading || split.loading || enlaces.loading,
    entries,
    enlaces,
    personasPara,
    coincidencias,
    dividir,
    saldar,
    ligar,
  }
}
