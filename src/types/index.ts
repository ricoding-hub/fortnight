// Fortnight — domain types.
// Mirrors the Supabase schema (CLAUDE.md / supabase/migrations/001_initial.sql).

export type AccountType = 'debit' | 'credit'
/**
 * `transfer`: una parte de un pago de tarjeta (migración 038). Las dos partes —
 * la tarjeta y la cuenta de la que salió el dinero — comparten `transfer_id`.
 * No son ingreso ni gasto: mueven dinero entre tus propias cuentas.
 */
export type TransactionType = 'transaction' | 'adjustment' | 'sync' | 'installment' | 'transfer'
export type CategoryKind = 'fixed' | 'variable' | 'income'
/** De dónde viene: la app, la sincronización con el banco o un asistente de IA por MCP (migración 045). */
export type DataSource = 'manual' | 'syncfy' | 'mcp'
export type SyncfyStatus =
  | 'active'
  | 'token_expired'
  | 'login_required'
  | 'payment_required'
  | 'disabled'
  | 'error'

export interface Account {
  id: string
  user_id: string
  name: string
  type: AccountType
  /** Always a positive number. For credit accounts, this is the debt amount (includes MSI principal). */
  balance: number
  /** Credit accounts only. */
  credit_limit: number | null
  /** Day of month 1–31. Credit accounts only. */
  cut_day: number | null
  /** Day of month 1–31. Credit accounts only. */
  payment_due_day: number | null
  /**
   * Days after cut date when payment is due (e.g. 60 for Plata Card).
   * When set, takes precedence over payment_due_day. Credit accounts only.
   */
  payment_grace_days: number | null
  color: string | null
  /** Optional bank domain (e.g. "santander.com.mx") for favicon-based logo display. */
  logo_domain: string | null
  /** Numeric sort key; lower = first. Null = sorts after explicit values. */
  sort_order: number | null
  created_at: string
  updated_at: string
  /** 'manual' (default) or 'syncfy' for accounts imported via the bank-aggregation widget. */
  source: DataSource
  syncfy_credential_id: string | null
  /** Syncfy's id_account when source='syncfy'; used for dedupe. */
  external_id: string | null
  institution_name: string | null
  last_synced_at: string | null
  /** Credit accounts: 'con_costo' (APR > 0, revolving) or 'sin_costo' (MSI-only, no interest). */
  cost_type: 'con_costo' | 'sin_costo'
  /** Annual percentage rate, e.g. 42.5 for 42.5%. Null = unknown. */
  apr: number | null
  /** Minimum monthly payment as % of revolving balance. Null = use 1.5% default. */
  min_payment_pct: number | null
  /** Pre-payment buffer: credited against upcoming MSI monthly amounts. */
  prepay_buffer: number
  /**
   * Tarjetas: la app calcula su estado de cuenta (migración 039). Apagado o sin
   * la columna = modo ligero, sólo saldos y fechas.
   */
  track_statement?: boolean
}

export interface Transaction {
  id: string
  user_id: string
  account_id: string
  /**
   * Signed amount.
   * Debit:  positive = deposit,  negative = expense.
   * Credit: positive = purchase (debt up), negative = payment (debt down).
   */
  amount: number
  category_id: string | null
  description: string | null
  date: string
  type: TransactionType
  created_at: string
  source: DataSource
  /** Syncfy's id_transaction when source='syncfy'; null for manual entries. */
  external_id: string | null
  /**
   * Set on the single `type='installment'` row that charges a plan to its card.
   * It is what makes `accounts.balance` actually contain the MSI principal
   * that `getRevolvingBalance` has always assumed was in there.
   */
  installment_id: string | null
  /** Une las dos partes de un pago de tarjeta (migración 038). */
  transfer_id?: string | null
}

/**
 * La cifra del estado de cuenta del banco para un corte (migración 038). Si
 * existe, manda sobre el cálculo de la app.
 */
export interface CardStatement {
  id: string
  user_id: string
  account_id: string
  cut_date: string
  no_interest_amount: number | null
  min_amount: number | null
  created_at: string
  updated_at: string
}

export interface SyncfyCredential {
  id: string
  user_id: string
  syncfy_id_credential: string
  syncfy_id_user: string
  institution_name: string
  institution_code: string | null
  status: SyncfyStatus
  last_status_message: string | null
  last_synced_at: string | null
  last_sync_accounts: number | null
  last_sync_transactions: number | null
  created_at: string
}

export interface Category {
  id: string
  user_id: string
  name: string
  kind: CategoryKind
  /** Tabler icon name. */
  icon: string | null
  color: string | null
  created_at: string
}

export type LoanDirection = 'owed_to_me' | 'i_owe'

export interface Loan {
  id: string
  user_id: string
  /** Contact / person name. Multiple loans can share the same name for grouping. */
  name: string
  amount: number
  notes: string | null
  direction: LoanDirection
  created_at: string
  /** Día EN QUE OCURRIÓ el préstamo (034). Ausente en bases sin migrar: se usa `created_at`. */
  loan_date?: string | null
  /** Null while active; timestamp once marked paid. */
  paid_at: string | null
  /** Split group this loan belongs to; null for pre-migration legacy rows. */
  group_id: string | null
}

export interface LoanPayment {
  id: string
  loan_id: string
  user_id: string
  amount: number
  note: string | null
  created_at: string
}

/* ------------------------------------------------------------------ */
/* Mini-split — shared expense groups                                  */
/* ------------------------------------------------------------------ */

export type SplitMethod = 'equal' | 'percentage' | 'exact' | 'shares'

export interface SplitGroup {
  id: string
  user_id: string
  name: string
  emoji: string | null
  /** Group photo URL for identification (migration 026); any member can set it. */
  image_url: string | null
  /** Shareable join code (/join/{code}); any member can share it. */
  invite_code: string
  created_at: string
  archived_at: string | null
}

export interface SplitMember {
  id: string
  group_id: string
  /** Group owner (creator of the member row), NOT the member's identity. */
  user_id: string
  name: string
  /** True for the app user's own member row (one per group). */
  is_me: boolean
  /** Real linked Fortnight user; null for local name-only members. */
  member_user_id: string | null
  /** Soft leave — member stays for share history but is out of new activity. */
  left_at: string | null
  created_at: string
}

/** Public identity, readable by yourself and your group co-members. */
export interface Profile {
  id: string
  display_name: string | null
  avatar_url: string | null
  email: string
  created_at: string
}

export type SplitActivityVerb =
  | 'group_created'
  | 'group_renamed'
  | 'member_added'
  | 'member_linked'
  | 'member_left'
  | 'expense_added'
  | 'expense_edited'
  | 'expense_deleted'
  | 'settlement_added'
  | 'invite_sent'
  | 'loan_added'
  | 'loan_edited'
  | 'loan_payment'
  | 'loan_settled'
  | 'loan_reopened'
  | 'loan_deleted'

/** Audit history row, written exclusively by DB triggers. */
export interface SplitActivity {
  id: string
  group_id: string
  actor_user_id: string | null
  /** Display name snapshot at write time. */
  actor_name: string
  verb: SplitActivityVerb
  subject: string | null
  amount: number | null
  /** e.g. { shares: [{member_id, amount}] } on expense_deleted. */
  meta: Record<string, unknown>
  created_at: string
}

/** Email invitation. The token column is never readable from the client. */
export interface SplitInvite {
  id: string
  group_id: string
  inviter_user_id: string
  invited_member_id: string | null
  email: string
  status: 'pending' | 'accepted' | 'declined' | 'revoked'
  created_at: string
  responded_at: string | null
}

export interface SplitExpense {
  id: string
  group_id: string
  user_id: string
  description: string
  amount: number
  paid_by_member_id: string
  split_method: SplitMethod
  /** Account the expense was paid from (only meaningful when payer is me). */
  account_id: string | null
  /** Category (reuses the per-user `categories` taxonomy). Nullable (migration 030). */
  category_id: string | null
  expense_date: string
  created_at: string
}

export interface SplitExpenseShare {
  id: string
  expense_id: string
  member_id: string
  user_id: string
  amount: number
  /** Raw pct / parts input; null for equal & exact splits. */
  weight: number | null
  /** Denormalized from the expense (022) for membership RLS. */
  group_id: string
  created_at: string
}

export interface SplitSettlement {
  id: string
  group_id: string
  user_id: string
  from_member_id: string
  to_member_id: string
  amount: number
  note: string | null
  account_id: string | null
  /** Gasto que salda, si se saldó uno concreto (033). null = liquidación general. */
  expense_id?: string | null
  created_at: string
}

export type PayFreq = 'semanal' | 'catorcenal' | 'quincenal' | 'mensual'

/* ------------------------------------------------------------------ */
/* Plan module — budget plan + buckets + items + goals                 */
/* ------------------------------------------------------------------ */

export type PlanPreset = '50-30-20' | '70-20-10' | 'agresivo' | 'personal'

export interface PersonalSnapshot {
  buckets: Array<{
    slug: string
    pct: number
    items: Array<{ slug: string; pct: number }>
  }>
}

export interface BudgetPlan {
  id: string
  user_id: string
  preset: PlanPreset | string
  updated_at: string
  created_at: string
  /** User-editable label for their personalised preset. */
  personal_name: string | null
  /** Snapshot of the user's custom bucket/item percentages. Null until first edit. */
  personal_snapshot: PersonalSnapshot | null
}

export interface BudgetBucket {
  id: string
  plan_id: string
  /** Stable identifier — 'needs' | 'wants' | 'save'. */
  slug: string
  name: string
  pct: number
  color: string
  soft_color: string
  sort_order: number
}

export interface BudgetItem {
  id: string
  bucket_id: string
  slug: string
  name: string
  pct: number
  category_id: string | null
  /** Stable icon key — see src/lib/icons.ts for the mapping. */
  icon: string | null
  sort_order: number
}

/** A bucket joined with its items — what the UI normally consumes. */
export interface BucketWithItems extends BudgetBucket {
  items: BudgetItem[]
}

export interface Goal {
  id: string
  user_id: string
  name: string
  /** Stable icon key — see src/lib/icons.ts. */
  icon: string | null
  color: string | null
  target: number
  saved: number
  monthly: number
  /** ISO date string. */
  deadline: string | null
  is_debt: boolean
  /** User marks one goal as the "principal" goal — shown first everywhere. */
  is_primary: boolean
  /** ISO date string — when the goal/contributions started. */
  started_at: string
  created_at: string
  /** Accounts whose balances back this goal. Derived from `goal_accounts`. */
  linked_account_ids: string[]
}

export interface UserConfig {
  user_id: string
  /** Net biweekly pay — legacy field, kept for the Proyección projection logic. */
  catorcena: number
  /** Food vouchers per biweekly period. */
  vales: number
  /** Estimated fixed monthly expenses. */
  fixed_monthly: number
  /** Estimated variable monthly expenses. */
  variable_monthly: number
  next_pay_date: string | null
  updated_at: string
  /** Pay cycle (added in migration 004_profile.sql). */
  pay_freq: PayFreq
  /** Net pay per cycle. */
  pay_amount: number
  /** Last known payday — anchor for `computePaydays`. */
  pay_reference: string | null
  /** Notification toggles. */
  notif_payday: boolean
  notif_due_card: boolean
  /** Préstamos y gastos compartidos (migración 042). */
  notif_prestamos?: boolean
  /** Avisos por tipo (migración 043). Sin ella, `notif_due_card` decide. */
  notif_tarjeta_pago?: boolean
  notif_tarjeta_corte?: boolean
  notif_gastos_fijos?: boolean
  notif_suscripciones?: boolean
  notif_mission: boolean
  notif_goal: boolean
  /** Global email notification opt-out (added in migration 007). */
  notif_email: boolean
  /** UI preference — render the floating Richeto companion. */
  pet_floating: boolean
  /** Cloud-synced manual order of the loans list (migration 026). */
  loan_order: LoanOrder | null
  /** Qué sección de cuentas va primero (migración 035). `null` = débito. */
  accounts_first?: AccountType | null
}

/** Pinned order of the loans list; keys not present fall back to recency. */
export interface LoanOrder {
  /** Contact keys (normalized names) for the ACTIVOS section. */
  activos?: string[]
  /** Group ids for the GRUPOS section. */
  grupos?: string[]
}

export interface UserGamification {
  user_id: string
  xp: number
  level: number
  streak_days: number
  last_activity_date: string | null
  updated_at: string
}

export type SubscriptionFrequency = 'mensual' | 'trimestral' | 'anual'

/**
 * Un cargo recurrente: una suscripción o un gasto fijo.
 *
 * Son la misma cosa con distinto nombre — monto, periodicidad y día de cobro —
 * así que comparten tabla y comparten todo lo que se deriva de ellos: eventos
 * de calendario, egresos del mes y disponible. `kind` sólo cambia cómo se
 * agrupan y se etiquetan.
 */
export type RecurringKind = 'suscripcion' | 'fijo'

export interface Subscription {
  id: string
  user_id: string
  account_id: string | null
  kind: RecurringKind
  name: string
  amount: number
  frequency: SubscriptionFrequency
  charge_day: number
  category_id: string | null
  brand_id: string | null
  color: string | null
  notes: string | null
  active: boolean
  created_at: string
  updated_at: string
}

export type NewSubscription = Omit<Subscription, 'id' | 'user_id' | 'created_at' | 'updated_at'>
export type SubscriptionPatch = Partial<NewSubscription>

export type NotificationType = 'payment_due' | 'payday' | 'goal' | 'mission' | 'split' | 'bill_due' | 'subscription_due' | 'card_cut'

export interface ScoreSnapshot {
  user_id: string
  /** ISO date 'YYYY-MM-DD'. */
  day: string
  score: number
  utilization: number | null
  liquidity: number | null
  savings_rate: number | null
  streak_days: number | null
  budget_adherence: number | null
  recorded_at: string
}

export interface MissionCompletion {
  id: string
  user_id: string
  mission_id: string
  /** ISO week — 'YYYY-Www'. */
  cycle_week: string
  reward_xp: number
  claimed_at: string
}

export interface Notification {
  id: string
  user_id: string
  type: NotificationType
  title: string
  body: string
  read: boolean
  account_id: string | null
  dedup_key: string
  email_sent: boolean
  /** In-app destination (e.g. /prestamos/{id} or /invite/{token}). */
  link: string | null
  created_at: string
}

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
}
