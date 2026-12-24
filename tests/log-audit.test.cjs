// Uji regresi Log Audit Stok & Master Barang (keputusan pemilik 24 Des 2026):
// - Migrasi public.log_audit + trigger catat_log_audit pada stok_batch &
//   master_barang: hanya menambah, RLS/grant sesuai aturan, trigger gagal tidak
//   menggagalkan transaksi bisnis (fail-open), header identitas cocok dengan API.
// - Edge Function: PERM log.list Owner, menu Owner, header konteks di semua
//   jalur pengubah stok/barang, form batch wajib alasan bila stok berubah.
// - Frontend: halaman Log Aktivitas + ringkasan perubahan + formBatch alasan.
// Tanpa kredensial, database, browser, atau jaringan.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'public/js_master.js'), 'utf8');
const api = fs.readFileSync(path.join(root, 'supabase/functions/api/index.ts'), 'utf8');
const migrasi = fs.readFileSync(path.join(root, 'supabase/migrations/20261224020000_log_audit_stok.sql'), 'utf8');
// SQL tanpa komentar (-- ...) supaya pemeriksaan "tidak mengubah tabel lama" tidak tertipu teks komentar.
const sqlSaja = migrasi.split(/\r?\n/).filter((l) => !l.trim().startsWith('--')).join('\n');

function sumberFungsi(nama, sumber = js) {
  const awal = sumber.indexOf('function ' + nama + '(');
  assert.notEqual(awal, -1, 'fungsi ' + nama + ' ada');
  let dalam = 0;
  for (let i = sumber.indexOf('{', awal); i < sumber.length; i++) {
    if (sumber[i] === '{') dalam++;
    else if (sumber[i] === '}') { dalam--; if (dalam === 0) return sumber.slice(awal, i + 1); }
  }
  throw new Error('fungsi ' + nama + ' tidak tertutup');
}

function potongApi(mulai, akhir) {
  const a = api.indexOf(mulai);
  assert.notEqual(a, -1, 'penanda awal ada: ' + mulai);
  const b = api.indexOf(akhir, a + mulai.length);
  assert.ok(b > a, 'penanda akhir ada: ' + akhir);
  return api.slice(a, b);
}

// ------------------------------------------------------------ Migrasi ------
test('migrasi: tabel log_audit append-only dengan kolom lengkap & index', () => {
  assert.match(sqlSaja, /create table if not exists public\.log_audit/i);
  for (const kolom of ['waktu timestamptz not null default now()', 'cabang_id text not null', 'oleh text', 'sumber text not null', 'ref text', 'tabel text not null', 'aksi text not null', 'kode_obat text', 'kode_batch text', 'id_batch text', 'keterangan text', 'perubahan jsonb not null']) {
    assert.ok(sqlSaja.includes(kolom), 'kolom ' + kolom);
  }
  assert.match(sqlSaja, /check \(tabel in \('stok_batch', 'master_barang'\)\)/);
  assert.match(sqlSaja, /check \(aksi in \('TAMBAH', 'UBAH', 'HAPUS'\)\)/);
  assert.match(sqlSaja, /create index if not exists log_audit_cabang_waktu_idx/);
  assert.match(sqlSaja, /create index if not exists log_audit_cabang_kode_idx/);
});

test('migrasi: hanya menambah; tidak ada UPDATE/DELETE/ALTER/TRUNCATE pada tabel lama', () => {
  assert.doesNotMatch(sqlSaja, /\bupdate\s+public\./i);
  assert.doesNotMatch(sqlSaja, /\bdelete\s+from\b/i);
  assert.doesNotMatch(sqlSaja, /\btruncate\b/i);
  assert.doesNotMatch(sqlSaja, /\balter\s+table\s+public\.(stok_batch|master_barang)\b/i);
  assert.doesNotMatch(sqlSaja, /\bdrop\s+table\s+(if exists\s+)?public\.(stok_batch|master_barang)\b/i);
  // Satu-satunya DROP adalah objek milik log sendiri (idempoten saat migrasi diulang).
  assert.deepEqual([...sqlSaja.matchAll(/drop\s+(\w+)/gi)].map((m) => m[1].toLowerCase()).sort(), ['policy', 'trigger', 'trigger']);
});

test('migrasi: RLS aktif, hanya service_role SELECT/INSERT, anon/authenticated dicabut', () => {
  assert.match(sqlSaja, /alter table public\.log_audit enable row level security;/);
  assert.match(sqlSaja, /create policy log_audit_service_role on public\.log_audit\s+for all to service_role using \(true\) with check \(true\);/);
  assert.match(sqlSaja, /revoke all on public\.log_audit from public, anon, authenticated;/);
  assert.match(sqlSaja, /grant select, insert on public\.log_audit to service_role;/);
  assert.match(sqlSaja, /grant usage, select on sequence public\.log_audit_id_seq to service_role;/);
  assert.doesNotMatch(sqlSaja, /grant[^;]*to\s+(anon|authenticated)\b/i);
  assert.doesNotMatch(sqlSaja, /grant[^;]*(update|delete)[^;]*on public\.log_audit/i, 'log tidak boleh bisa diubah/dihapus');
});

test('migrasi: fungsi trigger fail-open (error log tidak menggagalkan transaksi bisnis)', () => {
  const fn = migrasi.slice(migrasi.indexOf('create or replace function public.catat_log_audit()'));
  assert.match(fn, /security definer/);
  assert.match(fn, /set search_path to 'public'/);
  assert.match(fn, /exception when others then[\s\S]*?raise warning 'catat_log_audit: %', sqlerrm;[\s\S]*?return null;/, 'blok insert log dibungkus exception');
  assert.match(migrasi, /revoke all on function public\.catat_log_audit\(\) from public, anon, authenticated;/);
  // Header yang dibaca trigger.
  for (const h of ['x-famitra-user', 'x-famitra-sumber', 'x-famitra-ref', 'x-famitra-alasan']) {
    assert.ok(migrasi.includes(h), 'trigger membaca header ' + h);
  }
  // UPDATE yang tidak mengubah kolom terpantau (mis. hanya updated_at) dilewati.
  assert.match(fn, /if v_ubah = '\{\}'::jsonb then return null; end if;/);
});

test('migrasi: trigger terpasang di stok_batch dan master_barang untuk INSERT/UPDATE/DELETE', () => {
  assert.match(sqlSaja, /create trigger trg_log_audit_stok_batch\s+after insert or update or delete on public\.stok_batch\s+for each row execute function public\.catat_log_audit\(\);/);
  assert.match(sqlSaja, /create trigger trg_log_audit_master_barang\s+after insert or update or delete on public\.master_barang\s+for each row execute function public\.catat_log_audit\(\);/);
  // Kolom terpantau stok_batch & master_barang.
  assert.match(migrasi, /array\['kode_obat', 'kode_batch', 'expired_date', 'stok_real', 'harga_modal_batch'\]/);
  for (const k of ['nama_obat', 'harga_modal', 'harga_jual_umum', 'harga_khusus', 'harga_jual_mutasi', 'aktif']) {
    assert.ok(migrasi.includes("'" + k + "'"), 'kolom master_barang terpantau: ' + k);
  }
});

test('header konteks API sama persis dengan yang dibaca trigger', () => {
  const helper = api.slice(api.indexOf('var ctxHdr ='), api.indexOf('});', api.indexOf('var ctxHdr =')) + 3);
  for (const h of ['x-famitra-user', 'x-famitra-sumber', 'x-famitra-ref', 'x-famitra-alasan']) {
    assert.ok(helper.includes('"' + h + '"'), 'ctxHdr mengirim ' + h);
    assert.ok(migrasi.includes(h), 'trigger membaca ' + h);
  }
  assert.match(api, /var b64 = \(teks\) => \{[\s\S]*?TextEncoder\(\)\.encode[\s\S]*?return btoa\(bin\);/);
  assert.match(migrasi, /decode\(coalesce\(v_h->>'x-famitra-user', ''\), 'base64'\)/, 'trigger men-decode base64 yang sama');
});

// ------------------------------------------------------------ API ----------
test('PERM: log.list hanya Owner; menu Log Aktivitas hanya di menu Owner', () => {
  assert.ok(api.includes('"log.list": ["Owner"]'));
  const barisMenu = api.slice(api.indexOf('var menus = {'), api.indexOf('function menuSaya'));
  const owner = barisMenu.slice(barisMenu.indexOf('Owner: ['), barisMenu.indexOf('Apoteker: ['));
  assert.match(owner, /\{ id: "log", label: "Log Aktivitas" \}/);
  const apoteker = barisMenu.slice(barisMenu.indexOf('Apoteker: ['), barisMenu.indexOf('Kasir: ['));
  const kasir = barisMenu.slice(barisMenu.indexOf('Kasir: ['));
  assert.equal(apoteker.includes('id: "log"'), false, 'Apoteker tidak melihat menu log');
  assert.equal(kasir.includes('id: "log"'), false, 'Kasir tidak melihat menu log');
});

test('semua jalur pengubah stok/barang menempelkan header konteks audit', () => {
  const wajib = ['FORM_BATCH', 'STOK_OPNAME', 'PERSETUJUAN_SO', 'PENJUALAN', 'PEMBELIAN', 'EDIT_FAKTUR', 'BATAL_FAKTUR', 'RETUR_JUAL', 'RETUR_BELI', 'MARKUP_HARGA', 'MASTER_BARANG', 'HAPUS_PERMANEN'];
  for (const sumber of wajib) {
    assert.ok(api.includes('ctxHdr(s, "' + sumber + '"') || api.includes('ctxHdr(s, edit ? "EDIT_FAKTUR" : "PEMBELIAN"'), 'ctxHdr untuk ' + sumber);
  }
  // Pemanggilan yang benar-benar mengubah stok_batch / master_barang.
  const hSimpanBatch = potongApi('if (name === "stok.simpanBatch")', 'if (name === "barang.simpan")');
  assert.match(hSimpanBatch, /ctxHdr\(s, "FORM_BATCH", existing \? `Ubah batch \$\{kodeBatch\}` : `Tambah batch \$\{kodeBatch\}`, keterangan\)/);
  const hOpname = potongApi('if (name === "opname.simpan")', 'if (name === "opname.setujui")');
  assert.match(hOpname, /method: "PATCH", body: JSON\.stringify\(\{ stok_real: fisik \}\), headers: \{ \.\.\.headers, \.\.\.ctxHdr\(s, "STOK_OPNAME", id, keterangan\) \}/);
  const hSetujui = potongApi('if (name === "opname.setujui")', 'if (name === "opname.tolak")');
  assert.match(hSetujui, /ctxHdr\(s, "PERSETUJUAN_SO", id, so\.keterangan \|\| ""\)/);
  const hBarang = potongApi('if (name === "barang.simpan")', 'if (name === "barang.hapusPermanen")');
  assert.match(hBarang, /ctxHdr\(s, "MASTER_BARANG", p\.kode_obat, baru \? "Tambah barang" : "Ubah barang"\)/);
  assert.match(hBarang, /ctxHdr\(s, "MASTER_BARANG", data\.Kode_Obat, "Nonaktifkan barang"\)/);
  assert.match(hBarang, /ctxHdr\(s, "MASTER_BARANG", data\.Kode_Obat, "Aktifkan barang"\)/);
  const hHapus = potongApi('if (name === "barang.hapusPermanen")', 'if (name === "pos.notaTerakhir")');
  assert.equal((hHapus.match(/ctxHdr\(s, "HAPUS_PERMANEN", kode, "Hapus permanen barang"\)/g) || []).length, 2, 'DELETE batch & master sama-sama berkonteks');
  for (const rpc of ['rpc/pos_checkout', '`rpc/${rpc}`', 'rpc/harga_markup_terapkan', 'rpc/purchase_cancel', 'rpc/retur_jual_simpan', 'rpc/retur_beli_simpan', 'rpc/retur_beli_approve']) {
    const i = api.indexOf(rpc);
    assert.notEqual(i, -1, rpc + ' ada');
    const potong = api.slice(i, api.indexOf('body: JSON.stringify', i));
    assert.match(potong, /ctxHdr\(s,/, rpc + ' memakai ctxHdr');
  }
});

test('stok.simpanBatch: alasan wajib bila stok berubah; header alasan dikirim ke log', () => {
  const h = potongApi('if (name === "stok.simpanBatch")', 'if (name === "barang.simpan")');
  assert.match(h, /select=id_batch,kode_obat,kode_batch,stok_real`\) : null/, 'stok lama ikut dibaca');
  assert.match(h, /const stokLama = existing \? Number\(existing\.stok_real \|\| 0\) : 0;/);
  assert.match(h, /if \(stok !== stokLama && !keterangan\) throw new Error\("Alasan perubahan stok wajib diisi\."\);/);
  assert.match(h, /ctxHdr\(s, "FORM_BATCH",[^)]*keterangan\)/);
});

test('log.list: terbatas cabang sesi, urut terbaru, filter tabel/tanggal/cari, paging aman', () => {
  const h = potongApi('if (name === "log.list")', 'if (name === "opname.kandidat")');
  assert.match(h, /const cab = encodeURIComponent\(cabangSesi\(s\)\);/);
  assert.match(h, /let filter = `cabang_id=eq\.\$\{cab\}`;/);
  assert.doesNotMatch(h, /data\.cabang\b/i, 'cabang tidak boleh diambil dari payload');
  assert.match(h, /if \(data\.tabel === "stok_batch" \|\| data\.tabel === "master_barang"\)/);
  assert.match(h, /Math\.max\(1, Math\.min\(200, nLimit\)\)/);
  assert.match(h, /Math\.max\(0, Math\.min\(1000000, nOffset\)\)/);
  assert.match(h, /db\("log_audit", `\?\$\{filter\}&select=\*&order=waktu\.desc,id\.desc&limit=\$\{limit\}&offset=\$\{offset\}`/);
  assert.match(h, /const isoDari = isoWib\(dari, "00:00:00"\), isoSampai = isoWib\(sampai, "23:59:59"\);/);
  assert.match(h, /waktu=gte/);
  assert.match(h, /waktu=lte/);
  assert.match(h, /Perubahan: x\.perubahan \|\| \{\}/);
});

// ------------------------------------------------------------ Frontend -----
test('frontend: halaman Log Aktivitas memanggil log.list dan menampilkan kolom penting', () => {
  assert.match(js, /VIEWS\.log = \{\s*title: 'Log Aktivitas',/);
  const mulai = js.indexOf('VIEWS.log = {');
  const blok = js.slice(mulai, js.indexOf('/* --------------------------------------------------- Pelanggan / CRM', mulai));
  for (const kolom of ['<th>Waktu</th>', '<th>Oleh</th>', '<th>Jalur</th>', '<th>Barang</th>', '<th>Perubahan</th>', '<th>Keterangan / Ref</th>']) {
    assert.ok(blok.includes(kolom), 'kolom ' + kolom);
  }
  assert.match(js, /api\('log\.list', \{/);
  assert.match(js, /tabel: val\('logTabel'\) === 'semua' \? '' : val\('logTabel'\)/);
  assert.match(js, /function logTanggalWib\(mundurHari\)/);
  assert.match(js, /function gambarPagerLog\(res\)/);
});

function konteksLog() {
  return vm.createContext({
    esc: function (v) { return String(v == null ? '' : v); },
    angka: function (n) { return (Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.'); },
    rupiah: function (n) { n = Math.round(Number(n) || 0); return (n < 0 ? '-Rp' : 'Rp') + Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.'); },
    tglIndo: function (s) { return String(s || '—'); }
  });
}

test('logPerubahan (vm): stok turun/naik, batch baru, harga master barang', () => {
  const ctx = konteksLog();
  vm.runInContext(js.match(/var LOG_LABEL_KOLOM = \{[\s\S]*?\};/)[0], ctx);
  vm.runInContext(js.match(/var LOG_KOLOM_RUPIAH = \{[^}]*\};/)[0], ctx);
  vm.runInContext(sumberFungsi('logNilaiTeks'), ctx);
  vm.runInContext(sumberFungsi('logPerubahan'), ctx);

  const turun = ctx.logPerubahan({ Tabel: 'stok_batch', Aksi: 'UBAH', Perubahan: { stok_real: { lama: 450, baru: 0 }, harga_modal_batch: { lama: 1000, baru: 1200 } } });
  assert.match(turun, /Stok 450 → 0/);
  assert.match(turun, /\(-450\)/);
  assert.match(turun, /Modal batch:<\/span> Rp1\.000 → Rp1\.200/);

  const naik = ctx.logPerubahan({ Tabel: 'stok_batch', Aksi: 'UBAH', Perubahan: { stok_real: { lama: 10, baru: 35 } } });
  assert.match(naik, /Stok 10 → 35/);
  assert.match(naik, /\(\+25\)/);

  const baru = ctx.logPerubahan({ Tabel: 'stok_batch', Aksi: 'TAMBAH', Perubahan: { kode_batch: { lama: null, baru: 'B09' }, stok_real: { lama: null, baru: 25 } } });
  assert.match(baru, /Batch baru, stok 25/);
  assert.doesNotMatch(baru, /Stok 0 → 25/, 'batch baru tidak ditampilkan sebagai perubahan stok biasa');

  const harga = ctx.logPerubahan({ Tabel: 'master_barang', Aksi: 'UBAH', Perubahan: { harga_jual_umum: { lama: 12000, baru: 13500 }, nama_obat: { lama: 'A', baru: 'B' } } });
  assert.match(harga, /Harga jual umum:<\/span> Rp12\.000 → Rp13\.500/);
  assert.match(harga, /Nama barang:<\/span> A → B/);

  assert.equal(ctx.logPerubahan({ Tabel: 'master_barang', Aksi: 'UBAH', Perubahan: {} }), '<span class="sub">—</span>');
});

/** Jalankan formBatch() di vm (pola sama dengan tests/stok-batch-ux.test.cjs). */
function jalankanFormBatch(s, produk, nilai) {
  const state = { judul: '', html: '', aksi: [], api: [], toast: '', konfirmasi: [] };
  const context = vm.createContext({
    esc: function (v) { return String(v == null ? '' : v); },
    modalBuka: function (judul, html, aksi) { state.judul = judul; state.html = html; state.aksi = aksi || []; },
    modalTutup: function () {},
    val: function (id) { return nilai[id] == null ? '' : String(nilai[id]); },
    numVal: function (id) { return Number(nilai[id] || 0); },
    toast: function (pesan) { state.toast = pesan; },
    confirm: function (pesan) { state.konfirmasi.push(pesan); return true; },
    api: function (nama, isi) { state.api.push({ nama: nama, isi: isi }); return { then: function () { return { catch: function () {} }; } }; },
    SESSION: { user: { role: 'Owner' } }, Number: Number, String: String, Math: Math
  });
  vm.runInContext(sumberFungsi('bolehEditStok'), context);
  vm.runInContext(sumberFungsi('formBatch'), context);
  context.formBatch(s, produk);
  return state;
}

test('formBatch: alasan wajib bila stok berubah; boleh kosong bila stok tetap', () => {
  const batch = { ID_Batch: 'b1', Kode_Obat: 'OB001', Kode_Batch: 'B01', Expired_Date: '2027-01-01', Stok_Real: 3, Harga_Modal_Batch: 1000 };
  function tekan(state) { state.aksi.find((a) => a.label === 'Simpan batch').aksi(); return state; }

  // Stok berubah tanpa alasan -> ditolak di layar.
  const tanpa = tekan(jalankanFormBatch(batch, null, { fsKode: 'OB001', fsBatch: 'B01', fsExp: '2027-01-01', fsStok: 0, fsModal: 1000, fsAlasan: '' }));
  assert.equal(tanpa.api.length, 0);
  assert.match(tanpa.toast, /Alasan perubahan stok wajib diisi/);

  // Dengan alasan -> tersimpan dan alasannya ikut dikirim.
  const pakai = tekan(jalankanFormBatch(batch, null, { fsKode: 'OB001', fsBatch: 'B01', fsExp: '2027-01-01', fsStok: 0, fsModal: 1000, fsAlasan: 'barang rusak' }));
  assert.equal(pakai.api.length, 1);
  assert.equal(pakai.api[0].nama, 'stok.simpanBatch');
  assert.equal(pakai.api[0].isi.Keterangan, 'barang rusak');

  // Hanya modal yang diubah (stok tetap) -> alasan boleh kosong.
  const modalSaja = tekan(jalankanFormBatch(batch, null, { fsKode: 'OB001', fsBatch: 'B01', fsExp: '2027-01-01', fsStok: 3, fsModal: 1500, fsAlasan: '' }));
  assert.equal(modalSaja.api.length, 1);
  assert.equal(modalSaja.api[0].isi.Keterangan, '');

  // Tambah batch baru berstok -> alasan wajib.
  const baru = tekan(jalankanFormBatch(null, { Kode_Obat: 'OB009' }, { fsKode: 'OB009', fsBatch: 'B09', fsExp: '2027-01-01', fsStok: 10, fsModal: 1000, fsAlasan: '' }));
  assert.equal(baru.api.length, 0);
  assert.match(baru.toast, /Alasan perubahan stok wajib diisi/);
});
