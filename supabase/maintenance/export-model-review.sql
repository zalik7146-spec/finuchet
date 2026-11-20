-- Use psql -XAt -f ... > snapshot.json on an isolated database.
select jsonb_build_object(
 'expenses',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'date',e.date,'createdAt',floor(extract(epoch from e.created_at)*1000),'vendor',e.vendor,'vendorInn',to_jsonb(e)->>'vendor_inn','amount',e.amount,'documentNumber',e.document_number)),'[]') from public.expenses e),
 'products',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'aliases',p.aliases,'unit',p.unit)),'[]') from public.products p),
 'lines',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'expenseId',l.expense_id,'position',l.position,'productId',l.product_id,'rawName',l.raw_name,'docQuantity',l.doc_quantity,'docUnit',l.doc_unit,'baseQuantity',l.base_quantity,'lineTotal',l.line_total,'meta',to_jsonb(l)->'meta')),'[]') from public.expense_items l));
