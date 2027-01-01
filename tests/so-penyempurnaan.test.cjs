// Uji regresi penyempurnaan Stok Opname (keputusan pemilik 24 Des 2026):
// - SO Kasir/Apoteker = usulan MENUNGGU, stok baru berubah setelah Owner
//   menyetujui (opname.setujui) atau tidak berubah bila ditolak (opname.tolak);
//   SO Owner (termasuk stok.ubah) tetap langsung diterapkan.
// - Kandidat SO: semua batch barang aktif, termasuk yang kode batch-nya kosong; total_semua untuk KPI.
// - Draft SO tersimpan di localStorage; simpan gagal bisa diulang tanpa duplikat.
// - SO selesai 31 Des 2026: stok.list kembali mengirim Stok_Real untuk semua
//   role (Apoteker tidak lagi buta di Stok & Batch); hak edit stok tetap Owner.
// Tanpa kredensial, database, browser, atau jaringan.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'public/js_master.js'), 'utf8');
const api = fs.readFileSync(path.join(root, 'supabase/functions/api/index.ts'), 'utf8');
const migrasi = fs.readFileSync(path.join(root, 'supabase/migrations/20261224010000_opname_persetujuan_owner.sql'), 'utf8');

const awalOpname = js.indexOf('/* --------------------------------------------------- Stok Opname');
const akhirOpname = js.indexOf('/* --------------------------------------------------- Pelanggan / CRM');
const bagianOpname = js.slice(awalOpname, akhirOpname);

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

// ---------------------------------------------------------------- API ------
test('PERM: keputusan & pratinjau SO hanya Owner; kandidat Apoteker & Kasir; list/simpan semua role', () => {
  assert.ok(api.includes('"opname.setujui": ["Owner"]'));
  assert.ok(api.includes('"opname.tolak": ["Owner"]'));
  assert.ok(api.includes('"opname.pratinjau": ["Owner"]'));
  assert.ok(api.includes('"opname.kandidat": ["Apoteker", "Kasir"]'), 'Owner tidak ikut menghitung fisik');
  for (const nama of ['opname.list', 'opname.simpan']) {
    assert.ok(api.includes(`"${nama}": ["Owner", "Apoteker", "Kasir"]`), `PERM ${nama}`);
  }
});

test('opname.kandidat: semua batch barang aktif termasuk kode batch kosong, plus total_semua untuk KPI', () => {
  const h = potongApi('if (name === "opname.kandidat")', 'if (name === "opname.list")');
  // Aturan 24 Des (kode batch wajib terisi) diganti 31 Des: batch berkode kosong
  // (stok awal lama) ikut di-SO supaya bisa dihitung ulang & disesuaikan.
  assert.doesNotMatch(h, /kode_batch=neq\.|kode_batch=not\.is\.null/, 'kode batch kosong tidak boleh disaring keluar');
  assert.match(h, /master_barang\.aktif=eq\.YA/);
  assert.match(h, /total_semua: totalSemua/);
  assert.match(h, /if \(q\) \{[\s\S]*?select=id_batch,master_barang!inner\(nama_obat\)&limit=1[\s\S]*?Prefer: "count=exact"/, 'total_semua dihitung tanpa filter pencarian saat q terisi');
  assert.match(h, /const total = Number\(String\(r\.headers\.get\("content-range"\)/);
  assert.match(h, /tanggal=eq\.\$\{tanggalSO\}/, 'catatan dibatasi ke tanggal SO berjalan');
  assert.match(h, /await semua\("stok_opname"/, 'semua halaman hasil hari ini dimuat, bukan riwayat 200 baris');
  assert.match(h, /row\.Status_SO = tersimpan\.Status/);
  assert.match(h, /row\.Stok_Fisik = tersimpan\.Stok_Fisik/, 'nilai fisik hanya dikirim pada baris kandidat yang sedang dimuat');
  assert.match(h, /const progresHariIni = terbaruHariIni\.map/);
  assert.match(h, /tersimpan_hari_ini: progresHariIni/);
  assert.doesNotMatch(h, /Stok_Sistem|stok_sistem|stok_real|Harga_Modal/, 'hasil tersimpan tidak membocorkan stok sistem atau harga');
});

test('opnameTerbaruPerBatch: catatan terbaru menang; penolakan terbaru membatalkan hitungan hari itu', () => {
  const ctx = vm.createContext({ Map, String });
  vm.runInContext(sumberFungsi('opnameTerbaruPerBatch', api), ctx);
  const map = ctx.opnameTerbaruPerBatch([
    { kode_obat: 'A', kode_batch: 'B1', status: 'MENUNGGU', diajukan_at: '2026-12-31T10:00:00Z' },
    { kode_obat: 'A', kode_batch: 'B1', status: 'DITOLAK', diajukan_at: '2026-12-31T09:00:00Z' },
    { kode_obat: 'B', kode_batch: 'B2', status: 'DITOLAK', diajukan_at: '2026-12-31T11:00:00Z' },
    { kode_obat: 'B', kode_batch: 'B2', status: 'DISETUJUI', diajukan_at: '2026-12-31T08:00:00Z' }
  ]);
  assert.equal(map.get('A|B1').status, 'MENUNGGU');
  assert.equal(map.get('B|B2').status, 'DITOLAK');
});

test('opname.simpan: non-Owner hanya membuat usulan MENUNGGU tanpa mengubah stok', () => {
  const h = potongApi('if (name === "opname.simpan")', 'if (name === "opname.setujui")');
  const blokNonOwner = h.slice(h.indexOf('if (s.role !== "Owner") {'), h.indexOf('if (selisih !== 0 && !keterangan)'));
  assert.ok(blokNonOwner.length > 0, 'cabang non-Owner ada');
  assert.match(blokNonOwner, /status: "MENUNGGU"/);
  assert.match(blokNonOwner, /return \{ ID: id \};/);
  assert.doesNotMatch(blokNonOwner, /stok_batch.*PATCH|PATCH.*stok_batch/m, 'non-Owner tidak men-PATCH stok_batch');
  assert.doesNotMatch(blokNonOwner, /stok_real: fisik/, 'non-Owner tidak menulis stok_real');
  assert.match(blokNonOwner, /status=eq\.MENUNGGU/, 'tolak usulan ganda untuk batch yang sama');
  const blokOwner = h.slice(h.indexOf('if (selisih !== 0 && !keterangan)'));
  assert.match(blokOwner, /status: "DISETUJUI"/);
  assert.match(blokOwner, /diputuskan_oleh: s\.username/);
  assert.match(blokOwner, /method: "PATCH", body: JSON\.stringify\(\{ stok_real: fisik \}\)/);
});

test('opname.setujui: Owner saja, hitung ulang sistem saat persetujuan lalu set stok', () => {
  const h = potongApi('if (name === "opname.setujui")', 'if (name === "opname.tolak")');
  assert.match(h, /so\.status !== "MENUNGGU"/);
  assert.match(h, /const sistem = Number\(b\.stok_real \|\| 0\), fisik = Number\(so\.stok_fisik\), selisih = fisik - sistem;/);
  assert.match(h, /status: "DISETUJUI", stok_sistem: sistem, selisih, diputuskan_oleh: s\.username/);
  assert.match(h, /stok_real: fisik/);
  assert.doesNotMatch(h, /return \{[^}]*Selisih/, 'selisih tidak dibalas ke klien');
});

test('opname.tolak: Owner saja, status DITOLAK + alasan, tidak mengubah stok', () => {
  const h = potongApi('if (name === "opname.tolak")', 'if (name === "user.list")');
  assert.match(h, /so\.status !== "MENUNGGU"/);
  assert.match(h, /status: "DITOLAK"/);
  assert.match(h, /alasan_tolak/);
  assert.doesNotMatch(h, /stok_real|stok_batch/);
});

test('opname.list mengirim Status & keputusan; stok sistem/selisih hanya untuk Owner', () => {
  const h = potongApi('if (name === "opname.list")', 'stok.ubah (Ubah stok di Master Barang)');
  const map = h.slice(h.indexOf('.map((x) => ('));
  assert.match(map, /Status: x\.status \|\| "DISETUJUI"/);
  assert.match(map, /Diputuskan_Oleh: x\.diputuskan_oleh/);
  assert.match(map, /Alasan_Tolak: x\.alasan_tolak/);
  assert.match(map, /\.\.\.\(lihatStok \? sistemSelisih\(x\) : \{\}\)/);
  assert.doesNotMatch(map.replace(/\.\.\.\(lihatStok \? sistemSelisih\(x\) : \{\}\)/, ''), /Stok_Sistem|Selisih/, 'field stok/selisih hanya ditambahkan lewat cabang Owner');
  assert.doesNotMatch(map, /Harga|Modal/);
  assert.match(h, /const cabang = cabangSesi\(s\), lihatStok = s\.role === "Owner";/);
  assert.match(h, /order=tanggal\.desc,diajukan_at\.desc,id\.desc/);
});

test('stok.list: Stok_Real dikirim untuk semua role; parameter berbasis stok dipakai apa adanya', () => {
  const h = potongApi('if (name === "stok.list")', 'if (name === "stok.simpanBatch")');
  assert.doesNotMatch(h, /bolehLihatStok|tanpaStok/, 'tidak ada lagi penyembunyian stok per role');
  assert.match(h, /const kritis = !!data\.kritis;/);
  assert.match(h, /const sort = \["nama", "stok_asc", "stok_desc", "expired_asc", "terbaru", "margin_asc"\]\.includes\(data\.sort\) \? data\.sort : "nama";/);
  assert.match(h, /const status = \["semua", "tersedia", "habis"\]\.includes\(data\.status\) \? data\.status : "semua";/);
  assert.match(h, /const sembunyikanKosong = data\.sembunyikan_kosong === true;/);
  assert.match(h, /if \(!punyaBatch\.length\) return stokSupplierDariRiwayat\(rows \|\| \[\], \[\], \[\]\);/);
  assert.match(h, /return stokSupplierDariRiwayat\(rows \|\| \[\], detailCocok, invoiceRows\);/);
  assert.match(h, /Stok_Real: b\.stok_real/, 'Stok_Real tetap dikirim di baris batch');
  assert.match(h, /Stok_Real: 0, Harga_Modal_Batch: null/, 'barang tanpa batch tetap Stok_Real 0');
});

test('migrasi persetujuan SO menambah kolom status & keputusan dengan aman', () => {
  for (const kolom of ['status text not null default \'DISETUJUI\'', 'diajukan_at timestamptz', 'diputuskan_oleh text', 'diputuskan_at timestamptz', 'alasan_tolak text']) {
    assert.ok(migrasi.includes(kolom), 'kolom ' + kolom);
  }
  assert.match(migrasi, /check \(status in \('MENUNGGU', 'DISETUJUI', 'DITOLAK'\)\)/);
  assert.match(migrasi, /create index if not exists stok_opname_cabang_status_idx/);
});

// ----------------------------------------------------------- Frontend ------
test('SO: draft dipulihkan saat render, disimpan saat input, status persetujuan tampil', () => {
  assert.match(bagianOpname, /OPNAME_DRAFT = opnameMuatDraft\(\);/);
  assert.match(bagianOpname, /opnameSimpanDraft\(\);/);
  assert.match(bagianOpname, /api\('opname\.setujui', \{ ID: id \}\)/);
  assert.match(bagianOpname, /api\('opname\.tolak', \{ ID: id, Alasan: val\('opTolakAlasan'\) \}\)/);
  assert.match(bagianOpname, /OPNAME_TOTAL_SEMUA = Number\(res\.total_semua/);
  assert.match(bagianOpname, /Menunggu persetujuan/);
});

function vmKpi(total, totalSemua, drafts, tersimpan) {
  const kpi = { innerHTML: '' }, btn = { disabled: false }, hint = { textContent: '' };
  const dom = { opKpi: kpi, opSimpan: btn, opSaveHint: hint };
  const ctx = vm.createContext({
    OPNAME_TOTAL: total, OPNAME_TOTAL_SEMUA: totalSemua, OPNAME_DRAFT: drafts, OPNAME_TERSIMPAN_HARI_INI: tersimpan || {},
    angka: (v) => String(v), document: { getElementById: (id) => dom[id] || null }
  });
  for (const nama of ['opnameDraftRows', 'opnameJumlahTerhitung', 'renderOpnameKpi']) vm.runInContext(sumberFungsi(nama), ctx);
  ctx.renderOpnameKpi();
  return kpi.innerHTML;
}

test('KPI SO memakai total_semua (bukan total hasil pencarian) sehingga progres tidak melebihi 100%', () => {
  const html = vmKpi(7, 100, { 'A|B1': {}, 'D|B4': {} }, {
    'A|B1': { Status: 'MENUNGGU' }, 'B|B2': { Status: 'DISETUJUI' }, 'C|B3': { Status: 'DITOLAK' }
  });
  assert.match(html, /3 <small>\/ 100<\/small>/, 'progres memakai total seluruh batch kandidat');
  assert.match(html, /3% selesai/);
  assert.doesNotMatch(html, /\/ 7</, 'total hasil pencarian tidak dipakai untuk progres');
  // Tanpa total_semua (mis. data lama), jatuh kembali ke total.
  assert.match(vmKpi(7, 0, { 'A|B1': {} }), /1 <small>\/ 7<\/small>/);
});

function localStoragePalsu() {
  const isi = new Map();
  return {
    getItem: (k) => (isi.has(k) ? isi.get(k) : null),
    setItem: (k, v) => { isi.set(k, String(v)); },
    removeItem: (k) => { isi.delete(k); }
  };
}

test('draft SO tersimpan per cabang+user+tanggal, bisa dipulihkan, dan draft lama dimigrasikan', () => {
  const ls = localStoragePalsu();
  const ctx = vm.createContext({
    localStorage: ls, SESSION: { user: { cabang_id: 'PULE', username: 'putri apoteker' } },
    OPNAME_TANGGAL: '2026-12-31',
    OPNAME_DRAFT: { 'OB1|B1': { Kode_Obat: 'OB1', Kode_Batch: 'B1', Nama_Obat: 'Alfa', _fisik: '7' } }
  });
  for (const nama of ['opnameDraftKey', 'opnameDraftLegacyKey', 'opnameMuatDraft', 'opnameSimpanDraft']) vm.runInContext(sumberFungsi(nama), ctx);
  ctx.opnameSimpanDraft();
  assert.equal(ctx.opnameDraftKey(), 'famitra_opname_draft_PULE_putri apoteker_2026-12-31');
  const pulih = ctx.opnameMuatDraft();
  assert.equal(pulih['OB1|B1']._fisik, '7');

  const lsLama = localStoragePalsu();
  lsLama.setItem('famitra_opname_draft_PULE_putri apoteker', JSON.stringify({ 'OB2|B2': { Kode_Obat: 'OB2', Kode_Batch: 'B2', _fisik: '4' } }));
  const migrasi = vm.createContext({ localStorage: lsLama, SESSION: { user: { cabang_id: 'PULE', username: 'putri apoteker' } }, OPNAME_TANGGAL: '2026-12-31' });
  for (const nama of ['opnameDraftKey', 'opnameDraftLegacyKey', 'opnameMuatDraft']) vm.runInContext(sumberFungsi(nama), migrasi);
  assert.equal(migrasi.opnameMuatDraft()['OB2|B2']._fisik, '4', 'draft lama tetap dipulihkan setelah perubahan format kunci');
  assert.equal(lsLama.getItem('famitra_opname_draft_PULE_putri apoteker'), null, 'kunci lama dipindahkan, bukan diduplikasi');
  assert.ok(lsLama.getItem('famitra_opname_draft_PULE_putri apoteker_2026-12-31'));

  // User lain di cabang sama tidak melihat draft ini.
  const lain = vm.createContext({ localStorage: ls, SESSION: { user: { cabang_id: 'PULE', username: 'kasir' } } });
  for (const nama of ['opnameDraftKey', 'opnameMuatDraft']) vm.runInContext(sumberFungsi(nama), lain);
  assert.equal(lain.opnameMuatDraft()['OB1|B1'], undefined);

  // Draft kosong menghapus kunci.
  ctx.OPNAME_DRAFT = {};
  ctx.opnameSimpanDraft();
  assert.equal(ls.getItem('famitra_opname_draft_PULE_putri apoteker'), null);
  // localStorage rusak/diblokir tidak membuat layar error.
  const rusak = vm.createContext({ localStorage: { getItem: () => '{rusak', setItem: () => {}, removeItem: () => {} } });
  vm.runInContext(sumberFungsi('opnameDraftKey'), rusak);
  vm.runInContext(sumberFungsi('opnameMuatDraft'), rusak);
  assert.deepEqual(JSON.parse(JSON.stringify(rusak.opnameMuatDraft())), {});
});

test('simpan SO gagal di tengah: tombol pulih, pesan jelas, dan ulang hanya mengirim sisa draft', async () => {
  const state = { modal: null, toast: [], tutup: 0, muat: 0, riwayat: 0, api: [] };
  let gagalkanKedua = true;
  const ctx = vm.createContext({
    OPNAME_DRAFT: {
      'A|B1': { Kode_Obat: 'A', Kode_Batch: 'B1', Nama_Obat: 'Alfa', _fisik: '10' },
      'B|B2': { Kode_Obat: 'B', Kode_Batch: 'B2', Nama_Obat: 'Beta', _fisik: '0' },
      'C|B3': { Kode_Obat: 'C', Kode_Batch: 'B3', Nama_Obat: 'Gama', _fisik: '5' }
    },
    OPNAME_TERSIMPAN_HARI_INI: {},
    esc: (v) => String(v == null ? '' : v), angka: (n) => String(n),
    modalBuka: (judul, html, aksi) => { state.modal = { judul, html, aksi }; },
    modalTutup: () => { state.tutup++; },
    toast: (pesan) => { state.toast.push(pesan); },
    val: (id) => (id === 'opAlasan' ? 'SO Desember 2026' : ''),
    api: (nama, data) => {
      state.api.push({ nama, kode: data.Kode_Obat });
      if (gagalkanKedua && data.Kode_Obat === 'B') return Promise.reject(new Error('jaringan putus'));
      return Promise.resolve(true);
    },
    document: { getElementById: () => ({ focus() {} }) },
    muatOpnameKerja: () => { state.muat++; }, muatRiwayatOpname: () => { state.riwayat++; },
    Promise, Number, Math, String, Object
  });
  for (const nama of ['opnameKey', 'opnameBatchLabel', 'opnameIsCounted', 'opnameIsValid', 'opnameDraftRows', 'simpanHasilOpname']) {
    vm.runInContext(sumberFungsi(nama), ctx);
  }
  ctx.simpanHasilOpname();
  const tombol = state.modal.aksi.find((a) => a.label === 'Simpan hasil SO');
  const self = { disabled: false, textContent: '' };
  tombol.aksi.call(self);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));

  assert.equal(self.disabled, false, 'tombol diaktifkan lagi setelah gagal');
  assert.equal(self.textContent, 'Simpan hasil SO');
  assert.equal(state.api.length, 2, 'berhenti di item gagal (A sukses, B gagal)');
  assert.match(state.toast[state.toast.length - 1], /Gagal pada Beta · B2: jaringan putus/);
  assert.match(state.toast[state.toast.length - 1], /1 item sebelumnya sudah tersimpan/);
  assert.match(state.toast[state.toast.length - 1], /Klik "Simpan hasil SO" lagi/);
  assert.deepEqual(Object.keys(ctx.OPNAME_DRAFT).sort(), ['B|B2', 'C|B3'], 'draft A terhapus, B & C tersisa');

  // Percobaan ulang: hanya B dan C yang dikirim, A tidak diduplikasi.
  gagalkanKedua = false;
  tombol.aksi.call(self);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(state.api.map((c) => c.kode), ['A', 'B', 'B', 'C'], 'A tidak dikirim ulang');
  assert.deepEqual(Object.keys(ctx.OPNAME_DRAFT), [], 'semua draft selesai');
  assert.match(state.toast[state.toast.length - 1], /SO diajukan \(2 item\)\. Menunggu persetujuan Owner\./);
  assert.equal(state.muat, 1);
  assert.equal(state.riwayat, 1);
});

test('lencana status SO: Menunggu persetujuan / Disetujui / Ditolak', () => {
  const ctx = vm.createContext({ esc: (v) => String(v == null ? '' : v) });
  vm.runInContext(sumberFungsi('opnameStatusBadge'), ctx);
  assert.match(ctx.opnameStatusBadge({ Status: 'MENUNGGU' }), /Menunggu persetujuan/);
  const setuju = ctx.opnameStatusBadge({ Status: 'DISETUJUI', Diputuskan_Oleh: 'owner' });
  assert.match(setuju, /Disetujui/);
  assert.match(setuju, /oleh owner/);
  const tolak = ctx.opnameStatusBadge({ Status: 'DITOLAK', Alasan_Tolak: 'hitung ulang', Diputuskan_Oleh: 'owner' });
  assert.match(tolak, /Ditolak/);
  assert.match(tolak, /title="hitung ulang"/);
});

test('Owner menyetujui usulan SO lewat modal → pratinjau selisih lalu opname.setujui', async () => {
  const state = { modal: null, api: [], toast: [], muat: 0, tutup: 0 };
  const pratinjau = { ID: 'OP-1', Kode_Obat: 'ACETYL', Kode_Batch: 'B1', Stok_Sistem: 12, Stok_Fisik: 10, Selisih: -2, Ada_Selisih: true, Petugas: 'kasir', Keterangan: 'SO Des' };
  const ctx = vm.createContext({
    OPNAME_RIWAYAT: [{ ID: 'OP-1', Kode_Obat: 'ACETYL', Kode_Batch: 'B1', Stok_Fisik: 10, Petugas: 'kasir', Keterangan: 'SO Des', Status: 'MENUNGGU' }],
    esc: (v) => String(v == null ? '' : v), angka: (n) => String(n), isFinite,
    modalBuka: (judul, html, aksi) => { state.modal = { judul, html, aksi }; },
    modalTutup: () => { state.tutup++; },
    toast: (p) => { state.toast.push(p); },
    api: (nama, data) => { state.api.push({ nama, data }); return Promise.resolve(nama === 'opname.pratinjau' ? pratinjau : true); },
    muatRiwayatOpname: () => { state.muat++; }
  });
  for (const nama of ['opnameSelisihTeks', 'opnameSelisihBadge', 'opnameInfoPersetujuan', 'opnameBatchLabel', 'setujuiOpname']) vm.runInContext(sumberFungsi(nama), ctx);
  ctx.setujuiOpname('OP-1');
  await new Promise((r) => setImmediate(r));
  assert.equal(state.modal.judul, 'Setujui hasil SO');
  assert.match(state.modal.html, /ACETYL/);
  assert.match(state.modal.html, /10<\/strong> unit/);
  assert.match(state.modal.html, /Stok sistem saat ini/);
  assert.match(state.modal.html, /Ada selisih -2 unit/);
  const tombol = state.modal.aksi.find((a) => a.label === 'Setujui');
  const self = { disabled: false, textContent: '' };
  tombol.aksi.call(self);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(JSON.parse(JSON.stringify(state.api)), [
    { nama: 'opname.pratinjau', data: { ID: 'OP-1' } },
    { nama: 'opname.setujui', data: { ID: 'OP-1' } }
  ]);
  assert.equal(state.muat, 1);
  assert.match(state.toast[0], /SO disetujui/);
});

test('Owner menolak usulan SO dengan alasan → pratinjau lalu opname.tolak', async () => {
  const state = { modal: null, api: [], toast: [], muat: 0 };
  const pratinjau = { ID: 'OP-2', Kode_Obat: 'ACETYL', Kode_Batch: 'B1', Stok_Sistem: 0, Stok_Fisik: 0, Selisih: 0, Ada_Selisih: false, Petugas: 'kasir' };
  const ctx = vm.createContext({
    OPNAME_RIWAYAT: [{ ID: 'OP-2', Kode_Obat: 'ACETYL', Kode_Batch: 'B1', Stok_Fisik: 0, Petugas: 'kasir', Status: 'MENUNGGU' }],
    esc: (v) => String(v == null ? '' : v), angka: (n) => String(n), isFinite,
    modalBuka: (judul, html, aksi) => { state.modal = { judul, html, aksi }; },
    modalTutup: () => {},
    toast: (p) => { state.toast.push(p); },
    val: (id) => (id === 'opTolakAlasan' ? 'hitung ulang' : ''),
    api: (nama, data) => { state.api.push({ nama, data }); return Promise.resolve(nama === 'opname.pratinjau' ? pratinjau : true); },
    muatRiwayatOpname: () => { state.muat++; }
  });
  for (const nama of ['opnameSelisihTeks', 'opnameSelisihBadge', 'opnameInfoPersetujuan', 'opnameBatchLabel', 'tolakOpname']) vm.runInContext(sumberFungsi(nama), ctx);
  ctx.tolakOpname('OP-2');
  await new Promise((r) => setImmediate(r));
  assert.equal(state.modal.judul, 'Tolak hasil SO');
  assert.match(state.modal.html, /Tidak ada selisih \(fisik = sistem\)/);
  const tombol = state.modal.aksi.find((a) => a.label === 'Tolak');
  tombol.aksi.call({ disabled: false, textContent: '' });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(JSON.parse(JSON.stringify(state.api)), [
    { nama: 'opname.pratinjau', data: { ID: 'OP-2' } },
    { nama: 'opname.tolak', data: { ID: 'OP-2', Alasan: 'hitung ulang' } }
  ]);
  assert.match(state.toast[0], /ditolak; stok tidak berubah/);
});

test('Stok & Batch: non-Owner mengirim parameter stok apa adanya dan melihat kolom stok', () => {
  const dom = {
    stBody: { innerHTML: '', onclick: null }, stPager: { innerHTML: '' }, stHint: { textContent: '' },
    stKritis: { checked: true }, stKosong: { checked: true }, stTinjau: { checked: false },
    stTinjauAmbangUmum: { value: '20' }, stTinjauAmbangNakes: { value: '20' }, stTinjauAmbangMutasi: { value: '20' }
  };
  let dikirim = null;
  const ctx = vm.createContext({
    SESSION: { user: { role: 'Apoteker' } },
    STOK_LIMIT: 50, STOK_OFFSET: 0,
    document: { getElementById: (id) => dom[id] || null },
    val: (id) => (id === 'stStatus' ? 'tersedia' : id === 'stUrut' ? 'stok_asc' : ''),
    api: (nama, data) => {
      dikirim = { nama, data };
      const rows = [{ Nama_Obat: 'Ada batch', Kode_Obat: 'OB1', Kode_Batch: 'B1', Expired_Date: '2027-01-01', Stok_Real: 5, Harga_Modal_Batch: 1000, Margin_Umum: 30, Margin_Nakes: 30, Margin_Mutasi: 30 }];
      return { then: (cb) => { cb({ rows, total: 1, limit: 50, offset: 0, page_count: 1, has_more: false }); return { catch: () => {} }; } };
    },
    esc: (v) => String(v == null ? '' : v), angka: (v) => String(v), rupiah: (v) => String(v), tglIndo: (v) => String(v || ''),
    chipExpired: () => '', tabelKosong: () => '', isFinite, Number, String, Math
  });
  const fungsi = ['bolehEditStok', 'muatStok', 'gambarPagerStok', 'marginStok', 'marginStokChip', 'marginStokCell', 'marginTinjauStok',
    'tipePerluTinjauStok', 'perluTinjauStok', 'ambangTinjauBawaan', 'ambangTinjauStok', 'ambangTinjauSatu', 'tinjauStokBadge', 'pesanKosongStok'];
  for (const nama of fungsi) vm.runInContext(sumberFungsi(nama), ctx);
  vm.runInContext(js.match(/var STOK_TINJAU_TIPE = \[[\s\S]*?\];/)[0], ctx);
  ctx.muatStok(0);
  assert.equal(dikirim.nama, 'stok.list');
  assert.equal(dikirim.data.kritis, true, 'kritis diteruskan untuk non-Owner');
  assert.equal(dikirim.data.status, 'tersedia', 'filter status stok diteruskan untuk non-Owner');
  assert.equal(dikirim.data.sort, 'stok_asc', 'urutan stok diteruskan untuk non-Owner');
  assert.match(dom.stBody.innerHTML, /<td data-label="Stok" class="c num">5<\/td>/, 'non-Owner melihat angka stok');
  assert.equal((dom.stBody.innerHTML.match(/<td/g) || []).length, 8, 'baris 8 sel termasuk stok');
  assert.doesNotMatch(dom.stBody.innerHTML, /data-batch=|data-produk-index=|>Ubah</, 'tombol edit batch tetap tidak dirender untuk non-Owner');
});
