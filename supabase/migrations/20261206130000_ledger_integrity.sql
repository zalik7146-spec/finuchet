begin;

alter table public.members add column role text not null default 'member' check (role in ('owner', 'member'));
-- Один существующий участник уже был единственным управляющим. Для нескольких
-- владельца выбирает оператор миграции по подтверждённому адресу.
update public.members set role = 'owner' where (select count(*) from public.members) = 1;

create function private.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.members
    where email = lower(auth.jwt()->>'email') and role = 'owner'
  );
$$;
revoke all on function private.is_owner() from public, anon;
grant execute on function private.is_owner() to authenticated;

drop policy "members: участники добавляют" on public.members;
drop policy "members: участники удаляют других" on public.members;
create policy "owner adds members" on public.members for insert to authenticated
  with check ((select private.is_owner()) and role = 'member');
create policy "owner removes members" on public.members for delete to authenticated
  using ((select private.is_owner()) and role = 'member');

alter table public.expenses add column archived_at timestamptz, add column archived_by uuid;
alter table public.expenses add constraint expenses_archive_pair check ((archived_at is null) = (archived_by is null));
create index expenses_archive_idx on public.expenses (archived_at desc, id) where archived_at is not null;
create index expenses_source_hash_active_idx on public.expenses (source_hash)
  where source_hash is not null and archived_at is null;

drop policy "expenses: участники читают" on public.expenses;
drop policy "expenses: участники создают" on public.expenses;
drop policy "expenses: участники изменяют" on public.expenses;
drop policy "expenses: участники удаляют" on public.expenses;
revoke delete on public.expenses from authenticated;
create policy "active invoices and owner archive" on public.expenses for select to authenticated
  using ((select private.is_member()) and (archived_at is null or (select private.is_owner())));
create policy "members insert active invoices" on public.expenses for insert to authenticated
  with check ((select private.is_member()) and created_by = (select auth.uid()) and archived_at is null);
create policy "members edit invoices and owner archives" on public.expenses for update to authenticated
  using ((select private.is_member()) and (archived_at is null or (select private.is_owner())))
  with check ((select private.is_member()) and (archived_at is null or (select private.is_owner())));

do $$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists invoice_original_read on storage.objects';
    execute $policy$
      create policy invoice_original_read on storage.objects for select to authenticated
      using (
        bucket_id = 'invoice-originals' and (select private.is_member())
        and ((select private.is_owner()) or exists (
          select 1 from public.expenses e where e.source_hash = storage.objects.name and e.archived_at is null
        ))
      )
    $policy$;
  end if;
end;
$$;

create function public.set_invoice_archived(doc uuid, archived boolean) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if not (select private.is_owner()) then raise exception 'Архивом управляет владелец реестра'; end if;
  update public.expenses
  set archived_at = case when archived then coalesce(archived_at, now()) else null end,
      archived_by = case when archived then coalesce(archived_by, auth.uid()) else null end,
      category_name = case when archived then category_name else
        (select c.name from public.categories c where c.id = category_id) end
  where id = doc and (archived_at is not null) is distinct from archived;
  if not found and not exists (select 1 from public.expenses where id = doc) then
    raise exception 'Документ не найден';
  end if;
end;
$$;
revoke all on function public.set_invoice_archived(uuid, boolean) from public, anon;
grant execute on function public.set_invoice_archived(uuid, boolean) to authenticated;

create function private.guard_archived_header() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (old.archived_at is not null or new.archived_at is not null) and
    (to_jsonb(new) - array['archived_at','archived_by','updated_at','category_name']) <>
    (to_jsonb(old) - array['archived_at','archived_by','updated_at','category_name']) then
    raise exception 'Восстановите документ перед редактированием';
  end if;
  return new;
end;
$$;
create trigger archive_header_guard before update on public.expenses
for each row execute function private.guard_archived_header();

drop policy "expense_items: участники читают" on public.expense_items;
create policy "member reads visible invoice lines" on public.expense_items for select to authenticated
  using (exists (select 1 from public.expenses e where e.id = expense_id));

-- Защищает позиции также при переносе моделей через старые функции SECURITY DEFINER.
create function private.guard_archived_line() returns trigger
language plpgsql security definer set search_path = '' as $$
declare old_doc uuid; new_doc uuid;
begin
  if tg_op <> 'INSERT' then old_doc := old.expense_id; end if;
  if tg_op <> 'DELETE' then new_doc := new.expense_id; end if;
  perform 1 from public.expenses where id in (old_doc, new_doc) order by id for share;
  if exists (select 1 from public.expenses where id in (old_doc, new_doc) and archived_at is not null) then
    raise exception 'Позиции архивного документа сохранены для истории';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function private.guard_archived_line() from public, anon, authenticated;
create trigger archive_line_guard before insert or update or delete on public.expense_items
for each row execute function private.guard_archived_line();

create table public.ledger_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid,
  actor_email text,
  entity text not null,
  row_key text not null,
  operation text not null,
  before_data jsonb,
  after_data jsonb
);
alter table public.ledger_audit enable row level security;
revoke all on public.ledger_audit from public, anon, authenticated;
grant select on public.ledger_audit to authenticated;
create policy "owner reads ledger audit" on public.ledger_audit for select to authenticated
  using ((select private.is_owner()));

create function private.log_ledger_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare before_row jsonb; after_row jsonb; kind text;
begin
  if tg_op <> 'INSERT' then before_row := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then after_row := to_jsonb(new); end if;
  kind := lower(tg_op);
  if tg_table_name = 'expenses' and tg_op = 'UPDATE' then
    if before_row->>'archived_at' is null and after_row->>'archived_at' is not null then kind := 'archive'; end if;
    if before_row->>'archived_at' is not null and after_row->>'archived_at' is null then kind := 'restore'; end if;
  end if;
  insert into public.ledger_audit(actor, actor_email, entity, row_key, operation, before_data, after_data)
    values (auth.uid(), auth.jwt()->>'email', tg_table_name,
      coalesce(after_row->>'id', before_row->>'id', after_row->>'email', before_row->>'email'),
      kind, before_row, after_row);
  return null;
end;
$$;
revoke all on function private.log_ledger_change() from public, anon, authenticated;
create trigger audit_expenses after insert or update or delete on public.expenses for each row execute function private.log_ledger_change();
create trigger audit_lines after insert or update or delete on public.expense_items for each row execute function private.log_ledger_change();
create trigger audit_members after insert or update or delete on public.members for each row execute function private.log_ledger_change();
create trigger audit_products after insert or update or delete on public.products for each row execute function private.log_ledger_change();
create trigger audit_categories after insert or update or delete on public.categories for each row execute function private.log_ledger_change();

-- Актуальное направление при записи и единая транзакция переименования.
create function private.invoice_category_name() returns trigger
language plpgsql set search_path = '' as $$
declare canonical text;
begin
  select name into canonical from public.categories where id = new.category_id for share nowait;
  if found then new.category_name := canonical; end if;
  return new;
exception when lock_not_available then
  raise exception 'Направление обновляется. Повторите сохранение через несколько секунд.';
end;
$$;
create trigger canonical_invoice_category before insert or update of category_id, category_name on public.expenses
for each row execute function private.invoice_category_name();
create function private.sync_category_name() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.name is distinct from new.name then
    update public.expenses set category_name = new.name where category_id = new.id and archived_at is null;
  end if;
  return null;
end;
$$;
create trigger sync_category_name after update of name on public.categories
for each row execute function private.sync_category_name();
update public.expenses e set category_name = c.name from public.categories c
  where e.category_id = c.id and e.category_name is distinct from c.name;

alter table public.products drop constraint products_aliases_check;
alter table public.products add constraint products_aliases_check check (cardinality(aliases) <= 500);

create or replace function public.merge_products(from_id uuid, into_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare source public.products; target public.products; combined text[];
begin
  if from_id = into_id then raise exception 'Нельзя объединить товар сам с собой'; end if;
  perform 1 from public.products where id in (from_id, into_id) order by id for update;
  select * into source from public.products where id = from_id;
  select * into target from public.products where id = into_id;
  if source.id is null or target.id is null then raise exception 'Одна из карточек товаров отсутствует'; end if;
  if source.unit <> target.unit then raise exception 'Сначала согласуйте единицы товаров'; end if;
  select coalesce(array_agg(spelling order by first_seen), '{}') into combined
  from (
    select distinct on (lower(btrim(a))) btrim(a) as spelling, n as first_seen
    from unnest(target.aliases || source.aliases || array[source.name]) with ordinality as words(a,n)
    where nullif(btrim(a), '') is not null and lower(btrim(a)) <> lower(btrim(target.name))
    order by lower(btrim(a)), n
  ) names;
  if cardinality(combined) > 500 then raise exception 'Слишком много названий. Удалите неподтверждённые варианты перед объединением'; end if;
  update public.expense_items set product_id = into_id where product_id = from_id;
  update public.products set aliases = combined where id = into_id;
  delete from public.products where id = from_id;
end;
$$;

commit;
