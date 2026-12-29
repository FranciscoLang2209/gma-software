begin;
grant app_papa_executor to current_user with inherit true, set true;
grant create on schema app_private to app_papa_executor;

-- Un alta de custodio sin cuentas no cambia ninguna atribución histórica.
-- Mantener la prueba de restricciones, los triggers, el rollback y la revisión.
do $migration$
declare definition text;
begin
 select pg_get_functiondef('app_private.manage_model(text,text,uuid,jsonb,text,uuid,integer)'::regprocedure) into definition;
 if position('before_rows:=app_private.attribution_snapshot();' in definition)=0
    or position('after_rows:=app_private.attribution_snapshot();' in definition)=0 then
   raise exception 'Unexpected model revision';
 end if;
 definition:=replace(definition,'before_rows:=app_private.attribution_snapshot();',
   'before_rows:=case when entity=''custodians'' and target_id is null then ''[]''::jsonb else app_private.attribution_snapshot() end;');
 definition:=replace(definition,'after_rows:=app_private.attribution_snapshot();',
   'after_rows:=case when entity=''custodians'' and target_id is null then ''[]''::jsonb else app_private.attribution_snapshot() end;');
 execute definition;
end $migration$;

-- La partida se conserva una sola vez por original y mes, fuera de las cuentas.
create table app_private.addepar_pending (
 upload_id uuid primary key references app_private.import_uploads(id),
 period date not null,
 amount_usd numeric not null,
 scope_count integer not null check(scope_count>0)
);
alter table app_private.addepar_pending enable row level security;
alter table app_private.addepar_pending force row level security;
revoke all on app_private.addepar_pending from public,anon,authenticated,service_role;
grant select,insert on app_private.addepar_pending to app_papa_executor;
create policy addepar_read on app_private.addepar_pending for select to app_papa_executor
 using((select app_private.current_access()) in ('reader','admin'));
create policy addepar_write on app_private.addepar_pending for insert to app_papa_executor
 with check((select app_private.current_access())='admin');

create function app_private.published_addepar_pending(first_month date,last_month date) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('period',p.period,'amount',p.amount_usd::text) order by p.period),'[]'::jsonb)
 from app_private.addepar_pending p
 where app_private.current_access() in ('admin','reader') and p.period between first_month and last_month
 and (select count(*) from app_private.import_batches b join app_private.import_scopes s on s.active_batch_id=b.id
      where b.upload_id=p.upload_id and b.period=p.period and b.source='aum' and b.status='published')=p.scope_count
$$;
alter function app_private.published_addepar_pending(date,date) owner to app_papa_executor;
create function public.published_addepar_pending(first_month date,last_month date) returns jsonb
language sql stable security invoker set search_path='' as $$
 select app_private.published_addepar_pending(first_month,last_month)
$$;
revoke all on function app_private.published_addepar_pending(date,date),public.published_addepar_pending(date,date) from public,anon,service_role;
grant execute on function app_private.published_addepar_pending(date,date),public.published_addepar_pending(date,date) to authenticated;

-- Solo el renglón de control conocido, con autorización explícita. El saldo
-- completo y las cuentas se concilian antes de activar cualquier versión.
do $migration$
declare definition text;
begin
 select pg_get_functiondef('app_private.manage_historical(uuid,text,jsonb)'::regprocedure) into definition;
 if position('raise exception ''Addepar total mismatch''' in definition)=0
    or position('update app_private.import_uploads set status=''published''' in definition)=0 then
   raise exception 'Unexpected historical revision';
 end if;
 definition:=replace(definition,'if u.manifest->>''parserVersion''=''4'' then
   if (select count(*)', $check$if u.manifest->>'parserVersion'='4' then
   if u.manifest->'addepar' ? 'pending' then
    if u.options->'addepar'->'keepPending' is distinct from 'true'::jsonb
     or u.manifest->'addepar'->'pending'->'cells'->0->>'value' is distinct from 'No Holding Account'
     or coalesce(u.manifest->'addepar'->'pending'->'cells'->1->>'value','')<>''
     or coalesce(u.manifest->'addepar'->'pending'->'cells'->3->>'value','')<>''
     or u.manifest->'addepar'->'pending'->'cells'->2->>'kind' is distinct from 'n'
     or u.manifest->'addepar'->'pending'->'cells'->2->>'value' is null
     or (u.manifest->'addepar'->'pending'->>'number')::integer is distinct from (u.manifest->'addepar'->'total'->>'number')::integer-1
     or exists(select 1 from app_private.import_batches part join app_private.import_rows r on r.batch_id=part.id
        where part.upload_id=u.id and r.row_number=(u.manifest->'addepar'->'pending'->>'number')::integer)
     then raise exception 'Invalid unallocated Addepar balance'; end if;
   end if;
   if (select count(*)$check$);
 definition:=replace(definition,$old$) is distinct from (u.manifest->'addepar'->>'rowCount')::integer
    or (select sum(metric_total_usd) from app_private.import_batches where upload_id=u.id) is distinct from$old$,
 $new$) + (case when u.manifest->'addepar' ? 'pending' then 1 else 0 end) is distinct from (u.manifest->'addepar'->>'rowCount')::integer
    or (select sum(metric_total_usd) from app_private.import_batches where upload_id=u.id)
      + coalesce((u.manifest->'addepar'->'pending'->'cells'->2->>'value')::numeric,0) is distinct from$new$);
 definition:=replace(definition,$old$   update app_private.import_uploads set status='published'$old$,
 $new$   if u.manifest->>'parserVersion'='4' and u.manifest->'addepar' ? 'pending' then
    insert into app_private.addepar_pending(upload_id,period,amount_usd,scope_count)
     values(u.id,(u.manifest->'addepar'->>'period')::date,(u.manifest->'addepar'->'pending'->'cells'->2->>'value')::numeric,jsonb_array_length(reviewed));
   end if;
   update app_private.import_uploads set status='published'$new$);
 if position('Invalid unallocated Addepar balance' in definition)=0 or position('+ coalesce((u.manifest' in definition)=0 then
   raise exception 'Addepar revision mismatch';
 end if;
 execute definition;
end $migration$;
revoke create on schema app_private from app_papa_executor;
revoke app_papa_executor from current_user granted by current_user;
notify pgrst,'reload schema';
commit;
