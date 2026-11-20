begin;
do $$
declare op uuid;
begin
 foreach op in array array['ae507668-a9be-4868-b266-506ef7312e02'::uuid,'ae507668-a9be-4868-b266-506ef7312e01'::uuid] loop
   if exists(select 1 from private.model_moves where id=op) then perform private.undo_move(op); end if;
 end loop;
end $$;
commit;
