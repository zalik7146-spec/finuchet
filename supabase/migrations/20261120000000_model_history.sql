begin;
alter table public.expenses add column if not exists vendor_inn text check (vendor_inn is null or vendor_inn='' or vendor_inn ~ '^([0-9]{10}|[0-9]{12})$');
alter table public.expense_items add column if not exists meta jsonb not null default '{}';
create table if not exists private.model_moves (
  id uuid primary key, source uuid not null, target uuid not null, rows_before jsonb not null,
  source_before text[] not null, source_after text[] not null, target_before text[] not null, target_after text[] not null,
  category_hint text, created_model boolean not null, actor uuid default auth.uid(), moved_at timestamptz not null default now(),
  undone_at timestamptz, undone_by uuid
);
revoke all on private.model_moves from public, authenticated, anon;

create or replace function private.move_lines(op uuid, src uuid, dest uuid, title text, ids uuid[], category_hint text default null)
returns void language plpgsql set search_path='' as $$
declare
 s public.products; t public.products; fresh boolean; snapshot jsonb; names text[]; sa text[]; ta text[]; prior private.model_moves;
begin
 if op is null or src=dest or coalesce(cardinality(ids),0)=0 then raise exception 'Некорректный перенос'; end if;
 perform pg_advisory_xact_lock(hashtextextended(op::text,0));
 select * into prior from private.model_moves where id=op;
 if found then
   if prior.source<>src or prior.target<>dest or prior.undone_at is not null or
     (select array_agg((x->>'id')::uuid order by (x->>'id')::uuid) from jsonb_array_elements(prior.rows_before)x)
       is distinct from (select array_agg(i order by i) from unnest(ids)i) then raise exception 'Конфликт операции'; end if;
   return;
 end if;
 perform 1 from public.products where id in(src,dest) order by id for update;
 select * into strict s from public.products where id=src;
 select * into t from public.products where id=dest;
 fresh := not found;
 if fresh then insert into public.products(id,name,unit) values(dest,title,s.unit) returning * into t; end if;
 if t.unit<>s.unit then raise exception 'Единицы моделей различаются'; end if;
 perform 1 from public.expense_items where id=any(ids) order by id for update;
 select jsonb_agg(to_jsonb(l) order by l.id),array_agg(distinct raw_name) into snapshot,names
 from public.expense_items l where id=any(ids) and product_id=src;
 if coalesce(jsonb_array_length(snapshot),0)<>cardinality(ids) then raise exception 'Привязка уже изменилась'; end if;
 update public.expense_items set product_id=dest,meta=meta||jsonb_build_object('confirmed',true,'moveId',op)||case when category_hint is not null and coalesce(meta->>'category','')='' then jsonb_build_object('category',category_hint) else '{}'::jsonb end where id=any(ids);
 select array(select a from unnest(s.aliases)a where not(a=any(names)) or exists(select 1 from public.expense_items where product_id=src and raw_name=a)) into sa;
 select array(select distinct a from unnest(t.aliases||names)a where a<>t.name order by a) into ta;
 update public.products set aliases=sa where id=src;
 update public.products set aliases=ta where id=dest;
 insert into private.model_moves(id,source,target,rows_before,source_before,source_after,target_before,target_after,created_model,category_hint)
 values(op,src,dest,snapshot,s.aliases,sa,t.aliases,ta,fresh,category_hint);
end $$;
revoke all on function private.move_lines(uuid,uuid,uuid,text,uuid[],text) from public,anon,authenticated;

create or replace function public.split_model(op uuid,src uuid,dest uuid,title text,ids uuid[])
returns void language plpgsql security definer set search_path='' as $$
begin
 if not coalesce(private.is_member(),false) then raise exception 'Нет доступа'; end if;
 perform private.move_lines(op,src,dest,title,ids);
end $$;

create or replace function private.undo_move(op uuid) returns void language plpgsql set search_path='' as $$
declare m private.model_moves; changed int;
begin
 select * into strict m from private.model_moves where id=op for update;
 if m.undone_at is not null then return; end if;
 perform 1 from public.products where id in(m.source,m.target) order by id for update;
 if (select aliases from public.products where id=m.source) is distinct from m.source_after or
    (select aliases from public.products where id=m.target) is distinct from m.target_after then raise exception 'Названия уже изменены'; end if;
 update public.expense_items l set product_id=m.source,meta=x->'meta' from jsonb_array_elements(m.rows_before)x
 where l.id=(x->>'id')::uuid and l.product_id=m.target and (to_jsonb(l)-'meta'-'product_id'-'created_at')=(x-'meta'-'product_id'-'created_at') and l.meta=((x->'meta')||jsonb_build_object('confirmed',true,'moveId',op)||case when m.category_hint is not null and coalesce(x->'meta'->>'category','')='' then jsonb_build_object('category',m.category_hint) else '{}'::jsonb end);
 get diagnostics changed=row_count;
 if changed<>jsonb_array_length(m.rows_before) then raise exception 'Строки уже изменены'; end if;
 update public.products set aliases=m.source_before where id=m.source;
 update public.products set aliases=m.target_before where id=m.target;
 -- A model may have been renamed or used since the split; preserve its card.
 update private.model_moves set undone_at=now(),undone_by=auth.uid() where id=op;
end $$;
revoke all on function private.undo_move(uuid) from public,anon,authenticated;
create or replace function public.undo_model_split(op uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if not coalesce(private.is_member(),false) then raise exception 'Нет доступа'; end if;
 perform private.undo_move(op);
end $$;
create or replace function public.model_moves_for(model uuid) returns table(id uuid,actor uuid,moved_at timestamptz)
language sql stable security definer set search_path='' as $$
 select m.id,m.actor,m.moved_at from private.model_moves m where private.is_member() and model in(m.source,m.target) and m.undone_at is null order by m.moved_at desc
$$;
revoke all on function public.split_model(uuid,uuid,uuid,text,uuid[]),public.undo_model_split(uuid),public.model_moves_for(uuid) from public,anon;
grant execute on function public.split_model(uuid,uuid,uuid,text,uuid[]),public.undo_model_split(uuid),public.model_moves_for(uuid) to authenticated;
create or replace function public.replace_expense_items(target_expense uuid, lines jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  delete from public.expense_items where expense_id = target_expense;
  insert into public.expense_items (id, expense_id, position, raw_name, product_id, doc_quantity, doc_unit, base_quantity, line_total, meta)
  select coalesce((l->>'id')::uuid,gen_random_uuid()), target_expense,
         coalesce((l ->> 'position')::int, 0),
         l ->> 'raw_name',
         nullif(l ->> 'product_id', '')::uuid,
         (l ->> 'doc_quantity')::numeric,
         coalesce(l ->> 'doc_unit', ''),
         (l ->> 'base_quantity')::numeric,
         (l ->> 'line_total')::numeric, coalesce(l->'meta','{}'::jsonb)
    from jsonb_array_elements(coalesce(lines, '[]'::jsonb)) as l;
end;
$$;
commit;
begin;
alter table public.expenses add column if not exists source_hash text, add column if not exists import_key text;
create unique index if not exists invoice_import_key_idx on public.expenses(import_key);
create or replace function public.insert_invoice_batch(items jsonb) returns void language plpgsql security invoker set search_path='' as $$
declare item jsonb; doc uuid; duplicate public.expenses;
begin
 for item in select * from jsonb_array_elements(items) loop
  if item->>'import_key' is not null and btrim(item->>'document_number')<>'' then
   perform pg_advisory_xact_lock(hashtextextended((item->>'date')||':'||lower(btrim(item->>'document_number')),0));
   select * into duplicate from public.expenses e where e.date=(item->>'date')::date
    and lower(btrim(e.document_number))=lower(btrim(item->>'document_number'))
    and case when nullif(e.vendor_inn,'') is not null and nullif(item->>'vendor_inn','') is not null then e.vendor_inn=item->>'vendor_inn' else lower(btrim(e.vendor))=lower(btrim(item->>'vendor')) end
    and e.source_hash is distinct from item->>'source_hash' limit 1;
   if found then
    if duplicate.amount=(item->>'amount')::numeric then continue; end if;
    raise exception 'Этот документ уже зарегистрирован с другой суммой';
   end if;
  end if;
  insert into public.expenses(date,amount,category_id,category_name,vendor,vendor_inn,description,document_number,source_type,source_file_name,ai_confidence,is_purchase,source_hash,import_key)
  values((item->>'date')::date,(item->>'amount')::numeric,item->>'category_id',item->>'category_name',item->>'vendor',item->>'vendor_inn',item->>'description',item->>'document_number',item->>'source_type',item->>'source_file_name',item->>'ai_confidence',(item->>'is_purchase')::boolean,item->>'source_hash',item->>'import_key')
  on conflict(import_key) do nothing returning id into doc;
  if doc is not null then perform public.replace_expense_items(doc,item->'lines'); end if;
 end loop;
end $$;
revoke all on function public.insert_invoice_batch(jsonb) from public,anon;
grant execute on function public.insert_invoice_batch(jsonb) to authenticated;
commit;

begin;
create or replace function public.edit_invoice(doc uuid,header jsonb,items jsonb,expected jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare current_rows jsonb; expected_rows jsonb;
begin
 perform 1 from public.expenses where id=doc for update;
 if not found then raise exception 'Документ уже изменён'; end if;
 perform 1 from public.expense_items where expense_id=doc order by id for update;
 select coalesce(jsonb_agg(to_jsonb(l)-'created_at'-'expense_id' order by id),'[]') into current_rows from public.expense_items l where expense_id=doc;
 select coalesce(jsonb_agg(x order by x->>'id'),'[]') into expected_rows from jsonb_array_elements(expected)x;
 if current_rows<>expected_rows then raise exception 'Строки изменены другим участником. Откройте документ заново'; end if;
 update public.expenses set date=(header->>'date')::date,amount=(header->>'amount')::numeric,
 category_id=header->>'category_id',category_name=header->>'category_name',vendor=header->>'vendor',vendor_inn=header->>'vendor_inn',
 description=header->>'description',document_number=header->>'document_number',is_purchase=(header->>'is_purchase')::boolean where id=doc;
 perform public.replace_expense_items(doc,items);
end $$;
revoke all on function public.edit_invoice(uuid,jsonb,jsonb,jsonb) from public,anon;
grant execute on function public.edit_invoice(uuid,jsonb,jsonb,jsonb) to authenticated;
commit;

begin;
create or replace function private.model_text(value text) returns text immutable strict language sql set search_path='' as $$
 select regexp_replace(regexp_replace(lower(btrim(value)),'([0-9])\s*[хx×]\s*(?=[0-9])','\1×','g'),'\s+',' ','g')
$$;
revoke all on function private.model_text(text) from public,anon,authenticated;

-- Conservative repair candidates: an existing specific model exactly matches the
-- complete supplier description. A contaminated destination is never accepted.
create or replace view private.exact_model_candidates as
select l.id,l.product_id as source,dest.id as target,l.raw_name,e.vendor,e.date,e.document_number
from public.expense_items l join public.products src on src.id=l.product_id
join public.expenses e on e.id=l.expense_id
join public.products dest on private.model_text(dest.name)=private.model_text(l.raw_name)
where src.id<>dest.id and src.unit=dest.unit and lower(btrim(l.doc_unit,'. '))=dest.unit
and l.doc_quantity=l.base_quantity and l.meta->>'confirmed' is distinct from 'true'
and private.model_text(dest.name) ~ '([0-9]+×[0-9]+|[0-9]+[.,]?[0-9]*\s*%|мука.*(в/с|сорт)|филе.*(охлажд|заморож))'
and not exists(select 1 from public.products other where other.id<>dest.id and private.model_text(other.name)=private.model_text(dest.name))
and not exists(select 1 from unnest(dest.aliases) a where private.model_text(a)<>private.model_text(dest.name))
and not exists(select 1 from public.expense_items other where other.product_id=dest.id and private.model_text(other.raw_name)<>private.model_text(dest.name))
and exists(select 1 from public.expense_items other where other.product_id=src.id and private.model_text(other.raw_name)<>private.model_text(l.raw_name));
revoke all on private.exact_model_candidates from public,anon,authenticated;
alter table private.model_moves add column if not exists job text;
commit;
