begin;
insert into storage.buckets(id,name,public,file_size_limit)
values ('invoice-originals','invoice-originals',false,15728640) on conflict(id) do nothing;
drop policy if exists invoice_original_read on storage.objects;
drop policy if exists invoice_original_insert on storage.objects;
create policy invoice_original_read on storage.objects for select to authenticated using(bucket_id='invoice-originals' and (select private.is_member()));
create policy invoice_original_insert on storage.objects for insert to authenticated with check(bucket_id='invoice-originals' and name ~ '^[0-9a-f]{64}$' and (select private.is_member()));
commit;
