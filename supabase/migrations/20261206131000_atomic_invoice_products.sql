begin;

-- Временные id черновика сопоставляются с уже существующими карточками в той же транзакции.
create function private.stage_invoice_products(input jsonb, out ids jsonb, out inserted uuid[])
language plpgsql security invoker set search_path = '' as $$
declare candidate jsonb; draft_id uuid; selected public.products; created uuid; label text;
begin
  ids := '{}'::jsonb;
  inserted := '{}'::uuid[];
  for candidate in select value from jsonb_array_elements(input) order by lower(btrim(value->>'name')) loop
    draft_id := (candidate->>'id')::uuid;
    label := btrim(candidate->>'name');
    insert into public.products (name, unit) values (label, candidate->>'unit')
      on conflict (lower(btrim(name))) do nothing returning id into created;
    if created is not null then inserted := array_append(inserted, created); end if;
    select * into strict selected from public.products where lower(btrim(name)) = lower(label);
    if selected.unit <> (candidate->>'unit') then
      raise exception 'У товара «%» уже другая базовая единица. Откройте справочник и проверьте позицию.', label;
    end if;
    ids := ids || jsonb_build_object(draft_id::text, selected.id::text);
  end loop;
end;
$$;
revoke all on function private.stage_invoice_products(jsonb) from public, anon;
grant execute on function private.stage_invoice_products(jsonb) to authenticated;

create function private.resolve_invoice_products(items jsonb, ids jsonb) returns jsonb
language sql immutable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(case when ids ? (line->>'product_id')
    then jsonb_set(line, '{product_id}', ids->(line->>'product_id'))
    else line end order by n), '[]'::jsonb)
  from jsonb_array_elements(items) with ordinality as item(line, n);
$$;
revoke all on function private.resolve_invoice_products(jsonb, jsonb) from public, anon;
grant execute on function private.resolve_invoice_products(jsonb, jsonb) to authenticated;

create function public.save_invoice_batch(items jsonb, new_products jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare mapping jsonb; staged uuid[]; resolved jsonb;
begin
  if not (select private.is_member()) then raise exception 'Нет доступа к реестру'; end if;
  select ids, inserted into mapping, staged from private.stage_invoice_products(new_products);
  select coalesce(jsonb_agg(jsonb_set(item, '{lines}', private.resolve_invoice_products(item->'lines', mapping)) order by n), '[]'::jsonb)
    into resolved from jsonb_array_elements(items) with ordinality as payload(item, n);
  perform public.insert_invoice_batch(resolved);
  -- Повторный импорт может завершиться без добавления строки. Временный товар
  -- удаляется внутри транзакции, пока его ещё не видят другие пользователи.
  delete from public.products p where p.id = any(staged)
    and not exists (select 1 from public.expense_items l where l.product_id = p.id);
end;
$$;
revoke all on function public.save_invoice_batch(jsonb, jsonb) from public, anon;
grant execute on function public.save_invoice_batch(jsonb, jsonb) to authenticated;

create function public.save_invoice_edit(doc uuid, header jsonb, items jsonb, expected jsonb, new_products jsonb, expected_updated_at timestamptz)
returns void language plpgsql security invoker set search_path = '' as $$
declare mapping jsonb; staged uuid[];
begin
  if not (select private.is_member()) then raise exception 'Нет доступа к реестру'; end if;
  select ids, inserted into mapping, staged from private.stage_invoice_products(new_products);
  perform 1 from public.expenses e where e.id = doc and e.updated_at = expected_updated_at and e.archived_at is null for update;
  if not found then raise exception 'Документ изменён другим участником. Откройте его заново.'; end if;
  perform public.edit_invoice(doc, header, private.resolve_invoice_products(items, mapping), expected);
  delete from public.products p where p.id = any(staged)
    and not exists (select 1 from public.expense_items l where l.product_id = p.id);
end;
$$;
revoke all on function public.save_invoice_edit(uuid, jsonb, jsonb, jsonb, jsonb, timestamptz) from public, anon;
grant execute on function public.save_invoice_edit(uuid, jsonb, jsonb, jsonb, jsonb, timestamptz) to authenticated;

commit;
