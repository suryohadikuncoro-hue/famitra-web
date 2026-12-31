// Uji regresi filter tampilan Stok Opname (laporan pemilik 25 Des 2026):
// - Dropdown filter harus sinkron dengan OPNAME_FILTER saat layar dirender
//   ulang (sebelumnya selalu tampak "Belum dihitung" walau filter aktif lain).
// - Baris yang statusnya berubah tidak lagi cocok dengan filter aktif (baru
//   dihitung saat filter "Belum dihitung", atau dikosongkan saat "Sudah
//   dihitung") dikeluarkan dari daftar begitu isian dikunci (onchange), tanpa
//   menghapus data/draft; filter "Semua item" tidak membuang baris.
// Tanpa kredensial, database, browser, atau jaringan.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'public/js_master.js'), 'utf8');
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

/** DOM tiruan secukupnya untuk renderOpnameRows: input dibuat dari markup
 *  data-op-index, closest('tr') bisa "dihapus" dari daftar input. */
function buatLingkungan() {
  const dom = {
    opKpi: { innerHTML: '' }, opSaveHint: { textContent: '' }, opEmpty: { hidden: false, textContent: '' },
    opProgress: { innerHTML: '' }, opPager: { innerHTML: '', onclick: null },
    opCari: { value: '' }, opSort: { value: 'nama' }, opFilter: { value: 'belum', onchange: null }
  };
  const body = { _h: '', inputs: [], querySelectorAll(sel) { return sel === '.op-qty' ? this.inputs.slice() : []; } };
  function buatInput(idx) {
    const status = { innerHTML: '' };
    const tr = {
      _pemilik: null,
      querySelector: (sel) => status,
      parentNode: { removeChild: (node) => {
        if (!node || !node._pemilik) return;
        const inp = node._pemilik;
        body.inputs = body.inputs.filter((x) => x !== inp);
        // Tiru DOM: baris <tr> yang dihapus ikut hilang dari innerHTML tabel.
        const p = body._h.indexOf('data-op-index="' + inp.dataset.opIndex + '"');
        if (p >= 0) {
          const awal = body._h.lastIndexOf('<tr>', p);
          const akhir = body._h.indexOf('</tr>', p);
          if (awal >= 0 && akhir >= 0) body._h = body._h.slice(0, awal) + body._h.slice(akhir + 5);
        }
      } }
    };
    const inp = { dataset: { opIndex: String(idx) }, value: '', oninput: null, onchange: null, closest: (sel) => (sel === 'tr' ? tr : null), _status: status };
    tr._pemilik = inp;
    return inp;
  }
  Object.defineProperty(body, 'innerHTML', {
    set(v) {
      this._h = v;
      const arr = [];
      const re = /<input[^>]*>/g;
      let m;
      while ((m = re.exec(v))) {
        const tag = m[0];
        const idx = tag.match(/data-op-index="(\d+)"/);
        if (!idx) continue;
        const inp = buatInput(Number(idx[1]));
        const nilai = tag.match(/value="([^"]*)"/);
        inp.value = nilai ? nilai[1] : '';
        arr.push(inp);
      }
      this.inputs = arr;
    },
    get() { return this._h; }
  });
  dom.opBody = body;

  const simpanan = {};
  const ctx = vm.createContext({
    document: { getElementById: (id) => dom[id] || null },
    val: (id) => (dom[id] ? String(dom[id].value == null ? '' : dom[id].value).trim() : ''),
    esc: (v) => String(v == null ? '' : v),
    angka: (n) => (Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.'),
    tglIndo: (s) => String(s || '—'),
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(simpanan, k) ? simpanan[k] : null),
      setItem: (k, v) => { simpanan[k] = String(v); },
      removeItem: (k) => { delete simpanan[k]; }
    },
    OPNAME_ROWS: [], OPNAME_FILTER: 'belum', OPNAME_DRAFT: {}, OPNAME_TERSIMPAN_HARI_INI: {}, OPNAME_TANGGAL: '2026-12-31', OPNAME_TOTAL: 3, OPNAME_TOTAL_SEMUA: 3,
    OPNAME_PAGE: 0, OPNAME_LIMIT: 50, OPNAME_REQ: 0, OPNAME_RIWAYAT: [],
    setTimeout, clearTimeout, Number, Math, String, Object, Promise, isFinite
  });
  for (const nama of ['opnameKey', 'opnameBatchLabel', 'opnameIsCounted', 'opnameIsValid', 'opnameDraftRows', 'opnameJumlahTerhitung', 'opnameBarisCocokFilter', 'opnameInfoTotal', 'gambarProgresOpname', 'opnameVisibleRows', 'opnameBadge', 'opnameInput', 'renderOpnameKpi', 'renderOpnameRows', 'gambarPagerOpname', 'opnameSimpanDraft', 'muatOpnameKerja']) {
    vm.runInContext(sumberFungsi(nama), ctx);
  }
  return { ctx, dom, body, simpanan };
}

function barisContoh() {
  return [
    { Kode_Obat: 'A', Nama_Obat: 'Alfa', Kode_Batch: 'B1', Expired_Date: '2027-01-01' },
    { Kode_Obat: 'B', Nama_Obat: 'Beta', Kode_Batch: 'B2', Expired_Date: '2027-01-01' },
    { Kode_Obat: 'C', Nama_Obat: 'Gama', Kode_Batch: 'B3', Expired_Date: '2027-01-01' }
  ];
}

test('dropdown filter disinkronkan dengan OPNAME_FILTER saat layar SO dirender', () => {
  assert.match(bagianOpname, /document\.getElementById\('opFilter'\)\.value = OPNAME_FILTER;/);
  assert.match(bagianOpname, /document\.getElementById\('opFilter'\)\.onchange = function \(\) \{ OPNAME_FILTER = this\.value; renderOpnameRows\(\); \};/);
});

test('filter "Belum dihitung": baris yang selesai diisi keluar dari daftar setelah isian dikunci', () => {
  const { ctx, body, dom } = buatLingkungan();
  ctx.OPNAME_ROWS = barisContoh();
  ctx.renderOpnameRows();
  assert.equal(body.inputs.length, 3, 'awal: 3 baris belum dihitung');
  const inp = body.inputs[0];
  inp.value = '5';
  inp.oninput.call(inp);
  assert.equal(ctx.OPNAME_ROWS[0]._fisik, '5');
  assert.match(inp._status.innerHTML, /Sudah dihitung/);
  assert.equal(body.inputs.length, 3, 'baris tetap tampil selama field masih diedit');
  inp.onchange.call(inp);
  assert.equal(body.inputs.length, 2, 'baris terhitung keluar dari filter Belum dihitung');
  assert.doesNotMatch(body.innerHTML, /Alfa/);
  assert.match(dom.opProgress.innerHTML, /<strong>2<\/strong> item di halaman ini untuk dihitung/);
  assert.equal(ctx.OPNAME_ROWS.length, 3, 'data OPNAME_ROWS tetap utuh');
  assert.equal(ctx.OPNAME_DRAFT['A|B1']._fisik, '5', 'draft tetap tersimpan');
  // Pindah ke filter Sudah dihitung -> baris tadi muncul lagi lengkap dengan nilainya.
  ctx.OPNAME_FILTER = 'sudah';
  ctx.renderOpnameRows();
  assert.equal(body.inputs.length, 1);
  assert.match(body.innerHTML, /Alfa/);
  assert.equal(body.inputs[0].value, '5');
});

test('hasil SO tersimpan dipulihkan setelah muat ulang; menunggu/disetujui dihitung, ditolak perlu hitung ulang', async () => {
  const { ctx, body, dom } = buatLingkungan();
  ctx.api = (nama) => Promise.resolve(nama === 'opname.kandidat' ? {
    tanggal: '2026-12-31', total: 3, total_semua: 3,
    rows: [
      Object.assign(barisContoh()[0], { Status_SO: 'DISETUJUI', Stok_Fisik: 5 }),
      Object.assign(barisContoh()[1], { Status_SO: 'MENUNGGU', Stok_Fisik: 0 }),
      Object.assign(barisContoh()[2], { Status_SO: 'DITOLAK' })
    ],
    tersimpan_hari_ini: [
      { Kode_Obat: 'A', Kode_Batch: 'B1', Status: 'DISETUJUI' },
      { Kode_Obat: 'B', Kode_Batch: 'B2', Status: 'MENUNGGU' },
      { Kode_Obat: 'C', Kode_Batch: 'B3', Status: 'DITOLAK' }
    ]
  } : []);
  ctx.muatOpnameKerja(0);
  await new Promise((r) => setImmediate(r));

  assert.equal(ctx.OPNAME_ROWS[0]._fisik, '5');
  assert.equal(ctx.OPNAME_ROWS[1]._fisik, '0', 'nol fisik yang disimpan tetap dianggap hitungan');
  assert.equal(ctx.OPNAME_ROWS[2]._fisik, undefined, 'hasil ditolak tidak dianggap selesai');
  assert.equal(body.inputs.length, 1, 'filter Belum dihitung hanya menampilkan batch yang ditolak untuk dihitung ulang');
  assert.match(body.innerHTML, /Gama/);
  assert.match(dom.opKpi.innerHTML, /2 <small>\/ 3<\/small>/, 'KPI memuat dua hasil tersimpan hari ini');

  ctx.OPNAME_FILTER = 'sudah';
  ctx.renderOpnameRows();
  assert.equal(body.inputs.length, 2);
  assert.deepEqual(body.inputs.map((x) => x.value), ['5', '0']);
  assert.match(body.innerHTML, /menunggu persetujuan/);
  assert.match(body.innerHTML, /disetujui/);
  assert.match(body.innerHTML, /readonly/, 'hasil tersimpan hari ini tidak dapat terhapus dari progres lewat input kosong');
});

test('filter "Sudah dihitung": baris yang dikosongkan keluar dari daftar dan pesan kosong tampil', () => {
  const { ctx, body, dom } = buatLingkungan();
  ctx.OPNAME_ROWS = barisContoh();
  ctx.OPNAME_ROWS[0]._fisik = '5';
  ctx.OPNAME_DRAFT['A|B1'] = Object.assign({}, ctx.OPNAME_ROWS[0]);
  ctx.OPNAME_FILTER = 'sudah';
  ctx.renderOpnameRows();
  assert.equal(body.inputs.length, 1);
  assert.equal(dom.opEmpty.hidden, true);
  const inp = body.inputs[0];
  inp.value = '';
  inp.oninput.call(inp);
  assert.equal(ctx.OPNAME_ROWS[0]._fisik, undefined);
  assert.equal(ctx.OPNAME_DRAFT['A|B1'], undefined, 'draft dihapus saat isian dikosongkan');
  inp.onchange.call(inp);
  assert.equal(body.inputs.length, 0);
  assert.equal(dom.opEmpty.hidden, false);
  assert.match(dom.opEmpty.textContent, /Tidak ada item yang cocok dengan filter ini di halaman ini/);
  assert.match(dom.opProgress.innerHTML, /<strong>0<\/strong> item di halaman ini/);
});

test('filter "Semua item": isian dikunci atau dikosongkan tidak membuang baris dari daftar', () => {
  const { ctx, body } = buatLingkungan();
  ctx.OPNAME_ROWS = barisContoh();
  ctx.OPNAME_FILTER = 'semua';
  ctx.renderOpnameRows();
  assert.equal(body.inputs.length, 3);
  const inp = body.inputs[1];
  inp.value = '7';
  inp.oninput.call(inp);
  inp.onchange.call(inp);
  assert.equal(body.inputs.length, 3, 'baris terhitung tetap tampil di Semua item');
  assert.match(body.innerHTML, /Beta/);
  // Kosongkan lagi baris yang sama: tetap tampil di Semua item.
  inp.value = '';
  inp.oninput.call(inp);
  inp.onchange.call(inp);
  assert.equal(body.inputs.length, 3);
  assert.equal(ctx.OPNAME_ROWS[1]._fisik, undefined);
});

test('opnameBarisCocokFilter: belum/sudah/semua', () => {
  const { ctx } = buatLingkungan();
  const belum = {}, sudah = { _fisik: '0' };
  ctx.OPNAME_FILTER = 'belum';
  assert.equal(ctx.opnameBarisCocokFilter(belum), true);
  assert.equal(ctx.opnameBarisCocokFilter(sudah), false, 'stok fisik 0 tetap dihitung');
  ctx.OPNAME_FILTER = 'sudah';
  assert.equal(ctx.opnameBarisCocokFilter(belum), false);
  assert.equal(ctx.opnameBarisCocokFilter(sudah), true);
  ctx.OPNAME_FILTER = 'semua';
  assert.equal(ctx.opnameBarisCocokFilter(belum), true);
  assert.equal(ctx.opnameBarisCocokFilter(sudah), true);
});
