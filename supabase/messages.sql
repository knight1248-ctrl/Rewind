-- Rewind: private messages between two friends. NOT LIVE YET.
-- Run this once on the live database when messages are ready to turn on, before publishing the site that uses it.
create table app.messages (
  id uuid primary key default gen_random_uuid(),
  sender uuid not null references app.profiles (id) on delete cascade,
  receiver uuid not null references app.profiles (id) on delete cascade,
  text text not null check (length(text) between 1 and 1000),
  created_at timestamptz not null default clock_timestamp(),
  seen_at timestamptz,
  check (sender <> receiver)
);
create index on app.messages (least(sender, receiver), greatest(sender, receiver), created_at desc);
create index on app.messages (receiver, sender) where seen_at is null;
create index on app.messages (sender, created_at desc);
alter table app.messages enable row level security;
revoke all on app.messages from public, anon, authenticated;

-- A reported message keeps a copy of its words, because nobody but the two people can open the chat itself.
alter table app.reports add column quote text check (length(quote) <= 1000);

-- Every chat you're in, latest first. Blocked people drop out. Someone who is no longer a friend stays, read only.
create function public.chats() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  return (select coalesce(jsonb_agg(app.mini(them) || jsonb_build_object('text', left(text, 120), 'mine', sender = u, 'at', created_at,
      'unread', (select count(*) from app.messages n where n.receiver = u and n.sender = z.them and n.seen_at is null)) order by created_at desc), '[]')
    from (select distinct on (m.them) m.* from (select case when sender = u then receiver else sender end as them, sender, text, created_at from app.messages where u in (sender, receiver)) m
      where not app.hidden(u, m.them) order by m.them, m.created_at desc) z);
end $$;

-- One chat, 50 messages at a time. Opening it marks what they sent you as read.
create function public.chat(p_handle text, p_before timestamptz default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); x uuid := app.by_handle(p_handle, u);
begin
  if x = u then raise exception 'NOT_FOUND'; end if;
  if not app.friends(x, u) and not exists (select 1 from app.messages where (sender = u and receiver = x) or (sender = x and receiver = u)) then raise exception 'NOT_FOUND'; end if;
  update app.messages set seen_at = now() where receiver = u and sender = x and seen_at is null;
  return jsonb_build_object('who', app.mini(x), 'can_send', app.friends(x, u),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'text', text, 'mine', sender = u, 'at', created_at, 'seen', sender = u and seen_at is not null) order by created_at desc), '[]')
      from (select * from app.messages where least(sender, receiver) = least(u, x) and greatest(sender, receiver) = greatest(u, x)
        and (p_before is null or created_at < p_before) order by created_at desc limit 50) z));
end $$;

create function public.send_message(p_handle text, p_text text, p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); x uuid := app.by_handle(p_handle, u);
begin
  if exists (select 1 from app.messages where id = p_id and sender = u) then return; end if;   -- a retry after a slow connection
  if x = u or not app.friends(x, u) then raise exception 'NOT_FRIENDS'; end if;
  if coalesce(trim(p_text), '') = '' then raise exception 'EMPTY'; end if;
  if (select count(*) from app.messages where sender = u and created_at > now() - interval '1 day') >= 500 then raise exception 'SLOW_DOWN'; end if;
  insert into app.messages (id, sender, receiver, text) values (coalesce(p_id, gen_random_uuid()), u, x, trim(p_text));
end $$;

-- Takes your own message back for both people.
create function public.unsend_message(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin delete from app.messages where id = p_id and sender = u; end $$;

create function public.unread_messages() returns int language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid();
begin return (select count(*) from app.messages where receiver = u and seen_at is null and not app.hidden(u, sender)); end $$;

create function public.report_message(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); m record;
begin
  if (select count(*) from app.reports where reporter = u and created_at > now() - interval '1 day') >= 30 then raise exception 'SLOW_DOWN'; end if;
  select * into m from app.messages where id = p_id and receiver = u;
  if m.id is null then raise exception 'NOT_FOUND'; end if;
  insert into app.reports (reporter, about, reason, quote) values (u, m.sender, trim(p_reason), m.text);
end $$;

create or replace function public.reports_list() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.need_owner();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'at', r.created_at, 'reason', r.reason, 'from', app.mini(r.reporter), 'about', app.mini(r.about),
      'post', p.text, 'photo', p.photo, 'has_post', p.id is not null, 'comment', c.text, 'message', r.quote) order by r.created_at), '[]')
    from app.reports r left join app.posts p on p.id = r.post left join app.comments c on c.id = r.comment where not r.done);
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('chats', 'chat', 'send_message', 'unsend_message', 'unread_messages', 'report_message', 'reports_list')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
