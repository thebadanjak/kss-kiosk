-- =====================================================================
-- KSS Kiosk · web narudžbe i baza kupaca
-- Pokrenite jednom u Supabase -> SQL Editor -> Run, NAKON schema.sql.
-- Sigurno ju je pokrenuti ponovno (ne briše podatke).
--
-- Web stranica radi bez prijave (anon ključ) i smije samo dvije stvari:
--   web_menu(lokal)        -> javni dio menija (bez PIN-a i skrivenih artikala)
--   web_place_order(...)   -> nova narudžba; cijene, vrijeme i ograničenja provjerava baza
-- Kupce i narudžbe čitaju samo prijavljeni članovi lokala (blagajna, administracija).
-- =====================================================================

-- ---------- Kupci ----------
create table if not exists public.customers (
  id                uuid primary key default gen_random_uuid(),
  restaurant_id     uuid not null references public.restaurants(id) on delete cascade,
  phone             text not null,                  -- normalizirano, npr. +385911234567
  name              text,
  marketing_consent boolean not null default false, -- privola za obavijesti (akcije, novosti)
  consent_at        timestamptz,
  orders_count      int not null default 0,
  total_spent       numeric(12,2) not null default 0,
  first_order_at    timestamptz not null default now(),
  last_order_at     timestamptz,
  note              text,                           -- interna bilješka osoblja
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (restaurant_id, phone)
);
create index if not exists customers_restaurant_last_idx on public.customers (restaurant_id, last_order_at desc);

-- ---------- Nova polja na narudžbama ----------
alter table public.orders add column if not exists source        text not null default 'kiosk';
alter table public.orders add column if not exists phone         text;
alter table public.orders add column if not exists customer_name text;
alter table public.orders add column if not exists customer_id   uuid references public.customers(id) on delete set null;
alter table public.orders add column if not exists pickup_at     timestamptz;
alter table public.orders add column if not exists note          text;
alter table public.orders add column if not exists confirmed_at  timestamptz;
alter table public.orders add column if not exists client_ip     text;
do $$ begin
  alter table public.orders add constraint orders_source_chk check (source in ('kiosk','web'));
exception when duplicate_object then null; end $$;
create index if not exists orders_web_ip_idx on public.orders (client_ip, created_at desc) where source = 'web';

-- ---------- Broj telefona u jedan oblik (+385...) ----------
create or replace function public.kss_norm_phone(p text)
returns text language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p,''), '[^0-9+]', '', 'g');
begin
  if d like '+%' then d := '+' || regexp_replace(d, '[^0-9]', '', 'g');
  elsif d like '00%' then d := '+' || substr(d, 3);
  elsif d like '385%' then d := '+' || d;
  elsif d like '0%' then d := '+385' || substr(d, 2);
  else d := '+385' || d;
  end if;
  if length(d) < 10 or length(d) > 16 then return null; end if;
  return d;
end $$;

-- ---------- Javni meni za web ----------
create or replace function public.web_menu(p_restaurant uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare cfg jsonb; r record;
begin
  select m.config, x.name into r from public.menus m join public.restaurants x on x.id = m.restaurant_id where m.restaurant_id = p_restaurant;
  if not found then return null; end if;
  cfg := r.config;
  return jsonb_build_object(
    'restaurant', r.name,
    'now', now(),
    'settings', jsonb_build_object(
      'vat', cfg->'settings'->'vat',
      'promo', cfg->'settings'->'promo',
      'web', coalesce(cfg->'settings'->'web', '{}'::jsonb)),
    'cats', coalesce(cfg->'cats', '[]'::jsonb),
    'groups', coalesce(cfg->'groups', '[]'::jsonb),
    'items', coalesce((select jsonb_agg(i) from jsonb_array_elements(cfg->'items') i
                       where coalesce((i->>'hidden')::boolean, false) = false), '[]'::jsonb)
  );
end $$;

-- ---------- Nova web narudžba ----------
create or replace function public.web_place_order(
  p_restaurant uuid,
  p_client_id  text,
  p_phone      text,
  p_name       text,
  p_pickup     timestamptz,
  p_lines      jsonb,          -- [{"id":"b1","qty":2,"sel":{"meal":[1],"sauce":[0]}}]
  p_note       text default null,
  p_consent    boolean default false,
  p_dine       text default 'Za van'
)
returns jsonb
language plpgsql volatile security definer
set search_path = public
as $$
declare
  cfg jsonb; web jsonb; it jsonb; g jsonb; line jsonb; k text; idx jsonb;
  v_phone text := public.kss_norm_phone(p_phone);
  nm text := nullif(btrim(coalesce(p_name,'')), '');
  ip text := nullif(split_part(coalesce(current_setting('request.headers', true)::json->>'x-forwarded-for',''), ',', 1), '');
  lead int; opn time; cls time; days jsonb;
  local_pick timestamp; d date; n int; qty int; unit numeric; v_total numeric := 0; cnt int := 0;
  out_lines jsonb := '[]'::jsonb; texts text[]; o public.orders; cust uuid;
begin
  select config into cfg from public.menus where restaurant_id = p_restaurant;
  if cfg is null then raise exception 'Lokal nije pronađen' using errcode = 'P0002'; end if;
  web := coalesce(cfg->'settings'->'web', '{}'::jsonb);
  if not coalesce((web->>'enabled')::boolean, false) then
    raise exception 'Narudžbe preko weba trenutno nisu moguće' using errcode = 'P0001';
  end if;

  -- isti client_id = ista narudžba (ponovljeni pokušaj)
  select * into o from public.orders where restaurant_id = p_restaurant and client_id = p_client_id;
  if found then return jsonb_build_object('number', o.number, 'total', o.total, 'pickup_at', o.pickup_at); end if;

  if v_phone is null then raise exception 'Neispravan broj telefona' using errcode = 'P0001'; end if;
  if nm is not null and length(nm) > 80 then nm := left(nm, 80); end if;
  if p_note is not null and length(p_note) > 300 then raise exception 'Napomena je preduga' using errcode = 'P0001'; end if;
  if p_dine not in ('Za van','Jedem ovdje') then p_dine := 'Za van'; end if;

  -- ograničenja protiv zloupotrebe
  if ip is not null and (select count(*) from public.orders where source='web' and client_ip = ip and created_at > now() - interval '15 minutes') >= 5 then
    raise exception 'Previše narudžbi u kratkom vremenu. Pokušajte ponovno za nekoliko minuta.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.orders where restaurant_id = p_restaurant and source='web' and orders.phone = v_phone
        and status = 'open' and created_at > now() - interval '12 hours') >= 3 then
    raise exception 'Za ovaj broj već postoje tri narudžbe koje čekaju. Nazovite nas.' using errcode = 'P0001';
  end if;

  -- vrijeme preuzimanja
  lead := greatest(coalesce((web->>'lead')::int, 15), 15);
  opn := coalesce(nullif(web->>'open','')::time, '10:00');
  cls := coalesce(nullif(web->>'close','')::time, '21:00');
  days := coalesce(web->'days', '[1,2,3,4,5,6,7]'::jsonb);
  if p_pickup is null or p_pickup < now() + make_interval(mins => lead - 1) then
    raise exception 'Najranije vrijeme preuzimanja je za % minuta', lead using errcode = 'P0001';
  end if;
  if p_pickup > now() + interval '2 days' then raise exception 'Vrijeme preuzimanja je predaleko' using errcode = 'P0001'; end if;
  local_pick := p_pickup at time zone 'Europe/Zagreb';
  if local_pick::time < opn or local_pick::time > cls or not days @> to_jsonb(extract(isodow from local_pick)::int) then
    raise exception 'U to vrijeme ne radimo' using errcode = 'P0001';
  end if;
  d := local_pick::date;

  -- stavke: cijene se računaju ovdje, iz menija, a ne s weba
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 30 then
    raise exception 'Košarica je prazna ili prevelika' using errcode = 'P0001';
  end if;
  for line in select * from jsonb_array_elements(p_lines) loop
    select i into it from jsonb_array_elements(cfg->'items') i where i->>'id' = line->>'id';
    if it is null or coalesce((it->>'hidden')::boolean,false) or not coalesce((it->>'on')::boolean,true) then
      raise exception 'Artikl više nije dostupan: %', coalesce(it->>'name', line->>'id') using errcode = 'P0001';
    end if;
    qty := coalesce((line->>'qty')::int, 0);
    if qty < 1 or qty > 20 then raise exception 'Neispravna količina' using errcode = 'P0001'; end if;
    cnt := cnt + qty;
    unit := coalesce((it->>'price')::numeric, 0);
    texts := array[]::text[];
    for g in select gg from jsonb_array_elements(cfg->'groups') gg
             where coalesce(it->'groups','[]'::jsonb) @> to_jsonb(gg->>'id') loop
      k := g->>'id';
      if line->'sel' ? k then
        if jsonb_typeof(line->'sel'->k) <> 'array' then raise exception 'Neispravne opcije' using errcode = 'P0001'; end if;
        if g->>'type' = 'single' and jsonb_array_length(line->'sel'->k) > 1 then raise exception 'Neispravne opcije' using errcode = 'P0001'; end if;
        for idx in select * from jsonb_array_elements(line->'sel'->k) loop
          if jsonb_typeof(idx) <> 'number' or (idx)::int < 0 or (idx)::int >= jsonb_array_length(g->'opts') then
            raise exception 'Neispravne opcije' using errcode = 'P0001';
          end if;
          unit := unit + coalesce((g->'opts'->((idx)::int)->>'p')::numeric, 0);
          texts := texts || (g->'opts'->((idx)::int)->>'n');
        end loop;
      end if;
    end loop;
    v_total := v_total + unit * qty;
    out_lines := out_lines || jsonb_build_array(jsonb_build_object('name', it->>'name', 'text', array_to_string(texts, ' · '), 'qty', qty, 'unit', round(unit, 2)));
  end loop;
  if cnt > 50 then raise exception 'Prevelika narudžba. Nazovite nas.' using errcode = 'P0001'; end if;
  v_total := round(v_total, 2);

  -- kupac: novi ili postojeći po broju telefona
  insert into public.customers as c (restaurant_id, phone, name, marketing_consent, consent_at, orders_count, total_spent, last_order_at)
  values (p_restaurant, v_phone, nm, coalesce(p_consent,false), case when p_consent then now() end, 1, v_total, now())
  on conflict (restaurant_id, phone) do update set
    name = coalesce(excluded.name, c.name),
    marketing_consent = c.marketing_consent or excluded.marketing_consent,
    consent_at = case when excluded.marketing_consent and not c.marketing_consent then now() else c.consent_at end,
    orders_count = c.orders_count + 1,
    total_spent = c.total_spent + excluded.total_spent,
    last_order_at = now(),
    updated_at = now()
  returning c.id into cust;

  -- broj narudžbe (isti brojač kao kiosk, po danu preuzimanja)
  insert into public.order_counters as oc (restaurant_id, business_date, last)
  values (p_restaurant, d, 1)
  on conflict (restaurant_id, business_date) do update set last = oc.last + 1
  returning oc.last into n;
  n := 99 + n;

  insert into public.orders (restaurant_id, client_id, number, business_date, dine, lines, total, device,
                             source, phone, customer_name, customer_id, pickup_at, note, client_ip)
  values (p_restaurant, left(p_client_id, 64), n, d, p_dine, out_lines, v_total, 'web',
          'web', v_phone, nm, cust, p_pickup, nullif(btrim(coalesce(p_note,'')), ''), ip)
  returning * into o;

  return jsonb_build_object('number', o.number, 'total', o.total, 'pickup_at', o.pickup_at);
end $$;

revoke all on function public.web_menu(uuid) from public;
revoke all on function public.web_place_order(uuid, text, text, text, timestamptz, jsonb, text, boolean, text) from public;
grant execute on function public.web_menu(uuid) to anon, authenticated;
grant execute on function public.web_place_order(uuid, text, text, text, timestamptz, jsonb, text, boolean, text) to anon, authenticated;
grant execute on function public.kss_norm_phone(text) to authenticated;

-- ---------- Pristup kupcima: samo članovi lokala ----------
alter table public.customers enable row level security;
drop policy if exists "member reads customers" on public.customers;
create policy "member reads customers" on public.customers
  for select to authenticated using (public.is_member(restaurant_id));
drop policy if exists "member updates customers" on public.customers;
create policy "member updates customers" on public.customers
  for update to authenticated using (public.is_member(restaurant_id)) with check (public.is_member(restaurant_id));
drop policy if exists "member deletes customers" on public.customers;
create policy "member deletes customers" on public.customers
  for delete to authenticated using (public.is_member(restaurant_id));
grant select, update, delete on public.customers to authenticated;
revoke all on public.customers from anon;

-- ---------- ID lokala (treba za web stranicu) ----------
select id as "ID lokala za web (KSS_RESTAURANT_ID)", name from public.restaurants;
