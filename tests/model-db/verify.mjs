import Embedded from 'embedded-postgres';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { verifyCurrentLedger } from './current.mjs';
const scratch = mkdtempSync(join(tmpdir(), 'fin-model-test-'));
const server = new Embedded({
  databaseDir: join(scratch, 'db'),
  user: 'postgres',
  password: 'local-test',
  port: 55539,
  // Match Unicode product names consistently, including on Windows with a legacy code page.
  initdbFlags: ['--encoding=UTF8', '--locale=C', '--locale-provider=builtin', '--builtin-locale=PG_UNICODE_FAST'],
  postgresFlags: ['-h', '127.0.0.1', '-c', 'lc_messages=C'],
  persistent: false,
  onLog: () => {},
  onError: () => {},
});
await server.initialise();
await server.start();
const first = server.getPgClient('postgres', '127.0.0.1');
const second = server.getPgClient('postgres', '127.0.0.1');
try {
  await first.connect();
  await second.connect();
  const db = { exec: (sql) => first.query(sql), query: (sql, params) => first.query(sql, params) },
    file = (n) => readFileSync(new URL('../../' + n, import.meta.url), 'utf8');
  await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
create function auth.jwt() returns jsonb language sql as $$select '{"email":"test@fixture.ru"}'::jsonb$$;
create publication supabase_realtime;`);
  await db.exec(file('supabase/schema.sql'));
  const migration = file('supabase/migrations/20261120000000_model_history.sql');
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(`insert into categories(id,name,color) values ('c','Производство','#000000');
insert into members(email) values('test@fixture.ru');
insert into products(name,unit,aliases) values('Контейнер пластиковый','шт',array['ЛПЗ 210х148х40Сц 15 секций салатовый PP/PE/MAP','ЛПЗ 187х137х36Бр прозрачный PP/MAP']);
insert into expenses(date,amount,category_id,category_name,vendor,document_number,source_type,ai_confidence) values
('2026-11-18',594738,'c','Производство','ООО «ЮПЛАСТ»','2097','pdf','high'),('2026-11-19',800755.20,'c','Производство','ООО «ЮПЛАСТ»','2104','pdf','high');
insert into expense_items(expense_id,product_id,raw_name,doc_unit,doc_quantity,base_quantity,line_total) select e.id,p.id,p.aliases[case e.document_number when '2097' then 1 else 2 end],'шт',case e.document_number when '2097' then 84600 else 241920 end,case e.document_number when '2097' then 84600 else 241920 end,e.amount from expenses e cross join products p;`);
  const metrics = async () =>
    (
      await db.query(
        `select (select sum(amount) from expenses)::text documents,sum(line_total)::text lines,count(distinct product_id)::int histories,coalesce(sum(round((price-prev)*base_quantity,2)),0)::text effect from(select i.*,line_total/base_quantity price,lag(line_total/base_quantity) over(partition by product_id order by date) prev from expense_items i join expenses e on e.id=i.expense_id) t`,
      )
    ).rows[0];
  const snapshot = async (f) =>
    writeFileSync(
      join(scratch, f + '.json'),
      JSON.stringify(Object.values((await db.query(file('supabase/maintenance/export-model-review.sql'))).rows[0])[0]),
    );
  await snapshot('fixture-model-before');
  console.log('Fixture snapshots:', scratch);
  console.log('Before', await metrics());
  assert.equal((await metrics()).effect, '-899942.40');
  await db.exec(file('supabase/maintenance/model-audit.sql'));
  await db.exec(file('supabase/maintenance/repair-yuplast.sql'));
  await db.exec(file('supabase/maintenance/repair-yuplast.sql'));
  await snapshot('fixture-model-after');
  console.log('After', await metrics());
  assert.equal((await metrics()).histories, 2);
  assert.equal((await metrics()).effect, '0');
  assert.equal((await db.query('select count(*)::int n from private.model_moves')).rows[0].n, 2);
  await db.exec(
    "set role authenticated; select public.undo_model_split('ae507668-a9be-4868-b266-506ef7312e02');select public.undo_model_split('ae507668-a9be-4868-b266-506ef7312e01');select public.undo_model_split('ae507668-a9be-4868-b266-506ef7312e01');reset role;",
  );
  assert.equal((await metrics()).effect, '-899942.40');
  console.log('Rollback restored both rows and aliases');
  await db.exec(file('supabase/maintenance/undo-yuplast.sql'));
  const doc = {
    date: '2026-11-20',
    amount: 100,
    category_id: 'c',
    category_name: 'Производство',
    vendor: 'Тест',
    description: '',
    document_number: 'repeat',
    source_type: 'pdf',
    source_file_name: 'test.pdf',
    ai_confidence: 'high',
    is_purchase: true,
    import_key: 'test-0',
    lines: [{ position: 0, raw_name: 'Соль', doc_unit: 'кг', doc_quantity: 10, base_quantity: 10, line_total: 100, meta: {} }],
  };
  await db.query('select insert_invoice_batch($1)', [JSON.stringify([doc, doc])]);
  assert.equal((await db.query("select count(*)::int n from expenses where document_number='repeat'")).rows[0].n, 1);
  const inserted = (await db.query("select id from expenses where document_number='repeat'")).rows[0].id;
  const expected = (await db.query("select to_jsonb(l)-'created_at'-'expense_id' x from expense_items l where expense_id=$1", [inserted])).rows.map(
    (r) => r.x,
  );
  await db.query('select edit_invoice($1,$2,$3,$4)', [
    inserted,
    JSON.stringify(doc),
    JSON.stringify([{ ...expected[0], raw_name: 'Соль исправлена' }]),
    JSON.stringify(expected),
  ]);
  await assert.rejects(db.query('select edit_invoice($1,$2,$3,$4)', [inserted, JSON.stringify(doc), '[]', JSON.stringify(expected)]));
  await db.exec('set role anon;');
  await assert.rejects(db.query('select public.model_moves_for(gen_random_uuid())'), { code: '42501' });
  await db.exec('reset role;');
  console.log('Duplicate import, stale edit rejection and anonymous access checks passed');
  await db.exec(
    'create schema storage;create table storage.buckets(id text primary key,name text, public boolean,file_size_limit bigint);create table storage.objects(bucket_id text,name text);alter table storage.objects enable row level security;',
  );
  await db.exec(file('supabase/migrations/20261120000100_originals.sql'));
  await db.exec(file('supabase/migrations/20261120000100_originals.sql'));
  const { src, id } = (await db.query('select product_id src,id from expense_items where product_id is not null limit 1')).rows[0];
  const key = (await db.query('select gen_random_uuid() op, gen_random_uuid() dest, gen_random_uuid() op2,gen_random_uuid() dest2')).rows[0];
  const cmd = 'select public.split_model($1,$2,$3,$4,$5)';
  const args = [key.op, src, key.dest, 'Параллельная модель', [id]];
  const res = await Promise.allSettled([first.query(cmd, args), second.query(cmd, [key.op2, src, key.dest2, 'Другая модель', [id]])]);
  assert.equal(res.filter((x) => x.status === 'fulfilled').length, 1);
  if (res[0].status === 'fulfilled') await second.query(cmd, args);
  const winning = res[0].status === 'fulfilled' ? key.op : key.op2;
  await Promise.all([first.query('select public.undo_model_split($1)', [winning]), second.query('select public.undo_model_split($1)', [winning])]);
  assert.equal((await first.query('select product_id from expense_items where id=$1', [id])).rows[0].product_id, src);
  console.log('Native PostgreSQL: independent sessions competing for one row, retried split and simultaneous undos passed.');
  // After undo the two explicit model cards remain available for exact-name repair.
  await db.exec(file('supabase/maintenance/repair-exact-models.sql'));
  await db.exec(file('supabase/maintenance/repair-exact-models.sql'));
  const jobs=await db.query("select count(*)::int n from private.model_moves where job='exact-v1'");
  assert.equal(jobs.rows[0].n,2);
  await db.exec(file('supabase/maintenance/undo-exact-models.sql'));
  await db.exec(file('supabase/maintenance/repair-exact-models.sql'));
  assert.equal((await db.query("select count(*)::int n from private.model_moves where job='exact-v1' and undone_at is null")).rows[0].n,0);
  await first.query('create database ledger_test');
  await verifyCurrentLedger(server.getPgClient('ledger_test', '127.0.0.1'));
} finally {
  await Promise.allSettled([first.end(), second.end()]);
  await server.stop();
}
