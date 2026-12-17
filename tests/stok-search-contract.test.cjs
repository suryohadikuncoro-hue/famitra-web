const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const api = fs.readFileSync(path.join(root, 'supabase/functions/api/index.ts'), 'utf8');
const stokList = api.slice(api.indexOf('if (name === "stok.list")'), api.indexOf('if (name === "stok.simpanBatch")'));
const batchSearchHelper = api.slice(api.indexOf('function filterBatchCari('), api.indexOf('\n}', api.indexOf('function filterBatchCari(')) + 2);

function sourceFunction(name) {
  const start = api.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} exists in API source`);
  const end = api.indexOf('\n}', start);
  assert.notEqual(end, -1, `${name} has a closing brace`);
  return api.slice(start, end + 2);
}

function loadFilterBatchCari() {
  const context = vm.createContext({});
  vm.runInContext(`${sourceFunction('filterBatchCari')}\nthis.loaded = filterBatchCari;`, context);
  return context.loaded;
}

function loadPolaCari() {
  const match = api.match(/var polaCari = \(nilai\) => \{[\s\S]*?\n\};/);
  assert.ok(match, 'polaCari exists in the API source');
  const context = vm.createContext({ encodeURIComponent });
  vm.runInContext(`${match[0]}\nthis.loaded = polaCari;`, context);
  return context.loaded;
}

const filterBatchCari = loadFilterBatchCari();
const polaCari = loadPolaCari();

test('batch search matches medicine code/name OR batch code in the same query', () => {
  const result = filterBatchCari('parasetamol', '%22%25parasetamol%25%22', 'KARLA');
  assert.equal(result.select, ',master_search:master_barang()');
  assert.equal(
    result.filter,
    '&master_search.cabang_id=eq.KARLA&master_search.or=(kode_obat.ilike.%22%25parasetamol%25%22,nama_obat.ilike.%22%25parasetamol%25%22)&or=(kode_batch.ilike.%22%25parasetamol%25%22,master_search.not.is.null)'
  );
  assert.match(result.filter, /master_search\.or=\(kode_obat\.ilike\./);
  assert.match(result.filter, /nama_obat\.ilike\./);
  assert.match(result.filter, /or=\(kode_batch\.ilike\./);
  assert.match(result.filter, /master_search\.not\.is\.null\)/);
});

test('empty search adds no embedded search or search filters', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(filterBatchCari('', '%22%25%25%22', 'KARLA'))), {
    select: '',
    filter: ''
  });
});

test('search pattern safely quotes commas and escapes ILIKE metacharacters', () => {
  assert.equal(polaCari('MOL-0,75'), '%22%25MOL-0%2C75%25%22');
  assert.equal(polaCari('100%_a*'), '%22%25100%5C%5C%25%5C%5C_a%5C%5C%2A%25%22');
  assert.equal(polaCari('Nama "A/B"'), '%22%25Nama%20%5C%22A%2FB%5C%22%25%22');
});

test('all three batch-query branches use the same search filter and embed', () => {
  assert.equal((stokList.match(/batchSearch\.filter/g) || []).length, 3);
  assert.equal((stokList.match(/batchSearch\.select/g) || []).length, 3);
  assert.match(stokList, /const batchSearch = q && data\.jenis === "batch" \? filterBatchCari\(q, pattern, cab\)/);
  assert.match(stokList, /if \(sort === "margin_asc"\)/);
  assert.match(stokList, /if \(q && \(sort !== "nama" \|\| status !== "semua"\)\)/);
  assert.match(stokList, /if \(data\.jenis !== "batch"\)/);
});

test('batch search remains branch-scoped and status/critical filters remain AND conditions', () => {
  assert.match(batchSearchHelper, /filter: `&master_search\.cabang_id=eq\.\$\{cab\}/);
  assert.match(stokList, /`\?cabang_id=eq\.\$\{cab\}\$\{statusFilter\}\$\{criticalBatchFilter\}/);
  assert.match(stokList, /\$\{criticalBatchFilter\}\$\{searchFilter\}/);
  assert.match(stokList, /\$\{batchSearch\.filter\}\$\{criticalBatchFilter\}/);
  assert.match(stokList, /&master_barang\.cabang_id=eq\.\$\{cab\}/);
  assert.match(stokList, /const criticalBatchFilter = kritis \? `&stok_real=gt\.0&expired_date=lte\.\$\{cutoffDate\}` : ""/);
  assert.match(stokList, /const statusFilter = status === "tersedia" \? "&stok_real=gt\.0" : status === "habis" \? "&stok_real=eq\.0" : ""/);
});

test('database-backed branches retain exact count, sort and page bounds; margin ordering is globally computed', () => {
  const directBatchQueryLines = stokList.split('\n').filter((line) => line.includes('const r = await db("stok_batch"') && line.includes('batchSearch.select'));
  assert.equal(directBatchQueryLines.length, 2);
  for (const line of directBatchQueryLines) {
    assert.match(line, /order=/);
    assert.match(line, /limit=\$\{limit\}&offset=\$\{offset\}/);
    assert.match(line, /Prefer: "count=exact"/);
  }
  assert.match(stokList, /const query = `\?cabang_id=eq\.\$\{cab\}[\s\S]*?\$\{batchSearch\.select\}[\s\S]*?&order=kode_obat\.asc,expired_date\.asc,id_batch\.asc`/);
  assert.match(stokList, /rows = urutkanStokMarginTerendah\(rows\);[\s\S]*?const total = rows\.length;[\s\S]*?const page = rows\.slice\(offset, offset \+ limit\)/);
});

test('OR query stays on stok_batch, avoiding a client-side union that could duplicate rows', () => {
  assert.equal((stokList.match(/db\("stok_batch"/g) || []).length >= 4, true);
  assert.match(batchSearchHelper, /or=\(kode_batch\.ilike\.\$\{pattern\},master_search\.not\.is\.null\)/);
  assert.equal((batchSearchHelper.match(/&or=\(/g) || []).length, 1);
  assert.match(stokList, /batches\.map\(\(b\) => rowBatch\(b\.master_barang \|\| \{\}, b\)\)/);
});

test('search pattern still escapes ILIKE metacharacters and quotes PostgREST comma operands', () => {
  assert.match(stokList, /const pattern = polaCari\(q\)/);
});
