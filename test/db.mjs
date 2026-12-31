// A stand-in for Supabase: real Postgres (in memory) plus the bits of auth and storage the schema relies on.
import {PGlite} from '@electric-sql/pglite';import fs from 'fs';
export const make=async()=>{const db=new PGlite();
await db.exec(`create role anon nologin;create role authenticated nologin;create role service_role nologin;
create schema auth;create table auth.users(id uuid primary key default gen_random_uuid(),email text unique,pw text,raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.uid',true),'')::uuid$$;
grant usage on schema auth to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;
create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text,primary key(bucket_id,name));alter table storage.objects enable row level security;
grant usage on schema storage to anon,authenticated;grant all on storage.objects to anon,authenticated;
alter default privileges in schema public grant execute on functions to anon,authenticated;alter default privileges in schema public grant all on tables to anon,authenticated;`);
for(const f of['schema','messages'])await db.exec(fs.readFileSync(new URL(`../supabase/${f}.sql`,import.meta.url),'utf8'));
let q=Promise.resolve();
const as=(uid,sql,args=[])=>{const r=q.then(()=>db.transaction(async t=>{await t.query(`select set_config('request.uid',$1,true)`,[uid||'']);await t.exec(`set local role ${uid?'authenticated':'anon'}`);return(await t.query(sql,args)).rows}));q=r.catch(()=>{});return r};
const signup=async(email,pw,meta)=>{const r=q.then(async()=>(await db.query('insert into auth.users(email,pw,raw_user_meta_data) values($1,$2,$3) returning id',[email,pw,meta])).rows[0].id);q=r.catch(()=>{});return r};
return{db,as,signup}};
