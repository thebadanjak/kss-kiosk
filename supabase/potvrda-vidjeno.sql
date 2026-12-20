-- KSS · potvrda „Vidio sam” za nove narudžbe
-- Zvuk na blagajni ponavlja se dok netko od osoblja ne potvrdi da je narudžbu vidio.
-- Potvrda se sprema u bazu, pa se zvuk gasi na svim tabletima odjednom.
-- Pokrenite jednom u Supabase → SQL Editor (sigurno je pokrenuti i više puta).

alter table public.orders add column if not exists seen_at timestamptz;

-- postojeće narudžbe označi kao viđene da ne zazvone sve odjednom
update public.orders set seen_at = coalesce(seen_at, created_at) where seen_at is null;

select count(*) as "Narudžbi u bazi", count(*) filter (where seen_at is null) as "Čeka potvrdu" from public.orders;
