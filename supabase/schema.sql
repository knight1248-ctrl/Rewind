-- Rewind: database, privacy rules and photo storage for Supabase.
-- Tables live in the private "app" schema, which the public API cannot reach.
-- The site can only call the functions at the end of this file, and each one
-- checks who is asking. Run once on a new project.

create schema if not exists app;
revoke all on schema app from public;

-- ---------------------------------------------------------------- tables
create table app.settings (
  id boolean primary key default true check (id),
  invite_only boolean not null default true
);
insert into app.settings default values;

create table app.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  handle text not null unique check (handle ~ '^[a-z0-9_]{2,20}$'),
  name text not null check (length(name) between 1 and 40),
  city text not null default '' check (length(city) <= 60),
  tagline text not null default '' check (length(tagline) <= 100),
  interests text not null default '' check (length(interests) <= 160),
  music text not null default '' check (length(music) <= 160),
  mood text not null default '' check (length(mood) <= 60),
  theme text not null default 'classic' check (theme in ('classic', 'midnight', 'pink')),
  photo text, banner text,
  bg text check (bg ~ '^#[0-9a-f]{6}$'), ink text check (ink ~ '^#[0-9a-f]{6}$'),   -- page colors the person picked
  crop jsonb not null default '{}',   -- where the full pictures are and how they were positioned
  invite text not null unique default replace(gen_random_uuid()::text, '-', ''),
  is_owner boolean not null default false,
  banned boolean not null default false,
  seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index one_owner on app.profiles (is_owner) where is_owner;

-- One row per pair, smaller id first. *_follows: does that side see the other's posts?
create table app.friendships (
  a uuid not null references app.profiles (id) on delete cascade,
  b uuid not null references app.profiles (id) on delete cascade,
  status text not null check (status in ('pending', 'friends')),
  asked_by uuid not null,
  a_follows boolean not null default true,
  b_follows boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (a, b), check (a < b)
);
create index on app.friendships (b);

create table app.named_friends (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references app.profiles (id) on delete cascade,
  name text not null check (length(name) between 1 and 40)
);
create index on app.named_friends (user_id);

create table app.top8 (
  user_id uuid not null references app.profiles (id) on delete cascade,
  friend_id uuid not null references app.profiles (id) on delete cascade,
  pos int not null check (pos between 1 and 8),
  primary key (user_id, friend_id)
);

create table app.blocks (
  blocker uuid not null references app.profiles (id) on delete cascade,
  blocked uuid not null references app.profiles (id) on delete cascade,
  primary key (blocker, blocked)
);
create index on app.blocks (blocked);

create table app.posts (
  id uuid primary key default gen_random_uuid(),
  author uuid not null references app.profiles (id) on delete cascade,
  kind text not null check (kind in ('text', 'photo', 'poll')),
  text text not null default '' check (length(text) <= 140),
  photo text, filter text not null default 'Normal' check (filter in ('Normal', 'Faded', 'Warm', 'B&W')),
  w int, h int,
  options text[], closes_at timestamptz,
  invite boolean not null default false,
  created_at timestamptz not null default now()
);
create index on app.posts (author, created_at desc);
create index on app.posts (photo) where photo is not null;

create table app.likes (post uuid references app.posts (id) on delete cascade, user_id uuid references app.profiles (id) on delete cascade, told boolean not null default false, primary key (post, user_id));   -- told: the person who posted has seen this like
create table app.joins (post uuid references app.posts (id) on delete cascade, user_id uuid references app.profiles (id) on delete cascade, created_at timestamptz not null default now(), primary key (post, user_id));
create table app.votes (post uuid references app.posts (id) on delete cascade, user_id uuid references app.profiles (id) on delete cascade, choice int not null, primary key (post, user_id));
create table app.reposts (post uuid references app.posts (id) on delete cascade, user_id uuid references app.profiles (id) on delete cascade, created_at timestamptz not null default now(), primary key (post, user_id));
create index on app.reposts (user_id, created_at desc);
create table app.comments (
  id uuid primary key default gen_random_uuid(),
  post uuid not null references app.posts (id) on delete cascade,
  user_id uuid not null references app.profiles (id) on delete cascade,
  text text not null check (length(text) between 1 and 300),
  created_at timestamptz not null default now()
);
create index on app.comments (post, created_at);

create table app.reports (
  id uuid primary key default gen_random_uuid(),
  reporter uuid references app.profiles (id) on delete set null,
  about uuid references app.profiles (id) on delete cascade,
  post uuid references app.posts (id) on delete cascade,
  comment uuid references app.comments (id) on delete cascade,
  reason text not null check (length(reason) between 1 and 300),
  done boolean not null default false,
  created_at timestamptz not null default now()
);

-- Second lock: no direct access to any table, even if the schema were ever exposed.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'app' loop
    execute format('alter table app.%I enable row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- helpers
create view app.pairs as
  select a as me, b as them, a_follows as follows, created_at from app.friendships where status = 'friends'
  union all
  select b, a, b_follows, created_at from app.friendships where status = 'friends';

create function app.uid() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid(); p record;
begin
  if u is null then raise exception 'SIGN_IN'; end if;
  select banned into p from app.profiles where id = u;
  if not found then raise exception 'NO_PROFILE'; end if;
  if p.banned then raise exception 'BANNED'; end if;
  return u;
end $$;

create function app.friends(x uuid, y uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from app.friendships where a = least(x, y) and b = greatest(x, y) and status = 'friends') $$;

-- Hidden from each other: a block in either direction, or the other person was removed from Rewind.
create function app.hidden(viewer uuid, other uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from app.blocks where (blocker = viewer and blocked = other) or (blocker = other and blocked = viewer))
   or exists (select 1 from app.profiles where id = other and banned) $$;

create function app.can_see(p uuid, viewer uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from app.posts x where x.id = p and (x.author = viewer or (not app.hidden(viewer, x.author) and (
     app.friends(x.author, viewer)
     or exists (select 1 from app.reposts r where r.post = x.id and not app.hidden(viewer, r.user_id) and app.friends(r.user_id, viewer)))))) $$;

create function app.need_post(p uuid, viewer uuid) returns void language plpgsql stable security definer set search_path = '' as
$$ begin if not app.can_see(p, viewer) then raise exception 'NOT_FOUND'; end if; end $$;

create function app.by_handle(h text, viewer uuid) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare x uuid;
begin
  select id into x from app.profiles where handle = lower(ltrim(trim(h), '@'));
  if x is null or (x <> viewer and app.hidden(viewer, x)) then raise exception 'NOT_FOUND'; end if;
  return x;
end $$;

create function app.mini(x uuid) returns jsonb language sql stable security definer set search_path = '' as
$$ select jsonb_build_object('handle', handle, 'name', name, 'photo', photo) from app.profiles where id = x $$;

create function app.post_json(p uuid, viewer uuid, via uuid, at timestamptz) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', x.id, 'at', x.created_at, 'sort', at, 'mine', x.author = viewer, 'author', app.mini(x.author),
    'via', case when via is not null then app.mini(via) end,
    'kind', x.kind, 'text', x.text, 'photo', x.photo, 'filter', x.filter, 'w', x.w, 'h', x.h,
    'options', x.options, 'closes', x.closes_at, 'invite', x.invite,
    'vote', (select choice from app.votes where post = x.id and user_id = viewer),
    'votes', case when x.kind = 'poll' then (select jsonb_agg((select count(*) from app.votes v where v.post = x.id and v.choice = i) order by i) from generate_series(0, cardinality(x.options) - 1) i) end,
    'likes', (select count(*) from app.likes where post = x.id), 'liked', exists (select 1 from app.likes where post = x.id and user_id = viewer),
    'hearts', case when x.author = viewer and x.photo is not null then (select coalesce(jsonb_agg(app.mini(l.user_id) ->> 'name'), '[]') from app.likes l where l.post = x.id and not l.told and l.user_id <> viewer and not app.hidden(viewer, l.user_id)) end,   -- new likes, for the poster only
    'reposts', (select count(*) from app.reposts where post = x.id), 'reposted', exists (select 1 from app.reposts where post = x.id and user_id = viewer),
    'comments', (select count(*) from app.comments c where c.post = x.id and not app.hidden(viewer, c.user_id)),
    'joined', exists (select 1 from app.joins where post = x.id and user_id = viewer),
    'joiners', case when x.invite then (select coalesce(jsonb_agg(app.mini(j.user_id) order by j.created_at), '[]') from app.joins j where j.post = x.id and j.user_id <> viewer and not app.hidden(viewer, j.user_id)) end)
  from app.posts x where x.id = p $$;

create function app.top8_json(x uuid, viewer uuid) returns jsonb language sql stable security definer set search_path = '' as
$$ select coalesce(jsonb_agg(app.mini(friend_id) || jsonb_build_object('online', app.friends(friend_id, viewer) and (select seen_at > now() - interval '3 minutes' from app.profiles where id = friend_id)) order by pos), '[]')
   from app.top8 where user_id = x and not app.hidden(viewer, friend_id) $$;

create function app.profile_json(x uuid, viewer uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('handle', p.handle, 'name', p.name, 'photo', p.photo, 'banner', p.banner, 'theme', p.theme, 'bg', p.bg, 'ink', p.ink, 'since', p.created_at, 'owner', p.is_owner, 'me', p.id = viewer)
    || case when p.id = viewer or app.friends(p.id, viewer) then jsonb_build_object(
      'city', p.city, 'tagline', p.tagline, 'interests', p.interests, 'music', p.music, 'mood', p.mood,
      'online', p.id = viewer or p.seen_at > now() - interval '3 minutes',
      'following', (select count(*) from app.pairs where me = p.id and follows),
      'followers', (select count(*) from app.pairs where them = p.id and follows),
      'top8', app.top8_json(p.id, viewer)) else '{}'::jsonb end
  from app.profiles p where p.id = x $$;

create function app.befriend(x uuid, y uuid, x_follows boolean, y_follows boolean) returns void language sql security definer set search_path = '' as $$
  insert into app.friendships (a, b, status, asked_by, a_follows, b_follows)
  values (least(x, y), greatest(x, y), 'friends', x, case when x < y then x_follows else y_follows end, case when x < y then y_follows else x_follows end)
  on conflict (a, b) do update set status = 'friends' $$;

-- ---------------------------------------------------------------- new accounts
-- The first account ever made is the owner. After that, a new account needs an
-- invite code while invite_only is on. The owner starts out as everyone's friend;
-- the owner's own feed does not show them until the owner turns that on.
create function app.on_signup() returns trigger language plpgsql security definer set search_path = '' as $$
declare boss uuid; host uuid; code text := new.raw_user_meta_data ->> 'invite';
begin
  perform pg_advisory_xact_lock(724001);
  select id into boss from app.profiles where is_owner;
  if boss is not null then
    if code is not null and code <> '' then
      select id into host from app.profiles where invite = code and not banned;
    end if;
    if host is null and (select invite_only from app.settings) then raise exception 'INVITE'; end if;
  end if;
  insert into app.profiles (id, handle, name, is_owner)
    values (new.id, lower(ltrim(trim(new.raw_user_meta_data ->> 'handle'), '@')), trim(new.raw_user_meta_data ->> 'name'), boss is null);
  if boss is not null then
    perform app.befriend(new.id, boss, true, coalesce(host = boss, false));
    insert into app.top8 values (new.id, boss, 1);
    if host is not null and host <> boss then perform app.befriend(new.id, host, true, true); end if;
  end if;
  return new;
end $$;
create trigger rewind_signup after insert on auth.users for each row execute function app.on_signup();

create function public.check_signup(p_handle text, p_invite text) returns text language plpgsql stable security definer set search_path = '' as $$
declare h text := lower(ltrim(trim(coalesce(p_handle, '')), '@'));
begin
  if h !~ '^[a-z0-9_]{2,20}$' then return 'bad_handle'; end if;
  if exists (select 1 from app.profiles where handle = h) then return 'taken'; end if;
  if exists (select 1 from app.profiles where is_owner) and (select invite_only from app.settings)
     and not exists (select 1 from app.profiles where invite = p_invite and not banned) then return 'invite'; end if;
  return 'ok';
end $$;

create function public.who_invited(p_invite text) returns jsonb language sql stable security definer set search_path = '' as
$$ select jsonb_build_object('name', name) from app.profiles where invite = p_invite and length(p_invite) = 32 and not banned $$;

-- ---------------------------------------------------------------- me
create function public.me() returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  update app.profiles set seen_at = now() where id = u and seen_at < now() - interval '45 seconds';
  return app.profile_json(u, u) || jsonb_build_object(
    'invite', (select invite from app.profiles where id = u), 'crop', (select crop from app.profiles where id = u),
    'requests', (select count(*) from app.friendships where status = 'pending' and u in (a, b) and asked_by <> u),
    'invite_only', (select invite_only from app.settings),
    'reports', case when (select is_owner from app.profiles where id = u) then (select count(*) from app.reports where not done) else 0 end)
    || case when (select is_owner from app.profiles where id = u) then jsonb_build_object('members', (select count(*) from app.profiles where not banned)) else '{}'::jsonb end;   -- only the owner is sent the count
end $$;

create function public.save_profile(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); k text; c jsonb; cs jsonb := '{}'; h text := lower(ltrim(trim(p ->> 'handle'), '@'));
begin
  foreach k in array array['photo', 'banner'] loop
    if p ->> k is not null and p ->> k not like 'a/' || u || '/%' then raise exception 'BAD_PHOTO'; end if;
    c := p -> 'crop' -> k;
    if p ->> k is not null and c ->> 'src' is not null then
      if c ->> 'src' !~ ('^[ao]/' || u || '/[a-z0-9-]{10,60}\.jpg$') then raise exception 'BAD_PHOTO'; end if;
      cs := cs || jsonb_build_object(k, jsonb_build_object('src', c ->> 'src', 'x', (c ->> 'x')::real, 'y', (c ->> 'y')::real, 'z', (c ->> 'z')::real));
    end if;
  end loop;
  if h !~ '^[a-z0-9_]{2,20}$' then raise exception 'BAD_HANDLE'; end if;
  if exists (select 1 from app.profiles where handle = h and id <> u) then raise exception 'TAKEN'; end if;
  update app.profiles set handle = h, name = trim(p ->> 'name'), city = trim(coalesce(p ->> 'city', '')), tagline = trim(coalesce(p ->> 'tagline', '')),
    interests = trim(coalesce(p ->> 'interests', '')), music = trim(coalesce(p ->> 'music', '')), mood = trim(coalesce(p ->> 'mood', '')),
    theme = coalesce(p ->> 'theme', 'classic'), photo = p ->> 'photo', banner = p ->> 'banner',
    bg = case when p ? 'bg' then p ->> 'bg' else bg end, ink = case when p ? 'ink' then p ->> 'ink' else ink end, crop = case when p ? 'crop' then cs else crop end where id = u;
  return public.me();
end $$;

create function public.new_invite() returns text language sql security definer set search_path = '' as
$$ update app.profiles set invite = replace(gen_random_uuid()::text, '-', '') where id = app.uid() returning invite $$;

create function public.delete_account() returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  if (select is_owner from app.profiles where id = u) then raise exception 'OWNER'; end if;
  delete from auth.users where id = u;
end $$;

-- ---------------------------------------------------------------- reading posts
create function public.feed(p_before timestamptz default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  return (select coalesce(jsonb_agg(app.post_json(id, u, via, at) order by at desc, id), '[]') from (
    select * from (
      select distinct on (s.id) s.id, s.at, s.via from (
        select p.id, p.author, p.created_at as at, null::uuid as via from app.posts p
          where p.author = u or p.author in (select them from app.pairs where me = u and follows)
        union all
        select p.id, p.author, r.created_at, r.user_id from app.reposts r join app.posts p on p.id = r.post
          where r.user_id in (select them from app.pairs where me = u and follows)
            and p.author <> u and p.author not in (select them from app.pairs where me = u and follows)
      ) s where s.author = u or not app.hidden(u, s.author)
      order by s.id, s.at desc) d
    where p_before is null or at < p_before order by at desc, id limit 30) z);
end $$;

create function public.user_posts(p_handle text, p_before timestamptz default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid(); x uuid := app.by_handle(p_handle, u);
begin
  if x <> u and not app.friends(x, u) then return '[]'; end if;
  return (select coalesce(jsonb_agg(app.post_json(id, u, null, created_at) order by created_at desc, id), '[]')
    from (select id, created_at from app.posts where author = x and (p_before is null or created_at < p_before) order by created_at desc, id limit 30) z);
end $$;

create function public.gallery(p_handle text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid(); x uuid := app.by_handle(p_handle, u);
begin
  if x <> u and not app.friends(x, u) then return '[]'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'photo', photo, 'filter', filter, 'text', text) order by created_at desc), '[]')
    from (select * from app.posts where author = x and photo is not null order by created_at desc limit 300) z);
end $$;

create function public.get_comments(p_post uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  perform app.need_post(p_post, u);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'text', c.text, 'at', c.created_at, 'who', app.mini(c.user_id),
      'mine', c.user_id = u, 'can_delete', c.user_id = u or (select author = u from app.posts where id = p_post)) order by c.created_at), '[]')
    from (select * from app.comments where post = p_post and not app.hidden(u, user_id) order by created_at desc limit 300) c);
end $$;

-- ---------------------------------------------------------------- writing posts
create function public.new_post(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); k text := p ->> 'kind'; t text := trim(coalesce(p ->> 'text', '')); o text[]; d int; pid uuid := (p ->> 'id')::uuid; own uuid;
begin
  select author into own from app.posts where id = pid;
  if own = u then return app.post_json(pid, u, null, now()); end if;   -- a retry after a slow connection
  if (select count(*) from app.posts where author = u and created_at > now() - interval '1 day') >= 100 then raise exception 'SLOW_DOWN'; end if;
  if k = 'photo' then
    if coalesce(p ->> 'photo', '') not like 'p/' || u || '/%' then raise exception 'BAD_PHOTO'; end if;
  elsif k = 'poll' then
    select array_agg(trim(v) order by n) into o from jsonb_array_elements_text(p -> 'options') with ordinality e (v, n) where trim(v) <> '';
    d := (p ->> 'days')::int;
    if t = '' or coalesce(cardinality(o), 0) not between 2 and 4 or d not in (1, 3, 7) or exists (select 1 from unnest(o) x where length(x) > 25) then raise exception 'BAD_POLL'; end if;
  elsif t = '' then raise exception 'EMPTY'; end if;
  insert into app.posts (id, author, kind, text, photo, filter, w, h, options, closes_at, invite) values (
    coalesce(pid, gen_random_uuid()), u, k, t, case when k = 'photo' then p ->> 'photo' end, coalesce(p ->> 'filter', 'Normal'),
    least(greatest((p ->> 'w')::int, 1), 10000), least(greatest((p ->> 'h')::int, 1), 10000), o,
    case when k = 'poll' then now() + make_interval(days => d) end, coalesce((p ->> 'invite')::boolean, false)) returning id into pid;
  return app.post_json(pid, u, null, now());
end $$;

create function public.edit_post(p_post uuid, p_text text, p_invite boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); k text;
begin
  select kind into k from app.posts where id = p_post and author = u;
  if k is null then raise exception 'NOT_FOUND'; end if;
  if k <> 'photo' and trim(p_text) = '' then raise exception 'EMPTY'; end if;
  update app.posts set text = trim(p_text), invite = p_invite where id = p_post;
end $$;

create function public.delete_post(p_post uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin delete from app.posts where id = p_post and author = u; end $$;

create function public.saw_hearts(p_post uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin update app.likes set told = true where post = p_post and not told and exists (select 1 from app.posts where id = p_post and author = u); end $$;

create function public.tap(p_what text, p_post uuid, p_on boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  if p_what not in ('likes', 'joins', 'reposts') then raise exception 'NOT_FOUND'; end if;
  if not p_on then execute format('delete from app.%I where post = $1 and user_id = $2', p_what) using p_post, u; return; end if;
  perform app.need_post(p_post, u);
  if p_what = 'joins' and not (select invite from app.posts where id = p_post) then raise exception 'NOT_FOUND'; end if;
  if p_what = 'reposts' and (select author = u from app.posts where id = p_post) then raise exception 'NOT_FOUND'; end if;
  execute format('insert into app.%I (post, user_id) values ($1, $2) on conflict do nothing', p_what) using p_post, u;
end $$;

create function public.vote(p_post uuid, p_choice int) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); x record;
begin
  perform app.need_post(p_post, u);
  select kind, options, closes_at into x from app.posts where id = p_post;
  if x.kind <> 'poll' or p_choice is null or p_choice not between 0 and cardinality(x.options) - 1 then raise exception 'NOT_FOUND'; end if;
  if x.closes_at < now() then raise exception 'CLOSED'; end if;
  insert into app.votes values (p_post, u, p_choice) on conflict (post, user_id) do update set choice = excluded.choice;
end $$;

create function public.add_comment(p_post uuid, p_text text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  perform app.need_post(p_post, u);
  if (select count(*) from app.comments where user_id = u and created_at > now() - interval '1 day') >= 300 then raise exception 'SLOW_DOWN'; end if;
  insert into app.comments (post, user_id, text) values (p_post, u, trim(p_text));
end $$;

create function public.delete_comment(p_comment uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin delete from app.comments c where c.id = p_comment and (c.user_id = u or exists (select 1 from app.posts where id = c.post and author = u)); end $$;

-- ---------------------------------------------------------------- people
create function public.person(p_handle text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid(); x uuid := app.by_handle(p_handle, u); f record;
begin
  select * into f from app.friendships where a = least(u, x) and b = greatest(u, x);
  return app.profile_json(x, u) || jsonb_build_object(
    'relation', case when x = u then 'me' when f.a is null then 'none' when f.status = 'friends' then 'friends' when f.asked_by = u then 'asked' else 'asking' end,
    'i_follow', case when f.status = 'friends' then case when u = f.a then f.a_follows else f.b_follows end end,
    'in_top8', exists (select 1 from app.top8 where user_id = u and friend_id = x));
end $$;

create function public.friends_list(p_handle text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid(); x uuid := case when p_handle is null then u else app.by_handle(p_handle, u) end;
begin
  if x <> u and not app.friends(x, u) then return jsonb_build_object('friends', '[]'::jsonb, 'top8', '[]'::jsonb); end if;
  return jsonb_build_object('top8', app.top8_json(x, u),
    'friends', (select coalesce(jsonb_agg(app.mini(q.them) || case when x = u then jsonb_build_object('seen', (select seen_at from app.profiles where id = q.them)) else '{}'::jsonb end order by (select lower(name) from app.profiles where id = q.them)), '[]') from app.pairs q where q.me = x and not app.hidden(u, q.them)))
   || case when x <> u then '{}'::jsonb else jsonb_build_object(
    'asking', (select coalesce(jsonb_agg(app.mini(asked_by) order by created_at desc), '[]') from app.friendships where status = 'pending' and u in (a, b) and asked_by <> u and not app.hidden(u, asked_by)),
    'asked', (select coalesce(jsonb_agg(app.mini(case when a = u then b else a end) || jsonb_build_object('at', created_at) order by created_at desc), '[]') from app.friendships where status = 'pending' and asked_by = u),
    'named', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by lower(name)), '[]') from app.named_friends where user_id = u),
    'blocked', (select coalesce(jsonb_agg(app.mini(blocked)), '[]') from app.blocks where blocker = u)) end;
end $$;

create function public.find_people(p_q text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid(); q text := lower(ltrim(trim(coalesce(p_q, '')), '@'));
begin
  if length(q) < 2 then return '[]'; end if;
  return (select coalesce(jsonb_agg(app.mini(id) || jsonb_build_object('relation',
      coalesce((select case when status = 'friends' then 'friends' when asked_by = u then 'asked' else 'asking' end from app.friendships where a = least(u, z.id) and b = greatest(u, z.id)), 'none')) order by name), '[]')
    from (select id, name from app.profiles p where id <> u and not app.hidden(u, id) and (starts_with(handle, q) or strpos(lower(name), q) > 0) order by name limit 20) z);
end $$;

create function public.ask_friend(p_handle text) returns text language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); x uuid := app.by_handle(p_handle, u); f record;
begin
  if x = u then raise exception 'NOT_FOUND'; end if;
  select * into f from app.friendships where a = least(u, x) and b = greatest(u, x) for update;
  if f.a is not null then
    if f.status = 'pending' and f.asked_by = x then update app.friendships set status = 'friends', created_at = now() where a = f.a and b = f.b; return 'friends'; end if;
    return case when f.status = 'friends' then 'friends' else 'asked' end;
  end if;
  if (select count(*) from app.friendships where asked_by = u and status = 'pending') >= 50 then raise exception 'SLOW_DOWN'; end if;
  insert into app.friendships (a, b, status, asked_by) values (least(u, x), greatest(u, x), 'pending', u);
  return 'asked';
end $$;

create function public.answer_friend(p_handle text, p_yes boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); x uuid := app.by_handle(p_handle, u);
begin
  if p_yes then update app.friendships set status = 'friends', created_at = now() where a = least(u, x) and b = greatest(u, x) and status = 'pending' and asked_by = x;
  else delete from app.friendships where a = least(u, x) and b = greatest(u, x) and status = 'pending' and asked_by = x; end if;
end $$;

-- Also cancels a request you sent.
create function public.unfriend(p_handle text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); x uuid := app.by_handle(p_handle, u);
begin
  delete from app.friendships where a = least(u, x) and b = greatest(u, x) and (status = 'friends' or asked_by = u);
  delete from app.top8 where (user_id = u and friend_id = x) or (user_id = x and friend_id = u);
end $$;

create function public.set_follow(p_handle text, p_on boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); x uuid := app.by_handle(p_handle, u);
begin
  update app.friendships set a_follows = case when a = u then p_on else a_follows end, b_follows = case when b = u then p_on else b_follows end
    where a = least(u, x) and b = greatest(u, x) and status = 'friends';
end $$;

create function public.set_top8(p_handles text[]) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  if cardinality(p_handles) > 8 then raise exception 'TOP8_FULL'; end if;
  delete from app.top8 where user_id = u;
  insert into app.top8 (user_id, friend_id, pos)
    select u, p.id, min(n)::int from unnest(p_handles) with ordinality t (h, n) join app.profiles p on p.handle = t.h where app.friends(u, p.id) group by p.id;
end $$;

create function public.add_name(p_name text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  if (select count(*) from app.named_friends where user_id = u) >= 200 then raise exception 'SLOW_DOWN'; end if;
  insert into app.named_friends (user_id, name) values (u, trim(p_name));
end $$;
create function public.remove_name(p_id uuid) returns void language sql security definer set search_path = '' as
$$ delete from app.named_friends where id = p_id and user_id = app.uid() $$;

-- ---------------------------------------------------------------- safety
create function public.block(p_handle text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); x uuid := app.by_handle(p_handle, u);
begin
  if x = u then raise exception 'NOT_FOUND'; end if;
  delete from app.friendships where a = least(u, x) and b = greatest(u, x);
  delete from app.top8 where (user_id = u and friend_id = x) or (user_id = x and friend_id = u);
  insert into app.blocks values (u, x) on conflict do nothing;
end $$;
create function public.unblock(p_handle text) returns void language sql security definer set search_path = '' as
$$ delete from app.blocks where blocker = app.uid() and blocked = (select id from app.profiles where handle = p_handle) $$;

create function public.report(p_reason text, p_post uuid default null, p_comment uuid default null, p_handle text default null) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); x uuid; pp uuid := p_post;
begin
  if (select count(*) from app.reports where reporter = u and created_at > now() - interval '1 day') >= 30 then raise exception 'SLOW_DOWN'; end if;
  if p_comment is not null then select user_id, post into x, pp from app.comments where id = p_comment; perform app.need_post(pp, u);
  elsif p_post is not null then perform app.need_post(p_post, u); select author into x from app.posts where id = p_post;
  else x := app.by_handle(p_handle, u); end if;
  insert into app.reports (reporter, about, post, comment, reason) values (u, x, pp, p_comment, trim(p_reason));
end $$;

create function app.need_owner() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid();
begin if not (select is_owner from app.profiles where id = u) then raise exception 'NOT_FOUND'; end if; return u; end $$;

create function public.reports_list() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.need_owner();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'at', r.created_at, 'reason', r.reason, 'from', app.mini(r.reporter), 'about', app.mini(r.about),
      'post', p.text, 'photo', p.photo, 'has_post', p.id is not null, 'comment', c.text) order by r.created_at), '[]')
    from app.reports r left join app.posts p on p.id = r.post left join app.comments c on c.id = r.comment where not r.done);
end $$;

create function public.settle_report(p_id uuid, p_action text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_owner(); r record;
begin
  select * into r from app.reports where id = p_id;
  if r.id is null then return; end if;
  update app.reports set done = true where id = p_id;
  if p_action = 'remove' then
    if r.comment is not null then delete from app.comments where id = r.comment; else delete from app.posts where id = r.post; end if;
  elsif p_action = 'ban' and r.about <> u then update app.profiles set banned = true where id = r.about; end if;
end $$;

create function public.set_invite_only(p_on boolean) returns void language plpgsql security definer set search_path = '' as
$$ begin perform app.need_owner(); update app.settings set invite_only = p_on where id; end $$;

-- ---------------------------------------------------------------- photos
-- Paths: a/<user id>/… profile photos and banners, p/<user id>/… post photos,
-- o/<user id>/… the full pictures behind cropped ones, which only their owner can open.
create function public.can_see_photo(p_name text) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid(); own text := split_part(p_name, '/', 2);
begin
  if own = u::text then return true; end if;
  if p_name like 'o/%' then return false; end if;
  if p_name like 'a/%' then return not app.hidden(u, own::uuid); end if;
  return exists (select 1 from app.posts where photo = p_name and (app.can_see(id, u)
    or (exists (select 1 from app.reports r where r.post = posts.id and not r.done) and (select is_owner from app.profiles where id = u))));
end $$;

create function public.can_add_photo(p_name text) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  return p_name ~ ('^[apo]/' || u || '/[a-z0-9-]{10,60}\.jpg$')
    and (select count(*) from storage.objects where bucket_id = 'photos' and name like '_/' || u || '/%') < 500;
end $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('photos', 'photos', false, 3145728, array['image/jpeg']) on conflict (id) do nothing;
create policy "rewind see photos" on storage.objects for select to authenticated using (bucket_id = 'photos' and public.can_see_photo(name));
create policy "rewind add photos" on storage.objects for insert to authenticated with check (bucket_id = 'photos' and public.can_add_photo(name));
create policy "rewind remove photos" on storage.objects for delete to authenticated using (bucket_id = 'photos' and split_part(name, '/', 2) = (select auth.uid())::text);

-- ---------------------------------------------------------------- who may call what
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' or (n.nspname = 'public' and p.proname in ('check_signup', 'who_invited', 'me', 'save_profile', 'new_invite', 'delete_account', 'feed', 'user_posts',
      'gallery', 'get_comments', 'new_post', 'edit_post', 'delete_post', 'tap', 'saw_hearts', 'vote', 'add_comment', 'delete_comment', 'person', 'friends_list', 'find_people', 'ask_friend',
      'answer_friend', 'unfriend', 'set_follow', 'set_top8', 'add_name', 'remove_name', 'block', 'unblock', 'report', 'reports_list', 'settle_report', 'set_invite_only', 'can_see_photo', 'can_add_photo'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.proname in ('check_signup', 'who_invited') then execute format('grant execute on function %s to anon', f.sig); end if;
  end loop;
end $$;
revoke all on all tables in schema app from public, anon, authenticated;
