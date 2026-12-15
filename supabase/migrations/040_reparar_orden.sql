-- v1.19.1: repara la base después de correr las migraciones en desorden.
--
-- Las migraciones que se pueden repetir redefinen funciones y reglas. Si se
-- corren de la más nueva a la más vieja, gana la versión vieja. Reproducido en
-- local (scripts/probar-migraciones.sh), eso deja:
--   · la regla de tipos de movimiento sin 'transfer' (la 031 o la 006 después
--     de la 038): pagar una tarjeta falla;
--   · el trigger de saldo de la 002 (después de la 036): editar un movimiento
--     ya no ajusta el saldo;
--   · las funciones de conexiones de la 022 (después de la 037) y su política de
--     grupos (después de la 029): crear un grupo falla.
--
-- Esto reinstala la ÚLTIMA versión de todo lo que se definió más de una vez,
-- copiada tal cual de su migración. Se puede correr las veces que haga falta y
-- en cualquier momento: si la base ya estaba bien, no cambia nada.
--
-- Al final crea `fortnight_estado_esquema()`, que la app usa en Perfil → Acerca
-- de → «Estado de la base» para saber si a la base le falta algo.
--
-- Corre SÓLO este archivo. Las migraciones van siempre de menor a mayor.

-- 1. Tipos de movimiento (038): pagos de tarjeta y cargos de MSI.
alter table public.transactions drop constraint if exists transactions_type_check;
alter table public.transactions add constraint transactions_type_check
  check (type in ('transaction','adjustment','sync','installment','transfer'));

alter table public.transactions drop constraint if exists transactions_transfer_chk;
alter table public.transactions add constraint transactions_transfer_chk
  check ((type = 'transfer') = (transfer_id is not null));

-- 2. Saldo al insertar, borrar y EDITAR un movimiento, y la cuenta debe ser tuya (036).
create or replace function public.update_account_balance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if TG_OP in ('UPDATE', 'DELETE') then
    update public.accounts
       set balance = balance - OLD.amount,
           updated_at = now()
     where id = OLD.account_id;
  end if;
  if TG_OP in ('UPDATE', 'INSERT') then
    update public.accounts
       set balance = balance + NEW.amount,
           updated_at = now()
     where id = NEW.account_id;
  end if;
  return coalesce(NEW, OLD);
end;
$$;

drop trigger if exists trg_update_balance on public.transactions;
create trigger trg_update_balance
  after insert or delete or update of amount, account_id on public.transactions
  for each row execute function public.update_account_balance();

create or replace function public.transactions_own_account()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.accounts
     where id = NEW.account_id and user_id = NEW.user_id
  ) then
    raise exception 'account_not_owned' using errcode = '42501';
  end if;
  return NEW;
end;
$$;

drop trigger if exists trg_transactions_own_account on public.transactions;
create trigger trg_transactions_own_account
  before insert or update of account_id, user_id on public.transactions
  for each row execute function public.transactions_own_account();

-- 3. Datos iniciales de un usuario nuevo, con su perfil (022).
create or replace function public.seed_user_data()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.categories (user_id, name, kind) values
    (NEW.id, 'Renta', 'fixed'),
    (NEW.id, 'Servicios', 'fixed'),
    (NEW.id, 'Suscripciones', 'fixed'),
    (NEW.id, 'Comida', 'variable'),
    (NEW.id, 'Social', 'variable'),
    (NEW.id, 'Transporte', 'variable'),
    (NEW.id, 'Salud', 'variable'),
    (NEW.id, 'Otros', 'variable'),
    (NEW.id, 'Salario', 'income'),
    (NEW.id, 'Vales', 'income'),
    (NEW.id, 'Extra', 'income');

  insert into public.user_config (user_id) values (NEW.id);

  insert into public.profiles (id, display_name, avatar_url, email)
  values (
    NEW.id,
    coalesce(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    NEW.raw_user_meta_data->>'avatar_url',
    NEW.email
  )
  on conflict (id) do nothing;

  return NEW;
end;
$$;

-- 4. Quién es miembro de un grupo (028).
create or replace function public.is_group_member(gid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.split_groups g
    where g.id = gid and g.user_id = auth.uid()
  ) or exists (
    select 1 from public.split_members m
    where m.group_id = gid and m.member_user_id = auth.uid()
  );
$$;

revoke all on function public.is_group_member(uuid) from public, anon;
grant execute on function public.is_group_member(uuid) to authenticated;

-- 5. Ver el grupo que acabas de crear (029): sin esto, crear un grupo falla.
drop policy if exists "member select groups" on public.split_groups;
create policy "member select groups"
  on public.split_groups for select
  using (user_id = auth.uid() or public.is_group_member(id));


-- 6. Conexiones 1:1: nombres y avisos (037).
-- Nombre visible de un miembro: el de su perfil si tiene cuenta; si no, su
-- etiqueta local.
create or replace function public.split_member_display_name(p_member_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(nullif(trim(p.display_name), ''), m.name)
    from public.split_members m
    left join public.profiles p on p.id = m.member_user_id
   where m.id = p_member_id;
$$;

-- Sólo la usan los triggers (que corren como dueño). Sin esto, cualquiera con
-- sesión podría pedir el nombre de un miembro ajeno por RPC.
revoke execute on function public.split_member_display_name(uuid) from public, anon, authenticated;

create or replace function public.notify_split_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_group_name text;
  v_activos    int;
  v_conexion   boolean;
  v_titulo     text;
  v_body       text;
begin
  if NEW.verb not in ('expense_added','expense_edited','expense_deleted',
                      'settlement_added','member_added','member_linked','member_left') then
    return NEW;
  end if;

  select name into v_group_name from public.split_groups where id = NEW.group_id;
  select count(*) into v_activos
    from public.split_members
   where group_id = NEW.group_id and left_at is null;
  v_conexion := v_activos = 2;

  -- En una conexión, quien recibe la notificación es la otra persona: el
  -- título es quien hizo el cambio. El nombre del grupo lo eligió el creador
  -- desde su lado y para el otro es su propio nombre.
  v_titulo := case
    when v_conexion then coalesce(nullif(trim(NEW.actor_name), ''), 'Tu conexión')
    else coalesce(v_group_name, 'Grupo')
  end;

  v_body := case NEW.verb
    when 'expense_added'    then NEW.actor_name || ' añadió "' || coalesce(NEW.subject,'') || '"'
    when 'expense_edited'   then NEW.actor_name || ' editó "' || coalesce(NEW.subject,'') || '"'
    when 'expense_deleted'  then NEW.actor_name || ' eliminó "' || coalesce(NEW.subject,'') || '"'
    when 'settlement_added' then NEW.actor_name || ' registró un pago: ' || coalesce(NEW.subject,'')
    when 'member_added'     then NEW.actor_name || ' agregó a ' || coalesce(NEW.subject,'alguien')
    when 'member_linked'    then
      case when v_conexion then NEW.actor_name || ' se conectó contigo'
           else NEW.actor_name || ' se unió al grupo' end
    when 'member_left'      then
      case when v_conexion then coalesce(NEW.subject,'Alguien') || ' salió de la conexión'
           else coalesce(NEW.subject,'Alguien') || ' salió del grupo' end
  end;
  if NEW.amount is not null then
    v_body := v_body || ' · $' || to_char(NEW.amount, 'FM999,999,990.00');
  end if;

  insert into public.notifications (user_id, type, title, body, dedup_key, link)
  select m.member_user_id, 'split', v_titulo, v_body,
         'split:' || NEW.id, '/cuentas/prestamos/' || NEW.group_id
  from public.split_members m
  where m.group_id = NEW.group_id
    and m.member_user_id is not null
    and m.left_at is null
    and (NEW.actor_user_id is null or m.member_user_id <> NEW.actor_user_id)
  on conflict (user_id, dedup_key) do nothing;

  return NEW;
end;
$$;

create or replace function public.log_split_settlement_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_from text;
  v_to   text;
begin
  -- Nombres visibles, no las etiquetas del creador («Yo → Richy»).
  v_from := public.split_member_display_name(NEW.from_member_id);
  v_to   := public.split_member_display_name(NEW.to_member_id);
  insert into public.split_activity (group_id, actor_user_id, actor_name, verb, subject, amount, meta)
  values (NEW.group_id, auth.uid(), public.split_actor_name(), 'settlement_added',
          coalesce(v_from, '—') || ' → ' || coalesce(v_to, '—'), NEW.amount,
          jsonb_build_object('from_member_id', NEW.from_member_id, 'to_member_id', NEW.to_member_id));
  return NEW;
end;
$$;

-- 7. XP por movimiento con la fórmula de niveles de la app (020).
create or replace function public.award_xp_on_transaction()
returns trigger language plpgsql security definer as $$
declare
  v_xp      int  := 15;
  v_today   date := current_date;
  v_row     public.user_gamification%rowtype;
  v_streak  int;
  v_new_xp  int;
  v_new_lv  int;
begin
  -- Skip adjustments — only real user transactions earn XP
  if NEW.type = 'adjustment' then return NEW; end if;

  select * into v_row
  from public.user_gamification
  where user_id = NEW.user_id;

  if not found then
    insert into public.user_gamification(user_id, xp, level, streak_days, last_activity_date)
    values (NEW.user_id, v_xp, 1, 1, v_today);
    return NEW;
  end if;

  -- Streak logic
  if v_row.last_activity_date = v_today then
    v_streak := v_row.streak_days;
    v_xp     := 0;                          -- no double XP same day
  elsif v_row.last_activity_date = v_today - 1 then
    v_streak := v_row.streak_days + 1;      -- continuing streak
  else
    v_streak := 1;                          -- streak reset
  end if;

  v_new_xp := v_row.xp + v_xp;

  -- Stepped thresholds matching client LEVEL_XP = [0, 100, 250, 500, 900, 1500]
  v_new_lv := case
    when v_new_xp >= 1500 then 6
    when v_new_xp >= 900  then 5
    when v_new_xp >= 500  then 4
    when v_new_xp >= 250  then 3
    when v_new_xp >= 100  then 2
    else 1
  end;

  update public.user_gamification set
    xp                 = v_new_xp,
    streak_days        = v_streak,
    last_activity_date = v_today,
    level              = v_new_lv,
    updated_at         = now()
  where user_id = NEW.user_id;

  return NEW;
end;
$$;

-- 8. Diagnóstico para la app: qué tiene y qué le falta a la base.
--    Sólo lee el catálogo; no ve datos de nadie.
create or replace function public.fortnight_tiene_columna(tabla text, columna text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select exists (
    select 1 from pg_attribute
     where attrelid = to_regclass('public.' || tabla) and attname = columna and not attisdropped and attnum > 0
  )
$$;
revoke all on function public.fortnight_tiene_columna(text, text) from public, anon;
grant execute on function public.fortnight_tiene_columna(text, text) to authenticated;

create or replace function public.fortnight_estado_esquema()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  tipos text;
  col boolean;
begin
  select pg_get_constraintdef(oid) into tipos
    from pg_constraint
   where conrelid = 'public.transactions'::regclass and conname = 'transactions_type_check';
  return jsonb_build_object(
    'version', 40,
    'tipos_de_movimiento', coalesce(tipos like '%transfer%' and tipos like '%installment%', false),
    'saldo_al_editar', exists (
      select 1 from pg_proc
       where pronamespace = 'public'::regnamespace and proname = 'update_account_balance' and prosrc like '%UPDATE%'
    ) and exists (
      select 1 from pg_trigger
       where tgrelid = 'public.transactions'::regclass and tgname = 'trg_update_balance' and pg_get_triggerdef(oid) like '%UPDATE%'
    ),
    'crear_grupos', exists (
      select 1 from pg_policies
       where schemaname = 'public' and tablename = 'split_groups' and policyname = 'member select groups'
         and qual like '%user_id = auth.uid()%'
    ),
    'migraciones', jsonb_build_object(
      '019', public.fortnight_tiene_columna('accounts', 'min_payment_pct') and public.fortnight_tiene_columna('installments', 'is_zero_interest'),
      '030', public.fortnight_tiene_columna('split_expenses', 'category_id'),
      '031', public.fortnight_tiene_columna('transactions', 'installment_id'),
      '032', public.fortnight_tiene_columna('subscriptions', 'kind'),
      '033', public.fortnight_tiene_columna('split_settlements', 'expense_id'),
      '034', public.fortnight_tiene_columna('loans', 'loan_date'),
      '035', public.fortnight_tiene_columna('user_config', 'accounts_first'),
      '036', public.fortnight_tiene_columna('installments', 'month_status'),
      '038', public.fortnight_tiene_columna('transactions', 'transfer_id') and to_regclass('public.card_statements') is not null,
      '039', public.fortnight_tiene_columna('accounts', 'track_statement')
    )
  );
end;
$$;

revoke all on function public.fortnight_estado_esquema() from public, anon;
grant execute on function public.fortnight_estado_esquema() to authenticated;

notify pgrst, 'reload schema';
