-- Read-only audit. A spelling difference is a review candidate, not proof of a different model.
with names as (
 select product_id,raw_name from public.expense_items
 union select p.id,unnest(p.aliases) from public.products p
), normalized as (
 select product_id,raw_name,lower(regexp_replace(translate(raw_name,'ХхXx','××××'),'\s+','','g')) technical from names
), history as (
 select product_id,count(distinct technical) variants,
 count(distinct (regexp_match(technical,'([0-9]+×[0-9]+(?:×[0-9]+)?[а-яa-z]*)'))[1]) dimensions
 from normalized group by product_id
), units as (
 select product_id,count(distinct lower(btrim(doc_unit))) units from public.expense_items group by product_id
)
select p.name,p.aliases,h.variants,h.dimensions,u.units,e.vendor,e.date,e.document_number,l.id,l.raw_name,l.doc_quantity,l.doc_unit,l.base_quantity,l.line_total
from public.expense_items l join public.expenses e on e.id=l.expense_id left join public.products p on p.id=l.product_id
left join history h on h.product_id=p.id left join units u on u.product_id=p.id
where h.variants>1 or u.units>1 or l.product_id is null or l.base_quantity is null
order by p.name,e.date,e.document_number,l.position;
