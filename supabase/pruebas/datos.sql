-- Datos como los de una base en uso antes de las migraciones 034–039:
-- cuentas, gastos, ajustes y cargos de MSI (tipo 'installment', migración 031).
insert into auth.users (id, email, raw_user_meta_data)
values ('00000000-0000-0000-0000-0000000000aa', 'richy@fortnight.test', '{"full_name":"Richy"}');
insert into public.accounts (id, user_id, name, type, balance, credit_limit, cut_day, payment_due_day)
values ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000aa', 'BBVA', 'debit', 0, null, null, null),
       ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000aa', 'Plata', 'credit', 0, 40000, 15, null);
insert into public.installments (id, user_id, account_id, name, total_amount, monthly_amount, months_total, months_paid, start_date, status)
values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-0000000000c1', 'Tele', 6000, 1000, 6, 0, current_date - 40, 'active');
insert into public.transactions (user_id, account_id, amount, date, type, installment_id) values
  ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-0000000000d1', 5000, current_date - 30, 'adjustment', null),
  ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-0000000000d1', -350, current_date - 5, 'transaction', null),
  ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-0000000000c1', 6000, current_date - 40, 'installment', '00000000-0000-0000-0000-0000000000e1');
