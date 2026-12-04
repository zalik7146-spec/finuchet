begin;
create or replace function public.insert_invoice_batch(items jsonb) returns void language plpgsql security invoker set search_path='' as $$
declare
  item jsonb;
  doc uuid;
  duplicate public.expenses;
  source_key text;
  suffix constant text := '-line-split';
  split_roots text[] := array[]::text[];
begin
 -- Serialize normal imports and two-part imports for the same source item.
 for source_key in
   select distinct regexp_replace(value->>'import_key', '-line-split$', '') as root
   from jsonb_array_elements(items)
   where value->>'import_key' is not null
   order by root
 loop
   perform pg_advisory_xact_lock(hashtextextended('invoice-import:' || source_key, 0));
   if exists (select 1 from jsonb_array_elements(items) where value->>'import_key' = source_key || suffix) then
     if not exists (select 1 from jsonb_array_elements(items) where value->>'import_key' = source_key)
       or exists (select 1 from public.expenses where import_key in (source_key, source_key || suffix)) then
       raise exception 'Документ уже загружен или передан без второй части. Откройте реестр для сверки.';
     end if;
     split_roots := array_append(split_roots, source_key);
   end if;
 end loop;

 for item in select * from jsonb_array_elements(items) loop
  if item->>'import_key' is not null and btrim(item->>'document_number')<>'' then
   perform pg_advisory_xact_lock(hashtextextended((item->>'date')||':'||lower(btrim(item->>'document_number')),0));
   select * into duplicate from public.expenses e where e.date=(item->>'date')::date
    and lower(btrim(e.document_number))=lower(btrim(item->>'document_number'))
    and case when nullif(e.vendor_inn,'') is not null and nullif(item->>'vendor_inn','') is not null then e.vendor_inn=item->>'vendor_inn' else lower(btrim(e.vendor))=lower(btrim(item->>'vendor')) end
    and e.source_hash is distinct from item->>'source_hash' limit 1;
   if found then
    if regexp_replace(item->>'import_key', '-line-split$', '') = any(split_roots) then
      raise exception 'Документ уже зарегистрирован из другого источника. Откройте его для сверки.';
    end if;
    if duplicate.amount=(item->>'amount')::numeric then continue; end if;
    raise exception 'Этот документ уже зарегистрирован с другой суммой';
   end if;
  end if;
  insert into public.expenses(date,amount,category_id,category_name,vendor,vendor_inn,description,document_number,source_type,source_file_name,ai_confidence,is_purchase,source_hash,import_key)
  values((item->>'date')::date,(item->>'amount')::numeric,item->>'category_id',item->>'category_name',item->>'vendor',item->>'vendor_inn',item->>'description',item->>'document_number',item->>'source_type',item->>'source_file_name',item->>'ai_confidence',(item->>'is_purchase')::boolean,item->>'source_hash',item->>'import_key')
  on conflict(import_key) do nothing returning id into doc;
  if doc is null and regexp_replace(item->>'import_key', '-line-split$', '') = any(split_roots) then
    raise exception 'Документ уже загружен. Откройте реестр для сверки.';
  end if;
  if doc is not null then perform public.replace_expense_items(doc,item->'lines'); end if;
 end loop;
end $$;
revoke all on function public.insert_invoice_batch(jsonb) from public,anon;
grant execute on function public.insert_invoice_batch(jsonb) to authenticated;
commit;
