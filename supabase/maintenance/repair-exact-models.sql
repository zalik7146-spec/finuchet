begin;
do $$
declare r record; op uuid;
begin
 for r in select source,target,array_agg(id order by id) ids from private.exact_model_candidates group by source,target order by source,target loop
   op:=md5('finuchet-exact-v1:'||r.source::text||':'||r.target::text||':'||array_to_string(r.ids,','))::uuid;
   if not exists(select 1 from private.model_moves where id=op) then
     perform private.move_lines(op,r.source,r.target,'',r.ids);
     update private.model_moves set job='exact-v1',moved_at=clock_timestamp() where id=op;
   end if;
 end loop;
end $$;
commit;
