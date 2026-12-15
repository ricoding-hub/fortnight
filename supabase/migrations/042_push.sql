-- v1.20: notificaciones push (iOS y Android).
--
-- Todo aviso que entra a `notifications` (pago de tarjeta, gasto fijo, día de
-- cobro, préstamos y gastos compartidos) se manda también como push a los
-- teléfonos del usuario:
--   · un trigger llama a /api/push/enviar con el id del aviso (pg_net), al
--     momento;
--   · el cron diario barre los que se hayan quedado sin mandar.
-- El endpoint sólo manda avisos reales que aún no se mandaron (los reclama con
-- push_enviada_at), así que no necesita secreto: llamarlo de más no hace nada.
--
-- Se puede correr más de una vez.

-- Los teléfonos de cada usuario. Las altas van por la API (service role): un
-- mismo teléfono puede cambiar de cuenta y el endpoint es único.
create table if not exists public.push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  endpoint        text not null unique,
  p256dh          text not null,
  auth            text not null,
  dispositivo     text,
  created_at      timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  last_success_at timestamptz,
  fallos          int not null default 0
);
create index if not exists idx_push_subscriptions_user on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security;
drop policy if exists "own push select" on public.push_subscriptions;
create policy "own push select" on public.push_subscriptions for select using (auth.uid() = user_id);
drop policy if exists "own push delete" on public.push_subscriptions;
create policy "own push delete" on public.push_subscriptions for delete using (auth.uid() = user_id);
revoke all on public.push_subscriptions from anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;
grant all on public.push_subscriptions to service_role;

-- El par de llaves VAPID: lo genera el servidor la primera vez y sólo lo lee el
-- service role (RLS sin políticas). Nadie las copia a mano.
create table if not exists public.push_llaves (
  id         smallint primary key default 1 check (id = 1),
  publica    text not null,
  privada    text not null,
  created_at timestamptz not null default now()
);
alter table public.push_llaves enable row level security;
revoke all on public.push_llaves from anon, authenticated;
grant all on public.push_llaves to service_role;

-- Avisos: cuándo salió su push, y el tipo nuevo de gastos fijos.
alter table public.notifications add column if not exists push_enviada_at timestamptz;
create index if not exists idx_notifications_push_pendiente
  on public.notifications(created_at) where push_enviada_at is null;
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('payment_due','payday','goal','mission','split','bill_due'));

-- Interruptor de préstamos y gastos compartidos.
alter table public.user_config add column if not exists notif_prestamos boolean not null default true;

-- pg_net para avisar al momento. Si no está (un Postgres de prueba), los push
-- salen igual con el barrido diario del cron.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  else
    raise notice 'pg_net no está disponible: los push saldrán con el barrido diario.';
  end if;
end $$;

create or replace function public.fortnight_push_al_avisar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if to_regnamespace('net') is not null then
    begin
      execute 'select net.http_post(url := $1, body := $2, headers := $3)'
        using 'https://fortnight-ricoding.vercel.app/api/push/enviar',
              jsonb_build_object('id', new.id),
              '{"Content-Type": "application/json"}'::jsonb;
    exception when others then
      -- El aviso nunca se pierde por el push: el barrido diario lo manda.
      raise warning 'push: %', sqlerrm;
    end;
  end if;
  return new;
end;
$$;
revoke all on function public.fortnight_push_al_avisar() from public, anon, authenticated;

drop trigger if exists trg_push_al_avisar on public.notifications;
create trigger trg_push_al_avisar
  after insert on public.notifications
  for each row execute function public.fortnight_push_al_avisar();

-- Diagnóstico: ahora revisa también la 042.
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
    'version', 42,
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
      '015', public.fortnight_tiene_columna('accounts', 'logo_domain') and public.fortnight_tiene_columna('accounts', 'sort_order'),
      '019', public.fortnight_tiene_columna('accounts', 'min_payment_pct') and public.fortnight_tiene_columna('accounts', 'cost_type')
        and public.fortnight_tiene_columna('accounts', 'apr') and public.fortnight_tiene_columna('accounts', 'prepay_buffer')
        and public.fortnight_tiene_columna('installments', 'is_zero_interest'),
      '026', public.fortnight_tiene_columna('split_groups', 'image_url') and public.fortnight_tiene_columna('user_config', 'loan_order'),
      '030', public.fortnight_tiene_columna('split_expenses', 'category_id'),
      '031', public.fortnight_tiene_columna('transactions', 'installment_id'),
      '032', public.fortnight_tiene_columna('subscriptions', 'kind'),
      '033', public.fortnight_tiene_columna('split_settlements', 'expense_id'),
      '034', public.fortnight_tiene_columna('loans', 'loan_date'),
      '035', public.fortnight_tiene_columna('user_config', 'accounts_first'),
      '036', public.fortnight_tiene_columna('installments', 'month_status'),
      '038', public.fortnight_tiene_columna('transactions', 'transfer_id') and to_regclass('public.card_statements') is not null,
      '039', public.fortnight_tiene_columna('accounts', 'track_statement'),
      '042', to_regclass('public.push_subscriptions') is not null
        and public.fortnight_tiene_columna('notifications', 'push_enviada_at')
        and public.fortnight_tiene_columna('user_config', 'notif_prestamos')
    )
  );
end;
$$;

revoke all on function public.fortnight_estado_esquema() from public, anon;
grant execute on function public.fortnight_estado_esquema() to authenticated;

notify pgrst, 'reload schema';
