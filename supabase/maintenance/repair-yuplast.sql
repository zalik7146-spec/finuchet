begin;
-- Restrict repair to the documented evidence. Exact source names stay on each row.
do $$
declare r record; model text; ids uuid[]; src uuid; dest uuid; op uuid;
begin
 for r in select * from (values
 ('2097','2026-11-18'::date,594738.00,7.03,'лпз210×148×40сц15секцийсалатовыйpp/pe/map','b6037522-2464-4885-939e-e72da724bb01'::uuid,'ae507668-a9be-4868-b266-506ef7312e01'::uuid),
 ('2104','2026-11-19'::date,800755.20,3.31,'лпз187×137×36брпрозрачныйpp/map','b6037522-2464-4885-939e-e72da724bb02'::uuid,'ae507668-a9be-4868-b266-506ef7312e02'::uuid)
 ) v(doc,day,total,price,prefix,destination,operation) loop
 if exists(select 1 from private.model_moves where id=r.operation) then continue; end if;
 select array_agg(l.id),min(l.raw_name),min(p.id::text)::uuid into ids,model,src
 from public.expense_items l join public.expenses e on e.id=l.expense_id join public.products p on p.id=l.product_id
 where lower(p.name)='контейнер пластиковый' and upper(e.vendor) ~ '(^|[^А-ЯA-Z])ЮПЛАСТ([^А-ЯA-Z]|$)' and e.document_number=r.doc and e.date=r.day and e.amount=r.total
 and p.unit='шт' and lower(trim(trailing '.' from l.doc_unit))='шт' and l.base_quantity=l.doc_quantity and l.line_total=l.base_quantity*r.price
 and (r.doc<>'2104' or l.base_quantity=241920)
 and lower(regexp_replace(translate(l.raw_name,'хХxX','××××'),'\s+','','g')) like r.prefix||'%';
 if cardinality(ids)=1 then
 perform private.move_lines(r.operation,src,r.destination,case when length(model)<=120 then model else r.prefix end,ids,'Упаковка → Контейнеры');
 end if;
 end loop;
end $$;
commit;
