begin;

do $$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists invoice_original_insert on storage.objects';
    execute $policy$
      create policy invoice_original_insert on storage.objects for insert to authenticated
      with check (
        bucket_id = 'invoice-originals' and name ~ '^[0-9a-f]{64}$' and (select private.is_member())
        and exists (select 1 from public.expenses e where e.source_hash = storage.objects.name)
      )
    $policy$;
  end if;
end;
$$;

commit;
