begin;
do $$
declare r record;
begin
 for r in select id from private.model_moves where job='exact-v1' and undone_at is null order by moved_at desc,id desc loop
   perform private.undo_move(r.id);
 end loop;
end $$;
commit;
