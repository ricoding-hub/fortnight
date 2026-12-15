import { useCallback, useEffect, useState } from 'react'
import type { PostgrestError } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { avisarCambioEnTarjetas } from '@/lib/avisoTarjetas'
import { esColumnaFaltante, sinColumnasFaltantes } from '@/lib/esquema'
import { toKey } from '@/lib/calendar'
import { useAuth } from '@/hooks/useAuth'
import type { Account } from '@/types'

export interface NewAccount {
  name: string
  type: Account['type']
  balance?: number
  credit_limit?: number | null
  cut_day?: number | null
  payment_due_day?: number | null
  payment_grace_days?: number | null
  color?: string | null
  logo_domain?: string | null
  cost_type?: Account['cost_type']
  apr?: number | null
  min_payment_pct?: number | null
  prepay_buffer?: number
  /** Seguir el estado de cuenta (migración 039). */
  track_statement?: boolean
}

/**
 * Columnas de `accounts` que llegaron con una migración y sin las que una cuenta
 * se puede guardar igual. Si la base no las tiene, se guardan las demás.
 */
const OPCIONALES = ['min_payment_pct', 'track_statement', 'cost_type', 'apr', 'prepay_buffer', 'logo_domain', 'sort_order']

/** Lo que la persona eligió y no se pudo guardar por falta de migración. */
const ELEGIDO: Record<string, (v: unknown) => string | null> = {
  track_statement: (v) => (v ? 'el estado de cuenta (migración 039)' : null),
  min_payment_pct: (v) => (v != null ? 'el pago mínimo (migración 019)' : null),
  logo_domain: (v) => (v ? 'el logo del banco (migración 015)' : null),
}
function noGuardado(omitidas: string[], fila: Record<string, unknown>): string[] {
  return omitidas.map((c) => ELEGIDO[c]?.(fila[c]) ?? null).filter((x): x is string => !!x)
}

export type AccountPatch = Partial<NewAccount>

const EMPTY: Account[] = []

/**
 * The same order the query uses: `sort_order` ascending with nulls last, then
 * creation date. Kept in one place so optimistic updates can't drift from it.
 */
export function ordenarCuentas(cuentas: Account[]): Account[] {
  const clave = (a: Account) => (a.sort_order == null ? Number.POSITIVE_INFINITY : Number(a.sort_order))
  return [...cuentas].sort((a, b) => {
    const d = clave(a) - clave(b)
    if (d !== 0 && !Number.isNaN(d)) return d
    return (a.created_at ?? '').localeCompare(b.created_at ?? '')
  })
}

export function useAccounts() {
  const { user } = useAuth()
  const [data, setData] = useState<Account[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<PostgrestError | null>(null)
  const [channelKey] = useState(() => crypto.randomUUID())

  const fetchAccounts = useCallback(async () => {
    if (!user) return
    const { data: rows, error: err } = await supabase
      .from('accounts')
      .select('*')
      .order('sort_order', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true })
    if (err) setError(err)
    else {
      setError(null)
      setData((rows ?? []) as Account[])
    }
    setLoading(false)
  }, [user])

  useEffect(() => {
    if (!user) return
    // fetchAccounts only calls setState after an await — not a synchronous effect setState.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchAccounts()

    const channel = supabase
      .channel(`accounts:${channelKey}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'accounts',
          filter: `user_id=eq.${user.id}`,
        },
        () => void fetchAccounts(),
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [user, channelKey, fetchAccounts])

  async function create(account: NewAccount) {
    if (!user) throw new Error('Not authenticated')
    // Number(): `numeric` comes back as a string, and "10" + 1 is "101".
    const maxSort = data.reduce((max, a) => Math.max(max, Number(a.sort_order ?? 0) || 0), 0)
    const tempId = crypto.randomUUID()
    const now = new Date().toISOString()
    const optimistic: Account = {
      id: tempId,
      user_id: user.id,
      sort_order: maxSort + 1,
      credit_limit: null,
      cut_day: null,
      payment_due_day: null,
      payment_grace_days: null,
      color: null,
      logo_domain: null,
      source: 'manual',
      syncfy_credential_id: null,
      external_id: null,
      institution_name: null,
      last_synced_at: null,
      cost_type: 'con_costo',
      apr: null,
      min_payment_pct: null,
      prepay_buffer: 0,
      created_at: now,
      updated_at: now,
      balance: account.balance ?? 0,
      ...account,
    }
    setData((prev) => [...prev, optimistic])
    const fila = { ...account, user_id: user.id, sort_order: maxSort + 1 }
    const { error: err, omitidas } = await sinColumnasFaltantes((f) => supabase.from('accounts').insert(f), fila, OPCIONALES)
    if (err) {
      setData((prev) => prev.filter((a) => a.id !== tempId))
      throw err
    }
    if (account.type === 'credit') avisarCambioEnTarjetas()
    return noGuardado(omitidas, fila as Record<string, unknown>)
  }

  async function update(id: string, patch: AccountPatch) {
    const prev = data.find((a) => a.id === id)
    const now = new Date().toISOString()
    setData((cur) => cur.map((a) => (a.id === id ? { ...a, ...patch, updated_at: now } : a)))
    const { error: err, omitidas } = await sinColumnasFaltantes(
      (f) => supabase.from('accounts').update(f).eq('id', id),
      { ...patch, updated_at: now },
      OPCIONALES,
    )
    if (err) {
      if (prev) setData((cur) => cur.map((a) => (a.id === id ? prev : a)))
      throw err
    }
    if ('track_statement' in patch) avisarCambioEnTarjetas()
    return noGuardado(omitidas, patch as Record<string, unknown>)
  }

  async function deleteAccount(id: string) {
    const prev = data.find((a) => a.id === id)
    setData((cur) => cur.filter((a) => a.id !== id))
    const { error: err } = await supabase.from('accounts').delete().eq('id', id)
    if (err) {
      if (prev) setData((cur) => [...cur, prev].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)))
      throw err
    }
  }

  /**
   * Swap the sort_order of `accountId` with its neighbor in the same `type`
   * group (debit or credit). `direction` = -1 moves up, +1 moves down.
   * Realtime corrects any flicker if both updates land out of order.
   */
  async function move(accountId: string, direction: -1 | 1) {
    const acc = data.find((a) => a.id === accountId)
    if (!acc) return
    // Sort nulls last so they remain at the end while the user reorders.
    const SORT_END = Number.MAX_SAFE_INTEGER
    // `numeric` arrives from PostgREST as a string: coerce before any math.
    const sortKey = (a: Account) => (a.sort_order == null ? SORT_END : Number(a.sort_order))
    const group = data
      .filter((a) => a.type === acc.type)
      .sort((a, b) => sortKey(a) - sortKey(b))
    const idx = group.findIndex((a) => a.id === accountId)
    const swapWith = group[idx + direction]
    if (!swapWith) return

    // Ensure both rows have concrete sort values. Backfill nulls based on
    // their current visual position so the move feels stable.
    const baseStamp = Math.floor(Date.now() / 1000)
    const accSort = acc.sort_order != null ? Number(acc.sort_order) : baseStamp + idx
    let swapSort = swapWith.sort_order != null ? Number(swapWith.sort_order) : baseStamp + idx + direction
    // Two rows with the same value would "swap" into the same order.
    if (swapSort === accSort) swapSort = accSort + direction * 0.5

    // Optimistic local swap so the UI doesn't lag the network roundtrip. The
    // list is re-sorted too: views render in array order, so changing only
    // `sort_order` left the card in place until the realtime refetch landed.
    setData((prev) =>
      ordenarCuentas(
        prev.map((a) => {
          if (a.id === acc.id) return { ...a, sort_order: swapSort }
          if (a.id === swapWith.id) return { ...a, sort_order: accSort }
          return a
        }),
      ),
    )

    const results = await Promise.all([
      supabase
        .from('accounts')
        .update({ sort_order: swapSort })
        .eq('id', acc.id),
      supabase
        .from('accounts')
        .update({ sort_order: accSort })
        .eq('id', swapWith.id),
    ])
    const err = results.find((r) => r.error)?.error ?? null

    if (err) {
      // Revert on failure — realtime would correct it anyway but this is faster.
      setData((prev) =>
        ordenarCuentas(
          prev.map((a) => {
            if (a.id === acc.id) return { ...a, sort_order: acc.sort_order }
            if (a.id === swapWith.id) return { ...a, sort_order: swapWith.sort_order }
            return a
          }),
        ),
      )
      throw err
    }
  }

  /**
   * Quick balance update. Records the delta as an 'adjustment' transaction;
   * the DB trigger then moves the account balance, so history is preserved
   * and we never write the balance column directly.
   *
   * We apply an optimistic update immediately so the UI reflects the new
   * balance without waiting for the DB trigger → realtime → re-fetch cycle.
   */
  /**
   * `fecha`: el día del ajuste (por omisión, hoy). Una tarjeta que sube por
   * compras de antes del corte se fecha en el corte, para que entre en ese
   * estado de cuenta y no en el siguiente.
   */
  async function updateBalance(
    account: Account,
    newBalance: number,
    fecha?: string,
    opciones?: {
      /**
       * «Liquidar» un plan a meses: el ajuste paga ESE plan. Sin la etiqueta,
       * contaba como pago de todo el estado de cuenta y cubría otros planes.
       */
      installmentId?: string
    },
  ) {
    if (!user) throw new Error('Not authenticated')
    // Synced accounts derive their balance from imported transactions plus
    // the periodic reconciliation adjustment. Manual edits would drift
    // immediately and confuse the next sync. The UI hides the editor too,
    // but this is the defense-in-depth check.
    if (account.source === 'syncfy') {
      throw new Error('Cuenta sincronizada: el saldo se actualiza automáticamente.')
    }
    const diff = newBalance - account.balance
    if (diff === 0) return

    // Optimistic: update local state immediately
    const now = new Date().toISOString()
    setData((prev) =>
      prev.map((a) =>
        a.id === account.id ? { ...a, balance: newBalance, updated_at: now } : a,
      ),
    )

    const fila: Record<string, unknown> = {
      user_id: user.id,
      account_id: account.id,
      amount: diff,
      type: 'adjustment',
      date: fecha ?? toKey(new Date()),
    }
    let { error: err } = await supabase
      .from('transactions')
      .insert(opciones?.installmentId ? { ...fila, installment_id: opciones.installmentId } : fila)
    // Sin la migración 031 no existe `installment_id`: el ajuste se guarda igual.
    if (err && opciones?.installmentId && esColumnaFaltante(err)) {
      ;({ error: err } = await supabase.from('transactions').insert(fila))
    }

    if (err) {
      // Revert optimistic update on failure
      setData((prev) =>
        prev.map((a) =>
          a.id === account.id ? { ...a, balance: account.balance, updated_at: account.updated_at } : a,
        ),
      )
      throw err
    }
    if (account.type === 'credit') avisarCambioEnTarjetas()
  }

  return {
    data: user ? data : EMPTY,
    loading: user ? loading : false,
    error,
    create,
    update,
    deleteAccount,
    updateBalance,
    move,
  }
}
