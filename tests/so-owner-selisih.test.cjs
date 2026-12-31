// Uji regresi keputusan pemilik 25 Des 2026: Owner tidak ikut melakukan SO /
// input stok fisik; Owner hanya perlu mengetahui ada/tidaknya selisih sebelum
// menyetujui usulan.
// - opname.pratinjau (Owner): stok sistem terkini, stok fisik, selisih.
// - Popup Setujui/Tolak memuat pratinjau selisih + badge ada/tidak selisih.
// - Kartu "Menunggu persetujuan Owner" menampilkan stok sistem, fisik, selisih.
// Tanpa kredensial, database, browser, atau jaringan.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'public/js_master.js'), 'utf8');
const api = fs.readFileSync(path.join(root, 'supabase/functions/api/index.ts'), 'utf8');
const awalOpname = js.indexOf('/* --------------------------------------------------- Stok Opname');
const akhirOpname = js.indexOf('/* --------------------------------------------------- Log Aktivitas');
assert.ok(awalOpname !== -1 && akhirOpname > awalOpname, 'blok Stok Opname ditemukan di js_master.js');
const bagianOpname = js.slice(awalOpname, akhirOpname);

function sumberFungsi(nama) {
  const awal = js.indexOf('function ' + nama + '(');
  assert.notEqual(awal, -1, 'fungsi ' + nama + ' ada');
  let dalam = 0;
  for (let i = js.indexOf('{', awal); i < js.length; i++) {
    if (js[i] === '{') dalam++;
    else if (js[i] === '}') { dalam--; if (dalam === 0) return js.slice(awal, i + 1); }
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
test('opname.pratinjau: Owner saja, membaca stok sistem terkini & menghitung selisih', () => {
  assert.ok(api.includes('"opname.pratinjau": ["Owner"]'), 'PERM opname.pratinjau hanya Owner');
  const h = potongApi('if (name === "opname.pratinjau")', 'if (name === "log.list")');
  assert.match(h, /const cabang = cabangSesi\(s\);/);
  assert.match(h, /if \(!id\) throw new Error\("ID SO wajib diisi\."\);/);
  assert.match(h, /if \(\(so\.status \|\| "DISETUJUI"\) !== "MENUNGGU"\) throw new Error\("SO ini sudah diproses/);
  assert.match(h, /const b = await one\("stok_batch", `\?cabang_id=eq\.\$\{encodeURIComponent\(cabang\)\}&kode_obat=eq\.\$\{encodeURIComponent\(so\.kode_obat\)\}&kode_batch=eq\.\$\{encodeURIComponent\(so\.kode_batch\)\}&select=stok_real`\);/);
  assert.match(h, /const sistem = Number\(b\.stok_real \|\| 0\), fisik = Number\(so\.stok_fisik\), selisih = fisik - sistem;/);
  assert.match(h, /Stok_Sistem: sistem, Stok_Fisik: fisik, Selisih: selisih, Ada_Selisih: selisih !== 0/);
});

// ----------------------------------------------------------- Frontend ------
test('popup Setujui & Tolak memanggil pratinjau dan memuat info selisih', () => {
  const setuju = bagianOpname.slice(bagianOpname.indexOf('function setujuiOpname('), bagianOpname.indexOf('function tolakOpname('));
  const tolak = bagianOpname.slice(bagianOpname.indexOf('function tolakOpname('), bagianOpname.indexOf('function muatRiwayatOpname('));
  for (const blok of [setuju, tolak]) {
    assert.match(blok, /api\('opname\.pratinjau', \{ ID: id \}\)/);
    assert.match(blok, /opnameInfoPersetujuan\(p\)/);
  }
  const info = sumberFungsi('opnameInfoPersetujuan');
  assert.match(info, /Stok sistem saat ini/);
  assert.match(info, /Stok fisik dihitung/);
  assert.match(info, /Selisih/);
  assert.match(info, /opnameSelisihBadge\(p\.Selisih\)/);
});

function konteksPopup(opsi) {
  const state = { modal: null, api: [], toast: [], tutup: 0, muat: 0 };
  const context = vm.createContext({
    esc: (v) => String(v == null ? '' : v),
    angka: (n) => (Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.'),
    val: (id) => (id === 'opTolakAlasan' ? (opsi.alasan || '') : ''),
    toast: (p) => state.toast.push(p),
    modalBuka: (judul, html, aksi) => { state.modal = { judul, html, aksi }; },
    modalTutup: () => { state.tutup++; },
    muatRiwayatOpname: () => { state.muat++; },
    api: (nama, data) => {
      state.api.push({ nama, data });
      const hasil = nama === 'opname.pratinjau' ? opsi.pratinjau : true;
      return { then: (cb) => { cb(hasil); return { catch: () => {} }; } };
    },
    Number, Math, String, Object, isFinite
  });
  for (const nama of ['opnameSelisihTeks', 'opnameSelisihBadge', 'opnameInfoPersetujuan', 'opnameBatchLabel', 'setujuiOpname', 'tolakOpname']) {
    vm.runInContext(sumberFungsi(nama), context);
  }
  return { context, state };
}

test('popup Setujui: selisih negatif -> tampil stok sistem, fisik, selisih & badge, lalu setujui', () => {
  const { context, state } = konteksPopup({ pratinjau: { ID: 'OP-1', Kode_Obat: 'OB1', Kode_Batch: 'B01', Stok_Sistem: 100, Stok_Fisik: 95, Selisih: -5, Ada_Selisih: true, Petugas: 'kasir1', Keterangan: 'SO Des' } });
  context.setujuiOpname('OP-1');
  assert.equal(state.api[0].nama, 'opname.pratinjau');
  assert.deepEqual(JSON.parse(JSON.stringify(state.api[0].data)), { ID: 'OP-1' });
  assert.equal(state.modal.judul, 'Setujui hasil SO');
  assert.match(state.modal.html, /Stok sistem saat ini/);
  assert.match(state.modal.html, /Stok fisik dihitung/);
  assert.match(state.modal.html, /100/);
  assert.match(state.modal.html, /95/);
  assert.match(state.modal.html, /<strong style="color:var\(--bad\)">-5<\/strong>/);
  assert.match(state.modal.html, /Ada selisih -5 unit \(fisik lebih sedikit\)/);
  assert.match(state.modal.html, /selisih -5 unit/);
  const tombol = state.modal.aksi.find((a) => a.label === 'Setujui');
  assert.ok(tombol, 'tombol Setujui ada');
  tombol.aksi.call({ disabled: false, textContent: '' });
  assert.equal(state.api[1].nama, 'opname.setujui');
  assert.deepEqual(JSON.parse(JSON.stringify(state.api[1].data)), { ID: 'OP-1' });
  assert.equal(state.muat, 1);
});

test('popup Setujui: selisih 0 -> "Tidak ada selisih" dan catatan tidak mengubah stok', () => {
  const { context, state } = konteksPopup({ pratinjau: { ID: 'OP-2', Kode_Obat: 'OB1', Kode_Batch: 'B02', Stok_Sistem: 40, Stok_Fisik: 40, Selisih: 0, Ada_Selisih: false, Petugas: 'kasir1', Keterangan: 'SO Des' } });
  context.setujuiOpname('OP-2');
  assert.match(state.modal.html, /Tidak ada selisih \(fisik = sistem\)/);
  assert.match(state.modal.html, /<strong>0<\/strong>/);
  assert.match(state.modal.html, /tidak mengubah jumlah stok/);
  assert.doesNotMatch(state.modal.html, /Ada selisih/);
});

test('popup Tolak: menampilkan selisih positif lalu menolak dengan alasan', () => {
  const { context, state } = konteksPopup({ alasan: 'hitung ulang', pratinjau: { ID: 'OP-3', Kode_Obat: 'OB1', Kode_Batch: 'B03', Stok_Sistem: 10, Stok_Fisik: 15, Selisih: 5, Ada_Selisih: true, Petugas: 'kasir1', Keterangan: 'SO Des' } });
  context.tolakOpname('OP-3');
  assert.equal(state.api[0].nama, 'opname.pratinjau');
  assert.equal(state.modal.judul, 'Tolak hasil SO');
  assert.match(state.modal.html, /Ada selisih \+5 unit \(fisik lebih banyak\)/);
  assert.match(state.modal.html, /<strong style="color:var\(--ok\)">\+5<\/strong>/);
  assert.match(state.modal.html, /opTolakAlasan/);
  const tombol = state.modal.aksi.find((a) => a.label === 'Tolak');
  assert.ok(tombol, 'tombol Tolak ada');
  tombol.aksi.call({ disabled: false, textContent: '' });
  assert.equal(state.api[1].nama, 'opname.tolak');
  assert.deepEqual(JSON.parse(JSON.stringify(state.api[1].data)), { ID: 'OP-3', Alasan: 'hitung ulang' });
  assert.equal(state.muat, 1);
});

test('kartu persetujuan Owner: menampilkan stok sistem, stok fisik, dan selisih per usulan', () => {
  const dom = { opApprovalCard: { hidden: true }, opApproval: { innerHTML: '', onclick: null }, opApprovalInfo: { textContent: '' } };
  const ctx = vm.createContext({
    OPNAME_RIWAYAT: [
      { ID: 'OP-1', Tanggal: '2026-12-25', Kode_Obat: 'OB1', Kode_Batch: 'B01', Stok_Sistem: 100, Stok_Fisik: 95, Selisih: -5, Keterangan: 'SO Des', Petugas: 'kasir1', Status: 'MENUNGGU' },
      { ID: 'OP-2', Tanggal: '2026-12-24', Kode_Obat: 'OB2', Kode_Batch: 'B02', Stok_Sistem: 40, Stok_Fisik: 40, Selisih: 0, Keterangan: 'SO Des', Petugas: 'kasir2', Status: 'MENUNGGU' },
      { ID: 'OP-9', Tanggal: '2026-12-20', Kode_Obat: 'OB3', Kode_Batch: 'B03', Stok_Sistem: null, Stok_Fisik: 9, Selisih: null, Keterangan: 'x', Petugas: 'kasir3', Status: 'DITOLAK' }
    ],
    document: { getElementById: (id) => dom[id] || null },
    esc: (v) => String(v == null ? '' : v),
    angka: (n) => (Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.'),
    tglIndo: (s) => String(s || '—')
  });
  vm.runInContext(sumberFungsi('opnameSelisihTeks'), ctx);
  vm.runInContext(sumberFungsi('opnameBatchLabel'), ctx);
  vm.runInContext(sumberFungsi('renderOpnameApproval'), ctx);
  ctx.renderOpnameApproval();
  assert.equal(dom.opApprovalCard.hidden, false);
  assert.match(dom.opApprovalInfo.textContent, /^2 usulan SO menunggu keputusan Owner/);
  const html = dom.opApproval.innerHTML;
  assert.match(html, /<th[^>]*>Stok sistem<\/th>|<td class="c num">100<\/td><td class="c num">95<\/td><td class="c num"><strong style="color:var\(--bad\)">-5<\/strong><\/td>/, 'stok sistem, fisik, selisih negatif tampil');
  assert.match(html, /<td class="c num">100<\/td><td class="c num">95<\/td><td class="c num"><strong style="color:var\(--bad\)">-5<\/strong><\/td>/);
  assert.match(html, /<td class="c num">40<\/td><td class="c num">40<\/td><td class="c num"><strong>0<\/strong><\/td>/);
  assert.doesNotMatch(html, /OP-9/, 'yang sudah diputuskan tidak masuk kartu approval');
  assert.equal(typeof dom.opApproval.onclick, 'function');
});

test('kartu persetujuan Owner tetap tampil dengan pesan kosong bila tidak ada usulan', () => {
  const dom = { opApprovalCard: { hidden: true }, opApproval: { innerHTML: '', onclick: null }, opApprovalInfo: { textContent: '' } };
  const ctx = vm.createContext({
    OPNAME_RIWAYAT: [],
    document: { getElementById: (id) => dom[id] || null },
    esc: (v) => String(v == null ? '' : v),
    angka: (n) => String(Number(n) || 0),
    tglIndo: (s) => String(s || '—')
  });
  vm.runInContext(sumberFungsi('opnameSelisihTeks'), ctx);
  vm.runInContext(sumberFungsi('opnameBatchLabel'), ctx);
  vm.runInContext(sumberFungsi('renderOpnameApproval'), ctx);
  ctx.renderOpnameApproval();
  assert.equal(dom.opApprovalCard.hidden, false, 'kartu tetap tampil untuk Owner meski kosong');
  assert.match(dom.opApproval.innerHTML, /Tidak ada usulan SO yang menunggu persetujuan/);
  assert.match(dom.opApprovalInfo.textContent, /^0 usulan/);
});
