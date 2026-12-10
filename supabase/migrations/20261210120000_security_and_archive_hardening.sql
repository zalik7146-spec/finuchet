begin;

-- Перенос внутренних RPC-операций в закрытую схему private и защита метаданных расходов.
create or replace function private.replace_expense_items(target_expense uuid, lines jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  delete from public.expense_items where expense_id = target_expense;
  insert into public.expense_items (id, expense_id, position, raw_name, product_id, doc_quantity, doc_unit, base_quantity, line_total, meta)
  select coalesce((l->>'id')::uuid, gen_random_uuid()), target_expense,
         coalesce((l ->> 'position')::int, 0),
         l ->> 'raw_name',
         nullif(l ->> 'product_id', '')::uuid,
         (l ->> 'doc_quantity')::numeric,
         coalesce(l ->> 'doc_unit', ''),
         (l ->> 'base_quantity')::numeric,
         (l ->> 'line_total')::numeric,
         coalesce(l->'meta', '{}'::jsonb)
    from jsonb_array_elements(coalesce(lines, '[]'::jsonb)) as l;
end;
$$;

create or replace function private.insert_invoice_batch(items jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item jsonb;
  doc uuid;
  duplicate public.expenses;
  source_key text;
  suffix constant text := '-line-split';
  split_roots text[] := array[]::text[];
begin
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
    if item->>'import_key' is not null and btrim(item->>'document_number') <> '' then
      perform pg_advisory_xact_lock(hashtextextended((item->>'date') || ':' || lower(btrim(item->>'document_number')), 0));
      select * into duplicate from public.expenses e where e.date = (item->>'date')::date
        and lower(btrim(e.document_number)) = lower(btrim(item->>'document_number'))
        and case when nullif(e.vendor_inn, '') is not null and nullif(item->>'vendor_inn', '') is not null
          then e.vendor_inn = item->>'vendor_inn'
          else lower(btrim(e.vendor)) = lower(btrim(item->>'vendor')) end
        and e.source_hash is distinct from item->>'source_hash' limit 1;
      if found then
        if regexp_replace(item->>'import_key', '-line-split$', '') = any(split_roots) then
          raise exception 'Документ уже зарегистрирован из другого источника. Откройте его для сверки.';
        end if;
        if duplicate.amount = (item->>'amount')::numeric then continue; end if;
        raise exception 'Этот документ уже зарегистрирован с другой суммой';
      end if;
    end if;
    insert into public.expenses(date, amount, category_id, category_name, vendor, vendor_inn, description, document_number, source_type, source_file_name, ai_confidence, is_purchase, source_hash, import_key)
    values((item->>'date')::date, (item->>'amount')::numeric, item->>'category_id', item->>'category_name', item->>'vendor', item->>'vendor_inn', item->>'description', item->>'document_number', item->>'source_type', item->>'source_file_name', item->>'ai_confidence', (item->>'is_purchase')::boolean, item->>'source_hash', item->>'import_key')
    on conflict(import_key) do nothing returning id into doc;
    if doc is null and regexp_replace(item->>'import_key', '-line-split$', '') = any(split_roots) then
      raise exception 'Документ уже загружен. Откройте реестр для сверки.';
    end if;
    if doc is not null then perform private.replace_expense_items(doc, item->'lines'); end if;
  end loop;
end;
$$;

create or replace function private.edit_invoice(doc uuid, header jsonb, items jsonb, expected jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_rows jsonb;
  expected_rows jsonb;
begin
  perform 1 from public.expenses where id = doc for update;
  if not found then raise exception 'Документ уже изменён'; end if;
  perform 1 from public.expense_items where expense_id = doc order by id for update;
  select coalesce(jsonb_agg(to_jsonb(l) - 'created_at' - 'expense_id' order by id), '[]') into current_rows from public.expense_items l where expense_id = doc;
  select coalesce(jsonb_agg(x order by x->>'id'), '[]') into expected_rows from jsonb_array_elements(expected) x;
  if current_rows <> expected_rows then raise exception 'Строки изменены другим участником. Откройте документ заново'; end if;
  update public.expenses
  set date = (header->>'date')::date,
      amount = (header->>'amount')::numeric,
      category_id = header->>'category_id',
      category_name = header->>'category_name',
      vendor = header->>'vendor',
      vendor_inn = header->>'vendor_inn',
      description = header->>'description',
      document_number = header->>'document_number',
      is_purchase = (header->>'is_purchase')::boolean
  where id = doc;
  perform private.replace_expense_items(doc, items);
end;
$$;

revoke all on function private.replace_expense_items(uuid, jsonb), private.insert_invoice_batch(jsonb), private.edit_invoice(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function private.replace_expense_items(uuid, jsonb), private.insert_invoice_batch(jsonb), private.edit_invoice(uuid, jsonb, jsonb, jsonb) to authenticated;

create or replace function public.save_invoice_batch(items jsonb, new_products jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  mapping jsonb;
  staged uuid[];
  resolved jsonb;
begin
  if not (select private.is_member()) then raise exception 'Нет доступа к реестру'; end if;
  select ids, inserted into mapping, staged from private.stage_invoice_products(new_products);
  select coalesce(jsonb_agg(jsonb_set(item, '{lines}', private.resolve_invoice_products(item->'lines', mapping)) order by n), '[]'::jsonb)
    into resolved from jsonb_array_elements(items) with ordinality as payload(item, n);
  perform private.insert_invoice_batch(resolved);
  delete from public.products p where p.id = any(staged)
    and not exists (select 1 from public.expense_items l where l.product_id = p.id);
end;
$$;

create or replace function public.save_invoice_edit(doc uuid, header jsonb, items jsonb, expected jsonb, new_products jsonb, expected_updated_at timestamptz)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  mapping jsonb;
  staged uuid[];
begin
  if not (select private.is_member()) then raise exception 'Нет доступа к реестру'; end if;
  select ids, inserted into mapping, staged from private.stage_invoice_products(new_products);
  perform 1 from public.expenses e where e.id = doc and e.updated_at = expected_updated_at and e.archived_at is null for update;
  if not found then raise exception 'Документ изменён другим участником. Откройте его заново.'; end if;
  perform private.edit_invoice(doc, header, private.resolve_invoice_products(items, mapping), expected);
  delete from public.products p where p.id = any(staged)
    and not exists (select 1 from public.expense_items l where l.product_id = p.id);
end;
$$;

revoke all on function public.replace_expense_items(uuid, jsonb), public.insert_invoice_batch(jsonb), public.edit_invoice(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;

-- Серверная фиксация created_by и received_by_email.
create or replace function private.guard_expense_metadata()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.created_by := old.created_by;
  if new.received_at is distinct from old.received_at then
    if new.received_at is null then
      new.received_by_email := '';
    else
      new.received_by_email := lower(coalesce(auth.jwt() ->> 'email', ''));
    end if;
  else
    new.received_by_email := old.received_by_email;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_expense_metadata() from public, anon, authenticated;

drop trigger if exists guard_expense_metadata on public.expenses;
create trigger guard_expense_metadata
before update on public.expenses
for each row execute function private.guard_expense_metadata();

-- Проверка наличия товара в архивных документах без раскрытия самих архивных строк.
create or replace function public.product_has_archived_lines(target_product uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.is_member(), false) and exists (
    select 1
    from public.expense_items l
    join public.expenses e on e.id = l.expense_id
    where l.product_id = target_product
      and e.archived_at is not null
  );
$$;

revoke all on function public.product_has_archived_lines(uuid) from public, anon;
grant execute on function public.product_has_archived_lines(uuid) to authenticated;

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'storage'
      and table_name = 'buckets'
      and column_name = 'allowed_mime_types'
  ) then
    update storage.buckets
    set allowed_mime_types = array[
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ]
    where id = 'invoice-originals';
  end if;
end;
$$;

commit;
