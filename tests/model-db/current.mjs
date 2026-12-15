import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (file) => readFileSync(new URL('../../supabase/' + file, import.meta.url), 'utf8');

// Separate database in the disposable test cluster, sharing its anon and authenticated roles only.
export async function verifyCurrentLedger(db) {
  const owner = '00000000-0000-0000-0000-000000000001';
  const member = '00000000-0000-0000-0000-000000000002';
  const setActor = (id, email) => db.query(
    "select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.email',$2,false)", [id, email],
  );
  const select = async (query, params) => (await db.query(query, params)).rows;
  await db.connect();
  try {
    await db.query(`
      create schema auth;
      create table auth.users (id uuid primary key);
      insert into auth.users values ('${owner}'), ('${member}');
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function auth.jwt() returns jsonb language sql stable as $$
        select jsonb_build_object('email', current_setting('request.jwt.claim.email', true))
      $$;
      grant usage on schema auth to authenticated;
      create schema storage;
      grant usage on schema storage to authenticated;
      create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (bucket_id text, name text);
      alter table storage.objects enable row level security;
      grant select, insert on storage.objects to authenticated;
      create publication supabase_realtime;
    `);
    await db.query(read('schema.sql'));
    const scripts = readdirSync(new URL('../../supabase/migrations/', import.meta.url)).filter(name => name.endsWith('.sql')).sort();
    for (const script of scripts) await db.query(read('migrations/' + script));
    await db.query(`
      insert into public.members(email,role) values ('owner@example.test','owner'), ('member@example.test','member');
      insert into public.categories(id,name,color) values ('food','Продукты','#111111');
      set role authenticated;
    `);
    await setActor(member, 'member@example.test');

    const product = { id: '00000000-0000-0000-0000-000000000033', name: 'Мука', unit: 'кг' };
    const meta = {
      recognized: { rawName: 'Мука в/с', docQuantity: 1, docUnit: 'меш', baseQuantity: 5, lineTotal: 25.77, unitPrice: 25.77, priceTerms: { vat: 'gross', vatRate: 10 } },
      sku: '0012', category: 'Мука', categorySource: 'rule', vat: 'gross', vatRate: 10, factor: 5,
    };
    const invoice = (number, category = 'food', itemId = product.id) => ({
      date: '2026-12-06', amount: 25.77, category_id: category, category_name: 'Старое название',
      vendor: 'Тест Агро', vendor_inn: '0000000000', description: 'Пробный документ', document_number: number,
      source_type: 'manual', source_file_name: '', ai_confidence: 'high', is_purchase: true,
      source_hash: 'a'.repeat(64),
      import_key: number, lines: [{ position: 0, raw_name: 'Мука', product_id: itemId, doc_unit: 'меш', doc_quantity: 1, base_quantity: 5, line_total: 25.77, meta }],
    });
    const save = (items, products = []) => select('select public.save_invoice_batch($1::jsonb,$2::jsonb)', [JSON.stringify(items), JSON.stringify(products)]);
    await assert.rejects(save([invoice('rollback', 'absent')], [product]), /foreign key/);
    assert.equal((await select('select count(*)::int as count from products'))[0].count, 0);
    await save([invoice('first')], [product]);
    await save([invoice('first', 'food', '00000000-0000-0000-0000-000000000044')], [{ ...product, id: '00000000-0000-0000-0000-000000000044', name: 'Другая мука' }]);
    assert.equal((await select('select count(*)::int as count from products'))[0].count, 1);
    assert.equal((await select("select count(*)::int as count from expenses where document_number='first'"))[0].count, 1);
    const [document] = await select("select id, updated_at::text as version, category_name from expenses where document_number='first'");
    assert.equal(document.category_name, 'Продукты');
    await db.query("insert into storage.objects values ('invoice-originals',$1)", ['a'.repeat(64)]);
    assert.equal((await select("select name from storage.objects")).length, 1);
    await assert.rejects(db.query("insert into storage.objects values ('invoice-originals',$1)", ['b'.repeat(64)]), /row-level security/);
    const [line] = await select('select to_jsonb(l)-\'created_at\'-\'expense_id\' as record from expense_items l where expense_id=$1', [document.id]);
    assert.ok(line.record.product_id);
    assert.deepEqual(line.record.meta, meta);
    assert.equal(line.record.base_quantity, 5);
    const updated = { ...line.record, meta: { ...meta, category: 'Мука пшеничная', categorySource: 'manual' } };
    const edit = (version) => select('select public.save_invoice_edit($1,$2::jsonb,$3::jsonb,$4::jsonb,$5::jsonb,$6::timestamptz)', [
      document.id, JSON.stringify({ ...invoice('first'), description: 'Дополнено' }), JSON.stringify([updated]), JSON.stringify([line.record]), '[]', version,
    ]);
    await edit(document.version);
    assert.deepEqual(await select('select meta, base_quantity::int, line_total from expense_items where expense_id=$1', [document.id]), [
      { meta: updated.meta, base_quantity: 5, line_total: '25.77' },
    ]);
    await assert.rejects(edit(document.version), /Документ изменён/);
    await db.query("update public.categories set name='Сырьё', color='#222222', monthly_budget=900 where id='food'");
    assert.deepEqual(await select("select category_name from expenses where id=$1", [document.id]), [{ category_name: 'Сырьё' }]);
    await assert.rejects(select('select public.set_invoice_archived($1,true)', [document.id]), /владелец/);
    await assert.rejects(db.query("insert into members(email) values ('extra@example.test')"), /row-level security/);
    assert.deepEqual(await select('select id from ledger_audit'), []);

    await setActor(owner, 'owner@example.test');
    await select('select public.set_invoice_archived($1,true)', [document.id]);
    await assert.rejects(db.query('update expense_items set raw_name=\'Изменено\' where expense_id=$1', [document.id]), /архивного/);
    assert.deepEqual(await select("select operation from ledger_audit where row_key=$1 and operation='archive'", [document.id]), [{ operation: 'archive' }]);
    await assert.rejects(db.query('delete from ledger_audit'), /permission denied/);
    await setActor(member, 'member@example.test');
    assert.deepEqual(await select('select id from expenses where id=$1', [document.id]), []);
    assert.deepEqual(await select('select id from expense_items where expense_id=$1', [document.id]), []);
    assert.deepEqual(await select('select name from storage.objects'), []);
    assert.deepEqual(await select('select public.product_has_archived_lines($1) as archived', [line.record.product_id]), [{ archived: true }]);
    await setActor(owner, 'owner@example.test');
    await db.query("update public.categories set name='Закупка сырья' where id='food'");
    await select('select public.set_invoice_archived($1,false)', [document.id]);
    assert.deepEqual(await select('select name from storage.objects order by name'), [{ name: 'a'.repeat(64) }]);
    assert.deepEqual(await select("select category_name, archived_at from expenses where id=$1", [document.id]), [{ category_name: 'Закупка сырья', archived_at: null }]);
    console.log('Current schema and', scripts.length, 'migrations: products, VAT, categories, duplicate import, stale edit, access, archive and restore passed.');
  } finally {
    await db.end();
  }
}
