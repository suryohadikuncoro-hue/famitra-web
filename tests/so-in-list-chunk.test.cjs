// Uji regresi error "error sending request from ... for https://.../rest/v1/stok_batch?cabang_id=eq.PULE&kode_obat=in.(...)"
// (laporan Owner PULE 31 Des 2026): saat halaman Stok Opname Owner dibuka,
// opname.list (dan tombol pratinjau massal) mengambil stok live untuk SEMUA kode
// obat usulan MENUNGGU dalam satu URL filter in.(...) — untuk PULE 871 kode obat
// (PUCUK 773, KENDAL 289, KARLA 208) URL-nya melebihi batas panjang URL gateway.
// Perbaikan: semuaStokBatchKode memotong daftar kode per POTONG_IN (40) nilai.
// Tanpa kredensial, database, browser, atau jaringan.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const api = fs.readFileSync(path.join(root, 'supabase/functions/api/index.ts'), 'utf8');

function blokKode(teks, penanda) {
  const awal = teks.indexOf(penanda);
  assert.notEqual(awal, -1, 'penanda ada: ' + penanda);
  let dalam = 0;
  for (let i = teks.indexOf('{', awal); i < teks.length; i++) {
    const c = teks[i], n = teks[i + 1];
    if (c === '/' && n === '/') { const nl = teks.indexOf('\n', i); i = nl < 0 ? teks.length : nl; continue; }
    if (c === '/' && n === '*') { const e = teks.indexOf('*/', i); i = e < 0 ? teks.length : e + 2; continue; }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < teks.length && teks[j] !== c) { if (teks[j] === '\\') j++; j++; }
      i = j; continue;
    }
    if (c === '{') dalam++;
    else if (c === '}') { dalam--; if (dalam === 0) return teks.slice(awal, i + 1); }
  }
  throw new Error('kurung kurawal tidak berimbang: ' + penanda);
}

const SUMBER_DAFTARIN = api.match(/^var daftarIn = .*$/m)[0];
const SUMBER_POTONG = /var POTONG_IN = \d+;/.exec(api)[0];
const SUMBER_HELPER = blokKode(api, 'async function semuaStokBatchKode(');

/** Isi filter in.(...) pada query: daftar nilai (sudah di-decode). */
function nilaiIn(query, kolom) {
  const m = new RegExp('[?&]' + kolom + '=in\\.\\(([^)]*)\\)').exec(query);
  if (!m) return null;
  return m[1].split(',').map((x) => decodeURIComponent(x).replace(/^"|"$/g, ''));
}

test('semuaStokBatchKode: POTONG_IN=40 dan query in.(...) memakai daftar yang sudah dipotong', () => {
  assert.equal(SUMBER_POTONG, 'var POTONG_IN = 40;');
  assert.match(SUMBER_HELPER, /for \(let i = 0; i < kodeList\.length; i \+= POTONG_IN\)/);
  assert.match(SUMBER_HELPER, /const potong = kodeList\.slice\(i, i \+ POTONG_IN\);/);
  assert.match(SUMBER_HELPER, /semua\("stok_batch", `\?cabang_id=eq\.\$\{cab\}&kode_obat=in\.\(\$\{daftarIn\(potong\)\}\)&select=\$\{kolom\}`\)/);
});

function lingkunganHelper() {
  const panggilan = [];
  const ctx = vm.createContext({
    semua: async (table, query) => {
      panggilan.push({ table, query });
      return nilaiIn(query, 'kode_obat').map((k) => ({ kode_obat: k, kode_batch: 'B1', stok_real: 1 }));
    }
  });
  vm.runInContext(SUMBER_POTONG, ctx);
  vm.runInContext(SUMBER_DAFTARIN, ctx);
  vm.runInContext(SUMBER_HELPER, ctx);
  return { ctx, panggilan };
}

test('semuaStokBatchKode: 95 kode → 3 panggilan (40/40/15), URL tiap potongan pendek, hasil digabung', async () => {
  const { ctx, panggilan } = lingkunganHelper();
  const kode = Array.from({ length: 95 }, (_, i) => (i === 50 ? 'MADU 20G' : 'K' + String(i).padStart(3, '0')));
  const rows = await ctx.semuaStokBatchKode('PULE', kode, 'kode_obat,kode_batch,stok_real');
  assert.equal(rows.length, 95, 'semua baris dari tiap potongan digabung');
  assert.equal(panggilan.length, 3);
  assert.deepEqual(panggilan.map((p) => nilaiIn(p.query, 'kode_obat').length), [40, 40, 15]);
  for (const p of panggilan) {
    assert.match(p.query, /^\?cabang_id=eq\.PULE&/);
    assert.ok(p.query.length < 4000, 'URL per potongan jauh di bawah batas (' + p.query.length + ' karakter)');
    assert.doesNotMatch(p.query, / /, 'spasi di-encode (%20), bukan karakter mentah');
  }
  assert.ok(panggilan.every((p) => p.table === 'stok_batch'));
  assert.equal(rows.filter((r) => r.kode_obat === 'MADU 20G').length, 1, 'kode berspasi tetap utuh');
  // Tepi: kosong → tanpa panggilan; pas 40 → satu panggilan.
  const lain = lingkunganHelper();
  assert.equal((await lain.ctx.semuaStokBatchKode('PULE', [], 'x')).length, 0);
  assert.equal(lain.panggilan.length, 0);
  await lain.ctx.semuaStokBatchKode('PULE', kode.slice(0, 40), 'x');
  assert.equal(lain.panggilan.length, 1);
});

function dataBanyak() {
  const history = Array.from({ length: 200 }, (_, i) => ({
    id: 'H' + i, tanggal: '2026-12-31', kode_obat: 'LAMA' + i, kode_batch: 'B1', stok_fisik: 3,
    stok_sistem: 3, selisih: 0, keterangan: 'SO', petugas: 'kasir', status: 'DISETUJUI',
    diajukan_at: '2026-12-31T01:00:00Z', diputuskan_oleh: 'ownerpule', diputuskan_at: '2026-12-31T02:00:00Z', alasan_tolak: null
  }));
  const pending = Array.from({ length: 95 }, (_, i) => ({
    id: 'P' + i, tanggal: '2026-12-31', kode_obat: 'K' + String(i).padStart(3, '0'), kode_batch: 'B1', stok_fisik: 5,
    stok_sistem: 0, selisih: 0, keterangan: 'SO', petugas: 'kasir', status: 'MENUNGGU',
    diajukan_at: '2026-12-31T03:00:00Z', diputuskan_oleh: null, diputuskan_at: null, alasan_tolak: null
  }));
  const batches = Array.from({ length: 95 }, (_, i) => ({
    cabang_id: 'PULE', kode_obat: 'K' + String(i).padStart(3, '0'), kode_batch: 'B1', id_batch: 'BT' + i,
    stok_real: i % 2 === 0 ? 5 : 4
  }));
  return { history, pending, batches };
}

function lingkunganList(dataset) {
  const panggilan = [];
  const ctx = vm.createContext({
    cabangSesi: (s) => s.cabang_id,
    db: async (table, query) => {
      panggilan.push({ jenis: 'db', table, query });
      return { ok: true, json: async () => dataset.history };
    },
    semua: async (table, query) => {
      panggilan.push({ jenis: 'semua', table, query });
      if (table === 'stok_opname') return dataset.pending;
      if (table === 'stok_batch') {
        const daftar = nilaiIn(query, 'kode_obat');
        return dataset.batches.filter((b) => daftar.includes(b.kode_obat));
      }
      return [];
    }
  });
  vm.runInContext(SUMBER_POTONG, ctx);
  vm.runInContext(SUMBER_DAFTARIN, ctx);
  vm.runInContext(SUMBER_HELPER, ctx);
  vm.runInContext(blokKode(api, 'async function semuaMasterBarangKode('), ctx);
  vm.runInContext('async function aksi(name, data, s) {\n' + blokKode(api, 'if (name === "opname.list") {') + '\n}', ctx);
  return { ctx, panggilan };
}

test('opname.list Owner: 295 baris (200 riwayat + 95 MENUNGGU) tetap memakai in.(...) terpotong ≤ 40 kode', async () => {
  const { ctx, panggilan } = lingkunganList(dataBanyak());
  const hasil = await ctx.aksi('opname.list', {}, { role: 'Owner', username: 'ownerpule', cabang_id: 'PULE' });
  assert.equal(hasil.length, 295, '200 riwayat + 95 usulan MENUNGGU di luar 200 riwayat');
  const menunggu = hasil.filter((x) => x.Status === 'MENUNGGU');
  assert.equal(menunggu.length, 95);
  // Selisih live dihitung dari stok_batch yang diambil per potongan.
  assert.equal(menunggu.find((x) => x.Kode_Obat === 'K000').Stok_Sistem, 5);
  assert.equal(menunggu.find((x) => x.Kode_Obat === 'K000').Selisih, 0);
  assert.equal(menunggu.find((x) => x.Kode_Obat === 'K001').Stok_Sistem, 4);
  assert.equal(menunggu.find((x) => x.Kode_Obat === 'K001').Selisih, 1);
  assert.equal(hasil.filter((x) => x.Status === 'DISETUJUI').length, 200, 'riwayat DISETUJUI tetap dikirim');
  const ambilBatch = panggilan.filter((p) => p.jenis === 'semua' && p.table === 'stok_batch');
  assert.equal(ambilBatch.length, 3, '95 kode → 3 panggilan in.(...)');
  for (const p of ambilBatch) {
    assert.ok(nilaiIn(p.query, 'kode_obat').length <= 40, 'maksimal 40 kode per URL');
    assert.ok(p.query.length < 4000, 'URL pendek (' + p.query.length + ' karakter)');
  }
});

test('opname.list Kasir/Apoteker: tidak mengambil stok_batch dan tidak membocorkan Stok_Sistem/Selisih', async () => {
  for (const role of ['Kasir', 'Apoteker']) {
    const { ctx, panggilan } = lingkunganList(dataBanyak());
    const hasil = await ctx.aksi('opname.list', {}, { role, username: 'kasir1', cabang_id: 'PULE' });
    assert.equal(hasil.length, 200, role + ' hanya menerima riwayat 200');
    assert.ok(hasil.every((x) => !('Stok_Sistem' in x) && !('Selisih' in x)), role + ' tetap buta stok sistem/selisih');
    assert.equal(panggilan.filter((p) => p.jenis === 'semua').length, 0, role + ' tidak memanggil semua()');
  }
});

test('opname.pratinjauMassal: 95 usulan tetap memakai in.(...) terpotong ≤ 40 kode dan memisahkan selisih', async () => {
  const dataset = dataBanyak();
  const panggilan = [];
  const ctx = vm.createContext({
    headers: {},
    cabangSesi: (s) => s.cabang_id,
    semua: async (table, query) => {
      panggilan.push({ table, query });
      if (table === 'stok_opname') return dataset.pending;
      if (table === 'stok_batch') {
        const daftar = nilaiIn(query, 'kode_obat');
        return dataset.batches.filter((b) => daftar.includes(b.kode_obat));
      }
      return [];
    }
  });
  vm.runInContext(SUMBER_POTONG, ctx);
  vm.runInContext(SUMBER_DAFTARIN, ctx);
  vm.runInContext(SUMBER_HELPER, ctx);
  vm.runInContext('async function aksi(name, data, s) {\n' + blokKode(api, 'if (name === "opname.pratinjauMassal") {') + '\n}', ctx);
  const r = await ctx.aksi('opname.pratinjauMassal', {}, { role: 'Owner', username: 'ownerpule', cabang_id: 'PULE' });
  assert.equal(r.total_menunggu, 95);
  assert.equal(r.siap.length, 48, 'indeks genap: fisik 5 = sistem 5');
  assert.equal(r.berselisih.length, 47, 'indeks ganjil: fisik 5 vs sistem 4 → selisih +1');
  assert.ok(r.berselisih.every((x) => x.Selisih === 1 && x.Stok_Sistem === 4));
  const ambilBatch = panggilan.filter((p) => p.table === 'stok_batch');
  assert.equal(ambilBatch.length, 3);
  for (const p of ambilBatch) assert.ok(nilaiIn(p.query, 'kode_obat').length <= 40);
});
