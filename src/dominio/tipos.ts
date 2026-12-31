/**
 * Tipos de filas que usan la PWA y el servidor (src/dominio: sin alias `@/`,
 * imports relativos con `.js`, sin DOM). src/types los reexporta.
 */

export interface Installment {
  id: string
  user_id: string
  account_id: string | null
  name: string
  total_amount: number
  monthly_amount: number
  months_total: number
  months_paid: number
  start_date: string
  status: 'active' | 'paid'
  /** True (default) = MSI 0%, no interest charged. False = plan with interest. */
  is_zero_interest: boolean
  created_at: string
  updated_at: string
  /**
   * Excepciones por mensualidad (migración 036): `{"4": {"s":"paid","at":"2026-10-12"}}`.
   * Ausente antes de la migración. Ver src/lib/msi.ts.
   */
  month_status?: Record<string, unknown> | null
  /** Meses que se recorre la primera mensualidad (promos «empieza a pagar en…»). */
  billing_offset?: number | null
  /** En qué fue la compra (migración 050). null: se usa la de su cargo. */
  category_id?: string | null
}
