-- 模型同好会（ぱち組）コンペ投票システム Supabase スキーマ
-- 階層構造: events > competitions > entries > votes

create extension if not exists pgcrypto;

-- 1. イベント
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text default '',
  start_date date,
  end_date date,
  status text not null default 'active', -- 'draft' | 'active' | 'paused' | 'ended'
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- 2. コンペ（部門）
create table if not exists public.competitions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  max_votes_per_user integer not null default 1 check (max_votes_per_user >= 1),
  is_open boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- 3. 作品
create table if not exists public.entries (
  id uuid primary key default gen_random_uuid(),
  competition_id uuid not null references public.competitions(id) on delete cascade,
  entry_code text not null unique,
  title text not null,
  author_name text not null,
  creator_comment text default '',
  thumbnail_data text default '', -- 超軽量サムネイル（DataURL等）
  created_at timestamptz not null default now()
);

-- 4. 投票（1ユーザー1コンペあたりの重複・上書き制御はアプリ＋ユニーク制約で管理）
create table if not exists public.votes (
  id uuid primary key default gen_random_uuid(),
  competition_id uuid not null references public.competitions(id) on delete cascade,
  entry_id uuid not null references public.entries(id) on delete cascade,
  voter_id text not null,
  support_comment text default '',
  source text not null default 'online', -- 'online' | 'offline_qr'
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (competition_id, voter_id, entry_id)
);

-- 5. システム設定（共通管理者パスワードハッシュ等）
create table if not exists public.app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

-- インデックス
create index if not exists idx_competitions_event on public.competitions(event_id);
create index if not exists idx_entries_competition on public.entries(competition_id);
create index if not exists idx_votes_comp_voter on public.votes(competition_id, voter_id);
create index if not exists idx_votes_entry on public.votes(entry_id);

-- RLS 有効化（最小版：匿名キーでの読み取り・投票を許可し、管理操作は共通パスワード確認後に実行）
alter table public.events enable row level security;
alter table public.competitions enable row level security;
alter table public.entries enable row level security;
alter table public.votes enable row level security;

create policy "Public read events" on public.events for select using (true);
create policy "Public read competitions" on public.competitions for select using (true);
create policy "Public read entries" on public.entries for select using (true);
create policy "Public read votes" on public.votes for select using (true);

create policy "Public insert votes" on public.votes for insert with check (true);
create policy "Public update votes" on public.votes for update using (true);
create policy "Public delete votes" on public.votes for delete using (true);

-- 管理者操作用ポリシー（Supabase Auth でログイン済みの管理者のみ許可）
create policy "Admin write events" on public.events for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
create policy "Admin write competitions" on public.competitions for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
create policy "Admin write entries" on public.entries for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
