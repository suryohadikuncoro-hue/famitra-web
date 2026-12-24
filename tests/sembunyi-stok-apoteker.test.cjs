// Uji regresi: jumlah stok di Master Barang dan Stok & Batch hanya terlihat
// oleh Owner. Apoteker dan Kasir tidak melihat kolom/angka stok (tombol edit
// stok tetap khusus Owner seperti diuji di tests/edit-stok-owner.test.cjs).
// Tanpa kredensial, database, browser, atau jaringan.
// Run: node --test tests/sembunyi-stok-apoteker.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'public/js_master.js'), 'utf8');

const ROLES_NON_OWNER = ['Apoteker', 'Kasir'];

/** Ambil source satu fungsi global dengan mencocokkan kurung kurawal penutupnya. */
function sumberFungsi(nama, sumber = js) {
  const awal = sumber.indexOf('function ' + nama + '(');
  assert.notEqual(awal, -1, 'fungsi ' + nama + ' ada di js_master.js');
  let dalam = 0;
  for (let i = sumber.indexOf('{', awal); i < sumber.length; i++) {
    if (sumber[i] === '{') dalam++;
    else if (sumber[i] === '}') {
      dalam--;
      if (dalam === 0) return sumber.slice(awal, i + 1);
    }
  }
  throw new Error('fungsi ' + nama + ' tidak tertutup');
}

function elemenKosong() {
  return {
    innerHTML: '', textContent: '', value: '', checked: false, placeholder: '',
    onclick: null, onchange: null, oninput: null,
    addEventListener: function () {}, closest: function () { return null; }
  };
}

/** Render satu layar utuh (js_master.js dijalankan di vm) untuk role tertentu. */
function renderLayar(role, ekspresiRender) {
  const dom = {};
  const ctx = vm.createContext({
    SESSION: { user: { role: role } },
    VIEWS: {},
    document: { getElementById: function (id) { if (!dom[id]) dom[id] = elemenKosong(); return dom[id]; } },
    val: function () { return ''; },
    api: function () { return { then: function () { return { catch: function () {} }; } }; },
    esc: function (v) { return String(v == null ? '' : v); },
    angka: function (v) { return String(v); },
    rupiah: function (v) { return String(v); },
    tglIndo: function (v) { return String(v || ''); },
    chipExpired: function () { return ''; },
    tabelKosong: function () { return ''; },
    clearTimeout: function () {}, setTimeout: function () {},
    isFinite: isFinite, Number: Number, String: String, Math: Math
  });
  vm.runInContext(js, ctx);
  vm.runInContext(ekspresiRender, ctx);
  return dom.app.innerHTML;
}

test('header Master Barang: kolom Stok hanya dirender untuk Owner', () => {
  const owner = renderLayar('Owner', 'VIEWS.barang.render(document.getElementById("app"))');
  assert.match(owner, /<th class="c">Stok<\/th>/, 'Owner melihat kolom Stok');
  for (const role of ROLES_NON_OWNER) {
    const html = renderLayar(role, 'VIEWS.barang.render(document.getElementById("app"))');
    assert.doesNotMatch(html, /<th class="c">Stok<\/th>/, role + ' tidak melihat kolom Stok');
    assert.match(html, /<th>Kode<\/th><th>Nama obat<\/th><th>Kategori<\/th>/, role + ' tetap melihat kolom lain');
  }
});

test('header Stok & Batch: kolom Stok hanya untuk Owner; kontrol berbasis stok disembunyikan dari non-Owner', () => {
  const owner = renderLayar('Owner', 'VIEWS.stok.render(document.getElementById("app"))');
  assert.match(owner, /<th class="c">Stok<\/th>/, 'Owner melihat kolom Stok');
  assert.match(owner, /<option value="stok_asc">Stok paling sedikit<\/option>/, 'Owner melihat urutan stok');
  assert.match(owner, /id="stStatus" class="inp st-filter-select" aria-label="Filter status stok">/, 'Owner: filter status stok tampil');
  assert.match(owner, /<input id="stKosong" type="checkbox" checked/, 'Owner: centang Sembunyikan stok kosong tampil');
  for (const role of ROLES_NON_OWNER) {
    const html = renderLayar(role, 'VIEWS.stok.render(document.getElementById("app"))');
    assert.doesNotMatch(html, /<th class="c">Stok<\/th>/, role + ' tidak melihat kolom Stok');
    // Keputusan 24 Des: Apoteker/Kasir buta stok di Stok & Batch → kontrol
    // berbasis stok disembunyikan (bukan dihapus dari DOM agar pengikatan aman).
    assert.match(html, /id="stStatus" class="inp st-filter-select" aria-label="Filter status stok" style="display:none">/, role + ': filter status stok disembunyikan');
    assert.doesNotMatch(html, /<option value="stok_asc">|<option value="stok_desc">/, role + ': opsi urutan stok tidak ada');
    assert.match(html, /<option value="margin_asc">Margin terendah<\/option>/, role + ': urutan margin tetap ada');
    assert.match(html, /style="cursor:pointer;display:none"><input id="stKritis"/, role + ': Segera kedaluwarsa disembunyikan');
    assert.match(html, /style="cursor:pointer;display:none" title="Baris dengan stok 0 tidak ditampilkan"><input id="stKosong"/, role + ': Sembunyikan stok kosong disembunyikan');
    assert.match(html, /id="stTinjau"/, role + ': filter Perlu ditinjau tetap ada');
  }
});

function vmMuatBarang(role) {
  const dom = {
    bgBody: { innerHTML: '', onclick: null },
    bgKartu: { innerHTML: '', onclick: null },
    bgPager: { innerHTML: '', onclick: null }
  };
  const rows = [{
    Kode_Obat: 'OB1', Nama_Obat: 'Paracetamol', Kategori: 'Obat', Aktif: 'YA', stok: 5, Stok_Min: 10, Satuan: 'strip',
    Harga_Modal: 8000, Harga_Jual_Umum: 10000, Harga_Khusus: 9000, Harga_Jual_Mutasi: 9500, PPN: 11
  }];
  const ctx = vm.createContext({
    SESSION: { user: { role: role } },
    BARANG_HAL: 1,
    document: { getElementById: function (id) { return dom[id] || null; } },
    val: function () { return ''; },
    api: function () {
      return { then: function (cb) { cb({ rows: rows, total: 1, halaman: 1, per_halaman: 100, jumlah_halaman: 1 }); return { catch: function () {} }; } };
    },
    esc: function (v) { return String(v == null ? '' : v); },
    angka: function (v) { return String(v); },
    rupiah: function (v) { return String(v); },
    tabelKosong: function () { return ''; },
    JSON: JSON, Number: Number, String: String, Math: Math
  });
  for (const nama of ['bolehEditStok', 'muatBarang', 'gambarPagerBarang']) vm.runInContext(sumberFungsi(nama), ctx);
  ctx.muatBarang(1);
  return dom;
}

test('Master Barang: angka stok di tabel dan kartu hanya tampil untuk Owner', () => {
  const owner = vmMuatBarang('Owner');
  assert.match(owner.bgBody.innerHTML, /<span class="chip chip-bad">5<\/span>/, 'Owner melihat angka stok di tabel');
  assert.match(owner.bgKartu.innerHTML, /5 strip ✎/, 'Owner melihat angka stok di kartu');
  assert.equal((owner.bgBody.innerHTML.match(/<td/g) || []).length, 10, 'baris Owner punya 10 sel');

  for (const role of ROLES_NON_OWNER) {
    const non = vmMuatBarang(role);
    assert.ok(non.bgBody.innerHTML.includes('Paracetamol'), role + ' tetap melihat daftar barang');
    assert.ok(non.bgBody.innerHTML.includes('10000'), role + ' tetap melihat harga');
    assert.doesNotMatch(non.bgBody.innerHTML, /chip-(ok|bad|warn)">5</, role + ' tidak melihat angka stok di tabel');
    assert.equal((non.bgBody.innerHTML.match(/<td/g) || []).length, 9, role + ': baris tanpa sel stok (9 sel)');
    assert.doesNotMatch(non.bgKartu.innerHTML, /class="chip|Habis|✎/, role + ' tidak melihat chip stok di kartu');
    assert.match(non.bgKartu.innerHTML, /Paracetamol/, role + ' tetap melihat kartu barang');
    assert.match(non.bgKartu.innerHTML, /10000/, role + ' tetap melihat harga di kartu');
  }
});

const FUNGSI_STOK = [
  'bolehEditStok', 'muatStok', 'gambarPagerStok', 'marginStok', 'marginStokChip', 'marginStokCell', 'marginTinjauStok',
  'tipePerluTinjauStok', 'perluTinjauStok', 'ambangTinjauBawaan', 'ambangTinjauStok', 'ambangTinjauSatu',
  'tinjauStokBadge', 'pesanKosongStok'
];
const SUMBER_TIPE_STOK = js.match(/var STOK_TINJAU_TIPE = \[[\s\S]*?\];/)[0];

function vmMuatStok(role) {
  const dom = {
    stBody: { innerHTML: '' }, stPager: { innerHTML: '' }, stHint: { textContent: '' },
    stKritis: { checked: false }, stKosong: { checked: false }, stTinjau: { checked: false },
    stTinjauAmbangUmum: { value: '20' }, stTinjauAmbangNakes: { value: '20' }, stTinjauAmbangMutasi: { value: '20' }
  };
  const rows = [
    { Nama_Obat: 'Ada batch', Kode_Obat: 'OB1', Kode_Batch: 'B1', Expired_Date: '2027-01-01', Stok_Real: 5, Harga_Modal_Batch: 1000, Margin_Umum: 30, Margin_Nakes: 30, Margin_Mutasi: 30 },
    { Nama_Obat: 'Belum ada batch', Kode_Obat: 'OB2', Aktif: 'YA', Belum_Ada_Batch: true, Stok_Real: 0 }
  ];
  const ctx = vm.createContext({
    SESSION: { user: { role: role } },
    STOK_LIMIT: 50, STOK_OFFSET: 0,
    document: { getElementById: function (id) { return dom[id] || null; } },
    val: function (id) { return id === 'stStatus' ? 'semua' : id === 'stUrut' ? 'nama' : ''; },
    api: function () {
      return { then: function (cb) { cb({ rows: rows, total: rows.length, limit: 50, offset: 0, page_count: rows.length, has_more: false }); return { catch: function () {} }; } };
    },
    esc: function (v) { return String(v == null ? '' : v); },
    angka: function (v) { return String(v); },
    rupiah: function (v) { return String(v); },
    tglIndo: function (v) { return String(v || ''); },
    chipExpired: function () { return ''; },
    tabelKosong: function () { return ''; },
    isFinite: isFinite, Number: Number, String: String, Math: Math
  });
  for (const nama of FUNGSI_STOK) vm.runInContext(sumberFungsi(nama), ctx);
  vm.runInContext(SUMBER_TIPE_STOK, ctx);
  ctx.muatStok(0);
  return dom.stBody.innerHTML;
}

test('Stok & Batch: sel angka stok hanya dirender untuk Owner', () => {
  const barisDi = function (html) {
    const i = html.indexOf('Ada batch');
    const awal = html.lastIndexOf('<tr>', i);
    return html.slice(awal, html.indexOf('</tr>', i));
  };
  const owner = vmMuatStok('Owner');
  assert.match(owner, /<td data-label="Stok" class="c num">5<\/td>/, 'Owner melihat sel stok');
  assert.equal((barisDi(owner).match(/<td/g) || []).length, 8, 'baris Owner punya 8 sel');

  for (const role of ROLES_NON_OWNER) {
    const html = vmMuatStok(role);
    assert.ok(html.includes('Ada batch'), role + ' tetap melihat daftar batch');
    assert.doesNotMatch(html, /data-label="Stok"/, role + ' tidak melihat sel stok');
    const baris = barisDi(html);
    assert.equal((baris.match(/<td/g) || []).length, 7, role + ': baris tanpa sel stok (7 sel)');
    assert.doesNotMatch(baris, />5</, role + ' tidak melihat angka stok');
    assert.match(baris, /data-label="Modal efektif"/, role + ' tetap melihat modal efektif');
    assert.match(baris, /data-label="Margin batch"/, role + ' tetap melihat margin batch');
  }
});
