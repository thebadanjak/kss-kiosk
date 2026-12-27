-- KSS · kuhinjski prikaz (aplikacija KSS Kuhinja)
-- Dodaje vrijeme naplate i status pripreme u kuhinji.
-- Pokrenite jednom u Supabase → SQL Editor (sigurno je pokrenuti i više puta).

alter table public.orders add column if not exists paid_at            timestamptz;
alter table public.orders add column if not exists kitchen_started_at timestamptz;
alter table public.orders add column if not exists kitchen_done_at    timestamptz;

-- vrijeme naplate upisuje baza sama kad narudžba prijeđe u „Naplaćeno”
create or replace function public.kss_set_paid_at() returns trigger
language plpgsql as $$
begin
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then
    new.paid_at := coalesce(new.paid_at, now());
  elsif new.status <> 'paid' then
    new.paid_at := null;
  end if;
  return new;
end $$;

drop trigger if exists kss_orders_paid_at on public.orders;
create trigger kss_orders_paid_at before insert or update of status on public.orders
  for each row execute function public.kss_set_paid_at();

-- stare naplaćene narudžbe ne smiju se pojaviti u kuhinji
update public.orders
   set paid_at = coalesce(paid_at, updated_at, created_at),
       kitchen_done_at = coalesce(kitchen_done_at, now())
 where status = 'paid' and kitchen_done_at is null;

select count(*) filter (where status = 'paid') as "Naplaćenih narudžbi",
       count(*) filter (where status = 'paid' and kitchen_done_at is null) as "Čeka u kuhinji"
  from public.orders;
