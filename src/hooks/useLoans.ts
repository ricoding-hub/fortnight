import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PostgrestError } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { ligarMovimiento, ligarSiSePuede } from '@/lib/enlaces'
import { montoEnCuenta } from '@/lib/movimiento'
import { tipoDeCuenta } from '@/lib/tipoDeCuenta'
import { toKey } from '@/lib/localDate'
import { useAuth } from '@/hooks/useAuth'
import { loanRemaining } from '@/lib/loanFormat'

export { loanRemaining }
import type { Loan, LoanDirection, LoanPayment } from '@/types'

export interface NewLoan {
  name: string
  amount: number
  direction?: LoanDirection
  notes?: string | null
  /** Split group to stamp the loan into (direct 2-person group). */
  group_id?: string | null
  /** Día en que ocurrió el préstamo (`YYYY-MM-DD`). Sin él, el de hoy. */
  loan_date?: string | null
}

export type LoanPatch = Partial<Pick<NewLoan, 'name' | 'amount' | 'notes' | 'direction' | 'loan_date'>>

export interface MarkPaidOpts {
  accountId?: string | null
  /** Amount to record; defaults to remaining balance if omitted. */
  amount?: number
}

const EMPTY: Loan[] = []
const EMPTY_PAYMENTS: LoanPayment[] = []

export function useLoans() {
  const { user } = useAuth()
  const [data, setData] = useState<Loan[]>([])
  const [payments, setPayments] = useState<LoanPayment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<PostgrestError | null>(null)
  const [channelKey] = useState(() => crypto.randomUUID())

  const [paymentsTableReady, setPaymentsTableReady] = useState(false)

  const fetchAll = useCallback(async () => {
    if (!user) return
    const [loansRes, paymentsRes] = await Promise.all([
      supabase.from('loans').select('*').order('created_at', { ascending: false }),
      supabase.from('loan_payments').select('*').order('created_at', { ascending: true }),
    ])
    if (loansRes.error) { setError(loansRes.error); return }
    setError(null)
    setData((loansRes.data ?? []) as Loan[])
    // Treat a loan_payments error as empty — migration 018 may not be applied yet.
    if (!paymentsRes.error) {
      setPayments((paymentsRes.data ?? []) as LoanPayment[])
      setPaymentsTableReady(true)
    }
    setLoading(false)
  }, [user])

  useEffect(() => {
    if (!user) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchAll()

    const ch = supabase.channel(`loans:${channelKey}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'loans', filter: `user_id=eq.${user.id}` },
        () => void fetchAll(),
      )

    // Only subscribe to loan_payments realtime once we know the table exists,
    // so a missing table cannot disrupt the shared WebSocket connection.
    if (paymentsTableReady) {
      ch.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'loan_payments', filter: `user_id=eq.${user.id}` },
        () => void fetchAll(),
      )
    }

    ch.subscribe()

    return () => { void supabase.removeChannel(ch) }
  }, [user, channelKey, fetchAll, paymentsTableReady])

  const active = useMemo(() => data.filter((l) => !l.paid_at), [data])
  const paid = useMemo(() => data.filter((l) => l.paid_at), [data])

  const paymentsByLoan = useMemo(() => {
    const map: Record<string, LoanPayment[]> = {}
    for (const p of payments) {
      map[p.loan_id] = [...(map[p.loan_id] ?? []), p]
    }
    return map
  }, [payments])

  // KPI memos — remaining balances, not just raw amounts
  const porCobrar = useMemo(
    () =>
      active
        .filter((l) => l.direction === 'owed_to_me')
        .reduce((s, l) => s + loanRemaining(l, paymentsByLoan[l.id] ?? []), 0),
    [active, paymentsByLoan],
  )
  const porPagar = useMemo(
    () =>
      active
        .filter((l) => l.direction === 'i_owe')
        .reduce((s, l) => s + loanRemaining(l, paymentsByLoan[l.id] ?? []), 0),
    [active, paymentsByLoan],
  )
  const saldados = useMemo(() => paid.reduce((s, l) => s + Number(l.amount), 0), [paid])

  // ── CRUD ──────────────────────────────────────────────────────────────────

  /** Con `movimientoId`, la transferencia que ya registraste ES el préstamo: se liga. */
  async function create(loan: NewLoan, movimientoId?: string): Promise<string | null> {
    if (!user) throw new Error('Not authenticated')
    const tempId = crypto.randomUUID()
    const now = new Date().toISOString()
    const optimistic: Loan = {
      id: tempId,
      user_id: user.id,
      notes: loan.notes ?? null,
      direction: loan.direction ?? 'owed_to_me',
      paid_at: null,
      created_at: now,
      loan_date: loan.loan_date ?? null,
      amount: loan.amount,
      name: loan.name,
      group_id: loan.group_id ?? null,
    }
    setData((prev) => [optimistic, ...prev])
    // Omit group_id entirely when absent so the insert still works against a
    // database where migration 021 hasn't been applied yet.
    // `loan_date` sigue la misma regla: sólo viaja cuando el usuario eligió una
    // fecha. Un préstamo de hoy se registra igual en una base sin la migración 034.
    const { group_id, loan_date, ...rest } = loan
    const { data: creado, error: err } = await supabase
      .from('loans')
      .insert({
        ...rest,
        direction: loan.direction ?? 'owed_to_me',
        user_id: user.id,
        ...(group_id ? { group_id } : {}),
        ...(loan_date ? { loan_date } : {}),
      })
      .select('id')
      .single()
    if (err && loan_date && /loan_date/.test(err.message ?? '')) {
      setData((prev) => prev.filter((l) => l.id !== tempId))
      // Perder en silencio la fecha que el usuario escribió sería peor que fallar:
      // el préstamo quedaría fechado el día equivocado sin avisar.
      throw new Error('Para guardar la fecha del préstamo falta correr la migración 034 en Supabase.')
    }
    if (err) {
      setData((prev) => prev.filter((l) => l.id !== tempId))
      throw err
    }
    const id = (creado as { id: string } | null)?.id ?? null
    if (movimientoId && id) {
      try {
        await ligarMovimiento(user.id, movimientoId, { loan_id: id })
      } catch (e) {
        await supabase.from('loans').delete().eq('id', id)
        setData((prev) => prev.filter((l) => l.id !== tempId && l.id !== id))
        throw e
      }
    }
    return id
  }

  async function update(id: string, patch: LoanPatch) {
    const prev = data.find((l) => l.id === id)
    setData((cur) => cur.map((l) => (l.id === id ? { ...l, ...patch } : l)))
    const { error: err } = await supabase.from('loans').update(patch).eq('id', id)
    if (err) {
      if (prev) setData((cur) => cur.map((l) => (l.id === id ? prev : l)))
      throw err
    }
  }

  async function markPaid(id: string, opts?: MarkPaidOpts) {
    if (!user) throw new Error('Not authenticated')
    const loan = data.find((l) => l.id === id)
    if (!loan) return
    const paidAt = new Date().toISOString()
    // Día local, no UTC: de noche en CDMX el día UTC ya es mañana.
    const today = toKey(new Date())
    // El tipo de la cuenta antes de escribir: si falla, no queda nada a medias.
    const cuenta = opts?.accountId ? await tipoDeCuenta(opts.accountId) : null

    // Settle the loan first; only then move money in the account. Doing it the
    // other way round left an orphan transaction whenever the update failed.
    setData((cur) => cur.map((l) => (l.id === id ? { ...l, paid_at: paidAt } : l)))
    const { error: err } = await supabase
      .from('loans')
      .update({ paid_at: paidAt })
      .eq('id', id)
    if (err) {
      setData((cur) => cur.map((l) => (l.id === id ? { ...l, paid_at: null } : l)))
      throw err
    }

    if (opts?.accountId) {
      const resolvedAmount = opts.amount ?? loanRemaining(loan, paymentsByLoan[id] ?? [])
      if (resolvedAmount > 0) {
        // Te pagan: el dinero entra. Pagas tú: sale. En una tarjeta, pagar con
        // ella SUBE su deuda; con el signo de débito la bajaba.
        const txAmount = montoEnCuenta(cuenta, loan.direction === 'owed_to_me' ? 'entra' : 'sale', resolvedAmount)
        const { error: txErr } = await supabase.from('transactions').insert({
          user_id: user.id,
          account_id: opts.accountId,
          amount: txAmount,
          type: 'transaction',
          description: `Saldo préstamo: ${loan.name}`,
          date: today,
        })
        if (txErr) {
          // Reopen the loan so it never reads as settled without the money.
          await supabase.from('loans').update({ paid_at: null }).eq('id', id)
          setData((cur) => cur.map((l) => (l.id === id ? { ...l, paid_at: null } : l)))
          throw txErr
        }
      }
    }
  }

  async function unmarkPaid(id: string) {
    const prev = data.find((l) => l.id === id)
    setData((cur) => cur.map((l) => (l.id === id ? { ...l, paid_at: null } : l)))
    const { error: err } = await supabase
      .from('loans')
      .update({ paid_at: null })
      .eq('id', id)
    if (err) {
      if (prev) setData((cur) => cur.map((l) => (l.id === id ? prev : l)))
      throw err
    }
  }

  async function deleteLoan(id: string) {
    const prev = data.find((l) => l.id === id)
    setData((cur) => cur.filter((l) => l.id !== id))
    const { error: err } = await supabase.from('loans').delete().eq('id', id)
    if (err) {
      if (prev) setData((cur) => [prev, ...cur])
      throw err
    }
  }

  // ── Payments ──────────────────────────────────────────────────────────────

  async function addPayment(
    loanId: string,
    amount: number,
    opts?: { accountId?: string | null; note?: string | null; movimientoId?: string },
  ): Promise<string | null> {
    if (!user) throw new Error('Not authenticated')
    const loan = data.find((l) => l.id === loanId)
    if (!loan) return null
    const cuenta = opts?.accountId ? await tipoDeCuenta(opts.accountId) : null
    const tempId = crypto.randomUUID()
    const now = new Date().toISOString()
    const optimistic: LoanPayment = {
      id: tempId,
      loan_id: loanId,
      user_id: user.id,
      amount,
      note: opts?.note ?? null,
      created_at: now,
    }
    setPayments((prev) => [...prev, optimistic])

    // Order matters: the payment is the source of truth, so it goes first. The
    // account transaction used to be written before it and without checking its
    // error — if the payment then failed, the account had moved money with no
    // abono behind it.
    const { data: inserted, error: err } = await supabase
      .from('loan_payments')
      .insert({
        loan_id: loanId,
        user_id: user.id,
        amount,
        note: opts?.note ?? null,
      })
      .select('id')
      .single()
    if (err || !inserted) {
      setPayments((prev) => prev.filter((p) => p.id !== tempId))
      throw err ?? new Error('No se pudo registrar el abono')
    }

    if (opts?.movimientoId) {
      try {
        await ligarMovimiento(user.id, opts.movimientoId, { loan_payment_id: inserted.id })
      } catch (e) {
        await supabase.from('loan_payments').delete().eq('id', inserted.id)
        setPayments((prev) => prev.filter((p) => p.id !== tempId))
        throw e
      }
      return inserted.id
    }

    if (opts?.accountId) {
      const txAmount = montoEnCuenta(cuenta, loan.direction === 'owed_to_me' ? 'entra' : 'sale', amount)
      const { data: tx, error: txErr } = await supabase
        .from('transactions')
        .insert({
          user_id: user.id,
          account_id: opts.accountId,
          amount: txAmount,
          type: 'transaction',
          description: `Abono: ${loan.name}`,
          // Día local: a las 6 pm en CDMX, el día UTC ya es mañana.
          date: toKey(new Date()),
        })
        .select('id')
        .single()
      if (txErr) {
        // Undo the payment so the loan balance and the account never disagree.
        await supabase.from('loan_payments').delete().eq('id', inserted.id)
        setPayments((prev) => prev.filter((p) => p.id !== tempId))
        throw txErr
      }
      await ligarSiSePuede(user.id, (tx as { id: string }).id, { loan_payment_id: inserted.id })
    }
    return inserted.id
  }

  async function deletePayment(paymentId: string) {
    const prev = payments.find((p) => p.id === paymentId)
    setPayments((cur) => cur.filter((p) => p.id !== paymentId))
    const { error: err } = await supabase
      .from('loan_payments')
      .delete()
      .eq('id', paymentId)
    if (err) {
      if (prev) setPayments((cur) => [...cur, prev])
      throw err
    }
  }

  return {
    data: user ? data : EMPTY,
    active: user ? active : EMPTY,
    paid: user ? paid : EMPTY,
    payments: user ? payments : EMPTY_PAYMENTS,
    paymentsByLoan: user ? paymentsByLoan : {},
    porCobrar,
    porPagar,
    saldados,
    loading: user ? loading : false,
    error,
    create,
    update,
    markPaid,
    unmarkPaid,
    deleteLoan,
    addPayment,
    deletePayment,
    refetch: fetchAll,
  }
}
