create table if not exists public.race_results (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null,
  room_code text not null check (char_length(room_code) = 5),
  user_id uuid not null references auth.users (id) on delete cascade,
  display_name text not null check (
    char_length(btrim(display_name)) between 1 and 18
  ),
  score integer not null check (score between 0 and 999),
  created_at timestamptz not null default now(),
  unique (round_id, user_id)
);

create index if not exists race_results_leaderboard_idx
  on public.race_results (score desc, created_at asc);

alter table public.race_results enable row level security;

grant select on public.race_results to anon, authenticated;
grant insert on public.race_results to authenticated;

drop policy if exists "Anyone can read race results" on public.race_results;
create policy "Anyone can read race results"
  on public.race_results
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Guests can submit their own results" on public.race_results;
create policy "Guests can submit their own results"
  on public.race_results
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and (auth.jwt() ->> 'is_anonymous')::boolean
  );

notify pgrst, 'reload schema';
