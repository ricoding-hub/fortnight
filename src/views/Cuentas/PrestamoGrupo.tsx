import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { formatDistanceToNow, parseISO } from 'date-fns'
import { es } from 'date-fns/locale'
import {
  IconArrowLeft,
  IconArrowsExchange,
  IconCheck,
  IconChevronRight,
  IconHistory,
  IconLogout,
  IconPencil,
  IconTrash,
  IconUserPlus,
  IconUsers,
  IconCamera,
  IconLink,
} from '@tabler/icons-react'
import clsx from 'clsx'

import { useAuth } from '@/hooks/useAuth'
import { useLoans, loanRemaining } from '@/hooks/useLoans'
import { useSplitGroups, memberIsMe, type NewSettlement } from '@/hooks/useSplitGroups'
import { saldoDeGasto } from '@/lib/split'
import { contactoDe, nombreDeRelacion } from '@/lib/conexion'
import { construirMovimientos } from '@/lib/groupMovements'
import { useToast } from '@/hooks/useToast'
import { useUiStore } from '@/store/uiStore'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { EmptyState } from '@/components/ui/EmptyState'
import { SkeletonRow } from '@/components/ui/Skeleton'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { ExpenseFormModal } from '@/components/split/ExpenseFormModal'
import { SettleModal } from '@/components/split/SettleModal'
import { AddMemberModal } from '@/components/split/AddMemberModal'
import { SettleAllModal } from '@/components/split/SettleAllModal'
import { ExpenseDetailModal } from '@/components/split/ExpenseDetailModal'
import { BalanceHero } from '@/components/split/BalanceHero'
import { GroupMovements } from '@/components/split/GroupMovements'
import { LoanRow } from '@/components/split/LoanRow'
import { useEnlaces } from '@/hooks/useEnlaces'
import { useLoanActions } from '@/hooks/useLoanActions'
import { ImageCropModal } from '@/components/ui/ImageCropModal'
import { ImageViewerModal } from '@/components/ui/ImageViewerModal'
import { useCategories } from '@/hooks/useCategories'
import { activityLabel } from '@/lib/splitActivity'
import { nameColorClass } from '@/lib/avatarColors'
import { enumerarNombres, formatMXN } from '@/lib/format'
import type { Loan, SplitExpense, SplitMember, SplitSettlement } from '@/types'

export function PrestamoGrupo() {
  const { groupId } = useParams<{ groupId: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  /** Llegar con `state.invitar` (grupo recién creado, «Invitar a X» desde un
   *  contacto) abre la invitación en cuanto el enlace existe. Es estado
   *  derivado: al cerrarla se limpia el `state` de la navegación. */
  const pedirInvitacion = (location.state as { invitar?: boolean } | null)?.invitar === true
  const toast = useToast()
  const { user } = useAuth()
  const enlaces = useEnlaces()
  const loans = useLoans()
  const {
    groups,
    profiles,
    recentContacts,
    loading,
    ready,
    multiUserReady,
    displayName,
    addMember,
    updateGroup,
    addExpense,
    updateExpense,
    deleteExpense,
    addSettlement,
    deleteSettlement,
    deleteGroup,
    leaveGroup,
    settleAllWithContact,
    syncLoansIntoGroup,
    uploadGroupImage,
  } = useSplitGroups({ loans: loans.data, paymentsByLoan: loans.paymentsByLoan })

  const storeExpenseOpen = useUiStore((s) => s.expenseModalOpen)
  const closeExpenseModal = useUiStore((s) => s.closeExpenseModal)

  const [expenseFormOpen, setExpenseFormOpen] = useState(false)
  const [editingExpense, setEditingExpense] = useState<SplitExpense | null>(null)
  const [viewingExpense, setViewingExpense] = useState<SplitExpense | null>(null)
  const [settleEdge, setSettleEdge] = useState<{
    from: SplitMember
    to: SplitMember
    amount: number
    /** Gasto concreto que se salda; ausente en "Liquidar" general. */
    expenseId?: string
    expenseDescription?: string
  } | null>(null)
  const [addMemberOpen, setAddMemberOpen] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)
  const [deletingExpense, setDeletingExpense] = useState<SplitExpense | null>(null)
  const [deletingSettlement, setDeletingSettlement] = useState<SplitSettlement | null>(null)
  const [showPaidLoans, setShowPaidLoans] = useState(false)
  const [settleAllOpen, setSettleAllOpen] = useState(false)
  const [uploadingGroupImage, setUploadingGroupImage] = useState(false)
  const groupImageRef = useRef<HTMLInputElement>(null)
  const [cropSrc, setCropSrc] = useState<string | null>(null)
  const [viewer, setViewer] = useState<{ src: string; alt: string; onChange?: () => void } | null>(null)
  const [deletingGroup, setDeletingGroup] = useState(false)
  const [leavingGroup, setLeavingGroup] = useState(false)
  const [showAllActivity, setShowAllActivity] = useState(false)
  /** «Quién le debe a quién» (sólo grupos de 3+). Cerrado: lo importante va arriba. */
  const [showWho, setShowWho] = useState(false)
  /** El historial de auditoría repetía cada gasto una segunda vez. Plegado. */
  const [showHistorial, setShowHistorial] = useState(false)

  const g = useMemo(() => groups.find((x) => x.group.id === groupId), [groups, groupId])

  useEffect(() => {
    if (storeExpenseOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setExpenseFormOpen(true)
      closeExpenseModal()
    }
  }, [storeExpenseOpen, closeExpenseModal])

  const { data: categories } = useCategories()
  const categoriesById = useMemo(() => {
    const map = new Map<string, (typeof categories)[number]>()
    for (const c of categories) map.set(c.id, c)
    return map
  }, [categories])

  const membersById = useMemo(() => {
    const map = new Map<string, SplitMember>()
    for (const m of g?.members ?? []) map.set(m.id, m)
    return map
  }, [g])

  const totalGastado = useMemo(
    () => (g?.expenses ?? []).reduce((s, e) => s + Number(e.amount), 0),
    [g],
  )
  const me = g?.members.find((m) => memberIsMe(m, user?.id))
  const myNet = me ? (g?.nets.get(me.id) ?? 0) : 0

  // Connected 1:1 groups exclude private loans from the shared math — any
  // still-open loans of mine with the contact must be SYNCED (converted to
  // shared expenses) so both users see the same balance.
  const unsyncedLoans = useMemo(() => {
    if (!g || !g.isConnected || g.activeMembers.length !== 2 || !user) return []
    const contact = g.activeMembers.find((m) => !memberIsMe(m, user.id))
    if (!contact) return []
    const key = contact.name.trim().toLowerCase()
    return loans.data.filter(
      (l) =>
        !l.paid_at &&
        (l.group_id === g.group.id ||
          (l.group_id == null && l.name.trim().toLowerCase() === key)),
    )
  }, [g, user, loans.data])
  const [syncing, setSyncing] = useState(false)

  /* ── Loan actions: detail, abono, saldar, editar, eliminar, recuperar ── */
  const loanActions = useLoanActions({
    loans,
    existingNames: Array.from(new Set(loans.data.map((l) => l.name.trim()))).sort(),
    afterMutation: loans.refetch,
  })

  /**
   * Loans shown here. A connected group keeps loans out of the SHARED math
   * (`legacyLoans` is empty then) but they are still mine to see and manage —
   * hiding the math must not mean hiding the loan.
   */
  const groupLoans = useMemo(() => [...(g?.legacyLoans ?? []), ...(g?.privateLoans ?? [])], [g])
  const visibleLoans = useMemo(() => groupLoans.filter((l) => !l.paid_at), [groupLoans])
  const paidLoans = useMemo(() => groupLoans.filter((l) => l.paid_at), [groupLoans])

  const loanRowProps = (l: Loan) => ({
    loan: l,
    payments: loans.paymentsByLoan[l.id] ?? [],
    onOpenDetail: () => loanActions.openDetail(l),
    onAbono: () => loanActions.openAbono(l),
    onMarkPaid: () => loanActions.openMarkPaid(l),
    onEdit: () => loanActions.openEdit(l),
    onDelete: () => loanActions.openDelete(l),
    onUnmarkPaid: () => loanActions.openDetail(l),
  })

  // File pick → open the square cropper. Upload happens on crop confirm.
  function handleGroupImagePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setViewer(null)
    setCropSrc(URL.createObjectURL(file))
    if (groupImageRef.current) groupImageRef.current.value = ''
  }

  async function handleGroupCropped(blob: Blob) {
    if (!groupId) return
    setUploadingGroupImage(true)
    try {
      await uploadGroupImage(groupId, blob)
      if (cropSrc) URL.revokeObjectURL(cropSrc)
      setCropSrc(null)
      toast.success('Foto del grupo actualizada', 'Todos los miembros la verán')
    } catch (err) {
      toast.fallo('No se subió la foto', err)
    } finally {
      setUploadingGroupImage(false)
    }
  }

  async function handleSyncLoans() {
    if (!groupId) return
    setSyncing(true)
    try {
      const n = await syncLoansIntoGroup(groupId)
      await loans.refetch()
      toast.success(
        'Préstamos sincronizados',
        `${n} préstamo${n === 1 ? '' : 's'} ahora ${n === 1 ? 'es un gasto compartido' : 'son gastos compartidos'} de la conexión`,
      )
    } catch (err) {
      toast.fallo('No se sincronizaron los préstamos', err)
    } finally {
      setSyncing(false)
    }
  }

  // Recent contacts not already in this group (for the add-member modal).
  const addableContacts = useMemo(() => {
    if (!g) return []
    const inGroup = new Set(
      g.members.map((m) => m.member_user_id ?? `local:${m.name.trim().toLowerCase()}`),
    )
    return recentContacts.filter(
      (c) => !inGroup.has(c.memberUserId ?? `local:${c.name.trim().toLowerCase()}`),
    )
  }, [g, recentContacts])

  const inviteLink = g?.group.invite_code
    ? `${window.location.origin}/join/${g.group.invite_code}`
    : undefined

  /** Members for the forms, with names resolved: «Tú» for me, the visible name for everyone else. */
  const formMembers = useMemo(
    () =>
      (g?.activeMembers ?? [])
        .map((m) => ({ ...m, name: memberIsMe(m, user?.id) ? 'Tú' : displayName(m) }))
        // Tú primero: es quien casi siempre paga lo que registra.
        .sort((a, b) => Number(memberIsMe(b, user?.id)) - Number(memberIsMe(a, user?.id))),
    [g, displayName, user?.id],
  )
  const conNombre = useCallback(
    (m: SplitMember): SplitMember => ({ ...m, name: memberIsMe(m, user?.id) ? 'Tú' : displayName(m) }),
    [displayName, user?.id],
  )

  /* ── Movimientos: una sola lista cronológica (gastos + liquidaciones) ── */
  const nombreDeMiembro = useCallback(
    (id: string) => {
      const m = membersById.get(id)
      return m ? displayName(m) : '—'
    },
    [membersById, displayName],
  )
  const creadorDe = useCallback(
    (userId: string) => {
      if (userId === user?.id) return null // lo tuyo no se etiqueta
      const p = profiles.get(userId)
      return p?.display_name ? { nombre: p.display_name, avatarUrl: p.avatar_url ?? null } : null
    },
    [profiles, user?.id],
  )
  // El id propio se resuelve DENTRO del memo, a partir de primitivos: el
  // compilador de React no preserva la memoización si depende de `me`, que más
  // abajo se pasa a otras funciones y puede "mutarse".
  const userId = user?.id
  const movimientos = useMemo(
    () =>
      g
        ? construirMovimientos({
            expenses: g.expenses,
            settlements: g.settlements,
            sharesByExpense: g.sharesByExpense,
            meId: g.members.find((m) => memberIsMe(m, userId))?.id ?? null,
            nombreDeMiembro,
            nombreDeUsuario: (uid) => creadorDe(uid)?.nombre ?? null,
            categoria: (id) => (id ? categoriesById.get(id)?.name ?? null : null),
          })
        : [],
    [g, userId, nombreDeMiembro, creadorDe, categoriesById],
  )

  if (loading || loans.loading) {
    return (
      <div className="flex flex-col gap-2 px-4 py-3 animate-[fade-in_300ms_ease-out]">
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
      </div>
    )
  }

  if (!ready || !g) {
    return (
      <div className="p-4">
        <EmptyState
          icon={IconUsers}
          title="No encontrado"
          description="No existe o fue eliminado."
          action={
            <Button compact onClick={() => void navigate('/prestamos')}>
              <IconArrowLeft size={14} /> Volver a préstamos
            </Button>
          }
        />
      </div>
    )
  }

  const visibleActivity = showAllActivity ? g.activity : g.activity.slice(0, 8)
  // A 2-person relationship is a direct 1:1 connection, not a "group".
  const isDirect = g.activeMembers.length === 2
  // Leaving is a group concept; a 1:1 connection is deleted, never "left"
  // (soft-leaving a 2-person group strands it in a broken half-state).
  const canLeave = multiUserReady && !g.isOwner && !isDirect && Math.abs(myNet) < 0.005
  // The other person in a 1:1 connection (for header avatar + invite wording).
  const contact = contactoDe(g, user?.id)
  const contactProfile = contact?.member_user_id ? profiles.get(contact.member_user_id) : undefined
  // En una conexión, siempre la otra persona: el nombre del grupo lo puso quien
  // la creó desde SU lado («Richy» para Toño), y Richy veía su propio nombre.
  const contactName = nombreDeRelacion(g, user?.id, displayName)
  const noun = isDirect ? 'conexión' : 'grupo'
  /** Quiénes ya entraron con su cuenta. Tú cuentas siempre. */
  const sinConectar = g.activeMembers.filter(
    (m) => !memberIsMe(m, user?.id) && m.member_user_id == null,
  )
  const conectados = g.activeMembers.length - sinConectar.length
  // En 1:1 sólo se invita mientras la otra persona no se haya conectado; en un
  // grupo siempre se puede invitar a alguien más.
  const puedeInvitar = !!inviteLink && (!isDirect || !g.isConnected)
  const invitacionAbierta = addMemberOpen || (pedirInvitacion && puedeInvitar)
  function cerrarInvitacion() {
    setAddMemberOpen(false)
    if (pedirInvitacion) void navigate(location.pathname, { replace: true, state: null })
  }

  /** Liquidaciones enlazadas a cada gasto (migración 033). */
  const liquidacionesPorGasto = new Map<string, NonNullable<typeof g>['settlements']>()
  for (const st of g?.settlements ?? []) {
    if (!st.expense_id) continue
    liquidacionesPorGasto.set(st.expense_id, [...(liquidacionesPorGasto.get(st.expense_id) ?? []), st])
  }

  function saldoDe(e: SplitExpense) {
    if (!me || !g) return null
    return saldoDeGasto(
      e.amount,
      e.paid_by_member_id,
      g.sharesByExpense.get(e.id) ?? [],
      me.id,
      liquidacionesPorGasto.get(e.id) ?? [],
    )
  }

  async function handleSettle(s: NewSettlement) {
    if (!groupId) return
    const edge = settleEdge
    await addSettlement(groupId, {
      ...s,
      expenseId: edge?.expenseId ?? null,
      // Sin nota propia, que diga qué gasto se saldó: en el historial se lee
      // "Saldo: Cena Cactus" en vez de una liquidación suelta sin contexto.
      note: s.note ?? (edge?.expenseDescription ? `Saldo: ${edge.expenseDescription}` : null),
    })
    toast.success('Liquidación registrada', `Los balances de la ${noun} fueron actualizados`)
  }

  async function handleDeleteExpense() {
    if (!deletingExpense) return
    try {
      await deleteExpense(deletingExpense.id)
      toast.success('Gasto eliminado', `El gasto fue eliminado de la ${noun}`)
    } catch (err) {
      toast.fallo('No se eliminó el gasto', err)
    }
    setDeletingExpense(null)
  }

  async function handleDeleteSettlement() {
    if (!deletingSettlement) return
    try {
      await deleteSettlement(deletingSettlement.id)
      toast.success('Liquidación eliminada', `Los balances de la ${noun} fueron restaurados`)
    } catch (err) {
      toast.fallo('No se eliminó la liquidación', err)
    }
    setDeletingSettlement(null)
  }

  async function handleDeleteGroup() {
    if (!groupId) return
    try {
      await deleteGroup(groupId)
      toast.success(
        isDirect ? 'Conexión eliminada' : 'Grupo eliminado',
        'Los préstamos que se habían sincronizado vuelven a tu lista',
      )
      void navigate('/prestamos')
    } catch (err) {
      toast.fallo(`No se eliminó la ${noun}`, err)
    }
  }

  async function handleLeaveGroup() {
    if (!groupId) return
    try {
      await leaveGroup(groupId)
      toast.success('Saliste del grupo', 'Ya no verás su actividad')
      void navigate('/prestamos')
    } catch (err) {
      toast.fallo('No pudiste salir del grupo', err)
    }
    // Note: leaving is only offered for 3+ groups (canLeave excludes isDirect).
  }

  return (
    <div className="flex flex-col gap-3 pb-24 animate-[fade-in_300ms_ease-out]">
      {/* Header */}
      <div className="flex items-center gap-2 px-4 pt-2">
        <button
          type="button"
          onClick={() => void navigate('/prestamos')}
          aria-label="Volver"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-bg-secondary"
        >
          <IconArrowLeft size={18} />
        </button>
        {/* 3+ groups have an editable group photo. */}
        {!isDirect && (
          <>
            <button
              type="button"
              onClick={() =>
                g.group.image_url
                  ? setViewer({
                      src: g.group.image_url,
                      alt: g.group.name,
                      onChange: () => groupImageRef.current?.click(),
                    })
                  : groupImageRef.current?.click()
              }
              aria-label={g.group.image_url ? 'Ver foto del grupo' : 'Agregar foto del grupo'}
              className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-lavender-soft text-lavender-deep transition-transform active:scale-95"
            >
              {g.group.image_url ? (
                <img src={g.group.image_url} alt={g.group.name} className="h-full w-full object-cover" />
              ) : (
                <IconUsers size={20} stroke={2} />
              )}
              <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-white ring-2 ring-bg">
                <IconCamera size={9} stroke={2.5} />
              </span>
              {uploadingGroupImage && (
                <span className="absolute inset-0 flex items-center justify-center bg-black/40">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                </span>
              )}
            </button>
            <input
              ref={groupImageRef}
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={handleGroupImagePick}
            />
          </>
        )}
        {/* A 1:1 connection shows the OTHER person's avatar (never a group photo). */}
        {isDirect && (
          contactProfile?.avatar_url ? (
            <button
              type="button"
              onClick={() => setViewer({ src: contactProfile.avatar_url!, alt: contactName })}
              aria-label={`Ver foto de ${contactName}`}
              className="h-10 w-10 shrink-0 overflow-hidden rounded-xl transition-transform active:scale-95"
            >
              <img src={contactProfile.avatar_url} alt={contactName} className="h-full w-full object-cover" />
            </button>
          ) : (
            <div
              className={clsx(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[15px] font-bold',
                nameColorClass(contactName),
              )}
              aria-hidden
            >
              {(contactName[0] ?? '?').toUpperCase()}
            </div>
          )
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold text-text">{contactName}</p>
          <p className="flex items-center gap-1 text-[11px] text-text-secondary">
            {isDirect ? (
              <>
                <IconLink size={11} className="shrink-0" />
                Conexión directa
              </>
            ) : (
              `${g.activeMembers.length} personas · ${g.expenses.length} gasto${g.expenses.length === 1 ? '' : 's'}`
            )}
          </p>
        </div>
        {/* Renaming applies to real groups; a 1:1 name comes from the person. */}
        {!isDirect && (
          <button
            type="button"
            onClick={() => setRenameOpen(true)}
            aria-label="Renombrar grupo"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-bg-secondary hover:text-text"
          >
            <IconPencil size={16} />
          </button>
        )}
        {canLeave && (
          <button
            type="button"
            onClick={() => setLeavingGroup(true)}
            aria-label={isDirect ? 'Salir de la conexión' : 'Salir del grupo'}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-bg-secondary hover:text-text"
          >
            <IconLogout size={16} />
          </button>
        )}
        {g.isOwner && (
          <button
            type="button"
            onClick={() => setDeletingGroup(true)}
            aria-label={isDirect ? 'Eliminar conexión' : 'Eliminar grupo'}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-debt/10 hover:text-debt"
          >
            <IconTrash size={16} />
          </button>
        )}
      </div>

      {/* Un solo bloque: tu saldo, UNA vez y en grande, con la acción que lo
          resuelve. Antes eran cuatro (stats + saldar todo + balances + para
          saldar) repitiendo la misma cifra. */}
      <div className="flex flex-col gap-2 px-4">
        <BalanceHero
          isDirect={isDirect}
          nombre={isDirect ? contactName : g.group.name}
          miSaldo={myNet}
          totalGastado={totalGastado}
          onSaldarTodo={isDirect && Math.abs(myNet) > 0.005 ? () => setSettleAllOpen(true) : undefined}
          onAbonar={
            isDirect && g.suggestions[0]
              ? () => {
                  const sg = g.suggestions[0]
                  const from = membersById.get(sg.fromMemberId)
                  const to = membersById.get(sg.toMemberId)
                  if (from && to) setSettleEdge({ from, to, amount: sg.amount })
                }
              : undefined
          }
          onInvitar={isDirect && puedeInvitar ? () => setAddMemberOpen(true) : undefined}
        />
        {unsyncedLoans.length > 0 && (
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSyncLoans()}
            className="mt-2 flex w-full flex-col items-center gap-0.5 rounded-xl bg-primary-soft/40 px-3 py-2.5 text-center transition-colors hover:bg-primary-soft/60 disabled:opacity-60"
          >
            <span className="text-[12.5px] font-bold text-primary-deep">
              {syncing
                ? 'Sincronizando…'
                : `Pasar ${unsyncedLoans.length} préstamo${unsyncedLoans.length === 1 ? '' : 's'} a la conexión con ${contactName}`}
            </span>
            <span className="text-[10.5px] leading-snug text-text-secondary">
              Se convierten en gastos compartidos para que ambos vean el mismo saldo.
            </span>
          </button>
        )}
      </div>

      {/* Grupos: quién ya entró con su cuenta y a quién falta invitar. Antes el
          único camino al enlace vivía dentro de la sección plegada de abajo. */}
      {!isDirect && (
        <div className="px-4">
          <div className="flex items-center gap-3 rounded-xl bg-bg-elevated px-4 py-2.5 shadow-card">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-lavender-soft text-lavender-deep">
              <IconUsers size={17} stroke={2} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-bold text-text">
                {conectados} de {g.activeMembers.length} con cuenta
              </p>
              <p className="truncate text-[12px] text-text-secondary">
                {sinConectar.length === 0
                  ? 'Todos ven el grupo en su app'
                  : `Falta${sinConectar.length === 1 ? '' : 'n'} ${enumerarNombres(sinConectar.map((m) => displayName(m)))}`}
              </p>
            </div>
            {inviteLink && (
              <button
                type="button"
                onClick={() => setAddMemberOpen(true)}
                className="flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl px-2.5 text-[12.5px] font-bold text-primary-deep transition-colors hover:bg-primary-soft/50"
              >
                <IconUserPlus size={15} /> Invitar
              </button>
            )}
          </div>
        </div>
      )}

      {/* Grupos de 3+: quién debe a quién. En 1:1 esto era un espejo del bloque de
          arriba (+190.96 / −190.96), así que sólo existe donde aporta algo. */}
      {!isDirect && (
        <div className="px-4">
          <button
            type="button"
            onClick={() => setShowWho((v) => !v)}
            aria-expanded={showWho}
            className="flex min-h-[44px] w-full items-center justify-between rounded-xl bg-bg-elevated px-4 py-2.5 text-left shadow-card transition-transform active:scale-[0.99]"
          >
            <span className="text-[13.5px] font-bold text-text">Quién le debe a quién</span>
            <span className="flex items-center gap-2 text-[12px] text-text-secondary">
              {g.suggestions.length > 0
                ? `${g.suggestions.length} pago${g.suggestions.length === 1 ? '' : 's'} para saldar`
                : 'Todo en paz'}
              <IconChevronRight size={15} className={clsx('transition-transform', showWho && 'rotate-90')} />
            </span>
          </button>
          {showWho && (
            <div className="mt-2 flex animate-[fade-in_180ms_ease-out] flex-col gap-2 motion-reduce:animate-none">
      <div className="flex flex-col gap-2">
        <p className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
          Balances
        </p>
        <Card className="px-4 py-1">
          <ul className="divide-y divide-border">
            {g.activeMembers.map((m) => {
              const net = g.nets.get(m.id) ?? 0
              const isMe = memberIsMe(m, user?.id)
              const linked = m.member_user_id != null
              const profile = linked ? profiles.get(m.member_user_id!) : undefined
              const name = displayName(m)
              return (
                <li key={m.id} className="flex items-center gap-3 py-2.5">
                  {profile?.avatar_url ? (
                    <button
                      type="button"
                      onClick={() => setViewer({ src: profile.avatar_url!, alt: name })}
                      aria-label={`Ver foto de ${name}`}
                      className="h-8 w-8 shrink-0 overflow-hidden rounded-xl transition-transform active:scale-95"
                    >
                      <img
                        src={profile.avatar_url}
                        alt={name}
                        className="h-full w-full object-cover"
                      />
                    </button>
                  ) : (
                    <div
                      className={clsx(
                        'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[13px] font-bold',
                        nameColorClass(name),
                      )}
                    >
                      {(name[0] ?? '?').toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-text">
                      {name}
                      {isMe && <span className="ml-1 text-[10px] font-bold text-text-secondary">(tú)</span>}
                    </p>
                  </div>
                  <span
                    className={clsx(
                      'font-mono text-[13px] font-bold tabular-nums',
                      net > 0 ? 'text-asset-deep' : net < 0 ? 'text-debt-ink' : 'text-text-secondary',
                    )}
                  >
                    {net > 0 ? `+${formatMXN(net)}` : net < 0 ? formatMXN(net) : '—'}
                  </span>
                </li>
              )
            })}
          </ul>
        </Card>
      </div>

      {g.suggestions.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
            {isDirect ? 'Para saldar' : 'Para saldar el grupo'}
          </p>
          <Card className="px-4 py-1">
            <ul className="divide-y divide-border">
              {g.suggestions.map((s, i) => {
                const from = membersById.get(s.fromMemberId)
                const to = membersById.get(s.toMemberId)
                if (!from || !to) return null
                return (
                  <li key={i} className="flex items-center gap-2.5 py-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-lavender-soft text-lavender-deep">
                      <IconArrowsExchange size={16} stroke={2} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold text-text">
                        {displayName(from)} <IconChevronRight size={11} className="inline text-text-secondary" /> {displayName(to)}
                      </p>
                      <p className="font-mono text-[12px] font-bold text-primary-deep">
                        {formatMXN(s.amount)}
                      </p>
                    </div>
                    <Button
                      compact
                      variant="secondary"
                      onClick={() => setSettleEdge({ from, to, amount: s.amount })}
                    >
                      <IconCheck size={13} /> Liquidar
                    </Button>
                  </li>
                )
              })}
            </ul>
          </Card>
        </div>
      )}

            </div>
          )}
        </div>
      )}

      {/* Movimientos: lista cronológica por día, con buscador y filtros. */}
      <div className="px-4">
        <GroupMovements
          movimientos={movimientos}
          isDirect={isDirect}
          categoriasPorId={categoriesById}
          nombreDeMiembro={nombreDeMiembro}
          creador={creadorDe}
          miMiembroId={me?.id}
          onAbrirGasto={setViewingExpense}
          onEliminarLiquidacion={setDeletingSettlement}
          onAgregarGasto={() => setExpenseFormOpen(true)}
          extra={
            visibleLoans.length > 0 || paidLoans.length > 0 ? (
              <ul className="divide-y divide-border">
              {visibleLoans.length > 0 && g.isConnected && (
                <li className="pt-2">
                  <p className="text-[10.5px] font-bold uppercase tracking-wider text-text-secondary">
                    Tus préstamos privados
                  </p>
                  <p className="mt-0.5 text-[10.5px] leading-snug text-text-secondary">
                    Solo tú los ves. No cuentan en el saldo de ustedes hasta que los pases a la conexión.
                  </p>
                </li>
              )}
              {visibleLoans.map((l) => (
                <li key={l.id} className="py-1">
                  <LoanRow compact {...loanRowProps(l)} />
                </li>
              ))}
              {paidLoans.length > 0 && (
                <li className="pt-2">
                  <button
                    type="button"
                    onClick={() => setShowPaidLoans((v) => !v)}
                    className="text-[11px] font-bold text-primary transition-colors hover:text-primary-deep"
                  >
                    {showPaidLoans
                      ? 'Ocultar préstamos saldados'
                      : `Ver préstamos saldados (${paidLoans.length})`}
                  </button>
                  {showPaidLoans && (
                    <ul className="mt-1.5 flex flex-col gap-1.5 animate-[fade-in_200ms_ease-out]">
                      {paidLoans.map((l) => (
                        <li key={l.id}>
                          <LoanRow compact {...loanRowProps(l)} />
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )}
              </ul>
            ) : null
          }
        />
      </div>

      {/* Activity history (multi-user audit feed) */}
      {multiUserReady && g.activity.length > 0 && (
        <div className="flex flex-col gap-2 px-4">
          <button
            type="button"
            onClick={() => setShowHistorial((v) => !v)}
            aria-expanded={showHistorial}
            className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-1 text-left"
          >
            <span className="text-[12px] font-extrabold uppercase tracking-wider text-text-secondary">
              Historial
            </span>
            <span className="flex items-center gap-1.5 text-[12px] text-text-secondary">
              {showHistorial ? 'Ocultar' : `Ver (${g.activity.length})`}
              <IconChevronRight size={14} className={clsx('transition-transform', showHistorial && 'rotate-90')} />
            </span>
          </button>
          {showHistorial && (
          <Card className="px-4 py-1">
            <ul className="divide-y divide-border">
              {visibleActivity.map((a) => {
                const expenseId = (a.meta as { expense_id?: string }).expense_id
                const myShare =
                  me && expenseId
                    ? Number(
                        g.sharesByExpense
                          .get(expenseId)
                          ?.find((sh) => sh.member_id === me.id)?.amount ?? 0,
                      )
                    : null
                const line = activityLabel(a, me?.id ?? null, myShare, isDirect, (id) => {
                  const m = membersById.get(id)
                  return m ? conNombre(m).name : null
                })
                return (
                  <li key={a.id} className="flex items-start gap-2.5 py-2.5">
                    <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-bg-secondary text-text-secondary">
                      <IconHistory size={13} stroke={2} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className={clsx(
                          'text-[12.5px] font-medium leading-snug text-text',
                          line.struck && 'line-through opacity-60',
                        )}
                      >
                        {line.text}
                      </p>
                      <p className="mt-0.5 text-[10.5px] text-text-secondary">
                        {line.impact && (
                          <span className={clsx('mr-1.5 font-bold', line.struck ? 'text-text-secondary line-through' : 'text-debt-ink')}>
                            {line.impact}
                          </span>
                        )}
                        {formatDistanceToNow(parseISO(a.created_at), { locale: es, addSuffix: true })}
                      </p>
                    </div>
                  </li>
                )
              })}
            </ul>
            {g.activity.length > 8 && !showAllActivity && (
              <button
                type="button"
                onClick={() => setShowAllActivity(true)}
                className="w-full py-2.5 text-center text-[12px] font-bold text-primary transition-colors hover:text-primary-deep"
              >
                Ver todo el historial ({g.activity.length})
              </button>
            )}
          </Card>
          )}
        </div>
      )}

      {/* ── Modals ── */}
      <ExpenseFormModal
        open={expenseFormOpen}
        onClose={() => { setExpenseFormOpen(false); setEditingExpense(null) }}
        members={formMembers}
        editing={
          editingExpense
            ? { expense: editingExpense, shares: g.sharesByExpense.get(editingExpense.id) ?? [] }
            : null
        }
        onSubmit={async (exp) => {
          if (!groupId) return
          if (editingExpense) {
            await updateExpense(editingExpense.id, groupId, exp)
            toast.success('Gasto actualizado', `${exp.description} · ${formatMXN(exp.amount)}`)
          } else {
            await addExpense(groupId, exp)
            toast.success('Gasto registrado', `${exp.description} · ${formatMXN(exp.amount)}`)
          }
        }}
      />

      <ExpenseDetailModal
        open={viewingExpense != null}
        onClose={() => setViewingExpense(null)}
        expense={viewingExpense}
        onVerCargo={(() => {
          const cargo = viewingExpense && enlaces.data.find((e) => e.tipo === 'gasto' && e.ref === viewingExpense.id)
          return cargo ? () => navigate(`/cuentas/movimientos?ver=${cargo.transaction_id}`) : null
        })()}
        shares={viewingExpense ? g.sharesByExpense.get(viewingExpense.id) ?? [] : []}
        members={g.members.map((m) => ({ ...m, name: displayName(m) }))}
        category={viewingExpense?.category_id ? categoriesById.get(viewingExpense.category_id) ?? null : null}
        creador={viewingExpense ? (viewingExpense.user_id === user?.id ? 'tú' : creadorDe(viewingExpense.user_id)?.nombre ?? null) : null}
        {...(() => {
          // Saldar sólo este gasto: la liquidación sale rellenada con quién le
          // paga a quién y cuánto falta, y queda enlazada al gasto para que la
          // fila pase a "Saldado".
          if (!viewingExpense) return {}
          const saldo = saldoDe(viewingExpense)
          if (!saldo) return {}
          const saldado = saldo.saldado > 0 && saldo.pendiente === 0
          if (!saldo.pago || saldo.pendiente === 0) return { saldado }
          const from = membersById.get(saldo.pago.fromMemberId)
          const to = membersById.get(saldo.pago.toMemberId)
          if (!from || !to) return { saldado }
          const pagoYo = me && saldo.pago.fromMemberId === me.id
          const exp = viewingExpense
          return {
            saldado,
            saldar: {
              etiqueta: pagoYo ? 'Saldar mi parte' : `${displayName(from)} me pagó`,
              monto: saldo.pendiente,
              onClick: () => {
                setViewingExpense(null)
                setSettleEdge({
                  from,
                  to,
                  amount: saldo.pendiente,
                  expenseId: exp.id,
                  expenseDescription: exp.description,
                })
              },
            },
          }
        })()}
        onEdit={() => {
          setEditingExpense(viewingExpense)
          setViewingExpense(null)
          setExpenseFormOpen(true)
        }}
        onDelete={() => {
          setDeletingExpense(viewingExpense)
          setViewingExpense(null)
        }}
      />

      {settleEdge && (
        <SettleModal
          open
          from={conNombre(settleEdge.from)}
          to={conNombre(settleEdge.to)}
          suggestedAmount={settleEdge.amount}
          onClose={() => setSettleEdge(null)}
          onSubmit={handleSettle}
        />
      )}

      <AddMemberModal
        open={invitacionAbierta}
        onClose={cerrarInvitacion}
        groupName={g.group.name}
        inviteLink={inviteLink}
        recentContacts={addableContacts}
        connectName={isDirect ? contactName : undefined}
        onAdd={async (name, memberUserId) => {
          if (!groupId) return
          await addMember(groupId, name, memberUserId)
          toast.success(
            'Persona agregada',
            memberUserId ? `${name} ya puede ver el grupo` : `${name} quedó como miembro local`,
          )
        }}
      />

      <RenameGroupModal
        open={renameOpen}
        currentName={g.group.name}
        onClose={() => setRenameOpen(false)}
        onRename={async (newName) => {
          if (!groupId) return
          await updateGroup(groupId, { name: newName })
          toast.success('Grupo renombrado', newName)
        }}
      />

      {loanActions.modals}

      {settleAllOpen && (
        <SettleAllModal
          open
          contactName={contactName}
          net={myNet}
          breakdown={[
            ...g.legacyLoans
              .filter((l) => !l.paid_at)
              .map((l) => ({
                label: `Préstamo · ${l.direction === 'owed_to_me' ? 'te debe' : 'debes'}`,
                amount: loanRemaining(l, loans.paymentsByLoan[l.id] ?? []),
              }))
              .filter((line) => line.amount > 0),
            ...(Math.abs(g.mySplitNet) > 0.005
              ? [{ label: 'Gastos compartidos (neto)', amount: Math.abs(g.mySplitNet) }]
              : []),
          ]}
          onClose={() => setSettleAllOpen(false)}
          onConfirm={async (opts) => {
            if (!groupId) return
            await settleAllWithContact(groupId, opts)
            await loans.refetch()
            toast.success('Todo saldado', `Cuentas en cero · ${formatMXN(Math.abs(myNet))}`)
          }}
        />
      )}

      <ConfirmModal
        open={!!deletingExpense}
        title="Eliminar gasto"
        message={`¿Eliminar "${deletingExpense?.description ?? ''}"? Si lo registraste en una cuenta, el movimiento en la cuenta no se revierte automáticamente.`}
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => void handleDeleteExpense()}
        onClose={() => setDeletingExpense(null)}
      />

      <ConfirmModal
        open={!!deletingSettlement}
        title="Eliminar liquidación"
        message={`Se restaurarán los balances de la ${noun}. Abonos a préstamos y movimientos de cuenta creados junto con esta liquidación NO se revierten automáticamente.`}
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => void handleDeleteSettlement()}
        onClose={() => setDeletingSettlement(null)}
      />

      <ConfirmModal
        open={deletingGroup}
        title={isDirect ? 'Eliminar conexión' : 'Eliminar grupo'}
        message={
          isDirect
            ? 'Se eliminarán los gastos compartidos de esta conexión. Los préstamos que se habían sincronizado vuelven a tu lista de préstamos. Esta acción no se puede deshacer.'
            : 'Se eliminarán los gastos y liquidaciones del grupo para todos los miembros. Los préstamos que se habían sincronizado vuelven a tu lista de préstamos. Esta acción no se puede deshacer.'
        }
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => void handleDeleteGroup()}
        onClose={() => setDeletingGroup(false)}
      />

      <ConfirmModal
        open={leavingGroup}
        title="Salir del grupo"
        message="Dejarás de ver la actividad del grupo. Tu historial de gastos se conserva para los demás miembros."
        confirmLabel="Salir"
        onConfirm={() => void handleLeaveGroup()}
        onClose={() => setLeavingGroup(false)}
      />

      <ImageCropModal
        open={cropSrc != null}
        imageSrc={cropSrc}
        title="Recortar foto del grupo"
        onCancel={() => {
          if (cropSrc) URL.revokeObjectURL(cropSrc)
          setCropSrc(null)
        }}
        onCropped={handleGroupCropped}
      />

      <ImageViewerModal
        open={viewer != null}
        src={viewer?.src ?? null}
        alt={viewer?.alt}
        onChange={viewer?.onChange}
        onClose={() => setViewer(null)}
      />
    </div>
  )
}

/* ── RenameGroupModal — small inline modal, not a screen ── */

function RenameGroupModal({
  open,
  currentName,
  onClose,
  onRename,
}: {
  open: boolean
  currentName: string
  onClose: () => void
  onRename: (name: string) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')

  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setName(currentName)
      setFormError('')
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) {
      setFormError('Escribe un nombre')
      return
    }
    setSubmitting(true)
    try {
      await onRename(name.trim())
      onClose()
    } catch {
      setFormError('No se pudo renombrar el grupo')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Renombrar grupo">
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <Input
          label="Nombre"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
        {formError && <p className="text-xs text-debt">• {formError}</p>}
        <Button type="submit" loading={submitting} className="mt-1">
          Guardar
        </Button>
      </form>
    </Modal>
  )
}
