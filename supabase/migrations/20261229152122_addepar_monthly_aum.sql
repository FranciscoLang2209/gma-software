begin;
grant app_papa_executor to current_user with inherit true, set true;
grant create on schema app_private to app_papa_executor;
create or replace function app_private.manage_historical(target_id uuid, operation text, input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u app_private.import_uploads; b app_private.import_batches; p jsonb; c jsonb; s uuid; child uuid;
 actual jsonb; expected jsonb; token uuid; children jsonb; reviewed jsonb; active uuid;
begin
 if app_private.current_access() is distinct from 'admin' then raise insufficient_privilege using message='Enabled administrator required'; end if;
 if input is null or jsonb_typeof(input)<>'object' or octet_length(input::text)>8388608 then raise exception 'Invalid request'; end if;
 perform pg_advisory_xact_lock(71482026);
 if operation='begin' then
  select * into u from app_private.import_uploads where id=target_id for update;
  if found then
   if (u.file_name,u.file_hash,u.file_size,u.options,u.manifest) is distinct from
    (input->>'file_name',input->>'file_hash',(input->>'file_size')::integer,input->'options',input->'manifest') then raise exception 'Retry does not match original request'; end if;
  else
   if (input->>'file_size')::integer not between 1 and 2097152 or length(input->>'file_name')>200
    or input->>'file_name' !~* '\.(xlsx|csv)$' or coalesce(input->'options'->>'source','') not in ('aum','revenue')
    or coalesce(input->'manifest'->>'parserVersion','') not in ('2','3','4')
    or jsonb_typeof(input->'manifest'->'partitions') is distinct from 'array'
    or jsonb_array_length(input->'manifest'->'partitions')>1024
    or jsonb_typeof(input->'manifest'->'errors') is distinct from 'array'
    or jsonb_typeof(input->'manifest'->'unroutable') is distinct from 'array'
    or input->'manifest'->>'sheet' is distinct from input->'options'->>'sheet' then raise exception 'Invalid historical input'; end if;
   if (select coalesce(sum(jsonb_array_length(part_doc->'coordinates')),0) from jsonb_array_elements(input->'manifest'->'partitions') part_doc)
     +jsonb_array_length(input->'manifest'->'unroutable')+jsonb_array_length(coalesce(input->'manifest'->'excludedRows','[]'))>25000 then raise exception 'Segment by complete scopes: maximum 25000 rows'; end if;
   if exists(select 1 from jsonb_array_elements(input->'manifest'->'partitions') part_doc group by part_doc->>'period',coalesce(part_doc->>'custodianId',input->'options'->>'custodianId') having count(*)>1) then raise exception 'Repeated partition'; end if;
   if exists(select 1 from (
    select coord->>'sheet' sheet,coord->>'row' row_no from jsonb_array_elements(input->'manifest'->'partitions') part_doc,jsonb_array_elements(part_doc->'coordinates') coord
    union all select r->>'sheet',r->>'row' from jsonb_array_elements(input->'manifest'->'unroutable') r
    union all select input->'manifest'->>'sheet',r->>'number' from jsonb_array_elements(coalesce(input->'manifest'->'excludedRows','[]')) r
   ) coords group by sheet,row_no having count(*)>1) then raise exception 'Repeated upload coordinate'; end if;
   if input->'manifest'->>'parserVersion' in ('3','4') then
    if input->'options'->'multiCustodian' is distinct from 'true'::jsonb
      or jsonb_typeof(input->'manifest'->'excludedRows') is distinct from 'array'
      or (jsonb_array_length(input->'manifest'->'excludedRows')>0 and coalesce(length(btrim(input->'manifest'->>'exclusionReason')),0)<3)
      or exists(select 1 from jsonb_array_elements(input->'manifest'->'partitions') part where
        not exists(select 1 from app_private.custodians cust where cust.id=(part->>'custodianId')::uuid and cust.code=part->>'custodianCode' and cust.active)) then
      raise exception 'Invalid reviewed routing';
    end if;
    if input->'manifest'->>'parserVersion'='4' then
     if input->'options'->>'source' is distinct from 'aum' or input->'options'->>'sheet' is distinct from 'Portfolio View'
       or input->'options'->'addepar'->'confirmed' is distinct from 'true'::jsonb
       or jsonb_typeof(input->'options'->'addepar'->'institutions') is distinct from 'array'
       or jsonb_typeof(input->'options'->'addepar'->'withoutInstitution') is distinct from 'array'
       or jsonb_array_length(input->'manifest'->'excludedRows')<>0
       or jsonb_typeof(input->'manifest'->'addepar') is distinct from 'object'
       or input->'manifest'->'addepar'->>'period' is null
       or exists(select 1 from jsonb_array_elements(input->'manifest'->'partitions') part
        where part->>'period' is distinct from input->'manifest'->'addepar'->>'period')
       or exists(select 1 from jsonb_array_elements(input->'options'->'addepar'->'institutions') item
         group by item->>'name' having count(*)<>1 or nullif(btrim(item->>'name'),'') is null)
       or exists(select 1 from jsonb_array_elements(input->'options'->'addepar'->'institutions') item
         where not exists(select 1 from app_private.custodians c where c.code=item->>'code' and c.active))
       then raise exception 'Invalid Addepar routing'; end if;
    elsif input->'options' ? 'addepar' then raise exception 'Invalid format'; end if;
    if input->'options'->>'source'='aum' and (input->'manifest'->>'parserVersion'='3' or input->'options' ? 'references') and (
      jsonb_typeof(input->'options'->'references') is distinct from 'object'
      or coalesce(input->'options'->'references'->>'fileHash','') !~ '^[0-9a-f]{64}$'
      or coalesce((input->'options'->'references'->>'fileSize')::integer,0) not between 1 and 2097152
      or jsonb_typeof(input->'options'->'references'->'pairs') is distinct from 'array') then
      raise exception 'REF evidence required';
    end if;
   elsif input->'options'->>'source'<>'aum' or input->'options' ? 'addepar' then raise exception 'Legacy history only supports AUM';
   end if;
   insert into app_private.import_uploads(id,file_name,file_hash,file_size,storage_object_path,options,manifest,created_by)
    values(target_id,input->>'file_name',input->>'file_hash',(input->>'file_size')::integer,
    target_id::text||'/original.'||lower(right(input->>'file_name',strpos(reverse(input->>'file_name'),'.')-1)),input->'options',input->'manifest',app_private.session_user_id()) returning * into u;
   for p in select value from jsonb_array_elements(u.manifest->'partitions') order by value->>'period',value->>'custodianId' loop
    if p->>'period' !~ '^(19[0-9]{2}|20[0-9]{2}|21[0-9]{2}|2200)-(0[1-9]|1[0-2])-01$'
     or jsonb_array_length(p->'coordinates') not between 1 and 5000
     or jsonb_array_length(p->'coordinates') is distinct from (p->'summary'->>'rowCount')::integer then raise exception 'Invalid partition'; end if;
    for c in select value from jsonb_array_elements(p->'coordinates') loop
     if c->>'sheet' is distinct from u.options->>'sheet' or (c->>'row')::integer<2 or c->>'fingerprint' !~ '^[0-9a-f]{64}$' then raise exception 'Invalid coordinate'; end if;
    end loop;
    insert into app_private.import_scopes(source,period,custodian_id,created_by)
     values(u.options->>'source',(p->>'period')::date,coalesce(p->>'custodianId',u.options->>'custodianId')::uuid,app_private.session_user_id()) on conflict(source,period,custodian_id) do nothing;
    select id into strict s from app_private.import_scopes where source=u.options->>'source' and period=(p->>'period')::date and custodian_id=coalesce(p->>'custodianId',u.options->>'custodianId')::uuid for update;
    child:=gen_random_uuid();
    insert into app_private.import_batches(id,scope_id,source,period,custodian_id,version,idempotency_key,storage_object_path,
     file_name_original,file_sha256,file_size_bytes,parsing_conventions,preparation_only,created_by,upload_id)
     select child,s,u.options->>'source',(p->>'period')::date,coalesce(p->>'custodianId',u.options->>'custodianId')::uuid,coalesce(max(version),0)+1,target_id,u.storage_object_path,
      u.file_name,u.file_hash,u.file_size,jsonb_build_object('options',jsonb_build_object('addepar',u.manifest->>'parserVersion'='4','source',u.options->>'source','sheet',u.options->>'sheet','numericFormat',u.options->>'numericFormat','delimiter',u.options->>'delimiter',
       'period',p->>'period','custodianId',coalesce(p->>'custodianId',u.options->>'custodianId'),'custodianCode',coalesce(p->>'custodianCode',u.options->>'custodianCode'))),true,app_private.session_user_id(),target_id
     from app_private.import_batches where scope_id=s;
   end loop;
  end if;
 elsif operation not in ('inspect','review','publish') then raise exception 'Unknown operation';
 end if;
 select * into strict u from app_private.import_uploads where id=target_id for update;
 if operation in ('review','publish') then
  if u.status='published' then return jsonb_build_object('id',u.id,'status','published'); end if;
  if jsonb_array_length(u.manifest->'errors')<>0 or jsonb_array_length(u.manifest->'unroutable')<>0
   or jsonb_array_length(u.manifest->'partitions')=0 then raise exception 'Historical upload has blocking errors'; end if;
  if u.manifest->>'parserVersion'='4' then
   if (select count(*) from app_private.import_rows r join app_private.import_batches part on part.id=r.batch_id where part.upload_id=u.id) is distinct from (u.manifest->'addepar'->>'rowCount')::integer
    or (select sum(metric_total_usd) from app_private.import_batches where upload_id=u.id) is distinct from (u.manifest->'addepar'->>'sum')::numeric
    or round((u.manifest->'addepar'->>'sum')::numeric,2) is distinct from round((u.manifest->'addepar'->>'reported')::numeric,2)
    or (u.manifest->'addepar'->>'reported')::numeric is null then raise exception 'Addepar total mismatch'; end if;
  end if;
  reviewed:='[]';
  for p in select value from jsonb_array_elements(u.manifest->'partitions') order by value->>'period',value->>'custodianId' loop
   select * into strict b from app_private.import_batches where upload_id=u.id and period=(p->>'period')::date and custodian_id=coalesce(p->>'custodianId',u.options->>'custodianId')::uuid for update;
   select active_batch_id into active from app_private.import_scopes where id=b.scope_id for update;
   if b.status<>'ready' or b.review is null or b.blocking_error_count<>0 or b.errors<>'[]' or b.row_count=0 then raise exception 'Review every partition before publication'; end if;
   if active is distinct from (b.review->>'expected_active_id')::uuid then raise exception 'Active version changed; review again'; end if;
   select coalesce(jsonb_agg(jsonb_build_object('sheet',r.sheet_name,'row',r.row_number,'fingerprint',r.cell_metadata->>'fingerprint') order by r.row_number),'[]') into actual
    from app_private.import_rows r where r.batch_id=b.id;
   select jsonb_agg(value order by (value->>'row')::integer) into expected from jsonb_array_elements(p->'coordinates');
   if actual is distinct from expected or (b.totals-'processed') is distinct from p->'summary'
    or (select sum((cell_metadata->>'amount')::numeric) from app_private.import_rows where batch_id=b.id) is distinct from b.metric_total_usd
    or exists(select 1 from app_private.import_rows where batch_id=b.id and (status<>'valid' or errors<>'[]')) then raise exception 'Prepared rows differ from frozen manifest'; end if;
   reviewed:=reviewed||jsonb_build_array(jsonb_build_object('id',b.id,'token',b.review->>'token','active',active));
  end loop;
  if operation='review' then
   if input->'confirm_all' is distinct from 'true'::jsonb then raise exception 'Confirm every complete monthly snapshot and replacement'; end if;
   token:=gen_random_uuid();
   update app_private.import_uploads set status='ready',review=jsonb_build_object('token',token,'children',reviewed,'actor',app_private.session_user_id()) where id=u.id;
  else
   if u.status<>'ready' or input->>'token' is distinct from u.review->>'token' or reviewed is distinct from u.review->'children' then raise exception 'Review token required for complete upload'; end if;
   update app_private.import_uploads set status='publishing' where id=u.id;
   for b in select * from app_private.import_batches where upload_id=u.id order by period,custodian_id loop
    perform app_private.publish_import(b.id,(b.review->>'expected_active_id')::uuid,app_private.session_user_id());
   end loop;
   update app_private.import_uploads set status='published',published_at=clock_timestamp() where id=u.id;
  end if;
 end if;
 select * into strict u from app_private.import_uploads where id=target_id;
 -- La conciliación completa se ejecuta al revisar el hijo, no cientos de veces en el resumen.
 -- La comparación revisada es inmutable; la versión activa se comprueba con un JOIN actual.
 select coalesce(jsonb_agg(jsonb_build_object('id',batch.id,'period',batch.period,'custodian_id',batch.custodian_id,'version',batch.version,
  'status',case when batch.status='published' and scope.active_batch_id is distinct from batch.id then 'superseded' else batch.status end,
  'processed',coalesce((batch.totals->>'processed')::integer,0),'rows',batch.row_count,'errors',batch.blocking_error_count,
  'comparison',coalesce(batch.review->'comparison','{}'::jsonb)||jsonb_build_object(
   'source',batch.source,'period',batch.period,'custodian_id',batch.custodian_id,
   'file',jsonb_build_object('rows',batch.row_count,'values',batch.metric_value_count,'total',batch.metric_total_usd::text),
   'candidate',coalesce(batch.review->'comparison'->'candidate',jsonb_build_object('rows',0,'values',0,'total',null)),
   'active',case when active_batch.id is not null then jsonb_build_object('id',active_batch.id,'version',active_batch.version,
     'rows',active_batch.row_count,'values',active_batch.metric_value_count,'total',active_batch.metric_total_usd::text,'sha256',active_batch.file_sha256) end,
   'row_changes',coalesce(batch.review->'comparison'->'row_changes',jsonb_build_object('added',null,'removed',null)),
   'same_file',coalesce(active_batch.file_sha256=batch.file_sha256,false),
   'pending',batch.review is null or (batch.status<>'published' and (batch.review->>'expected_active_id')::uuid is distinct from scope.active_batch_id)))
  order by batch.period,batch.custodian_id),'[]') into children
 from app_private.import_batches batch join app_private.import_scopes scope on scope.id=batch.scope_id
 left join app_private.import_batches active_batch on active_batch.id=scope.active_batch_id
 where batch.upload_id=u.id;
 return jsonb_build_object('upload',to_jsonb(u),'children',children);
end $$;

-- Addepar aporta un único identificador. Se conserva el contrato anterior para los demás lotes.
create or replace function app_private.import_references(b app_private.import_batches,r app_private.import_rows)
returns table(namespace text, original text) language sql immutable set search_path='' as $$
 select h,app_private.import_cell(b,r,h) from unnest(case
 when b.source='aum' and b.upload_id is not null and b.parsing_conventions->'options'->'addepar'='true'::jsonb then array['Holding Account Number']
 when b.source='aum' then array['Holding Account Number','Account Number bd_REV']
 when b.source='fa' then array['ACC # Addepar','ACCOUNT'] else array['ACCOUNT'] end) h
$$;

-- Verificar el alcance contra la selección congelada, incluso en RPC directo.
create or replace function app_private.guard_upload_row() returns trigger language plpgsql set search_path='' as $$
declare b app_private.import_batches; u app_private.import_uploads; institution text; holding text; code text;
begin
 select * into strict b from app_private.import_batches where id=new.batch_id;
 if b.upload_id is null then return new; end if;
 select * into strict u from app_private.import_uploads where id=b.upload_id;
 if not exists(select 1 from jsonb_array_elements(u.manifest->'partitions') p,
   jsonb_array_elements(p->'coordinates') c where (p->>'period')::date=b.period and coalesce(p->>'custodianId',u.options->>'custodianId')::uuid=b.custodian_id and c->>'sheet'=new.sheet_name
    and (c->>'row')::integer=new.row_number and c->>'fingerprint'=new.cell_metadata->>'fingerprint')
   or new.cell_metadata->>'period' is distinct from b.period::text then raise exception 'Row outside frozen manifest'; end if;
 if u.manifest->>'parserVersion'='4' then
   holding:=new.original_cells->>'1';
   institution:=new.original_cells->>'2';
   code:=b.parsing_conventions->'options'->>'custodianCode';
   if nullif(btrim(holding),'') is null or lower(regexp_replace(btrim(holding),'\s+',' ','g')) in ('total','no holding account')
      or new.cell_metadata->>'account' is distinct from holding
      or (new.original_cells->>'3')::numeric is distinct from (new.cell_metadata->>'amount')::numeric
      or new.original_cells->>'3' is null or new.row_number<5
      or new.row_number>=(u.manifest->'addepar'->'total'->>'number')::integer then
     raise exception 'Invalid Addepar position';
   end if;
   if nullif(btrim(institution),'') is null then
     if not exists(select 1 from jsonb_array_elements(u.options->'addepar'->'withoutInstitution') m
        where m->>'holding'=holding and m->>'code'=code)
        or (select count(*) from app_private.account_identifiers where source='aum' and namespace='Holding Account Number'
          and value_original=holding and resolution_status='resolved')<>1
        or not exists(select 1 from app_private.account_identifiers where source='aum' and namespace='Holding Account Number'
          and value_original=holding and resolution_status='resolved' and custodian_id=b.custodian_id)
     then raise exception 'Missing institution without unique AUM identity'; end if;
   elsif not exists(select 1 from jsonb_array_elements(u.options->'addepar'->'institutions') m
     where m->>'name'=institution and m->>'code'=code) then raise exception 'Invalid Addepar institution'; end if;
 end if;
 return new;
end $$;

-- El flujo manual no puede asignar una fila Addepar a otra cuenta por nombre
-- ni usar como destino un UUID de Revenue sin un par REF acreditado.
create function app_private.guard_addepar_identity() returns trigger language plpgsql set search_path='' as $$
declare b app_private.import_batches; u app_private.import_uploads; r app_private.import_rows; holding text;
begin
 select * into strict b from app_private.import_batches where id=new.batch_id;
 if b.parsing_conventions->'options'->'addepar' is distinct from 'true'::jsonb or b.upload_id is null then return new; end if;
 select * into strict u from app_private.import_uploads where id=b.upload_id;
 select * into strict r from app_private.import_rows where id=new.source_row_id;
 holding:=r.original_cells->>'1';
 if jsonb_array_length(u.manifest->'unroutable')<>0 or jsonb_array_length(u.manifest->'errors')<>0
    or exists(select 1 from app_private.import_batches part where part.upload_id=u.id and part.status not in ('needs_resolution','ready'))
    or app_private.import_cell(b,r,'Holding Account Number') is distinct from holding
    or app_private.import_cell(b,r,'Value (USD)') is distinct from r.original_cells->>'3'
    or exists(select 1 from app_private.account_identifiers i where i.account_id=new.account_id and i.source='aum'
      and i.namespace='Holding Account Number' and i.resolution_status='resolved' and i.value_original<>holding)
    or exists(select 1 from app_private.account_identifiers i where i.account_id=new.account_id and i.source='revenue'
      and i.resolution_status='resolved' and not exists(select 1 from app_private.account_identifiers prior
        where prior.account_id=i.account_id and prior.source='aum' and prior.namespace='Holding Account Number'
        and prior.value_original=holding and prior.resolution_status='resolved' and prior.source_row_id is distinct from r.id)
      and not exists(select 1 from jsonb_array_elements(u.options->'references'->'pairs') p
        where p->>'holding'=holding and p->>'account'=i.value_original and p->>'custodianCode'=b.parsing_conventions->'options'->>'custodianCode'))
 then raise exception 'Addepar identity requires a valid scope and evidence'; end if;
 return new;
end $$;
revoke all on function app_private.guard_addepar_identity() from public,anon,service_role;
grant execute on function app_private.guard_addepar_identity() to app_papa_executor;
create trigger guard_addepar_identity before insert or update on app_private.row_resolutions
 for each row execute function app_private.guard_addepar_identity();

create or replace function app_private.resolve_historical_aum(target_id uuid,child_id uuid,evidence text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u app_private.import_uploads; b app_private.import_batches; r app_private.import_rows;
 holding text; external_account text; custodian_code text; ref_row integer; destinations uuid[]; destination uuid;
 audit_evidence text; processed integer; result jsonb;
begin
 if app_private.current_access() is distinct from 'admin' then raise insufficient_privilege using message='Enabled administrator required'; end if;
 if coalesce(length(btrim(evidence)),0)<10 or length(evidence)>1500 then raise exception 'Evidence required (10-1500 characters)'; end if;
 perform pg_advisory_xact_lock(71482026);
 select * into strict u from app_private.import_uploads where id=target_id for update;
 select * into strict b from app_private.import_batches where id=child_id and upload_id=u.id for update;
 if u.options->>'source' is distinct from 'aum' or b.source<>'aum' or u.status<>'preparing'
  or u.options->'multiCustodian' is distinct from 'true'::jsonb
  or (u.manifest->>'parserVersion'<>'4' and jsonb_typeof(u.options->'references'->'pairs') is distinct from 'array')
  or b.status not in ('needs_resolution','ready') or b.blocking_error_count<>0 or b.errors<>'[]'
  or jsonb_array_length(u.manifest->'errors')<>0 or jsonb_array_length(u.manifest->'unroutable')<>0
  or exists(select 1 from jsonb_array_elements(u.manifest->'partitions') p where (p->'summary'->>'blockingErrors')::integer>0)
  then raise exception 'Complete valid AUM and REF preparation required'; end if;
 select p->>'custodianCode' into strict custodian_code from jsonb_array_elements(u.manifest->'partitions')p
  where (p->>'period')::date=b.period and (p->>'custodianId')::uuid=b.custodian_id;
 for r in select row_data.* from app_private.import_rows row_data
  where row_data.batch_id=b.id and not exists(select 1 from app_private.row_resolutions x where x.source_row_id=row_data.id)
  order by row_data.row_number limit 50 loop
  if r.status<>'valid' or r.errors<>'[]' then raise exception 'Row has blocking errors'; end if;
  holding:=app_private.import_cell(b,r,'Holding Account Number');
  external_account:=app_private.import_cell(b,r,'Account Number bd_REV');
  if nullif(btrim(holding),'') is null then raise exception 'Missing reference'; end if;
  if u.manifest->>'parserVersion'='4' then
   select p->>'account' into external_account from jsonb_array_elements(u.options->'references'->'pairs')p
    where p->>'holding'=holding and p->>'custodianCode'=custodian_code;
   if external_account is null then
    if exists(select 1 from jsonb_array_elements(u.options->'references'->'pairs')p where p->>'holding'=holding)
     then raise exception 'REF and institution disagree'; end if;
    select i.account_id into destination from app_private.account_identifiers i
     where i.custodian_id=b.custodian_id and i.resolution_status='resolved' and i.source='aum'
      and i.namespace='Holding Account Number' and i.value_original=holding;
    audit_evidence:=evidence||E'\nAddepar · '||u.file_hash||' · '||r.sheet_name||' · fila '||r.row_number::text||' · '||custodian_code||' · Holding Account Number';
    perform app_private.manage_import(b.id,'resolve',jsonb_build_object('row_id',r.id,'custodian_id',b.custodian_id,
     'account_id',destination,'evidence',audit_evidence));
    continue;
   end if;
  end if;
  if nullif(btrim(external_account),'') is null then raise exception 'Missing reference'; end if;
  select min((p->>'row')::integer) into ref_row from jsonb_array_elements(u.options->'references'->'pairs')p
   where p->>'holding'=holding and p->>'account'=external_account
   and lower(regexp_replace(btrim(p->>'custodianCode'),'\s+',' ','g'))=lower(regexp_replace(btrim(custodian_code),'\s+',' ','g'));
  if ref_row is null or exists(select 1 from jsonb_array_elements(u.options->'references'->'pairs')p
   where lower(regexp_replace(btrim(p->>'custodianCode'),'\s+',' ','g'))=lower(regexp_replace(btrim(custodian_code),'\s+',' ','g'))
   and ((p->>'holding'=holding and p->>'account'<>external_account) or (p->>'account'=external_account and p->>'holding'<>holding)))
   then raise exception 'REF pair missing or ambiguous; resolve explicitly'; end if;
  select array_agg(distinct i.account_id) into destinations from app_private.account_identifiers i
   where i.custodian_id=b.custodian_id and i.resolution_status='resolved' and (
    (i.source='revenue' and i.namespace='ACCOUNT' and i.value_original=external_account)
    or (i.source='aum' and i.namespace='Holding Account Number' and i.value_original=holding)
    or (i.source='aum' and i.namespace='Account Number bd_REV' and i.value_original=external_account));
  if cardinality(destinations)>1 then raise exception 'References belong to conflicting accounts; preserve existing identities'; end if;
  destination:=destinations[1];
  audit_evidence:=evidence||E'\nREF original SHA-256 '||(u.options->'references'->>'fileHash')||' · hoja '
   ||(u.options->'references'->>'sheet')||' · fila '||ref_row::text
   ||'. Par literal ACC # Addepar / ACCOUNT y custodio; Account Number bd_REV corresponde a ACCOUNT de Revenue por confirmación del dueño.';
  if audit_evidence is null or length(audit_evidence)>2000 then raise exception 'Invalid REF evidence'; end if;
  result:=app_private.manage_import(b.id,'resolve',jsonb_build_object('row_id',r.id,'custodian_id',b.custodian_id,
   'account_id',destination,'evidence',audit_evidence));
  destination:=(result->>'account_id')::uuid;
  if u.manifest->>'parserVersion'='4' and not exists(select 1 from app_private.account_identifiers where source='aum' and namespace='Account Number bd_REV'
   and custodian_id=b.custodian_id and value_original=external_account and resolution_status='resolved') then
   insert into app_private.account_identifiers(account_id,custodian_id,source,namespace,value_original,resolution_status,evidence,source_row_id,created_by)
    values(destination,b.custodian_id,'aum','Account Number bd_REV',external_account,'resolved',audit_evidence,r.id,app_private.session_user_id());
  end if;
  -- Registrar también la equivalencia REV acreditada por REF para evitar cuentas nuevas en futuras cargas.
  if not exists(select 1 from app_private.account_identifiers where source='revenue' and namespace='ACCOUNT'
   and custodian_id=b.custodian_id and value_original=external_account and resolution_status='resolved') then
   insert into app_private.account_identifiers(account_id,custodian_id,source,namespace,value_original,resolution_status,evidence,source_row_id,created_by)
    values(destination,b.custodian_id,'revenue','ACCOUNT',external_account,'resolved',audit_evidence,r.id,app_private.session_user_id());
  end if;
 end loop;
 select count(*) into processed from app_private.row_resolutions where batch_id=b.id;
 return jsonb_build_object('processed',processed,'total',b.row_count,'done',processed=b.row_count);
end $$;

revoke create on schema app_private from app_papa_executor;
revoke app_papa_executor from current_user granted by current_user;
commit;
