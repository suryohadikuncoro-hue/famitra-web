/* ============================ Master Barang, Stok, Opname, CRM, User ====== */

/* ----------------------------------------------- Master Barang (Bab 4) --- */

VIEWS.barang = {
  title: 'Master Barang',
  render: function (el) {
    el.innerHTML =
      '<div class="card"><div class="card-head">' +
        '<h3>Katalog produk</h3>' +
        '<input id="bgCari" class="inp" style="max-width:230px" placeholder="Cari nama, kode, kategori">' +
        '<button id="bgTambah" class="btn btn-primary"><span class="hanya-desktop">Tambah barang</span><span class="hanya-hp">+ Barang</span></button></div>' +
      // Di HP daftar tampil sebagai kartu (#bgKartu); tabel disembunyikan.
      '<div id="bgKartu" class="m-list hanya-hp"></div>' +
      '<div class="table-wrap bg-table-wrap hanya-desktop"><table class="bg-table" data-tk-off="1"><thead><tr>' +
        // Kolom jumlah stok khusus Owner; Apoteker/Kasir tidak melihat jumlah stok.
        '<th>Kode</th><th>Nama obat</th><th>Kategori</th>' + (bolehEditStok() ? '<th class="c">Stok</th>' : '') +
        '<th class="r" title="Modal dari pembelian terakhir, sudah termasuk PPN dan sudah dikurangi diskon pembelian.">Modal terakhir</th><th class="r">Jual umum</th><th class="r">Jual nakes</th>' +
        '<th class="r">Apotek lain</th><th class="c">PPN</th><th></th>' +
      '</tr></thead><tbody id="bgBody"></tbody></table></div>' +
      '<div id="bgPager" class="pager"></div></div>';

    document.getElementById('bgTambah').onclick = function () { formBarang(null); };
    var t = null;
    document.getElementById('bgCari').addEventListener('input', function () {
      clearTimeout(t); t = setTimeout(function () { muatBarang(1); }, 250);
    });
    muatBarang(1);
  }
};

/* Master Barang dibagi per halaman (100 barang/halaman) supaya tetap ringan.
   BARANG_HAL menyimpan halaman aktif; simpan/nonaktifkan memuat ulang halaman
   yang sama, pencarian kembali ke halaman 1. */
var BARANG_HAL = 1;

function muatBarang(hal) {
  if (hal) BARANG_HAL = hal;
  var tb = document.getElementById('bgBody');
  if (!tb) return;
  // Jumlah stok dan tombol Ubah stok hanya untuk Owner.
  var bolehStok = bolehEditStok();
  tb.innerHTML = bolehStok
    ? '<tr><td colspan="10" class="empty">Memuat…</td></tr>'
    : '<tr><td colspan="9" class="empty">Memuat…</td></tr>';
  api('barang.list', { q: val('bgCari'), halaman: BARANG_HAL, per_halaman: 100 }).then(function (res) {
    // Halaman di luar jangkauan (mis. setelah pencarian) → kembali ke halaman terakhir.
    if (!res.rows.length && res.total > 0 && BARANG_HAL > res.jumlah_halaman) {
      muatBarang(res.jumlah_halaman); return;
    }
    var rows = res.rows;
    gambarPagerBarang(res);
    var kartu = document.getElementById('bgKartu');
    if (kartu) {
      kartu.innerHTML = rows.length ? rows.map(function (b) {
        var habis = b.stok <= 0, menipis = !habis && b.stok <= b.Stok_Min;
        var tint = b.Aktif === 'TIDAK' ? 'mati' : (habis ? 'bad' : (menipis ? 'warn' : 'ok'));
        var kelasStok = habis ? 'chip-bad' : (menipis ? 'chip-warn' : 'chip-ok');
        var teksStok = (habis ? 'Habis' : angka(b.stok) + ' ' + esc(b.Satuan || 'pcs')) + ' ✎';
        var chipStok = bolehStok
          ? '<button type="button" class="chip ' + kelasStok + '" data-stok=\'' + esc(JSON.stringify({ k: b.Kode_Obat, n: b.Nama_Obat })) + '\' aria-label="Ubah stok ' + esc(b.Nama_Obat) + '">' + teksStok + '</button>'
          : '';
        return '<div class="m-kartu' + (b.Aktif === 'TIDAK' ? ' nonaktif' : '') + '" role="button" tabindex="0" data-edit=\'' + esc(JSON.stringify(b)) + '\'>' +
          '<span class="m-av ' + tint + '">' + esc(String(b.Nama_Obat || '?').charAt(0).toUpperCase()) + '</span>' +
          '<div class="m-nm"><b>' + esc(b.Nama_Obat) + '</b><small>' + esc(b.Kode_Obat) + (b.Kategori ? ' · ' + esc(b.Kategori) : '') + '</small></div>' +
          '<div class="m-rt"><b>' + rupiah(b.Harga_Jual_Umum) + '</b>' + chipStok + '</div></div>';
      }).join('') : '<div class="empty">Belum ada barang.</div>';
      kartu.onclick = function (e) {
        var st = e.target.closest('[data-stok]');
        if (st) { formStokBarang(JSON.parse(st.dataset.stok)); return; }
        var ed = e.target.closest('[data-edit]');
        if (ed) formBarang(JSON.parse(ed.dataset.edit));
      };
    }
    if (!rows.length) { tb.innerHTML = tabelKosong('Belum ada barang. Tambahkan lewat tombol di atas.', bolehStok ? 10 : 9); return; }
    tb.innerHTML = rows.map(function (b) {
      var stokKelas = b.stok <= b.Stok_Min ? 'chip-bad' : 'chip-ok';
      return '<tr' + (b.Aktif === 'TIDAK' ? ' style="opacity:.5"' : '') + '>' +
        '<td>' + esc(b.Kode_Obat) + '</td>' +
        '<td><strong>' + esc(b.Nama_Obat) + '</strong>' +
          (b.Barcode ? '<div class="cart-line-meta">' + esc(b.Barcode) + '</div>' : '') + '</td>' +
        '<td>' + esc(b.Kategori) + '</td>' +
        (bolehStok ? '<td class="c" style="white-space:nowrap"><span class="chip ' + stokKelas + '">' + angka(b.stok) + '</span>' +
          ' <button class="btn btn-sm" data-stok=\'' + esc(JSON.stringify({ k: b.Kode_Obat, n: b.Nama_Obat })) + '\' title="Ubah stok" aria-label="Ubah stok ' + esc(b.Nama_Obat) + '">✎</button></td>' : '') +
        '<td class="r num">' + (b.Harga_Modal == null ? '—' : rupiah(b.Harga_Modal)) + '</td>' +
        '<td class="r num">' + rupiah(b.Harga_Jual_Umum) + '</td>' +
        '<td class="r num">' + rupiah(b.Harga_Khusus) + '</td>' +
        '<td class="r num">' + rupiah(b.Harga_Jual_Mutasi) + '</td>' +
        '<td class="c num">' + angka(b.PPN) + '%</td>' +
        '<td class="c" style="white-space:nowrap">' +
          '<button class="btn btn-sm" data-edit=\'' + esc(JSON.stringify(b)) + '\'>Ubah</button> ' +
          '<button class="btn btn-sm btn-danger" data-hapus="' + esc(b.Kode_Obat) + '">Nonaktifkan</button>' +
        '</td></tr>';
    }).join('');

    tb.onclick = function (e) {
      var ed = e.target.closest('[data-edit]');
      if (ed) { formBarang(JSON.parse(ed.dataset.edit)); return; }
      var st = e.target.closest('[data-stok]');
      if (st) { formStokBarang(JSON.parse(st.dataset.stok)); return; }
      var hp = e.target.closest('[data-hapus]');
      if (hp) { var row = rows.find(function (x) { return x.Kode_Obat === hp.dataset.hapus; }); konfirmasiNonaktif(hp.dataset.hapus, row && row.Nama_Obat); }
    };
  }).catch(function (e) {
    tb.innerHTML = bolehStok
      ? '<tr><td colspan="10" class="empty">' + esc(e.message) + '</td></tr>'
      : '<tr><td colspan="9" class="empty">' + esc(e.message) + '</td></tr>';
  });
}

/* --- Penetapan harga di form Ubah barang (satu pintu per barang) ---------
   Keputusan pemilik: tombol markup dan panel daftar kerja markup di Master
   Barang dihapus, penetapan harga dilebur ke dalam form Ubah/Tambah barang.
   Modal terakhir sudah termasuk PPN dan sudah dikurangi diskon pembelian;
   markup Umum, Nakes, dan Apotek lain diisi di kolom terpisah supaya satu
   persen tidak pernah diam-diam dipakai untuk ketiga tingkat. Rumus harga dan
   mode input (persen 0–1000% atau rasio 1–11) mengikuti modul Pembelian:
   hargaDariMarkupJS, markupInputBeliKePersen, dan markupPersenBeliKeInput
   dipakai apa adanya dari js_trx.js supaya angkanya sama. Harga jual tetap
   bisa diketik manual di form ini. */

/* Helper markup khusus Master Barang. Sengaja lokal agar form harga tidak
 * bergantung pada helper di modul Pembelian yang boleh berubah secara terpisah. */
function hargaDariMarkupJS(modal, persen, pembulatan) {
  if (modal === null || !isFinite(Number(modal)) || Number(modal) <= 0 || persen === null || persen === undefined || !isFinite(Number(persen)) || Number(persen) < 0 || Number(persen) > 1000) return null;
  var mentah = Math.round(Number(modal) * (1 + Number(persen) / 100) * 100) / 100;
  if (Number(persen) === 0) return mentah;
  return Number(pembulatan) > 0 ? Math.ceil(mentah / Number(pembulatan)) * Number(pembulatan) : mentah;
}
function markupInputBeliKePersen(v, mode) {
  if (v === null || v === undefined || v === '') return { valid: true, persen: null };
  var n = Number(v);
  if (!isFinite(n)) return { valid: false, persen: null };
  if (mode === 'rasio') {
    if (n < 1 || n > 11) return { valid: false, persen: null };
    return { valid: true, persen: (n - 1) * 100 };
  }
  if (n < 0 || n > 1000) return { valid: false, persen: null };
  return { valid: true, persen: n };
}
function markupPersenBeliKeInput(persen, mode) {
  if (persen === null || persen === undefined) return '';
  return mode === 'rasio' ? 1 + Number(persen) / 100 : Number(persen);
}

/** Bawaan cabang dari pengaturan_harga; diisi muatPengaturanMarkupBarang(). */
var MARKUP_BARANG = { mode: 'persen', pembulatan: 100 };
/** Nama kolom pengaturan_harga untuk tiap tingkat markup. */
var MARKUP_BARANG_KOLOM = { umum: 'markup_umum_persen', nakes: 'markup_nakes_persen', mutasi: 'markup_mutasi_persen' };

function tingkatHargaBarang() { return ['umum', 'nakes', 'mutasi']; }
/** Label tingkat harga; 'mutasi' ditampilkan "Apotek lain" seperti kolom
 *  harga_jual_mutasi di Master Barang. */
function labelTingkatHargaBarang(t) { return t === 'umum' ? 'Umum' : (t === 'nakes' ? 'Nakes' : 'Apotek lain'); }
/** Id kolom markup; satu kolom untuk tiap tingkat. Tanpa argumen tingkat
 *  hasilnya null supaya satu persen tidak pernah dipakai untuk ketiganya. */
function idMarkupBarang(t) { return t === 'umum' ? 'fbMarkupUmum' : (t === 'nakes' ? 'fbMarkupNakes' : (t === 'mutasi' ? 'fbMarkupMutasi' : null)); }
/** Id kolom harga jual tiap tingkat di form barang. */
function idHargaBarang(t) { return t === 'umum' ? 'fbUmum' : (t === 'nakes' ? 'fbKhusus' : (t === 'mutasi' ? 'fbMutasi' : null)); }
/** Id tempat margin tiap tingkat ditampilkan. */
function idMarginBarang(t) { return t === 'umum' ? 'fbMarginUmum' : (t === 'nakes' ? 'fbMarginNakes' : (t === 'mutasi' ? 'fbMarginMutasi' : null)); }
/** Id label kolom markup (satuannya ikut mode) dan padanan nilainya. */
function idLabelMarkupBarang(t) { return t === 'umum' ? 'fbMarkupUmumLabel' : (t === 'nakes' ? 'fbMarkupNakesLabel' : (t === 'mutasi' ? 'fbMarkupMutasiLabel' : null)); }
function idPadananMarkupBarang(t) { return t === 'umum' ? 'fbMarkupUmumPad' : (t === 'nakes' ? 'fbMarkupNakesPad' : (t === 'mutasi' ? 'fbMarkupMutasiPad' : null)); }
/** Mode markup yang dipilih di form; hanya pilihan tampilan form dan tidak
 *  pernah mengubah pengaturan cabang saat barang disimpan. */
function modeMarkupBarang() { return val('fbMarkupMode') === 'rasio' ? 'rasio' : 'persen'; }
/** Satuan yang sesuai mode: persen (%) atau rasio (×). */
function satuanMarkupBarang(mode) { return mode === 'rasio' ? '×' : '%'; }
/** Markup satu tingkat, dinormalkan ke persen memakai batas modul Pembelian
 *  (persen 0–1000, rasio 1–11); null bila kolomnya kosong atau di luar batas. */
function persenMarkupBarang(t) {
  var h = markupInputBeliKePersen(val(idMarkupBarang(t)), MARKUP_BARANG.mode);
  return h.valid ? h.persen : null;
}
/** Semua kolom markup yang terisi harus di dalam batas mode yang aktif. */
function validMarkupBarang() {
  var sah = true;
  tingkatHargaBarang().forEach(function (t) {
    if (!markupInputBeliKePersen(val(idMarkupBarang(t)), MARKUP_BARANG.mode).valid) sah = false;
  });
  return sah;
}
/** Ambang margin (%) yang dianggap aman di form barang; bawaan 20%. */
function ambangMarginBarang() { return 20; }
/** Margin % = (harga jual - modal) / harga jual, sama dengan modul lain. */
function marginHargaBarang(harga, modal) {
  harga = Number(harga) || 0;
  return harga > 0 && modal != null && Number(modal) > 0 ? (harga - Number(modal)) / harga * 100 : null;
}
/** Chip margin satu tingkat: hijau mulai ambang 20%, merah di bawahnya. */
function htmlMarginBarang(harga, modal) {
  var m = marginHargaBarang(harga, modal);
  if (m === null) return '<span class="kpi-sub">margin —</span>';
  return '<span class="chip ' + (m >= ambangMarginBarang() ? 'chip-ok' : 'chip-bad') + '">' + m.toFixed(1).replace('.', ',') + '%</span>';
}
/** Modal terakhir dari form; null bila kosong atau 0 (markup tidak dihitung). */
function modalFormBarang() {
  var v = val('fbModal'); if (v === '') return null;
  var n = Number(v);
  return isFinite(n) && n > 0 ? n : null;
}
/** Keterangan singkat di bawah kolom harga: angka di luar batas, modal belum
 *  ada, atau cara hitungnya. */
function catatanMarkupBarang() {
  var el = document.getElementById('fbCatatan'); if (!el) return;
  if (!validMarkupBarang()) {
    el.textContent = 'Markup di luar batas: persen 0–1000% atau rasio 1–11. Angka itu tidak dihitung sampai diperbaiki.';
    return;
  }
  el.textContent = modalFormBarang() === null
    ? 'Modal terakhir belum ada (kosong atau 0), jadi markup tidak dihitung. Isi Modal terakhir lebih dulu.'
    : 'Markup dihitung dari Modal terakhir' +
      (MARKUP_BARANG.pembulatan > 0 ? ' dan dibulatkan ke atas Rp' + angka(MARKUP_BARANG.pembulatan) : '') +
      '. Harga jual tetap bisa diketik manual.';
}
/** Satuan kolom markup mengikuti mode, dan tiap kolom diberi padanan nilainya
 *  (25% = 1,25× rasio) seperti padananMarkupBeli() di modul Pembelian. */
function padananMarkupBarang() {
  var mode = MARKUP_BARANG.mode, satuan = satuanMarkupBarang(mode);
  tingkatHargaBarang().forEach(function (t) {
    var lab = document.getElementById(idLabelMarkupBarang(t));
    if (lab) lab.textContent = 'Markup ' + labelTingkatHargaBarang(t) + ' (' + satuan + ')';
    var pad = document.getElementById(idPadananMarkupBarang(t)); if (!pad) return;
    var isi = val(idMarkupBarang(t)), n = Number(isi);
    var sah = isi !== '' && isFinite(n) && (mode === 'rasio' ? n >= 1 && n <= 11 : n >= 0 && n <= 1000);
    pad.textContent = !sah ? '' : mode === 'rasio'
      ? '= ' + ((n - 1) * 100).toFixed(2).replace(/\.00$/, '') + '%'
      : '= ' + (n / 100 + 1).toFixed(2).replace(/\.00$/, '') + '× rasio';
  });
}
/** Perbarui margin tiap tingkat dari isi kolom harga saat ini. */
function gambarMarginBarang() {
  var modal = modalFormBarang();
  tingkatHargaBarang().forEach(function (t) {
    var sel = document.getElementById(idMarginBarang(t));
    if (sel) sel.innerHTML = htmlMarginBarang(val(idHargaBarang(t)), modal);
  });
}
/** Tingkat yang harganya sudah terisi dianggap milik pengguna: markup tidak
 *  menimpanya sampai markup tingkat itu sendiri diubah lagi. */
function manualHargaBarang() {
  var m = {};
  tingkatHargaBarang().forEach(function (t) { m[t] = Number(val(idHargaBarang(t))) > 0; });
  return m;
}
/** Isi kolom markup dari pengaturan tersimpan, termasuk mode inputnya. Harga
 *  jadi ikut terisi otomatis untuk tingkat yang harganya belum ditetapkan
 *  (masih 0 atau kosong); harga yang sudah tersimpan atau diketik manual tidak
 *  pernah tertimpa hanya karena formnya dibuka. */
function isiMarkupDariPengaturanBarang(c, manual) {
  var bulat = Number(c.pembulatan);
  MARKUP_BARANG.pembulatan = [0, 100, 500, 1000].indexOf(bulat) >= 0 ? bulat : 100;
  MARKUP_BARANG.mode = c.mode === 'rasio' ? 'rasio' : 'persen';
  var sel = document.getElementById('fbMarkupMode');
  if (sel) sel.value = MARKUP_BARANG.mode;
  tingkatHargaBarang().forEach(function (t) {
    var persen = c[MARKUP_BARANG_KOLOM[t]];
    if (persen == null || persen === '') return;
    var el = document.getElementById(idMarkupBarang(t));
    if (el) el.value = String(markupPersenBeliKeInput(Number(persen), MARKUP_BARANG.mode));
  });
  padananMarkupBarang();
  hitungMarkupBarang(manual, null);
}
/** Bawaan markup cabang untuk form barang, lewat aksi lama harga.pengaturan. */
function muatPengaturanMarkupBarang(manual) {
  return api('harga.pengaturan', {}).then(function (r) {
    if (!r.tersedia) { catatanMarkupBarang(); toast(r.pesan || 'Pengaturan markup tidak tersedia.', true); return; }
    isiMarkupDariPengaturanBarang(r.pengaturan || {}, manual);
  }).catch(function (e) {
    var el = document.getElementById('fbCatatan');
    if (el) el.textContent = 'Markup bawaan tidak bisa dimuat: ' + e.message;
  });
}
/** Hitung harga jual tiap tingkat dari markup tingkat itu sendiri. `manual`
 *  menandai tingkat yang harganya sudah diisi pengguna: tingkat itu tidak
 *  ditimpa, sedangkan tingkat `ubah` selalu dihitung ulang karena markupnya
 *  baru saja diubah. Modal kosong atau 0 berarti tidak ada yang dihitung. */
function hitungMarkupBarang(manual, ubah) {
  var modal = modalFormBarang();
  if (ubah) manual[ubah] = false;
  if (modal === null) {
    if (ubah) toast('Modal terakhir belum ada, jadi markup ' + labelTingkatHargaBarang(ubah) + ' belum bisa dihitung.', true);
  } else {
    tingkatHargaBarang().forEach(function (t) {
      if (manual[t]) return;
      var inp = document.getElementById(idHargaBarang(t));
      var persen = persenMarkupBarang(t);
      if (!inp || persen === null) return;
      var harga = hargaDariMarkupJS(modal, persen, MARKUP_BARANG.pembulatan);
      if (harga === null) return;
      inp.value = String(harga);
    });
  }
  catatanMarkupBarang();
  gambarMarginBarang();
}
/** Ganti mode markup di form. Angka yang sedang tampil dikonversi ke satuan
 *  mode baru (25% menjadi 1,25×) seperti ubahModeMarkupBeli() supaya artinya
 *  tidak berubah diam-diam, lalu harga jual dihitung ulang. Bila ada angka di
 *  luar batas, angkanya dibiarkan apa adanya dan hanya diberi keterangan,
 *  sama seperti modul Pembelian. */
function ubahModeMarkupBarang(manual) {
  var persen = {}, sah = true;
  tingkatHargaBarang().forEach(function (t) {
    var h = markupInputBeliKePersen(val(idMarkupBarang(t)), MARKUP_BARANG.mode);
    persen[t] = h.persen;
    if (!h.valid) sah = false;
  });
  MARKUP_BARANG.mode = modeMarkupBarang();
  if (sah) {
    tingkatHargaBarang().forEach(function (t) {
      var el = document.getElementById(idMarkupBarang(t));
      if (el) el.value = persen[t] === null ? '' : String(markupPersenBeliKeInput(persen[t], MARKUP_BARANG.mode));
    });
  }
  padananMarkupBarang();
  hitungMarkupBarang(manual, null);
}

/* Edit stok langsung (Ubah stok di Master Barang dan Tambah/Ubah batch di
   Stok & Batch) khusus Owner. Frontend hanya menyembunyikan tombolnya; batas
   sebenarnya ada di PERM Edge Function (stok.ubah, stok.simpanBatch). */
function bolehEditStok() {
  return typeof SESSION !== 'undefined' && !!(SESSION && SESSION.user && SESSION.user.role === 'Owner');
}

/* Ubah stok langsung dari Master Barang. Perubahan disimpan lewat stok.ubah
   (khusus Owner), bukan menimpa batch diam-diam, supaya setiap koreksi tercatat
   di riwayat Stokopname: stok sistem, stok fisik, selisih, alasan, petugas. */
function formStokBarang(info) {
  if (!bolehEditStok()) { toast('Hanya Owner yang boleh mengubah stok.', true); return; }
  var kode = String(info.k || '');
  var nama = info.n || kode;
  modalBuka('Ubah stok ' + nama, '<p class="kpi-sub">Memuat…</p>', [{ label: 'Tutup', aksi: modalTutup }]);
  api('stok.list', { kode_obat: kode, semua: true, kritis: false }).then(function (res) {
    var rows = res.rows || [];
    var batch = rows.filter(function (r) { return !r.Belum_Ada_Batch && String(r.Kode_Obat || '') === kode; });
    if (!batch.length) {
      modalBuka('Ubah stok ' + nama,
        '<p class="kpi-sub">Barang ini belum punya batch, jadi stoknya 0. ' +
        'Tambahkan batch dulu lewat menu <strong>Stok &amp; Batch</strong>.</p>',
        [{ label: 'Tutup', aksi: modalTutup }]);
      return;
    }
    var body =
      '<p class="kpi-sub" style="margin-top:0">Isi stok fisik tiap batch. Hanya batch yang berubah yang disimpan, ' +
        'dan setiap perubahan tercatat di riwayat Stokopname.</p>' +
      '<div class="table-wrap"><table><thead><tr><th>Kode batch</th><th>Kedaluwarsa</th>' +
        '<th class="c">Stok sistem</th><th class="c">Stok fisik</th><th class="c">Selisih</th></tr></thead><tbody>' +
      batch.map(function (s, i) {
        var sistem = Number(s.Stok_Real) || 0;
        return '<tr>' +
          '<td><strong>' + esc(opnameBatchLabel(s.Kode_Batch)) + '</strong></td>' +
          '<td>' + tglIndo(s.Expired_Date) + '</td>' +
          '<td class="c num">' + angka(sistem) + '</td>' +
          '<td class="c"><input id="stkV' + i + '" class="inp num" type="number" min="0" step="1" style="width:90px" ' +
            'value="' + sistem + '" data-sistem="' + sistem + '" data-batch="' + esc(s.Kode_Batch) + '" data-id-batch="' + esc(s.ID_Batch || '') + '" ' +
            'aria-label="Stok fisik batch ' + esc(opnameBatchLabel(s.Kode_Batch)) + '"></td>' +
          '<td class="c num" id="stkS' + i + '">0</td>' +
        '</tr>';
      }).join('') + '</tbody></table></div>' +
      '<label class="field" style="margin-top:10px"><span>Alasan perubahan</span>' +
        '<input id="stkAlasan" class="inp" placeholder="cth: hitung ulang rak, barang rusak, salah input"></label>';
    modalBuka('Ubah stok ' + nama, body, [
      { label: 'Batal', aksi: modalTutup },
      { label: 'Simpan stok', kelas: 'btn-primary', aksi: function () { simpanStokBarang(kode, this); } }
    ]);
    document.getElementById('modalBody').oninput = function (e) {
      var inp = e.target.closest('input[id^="stkV"]');
      if (!inp) return;
      var sel = (Number(inp.value) || 0) - Number(inp.dataset.sistem);
      var sel_el = document.getElementById('stkS' + inp.id.slice(4));
      sel_el.textContent = (sel > 0 ? '+' : '') + angka(sel);
      sel_el.style.color = sel < 0 ? 'var(--bad)' : (sel > 0 ? 'var(--ok)' : '');
    };
  }).catch(function (e) {
    modalBuka('Ubah stok ' + nama, '<p class="kpi-sub">' + esc(e.message) + '</p>', [{ label: 'Tutup', aksi: modalTutup }]);
  });
}

function simpanStokBarang(kode, tombol) {
  var inputs = [].slice.call(document.querySelectorAll('#modalBody input[id^="stkV"]'));
  var ubah = [];
  for (var i = 0; i < inputs.length; i++) {
    var n = Number(inputs[i].value);
    if (inputs[i].value === '' || !isFinite(n) || n < 0 || Math.floor(n) !== n) {
      toast('Stok fisik harus bilangan bulat nol atau lebih.', true); inputs[i].focus(); return;
    }
    if (n !== Number(inputs[i].dataset.sistem)) ubah.push({ id: inputs[i].dataset.idBatch || '', batch: inputs[i].dataset.batch, fisik: n });
  }
  if (!ubah.length) { modalTutup(); toast('Tidak ada stok yang berubah.'); return; }
  var alasan = val('stkAlasan');
  if (!alasan) { toast('Alasan perubahan wajib diisi.', true); document.getElementById('stkAlasan').focus(); return; }
  if (tombol) { tombol.disabled = true; tombol.textContent = 'Menyimpan…'; }
  // Disimpan satu per satu supaya kalau ada yang gagal, jelas batch mana.
  var selesai = 0;
  ubah.reduce(function (p, u) {
    return p.then(function () {
      return api('stok.ubah', {
        ID_Batch: u.id || '', Kode_Obat: kode, Kode_Batch: u.batch, Stok_Fisik: u.fisik,
        Keterangan: 'Ubah stok dari Master Barang: ' + alasan
      }).then(function () { selesai++; });
    });
  }, Promise.resolve()).then(function () {
    modalTutup(); toast('Stok diperbarui (' + selesai + ' batch).'); muatBarang();
  }).catch(function (e) {
    toast('Gagal di batch ke-' + (selesai + 1) + ': ' + e.message +
      (selesai ? ' (' + selesai + ' batch sebelumnya sudah tersimpan)' : ''), true);
    if (tombol) { tombol.disabled = false; tombol.textContent = 'Simpan stok'; }
    if (selesai) muatBarang();
  });
}

function gambarPagerBarang(res) {
  var el = document.getElementById('bgPager');
  if (!el) return;
  if (!res.total) { el.innerHTML = ''; return; }
  var hal = res.halaman, n = res.jumlah_halaman;
  var awal = (hal - 1) * res.per_halaman + 1;
  var akhir = Math.min(hal * res.per_halaman, res.total);
  // Nomor halaman: 1, …, sekitar halaman aktif, …, terakhir
  var nomor = [];
  for (var i = 1; i <= n; i++) {
    if (i === 1 || i === n || Math.abs(i - hal) <= 1) nomor.push(i);
    else if (nomor[nomor.length - 1] !== '…') nomor.push('…');
  }
  el.innerHTML =
    '<span class="sub">' + angka(awal) + '–' + angka(akhir) + ' dari ' + angka(res.total) + ' barang</span>' +
    '<span class="pager-tombol">' +
      '<button class="btn btn-sm" data-hal="' + (hal - 1) + '"' + (hal <= 1 ? ' disabled' : '') + '>‹ Sebelumnya</button>' +
      nomor.map(function (x) {
        return x === '…'
          ? '<span class="sub">…</span>'
          : '<button class="btn btn-sm' + (x === hal ? ' btn-primary' : '') + '" data-hal="' + x + '">' + x + '</button>';
      }).join('') +
      '<button class="btn btn-sm" data-hal="' + (hal + 1) + '"' + (hal >= n ? ' disabled' : '') + '>Berikutnya ›</button>' +
    '</span>';
  el.onclick = function (e) {
    var b = e.target.closest('[data-hal]');
    if (!b || b.disabled) return;
    muatBarang(Number(b.dataset.hal));
    var tabel = document.getElementById('bgBody');
    if (tabel && tabel.closest('.card')) tabel.closest('.card').scrollIntoView({ block: 'start' });
  };
}

function formBarang(b) {
  var edit = !!b;
  b = b || {};
  modalBuka(edit ? 'Ubah ' + b.Nama_Obat : 'Tambah barang baru',
    '<div class="grid g2">' +
      '<label class="field"><span>Kode obat</span><input id="fbKode" class="inp" value="' +
        esc(b.Kode_Obat || '') + '"' + (edit ? ' readonly' : '') + '></label>' +
      '<label class="field"><span>Barcode</span><input id="fbBarcode" class="inp" value="' + esc(b.Barcode || '') + '"></label>' +
    '</div>' +
    '<label class="field"><span>Nama obat</span><input id="fbNama" class="inp" value="' + esc(b.Nama_Obat || '') + '"></label>' +
    '<div class="grid g3">' +
      '<label class="field"><span>Kategori</span><input id="fbKat" class="inp" value="' + esc(b.Kategori || '') + '"></label>' +
      '<label class="field"><span>Satuan</span><input id="fbSatuan" class="inp" value="' + esc(b.Satuan || 'Pcs') + '"></label>' +
      '<label class="field"><span>Stok minimum</span><input id="fbMin" class="inp num" type="number" value="' +
        (b.Stok_Min || 10) + '"></label>' +
    '</div>' +
    // Golongan kosong ditampilkan apa adanya ("belum diisi"), bukan otomatis
    // terlihat "Bebas" — sebelumnya menyesatkan karena browser memilih opsi pertama.
    '<label class="field"><span>Golongan</span><select id="fbGol" class="inp" data-seg="1">' +
      (['Bebas', 'Bebas Terbatas', 'Resep', 'Khusus'].indexOf(b.Golongan) < 0
        ? '<option value="" selected disabled>— Belum diisi, pilih golongan —</option>' : '') +
      ['Bebas', 'Bebas Terbatas', 'Resep', 'Khusus'].map(function (g) {
        return '<option value="' + g + '"' + (b.Golongan === g ? ' selected' : '') + '>' + g + '</option>';
      }).join('') + '</select></label>' +
    // Penetapan harga satu pintu di sini: modal terakhir (sudah termasuk PPN dan
    // sudah dikurangi diskon pembelian), tiga kolom markup per tipe pelanggan,
    // lalu tiga harga jual dengan marginnya. Mode markup bisa persen atau rasio
    // seperti di menu Pembelian; mode ini hanya pilihan di form dan tidak
    // mengubah pengaturan cabang saat barang disimpan.
    '<div class="grid g2">' +
      '<label class="field"><span>Modal terakhir</span><input id="fbModal" class="inp num" type="number" min="0" value="' +
        (b.Harga_Modal == null ? '' : b.Harga_Modal) + '">' +
        '<small class="sub">Nilai dari pembelian terakhir: sudah termasuk PPN dan sudah dikurangi diskon pembelian.</small></label>' +
      '<label class="field"><span>Mode markup</span><select id="fbMarkupMode" class="inp">' +
        '<option value="persen">Persen di atas modal (%)</option>' +
        '<option value="rasio">Rasio pengali modal (×)</option></select>' +
        '<small class="sub">Mengubah mode mengonversi angka yang tampil, jadi artinya tidak berubah.</small></label>' +
    '</div>' +
    '<div class="grid g3">' +
      tingkatHargaBarang().map(function (t) {
        return '<label class="field"><span id="' + idLabelMarkupBarang(t) + '">Markup ' + labelTingkatHargaBarang(t) + ' (%)</span>' +
          '<input id="' + idMarkupBarang(t) + '" class="inp num" type="number" step="0.01" placeholder="kosong = tidak dihitung">' +
          '<small class="kpi-sub" id="' + idPadananMarkupBarang(t) + '"></small></label>';
      }).join('') +
    '</div>' +
    '<div class="grid g3">' +
      '<label class="field"><span>Harga jual umum</span><input id="fbUmum" class="inp num" type="number" min="0" value="' +
        (b.Harga_Jual_Umum || 0) + '"><small class="sub" id="fbMarginUmum"></small></label>' +
      '<label class="field"><span>Harga khusus (nakes)</span><input id="fbKhusus" class="inp num" type="number" min="0" value="' +
        (b.Harga_Khusus || 0) + '"><small class="sub" id="fbMarginNakes"></small></label>' +
      '<label class="field"><span>Harga jual mutasi (apotek lain)</span><input id="fbMutasi" class="inp num" type="number" min="0" value="' +
        (b.Harga_Jual_Mutasi || 0) + '"><small class="sub" id="fbMarginMutasi"></small></label>' +
    '</div>' +
    '<p class="kpi-sub" id="fbCatatan"></p>' +
    '<label class="field"><span>PPN (%)</span><input id="fbPPN" class="inp num" type="number" value="' + (b.PPN || 0) + '"></label>' +
    '<p class="kpi-sub">Harga khusus dan harga mutasi juga bisa diisi dari faktur pembelian — ' +
      'nilainya hanya ditimpa bila kolom itu diisi (lebih dari 0) pada faktur.</p>' +
    (edit ? '<p class="kpi-sub">Status barang: ' +
      (b.Aktif === 'TIDAK'
        ? '<span class="chip chip-bad">Nonaktif</span> — tidak muncul di kasir.'
        : '<span class="chip chip-ok">Aktif</span> — muncul di kasir.') +
      ' Menyimpan perubahan <strong>tidak</strong> mengubah status ini.</p>' : '') +
    (edit ? '<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">' +
      (b.Aktif === 'TIDAK'
        ? '<button type="button" class="btn btn-sm" id="fbAktifkan">Aktifkan kembali</button>'
        : '<button type="button" class="btn btn-sm btn-danger" id="fbNonaktif">Nonaktifkan barang</button>') +
      '<button type="button" class="btn btn-sm btn-danger" id="fbHapus">Hapus permanen</button>' +
      '</div>' : ''),
    [
      { label: 'Batal', aksi: modalTutup },
      { label: edit ? 'Simpan perubahan' : 'Simpan barang', kelas: 'btn-primary', aksi: function () {
          if (!val('fbGol')) { toast('Pilih golongan obat terlebih dahulu.', true); return; }
          api('barang.simpan', {
            mode: edit ? 'edit' : 'baru',
            Kode_Obat: val('fbKode'), Nama_Obat: val('fbNama'), Kategori: val('fbKat'),
            Satuan: val('fbSatuan'), Barcode: val('fbBarcode'), Stok_Min: numVal('fbMin'), Golongan: val('fbGol'),
            Harga_Modal: numVal('fbModal'), Harga_Jual_Umum: numVal('fbUmum'),
            Harga_Khusus: numVal('fbKhusus'), Harga_Jual_Mutasi: numVal('fbMutasi'),
            PPN: numVal('fbPPN')
          }).then(function () {
            modalTutup(); toast('Barang tersimpan.'); muatBarang();
          }).catch(function (e) { toast(e.message, true); });
        } }
    ]);
  var nonaktif = document.getElementById('fbNonaktif');
  if (nonaktif) nonaktif.onclick = function () { modalTutup(); konfirmasiNonaktif(b.Kode_Obat, b.Nama_Obat); };
  var aktifkan = document.getElementById('fbAktifkan');
  if (aktifkan) aktifkan.onclick = function () { modalTutup(); konfirmasiAktifkan(b.Kode_Obat, b.Nama_Obat); };
  var hapus = document.getElementById('fbHapus');
  if (hapus) hapus.onclick = function () { modalTutup(); konfirmasiHapusPermanen(b.Kode_Obat, b.Nama_Obat); };

  // manual[t] = true berarti harga tingkat itu sudah ditetapkan (tersimpan atau
  // diketik di form ini) dan tidak boleh ditimpa markup, kecuali markup tingkat
  // itu sendiri diubah lagi.
  var manual = manualHargaBarang();
  tingkatHargaBarang().forEach(function (t) {
    var inpMarkup = document.getElementById(idMarkupBarang(t));
    if (inpMarkup) inpMarkup.oninput = function () {
      MARKUP_BARANG.mode = modeMarkupBarang();
      padananMarkupBarang();
      hitungMarkupBarang(manual, t);
    };
    var inp = document.getElementById(idHargaBarang(t));
    if (inp) inp.oninput = function () { manual[t] = true; gambarMarginBarang(); };
  });
  var mode = document.getElementById('fbMarkupMode');
  if (mode) mode.onchange = function () { ubahModeMarkupBarang(manual); };
  var inpModal = document.getElementById('fbModal');
  // Modal ditulis: harga yang belum ditetapkan pengguna diisi dari markup,
  // marginnya dihitung ulang. Harga yang sudah ada tidak disentuh.
  if (inpModal) inpModal.oninput = function () { hitungMarkupBarang(manual, null); };
  MARKUP_BARANG.mode = modeMarkupBarang();   // form baru: mode bawaan persen, lalu ditimpa pengaturan
  padananMarkupBarang();
  gambarMarginBarang();
  catatanMarkupBarang();
  muatPengaturanMarkupBarang(manual);
}

function konfirmasiAktifkan(kode, nama) {
  modalBuka('Aktifkan kembali barang',
    '<p>Barang <strong>' + esc(nama || kode) + '</strong> akan muncul kembali di katalog dan kasir.</p>',
    [
      { label: 'Batal', aksi: modalTutup },
      { label: 'Aktifkan', kelas: 'btn-primary', aksi: function () {
          api('barang.aktifkan', { Kode_Obat: kode }).then(function () {
            modalTutup(); toast('Barang diaktifkan kembali.'); muatBarang();
          }).catch(function (e) { toast(e.message, true); });
        } }
    ]);
}

function konfirmasiHapusPermanen(kode, nama) {
  modalBuka('Hapus permanen',
    '<p>Barang <strong>' + esc(nama || kode) + '</strong> akan <strong>dihapus dari master</strong>, bukan sekadar dinonaktifkan.</p>' +
    '<p class="kpi-sub">Hanya bisa dilakukan kalau barang belum pernah dipakai: tidak ada stok, ' +
      'tidak ada riwayat penjualan, pembelian, retur, paket promo, maupun program refill. ' +
      'Kalau sudah dipakai, pakai <strong>Nonaktifkan</strong> supaya catatan lama tetap utuh.</p>',
    [
      { label: 'Batal', aksi: modalTutup },
      { label: 'Hapus permanen', kelas: 'btn-danger', aksi: function () {
          api('barang.hapusPermanen', { Kode_Obat: kode }).then(function () {
            modalTutup(); toast('Barang dihapus permanen.'); muatBarang();
          }).catch(function (e) { toast(e.message, true); });
        } }
    ]);
}

function konfirmasiNonaktif(kode, nama) {
  modalBuka('Nonaktifkan barang',
    '<p>Barang <strong>' + esc(nama || kode) + '</strong> <span class="sub">(' + esc(kode) + ')</span> akan disembunyikan dari katalog dan POS. ' +
    'Riwayat nota lama tetap utuh.</p>',
    [
      { label: 'Batal', aksi: modalTutup },
      { label: 'Nonaktifkan', kelas: 'btn-danger', aksi: function () {
          api('barang.hapus', { Kode_Obat: kode }).then(function () {
            modalTutup(); toast('Barang dinonaktifkan.'); muatBarang();
          }).catch(function (e) { toast(e.message, true); });
        } }
    ]);
}

/* ------------------------------------------------------- Stok & batch --- */

var STOK_OFFSET = 0;
var STOK_LIMIT = 50;
/** Tipe pelanggan pada kolom "Margin batch": kunci kolom Margin_* dan label UI-nya
 *  (sejalan dengan labelTingkatHargaBarang di Master Barang). */
var STOK_TINJAU_TIPE = [
  { kunci: 'Umum', label: 'Umum' },
  { kunci: 'Nakes', label: 'Nakes' },
  { kunci: 'Mutasi', label: 'Apotek lain' }
];

/**
 * Ambang margin (%) bawaan penyaring "Perlu ditinjau", satu nilai per tipe pelanggan.
 * Ini satu-satunya tempat angka bawaan 20% berada, supaya nanti sumbernya bisa
 * diganti (mis. pengaturan per cabang) tanpa menyentuh logika penyaring.
 */
function ambangTinjauBawaan() {
  return { Umum: 20, Nakes: 20, Mutasi: 20 };
}

VIEWS.stok = {
  title: 'Stok & Batch',
  render: function (el) {
    var ambangBawaan = ambangTinjauBawaan();
    // Kontrol berbasis stok hanya untuk Owner; Apoteker/Kasir buta stok di menu ini.
    var bolehStok = bolehEditStok();
    var gayaSembunyi = bolehStok ? '' : ' style="display:none"';
    el.innerHTML =
      '<div class="card"><div class="card-head">' +
        '<h3>Stok per batch</h3>' +
        '<select id="stCariJenis" class="inp" aria-label="Jenis pencarian stok"><option value="barang">Nama/kode barang</option><option value="batch">Kode batch</option></select>' +
        '<input id="stCari" class="inp st-filter-search" placeholder="Cari nama atau kode barang">' +
        '<select id="stStatus" class="inp st-filter-select" aria-label="Filter status stok"' + gayaSembunyi + '>' +
          '<option value="semua">Semua status</option><option value="tersedia">Ada stok</option><option value="habis">Stok habis</option>' +
        '</select>' +
        '<select id="stUrut" class="inp st-filter-select" aria-label="Urutkan stok">' +
          '<option value="nama">Nama A–Z</option>' +
          (bolehStok ? '<option value="stok_asc">Stok paling sedikit</option><option value="stok_desc">Stok paling banyak</option>' : '') +
          '<option value="expired_asc">Kedaluwarsa terdekat</option>' +
          '<option value="terbaru">Batch terbaru</option><option value="margin_asc">Margin terendah</option>' +
        '</select>' +
        '<label class="chip st-filter-check" style="cursor:pointer' + (bolehStok ? '' : ';display:none') + '"><input id="stKritis" type="checkbox" style="margin-right:5px">' +
          'Segera kedaluwarsa</label>' +
        '<label class="chip st-filter-check" style="cursor:pointer' + (bolehStok ? '' : ';display:none') + '" title="Baris dengan stok 0 tidak ditampilkan"><input id="stKosong" type="checkbox" checked style="margin-right:5px">' +
          'Sembunyikan stok kosong</label>' +
        '<label class="chip st-filter-check" style="cursor:pointer" title="Tampilkan hanya baris yang margin salah satu tipenya di bawah ambang tipe itu; baris bermodal kosong tetap tampil"><input id="stTinjau" type="checkbox" style="margin-right:5px">' +
          'Perlu ditinjau</label>' +
        '<span class="chip st-filter-check st-filter-ambang-wrap" title="Ambang margin (%) tiap tipe pelanggan untuk penyaring Perlu ditinjau">' +
          '<strong class="st-filter-ambang-title">Ambang perlu ditinjau</strong>' +
          STOK_TINJAU_TIPE.map(function (tipe) {
            return '<label class="st-filter-ambang-item"><span>' + tipe.label + '</span>' +
              '<span class="st-filter-ambang-control"><input id="stTinjauAmbang' + tipe.kunci + '" class="st-filter-ambang" type="number" min="0" step="1" inputmode="decimal" value="' + ambangBawaan[tipe.kunci] + '" aria-label="Ambang margin ' + tipe.label + '"><span>%</span></span></label>';
          }).join('') +
        '</span>' +
        (bolehEditStok() ? '<button id="stTambah" class="btn btn-primary">Tambah batch</button>' : '') + '</div>' +
      '<p id="stHint" class="kpi-sub st-filter-hint" style="margin-top:0">Semua barang master cabang ini ditampilkan; barang tanpa batch memiliki stok 0.</p>' +
      '<div class="st-legend" aria-label="Keterangan margin"><span><i class="st-dot st-dot-ok"></i>Margin tersedia</span><span><i class="st-dot st-dot-bad"></i>Margin negatif</span><span><i class="st-dot st-dot-muted"></i>Belum tersedia</span></div>' +
      '<div class="table-wrap"><table data-tk="1" data-stok-table="1"><thead><tr>' +
        '<th>Obat</th><th>Kode batch / supplier</th><th>Kedaluwarsa</th><th>Sisa waktu</th>' +
        // Kolom jumlah stok khusus Owner; Apoteker/Kasir tidak melihat jumlah stok.
        (bolehEditStok() ? '<th class="c">Stok</th>' : '') +
        '<th class="r" title="Biaya modal efektif untuk batch ini setelah PPN dan diskon">Modal efektif batch</th><th class="r" title="(Harga jual SKU − modal batch) ÷ harga jual SKU">Margin batch</th><th></th>' +
      '</tr></thead><tbody id="stBody"></tbody></table></div><div id="stPager" class="pager"></div></div>';

    var tombolTambah = document.getElementById('stTambah');
    if (tombolTambah) tombolTambah.onclick = function () { formBatch(null); };
    document.getElementById('stKritis').onchange = function () { muatStok(0); };
    document.getElementById('stKosong').onchange = function () { muatStok(0); };
    document.getElementById('stTinjau').onchange = function () { muatStok(0); };
    document.getElementById('stStatus').onchange = function () { muatStok(0); };
    document.getElementById('stUrut').onchange = function () { muatStok(0); };
    document.getElementById('stCariJenis').onchange = function () {
      document.getElementById('stCari').placeholder = val('stCariJenis') === 'batch' ? 'Cari kode batch' : 'Cari nama atau kode barang';
      muatStok(0);
    };
    var t = null;
    document.getElementById('stCari').addEventListener('input', function () {
      clearTimeout(t); t = setTimeout(function () { muatStok(0); }, 250);
    });
    STOK_TINJAU_TIPE.forEach(function (tipe) {
      document.getElementById('stTinjauAmbang' + tipe.kunci).addEventListener('input', function () {
        if (!document.getElementById('stTinjau').checked) return;
        clearTimeout(t); t = setTimeout(function () { muatStok(0); }, 250);
      });
    });
    muatStok(0);
  }
};

function muatStok(offset) {
  if (typeof offset === 'number') STOK_OFFSET = Math.max(0, offset);
  var tb = document.getElementById('stBody');
  if (!tb) return;
  // Jumlah stok dan kontrol berbasis stok hanya untuk Owner.
  var bolehStok = bolehEditStok();
  var status = bolehStok ? (val('stStatus') || 'semua') : 'semua', sort = val('stUrut') || 'nama';
  if (!bolehStok && (sort === 'stok_asc' || sort === 'stok_desc')) sort = 'nama';
  var hint = document.getElementById('stHint');
  if (hint) hint.textContent = document.getElementById('stTinjau').checked
    ? 'Baris ditampilkan bila margin salah satu tipe (Umum, Nakes, Apotek lain) di bawah ambang tipe itu; baris bermodal kosong tetap ditampilkan.'
    : sort === 'nama' && status === 'semua' && !(bolehStok && document.getElementById('stKritis').checked)
      ? 'Semua barang master cabang ini ditampilkan; barang tanpa batch memiliki stok 0.'
      : 'Filter dan urutan diterapkan pada seluruh hasil batch, bukan hanya halaman yang terlihat.';
  tb.innerHTML = bolehStok
    ? '<tr><td colspan="9" class="empty">Memuat…</td></tr>'
    : '<tr><td colspan="8" class="empty">Memuat…</td></tr>';
  var permintaanStok = { q: val('stCari'), jenis: val('stCariJenis') || 'barang', kritis: bolehStok && document.getElementById('stKritis').checked, status: status, sort: sort, limit: STOK_LIMIT, offset: STOK_OFFSET };
  if (sort === 'margin_asc') {
    permintaanStok.sembunyikan_kosong = bolehStok && document.getElementById('stKosong').checked;
    permintaanStok.perlu_ditinjau = document.getElementById('stTinjau').checked;
    permintaanStok.ambang_tinjau = ambangTinjauStok();
  }
  api('stok.list', permintaanStok)
    .then(function (res) {
      var rows = res.rows || [];
      if (!rows.length && res.total > 0 && STOK_OFFSET >= res.total) {
        muatStok(Math.floor((res.total - 1) / STOK_LIMIT) * STOK_LIMIT); return;
      }
      var sembunyikanKosong = document.getElementById('stKosong').checked;
      if (!bolehStok) sembunyikanKosong = false;
      var tinjauAktif = document.getElementById('stTinjau').checked;
      var ambangTinjau = ambangTinjauStok();
      var tersembunyi = 0, tersembunyiTinjau = 0;
      var baris = rows.filter(function (s) {
        if (sembunyikanKosong) {
          var kosong = Number(s.Stok_Real || 0) <= 0;
          if (kosong) { tersembunyi++; return false; }
        }
        if (tinjauAktif && !perluTinjauStok(s, ambangTinjau)) { tersembunyiTinjau++; return false; }
        return true;
      });
      if (!baris.length) {
        if ((tersembunyi || tersembunyiTinjau) && res.has_more) {
          muatStok(Number(res.next_offset || STOK_OFFSET + STOK_LIMIT)); return;
        }
        gambarPagerStok(res, tersembunyi, true, tersembunyiTinjau, tinjauAktif);
        tb.innerHTML = tabelKosong(pesanKosongStok(tersembunyi, tersembunyiTinjau), bolehStok ? 9 : 8);
        return;
      }
      gambarPagerStok(res, tersembunyi, false, tersembunyiTinjau, tinjauAktif);
      tb.innerHTML = baris.map(function (s, posisi) {
        var belumAdaBatch = s.Belum_Ada_Batch;
        return '<tr>' +
          '<td><strong>' + esc(s.Nama_Obat) + '</strong>' +
            '<div class="cart-line-meta">' + esc(s.Kode_Obat) + (s.Aktif === 'TIDAK' ? ' · Nonaktif' : '') + '</div></td>' +
          '<td data-label="Batch / supplier">' + (belumAdaBatch
            ? '<span class="chip chip-warn">Belum ada batch</span>'
            : '<strong class="st-batch-code">' + esc(s.Kode_Batch) + '</strong><div class="cart-line-meta">Supplier: ' + esc(s.Supplier || 'Supplier belum tercatat') + '</div>') + '</td>' +
          '<td data-label="Kedaluwarsa">' + (belumAdaBatch ? '—' : tglIndo(s.Expired_Date)) + '</td>' +
          '<td data-label="Sisa waktu">' + (belumAdaBatch ? '—' : chipExpired(s.sisa_hari, s.Expired_Date)) + '</td>' +
          (bolehStok ? '<td data-label="Stok" class="c num">' + angka(s.Stok_Real || 0) + '</td>' : '') +
          '<td data-label="Modal efektif" class="r num">' + (belumAdaBatch || s.Harga_Modal_Batch == null ? '—' : rupiah(s.Harga_Modal_Batch)) + '</td>' +
          '<td data-label="Margin batch" class="r num">' + marginStokCell(s) + tinjauStokBadge(s, tinjauAktif, ambangTinjau) + '</td>' +
          '<td class="c tk-aksi">' + (!bolehEditStok() ? '' : (belumAdaBatch
            ? '<button class="btn btn-sm btn-primary" data-produk-index="' + posisi + '">Tambah batch</button>'
            : '<button class="btn btn-sm" data-batch=\'' + esc(JSON.stringify(s)) + '\'>Ubah</button>')) + '</td>' +
        '</tr>';
      }).join('');
      tb.onclick = function (e) {
        var p = e.target.closest('[data-produk-index]');
        if (p) {
          var produk = baris[Number(p.dataset.produkIndex)];
          if (produk) formBatch(null, { Kode_Obat: produk.Kode_Obat, Nama_Obat: produk.Nama_Obat });
          return;
        }
        var b = e.target.closest('[data-batch]');
        if (b) formBatch(JSON.parse(b.dataset.batch));
      };
    }).catch(function (e) {
      tb.innerHTML = bolehStok
        ? '<tr><td colspan="9" class="empty">' + esc(e.message) + '</td></tr>'
        : '<tr><td colspan="8" class="empty">' + esc(e.message) + '</td></tr>';
    });
}

function marginStok(v) { return v == null ? '—' : Number(v).toFixed(1).replace('.', ',') + '%'; }
function marginStokChip(v) {
  if (v == null) return '<span class="st-margin-empty">—</span>';
  return '<span class="chip ' + (Number(v) < 0 ? 'chip-bad' : 'chip-ok') + '">' + marginStok(v) + '</span>';
}
function marginStokCell(s) {
  return '<div class="st-margin-list" aria-label="Margin batch"><div><span>Umum</span>' + marginStokChip(s.Margin_Umum) + '</div>' +
    '<div><span>Nakes</span>' + marginStokChip(s.Margin_Nakes) + '</div>' +
    '<div><span>Apotek lain</span>' + marginStokChip(s.Margin_Mutasi) + '</div></div>';
}

/**
 * Dasar penyaring "Perlu ditinjau": margin tiap tipe pada kolom "Margin batch" —
 * (harga jual tipe itu − modal batch) ÷ harga jual tipe itu × 100 — yaitu
 * Margin_Umum, Margin_Nakes, dan Margin_Mutasi dari Edge Function yang sama.
 * Penyaring memakai angka yang persis sama dengan yang tampil di kolom, jadi
 * angka kolom dan hasil penyaringan tidak pernah berbeda. Baris yang marginnya
 * belum bisa dihitung (modal batch kosong atau harga jual belum ada) dihitung
 * sebagai perlu ditinjau, bukan dibuang.
 */
function marginTinjauStok(s, kunci) {
  var v = s['Margin_' + kunci];
  return v == null ? null : Number(v);
}

/** Tipe-tipe yang membuat baris ini perlu ditinjau, beserta marginnya. */
function tipePerluTinjauStok(s, ambang) {
  var gagal = [];
  STOK_TINJAU_TIPE.forEach(function (tipe) {
    var m = marginTinjauStok(s, tipe.kunci);
    if (m === null || !isFinite(m) || m < ambang[tipe.kunci]) {
      gagal.push({ kunci: tipe.kunci, label: tipe.label, margin: m === null || !isFinite(m) ? null : m });
    }
  });
  return gagal;
}

/** Baris perlu ditinjau bila margin salah satu tipe ada di bawah ambang tipe itu. */
function perluTinjauStok(s, ambang) {
  return tipePerluTinjauStok(s, ambang).length > 0;
}

/** Ambang margin (%) yang sedang dipakai, satu nilai per tipe pelanggan. */
function ambangTinjauStok() {
  var bawaan = ambangTinjauBawaan(), hasil = {};
  STOK_TINJAU_TIPE.forEach(function (tipe) {
    hasil[tipe.kunci] = ambangTinjauSatu('stTinjauAmbang' + tipe.kunci, bawaan[tipe.kunci]);
  });
  return hasil;
}

/** Satu ambang dari kolom isian; jatuh ke nilai bawaan bila kosong atau tidak sah. */
function ambangTinjauSatu(id, bawaan) {
  var teks = val(id);
  if (teks === '') return bawaan;
  var v = Number(teks);
  return isFinite(v) ? v : bawaan;
}

/** Penanda tipe mana yang memicu penyaring, hanya saat penyaring aktif. */
function tinjauStokBadge(s, aktif, ambang) {
  if (!aktif) return '';
  var gagal = tipePerluTinjauStok(s, ambang);
  if (!gagal.length) return '';
  if (s.Harga_Modal_Batch == null) {
    return '<div class="st-tinjau-badges"><span class="chip chip-warn st-tinjau-badge" title="Modal batch belum ada, jadi margin semua tipe belum bisa dihitung">Modal batch kosong</span></div>';
  }
  return '<div class="st-tinjau-badges">' + gagal.map(function (g) {
    var nilai = g.margin === null
      ? 'harga jual belum ada'
      : marginStok(g.margin) + ' < ' + marginStok(ambang[g.kunci]);
    return '<span class="chip chip-warn st-tinjau-badge" title="Margin ' + esc(g.label) + ' di bawah ambang tipe ini">' + esc(g.label) + ': ' + nilai + '</span>';
  }).join('') + '</div>';
}

/** Pesan tabel saat seluruh baris halaman ini tersaring habis. */
function pesanKosongStok(tersembunyi, tersembunyiTinjau) {
  if (!tersembunyiTinjau) {
    return tersembunyi
      ? 'Semua baris di halaman ini berstok 0 dan disembunyikan. Matikan "Sembunyikan stok kosong" untuk melihatnya.'
      : 'Tidak ada barang atau batch yang cocok.';
  }
  if (!tersembunyi) {
    return 'Semua baris di halaman ini tidak lolos penyaring "Perlu ditinjau". Matikan penyaring itu atau naikkan ambang marginnya.';
  }
  return 'Semua baris di halaman ini tersaring: ' + angka(tersembunyi) + ' baris berstok 0 dan ' +
    angka(tersembunyiTinjau) + ' baris bermargin di atas ambang.';
}

function gambarPagerStok(res, tersembunyi, semuaTersembunyi, tersembunyiTinjau, tinjauAktif) {
  var el = document.getElementById('stPager');
  if (!el) return;
  var sembunyikanKosong = bolehEditStok() && document.getElementById('stKosong').checked;
  var catatan = '';
  if (sembunyikanKosong && tersembunyi) {
    catatan = '<span class="sub">' + angka(tersembunyi) + ' baris berstok 0 disembunyikan.</span>';
  } else if (sembunyikanKosong && semuaTersembunyi && !(res.rows || []).length) {
    // Halaman memang kosong dari server, bukan karena penyaring margin.
    catatan = '<span class="sub">Semua baris di halaman ini berstok 0.</span>';
  }
  if (tinjauAktif && tersembunyiTinjau) {
    catatan += '<span class="sub">' + angka(tersembunyiTinjau) + ' baris margin di atas ambang disembunyikan.</span>';
  }
  var total = Number(res.total) || 0, limit = Number(res.limit) || STOK_LIMIT, offset = Number(res.offset) || 0;
  if (!total) { el.innerHTML = ''; return; }
  var halaman = Math.floor(offset / limit) + 1, jumlahHalaman = Math.ceil(total / limit);
  var jumlahDiHalaman = Number(res.page_count) || res.rows.length;
  var awal = offset + 1, akhir = Math.min(offset + jumlahDiHalaman, total);
  var label = res.pagination_unit === 'barang' ? 'barang' : 'hasil';
  el.innerHTML = '<span class="sub">' + angka(awal) + '–' + angka(akhir) + ' dari ' + angka(total) + ' ' + label + '</span>' +
    '<span class="pager-tombol"><button class="btn btn-sm" data-stoffset="' + Math.max(0, offset - limit) + '"' + (offset <= 0 ? ' disabled' : '') + '>‹ Sebelumnya</button>' +
    '<span class="sub">Halaman ' + angka(halaman) + ' dari ' + angka(jumlahHalaman) + '</span>' +
    '<button class="btn btn-sm" data-stoffset="' + Number(res.next_offset || offset + limit) + '"' + (!res.has_more ? ' disabled' : '') + '>Berikutnya ›</button></span>' + catatan;
  el.onclick = function (e) {
    var b = e.target.closest('[data-stoffset]');
    if (!b || b.disabled) return;
    muatStok(Number(b.dataset.stoffset));
  };
}

function formBatch(s, produk) {
  if (!bolehEditStok()) { toast('Hanya Owner yang boleh menambah atau mengubah batch stok.', true); return; }
  var edit = !!s;
  s = s || {};
  produk = produk || {};
  var kodeBatchKosong = edit && !String(s.Kode_Batch || '').trim();
  var kodeAwal = edit ? (s.Kode_Obat || '') : (produk.Kode_Obat || '');
  var kodeObatTerkunci = !!produk.Kode_Obat;
  modalBuka(edit ? 'Ubah batch ' + s.Kode_Batch : (produk.Kode_Obat ? 'Tambah batch barang' : 'Tambah batch'),
    '<div class="grid g2">' +
      '<label class="field"><span>Kode obat</span><input id="fsKode" class="inp" value="' +
        esc(kodeAwal) + '"' + (kodeObatTerkunci ? ' readonly' : '') + '></label>' +
      '<label class="field"><span>Kode batch</span><input id="fsBatch" class="inp" value="' +
        esc(s.Kode_Batch || '') + '"' + (edit && !kodeBatchKosong ? ' readonly' : '') + '></label>' +
      '<label class="field"><span>Tanggal kedaluwarsa</span><input id="fsExp" class="inp" type="date" value="' +
        esc(s.Expired_Date || '') + '"></label>' +
      '<label class="field"><span>Stok fisik</span><input id="fsStok" class="inp num" type="number" value="' +
        (s.Stok_Real || 0) + '"></label>' +
    '</div>' +
    (kodeBatchKosong ? '<p class="kpi-sub" style="margin:0 0 12px">Kode batch pada data ini kosong. Isi kode batch yang benar untuk memperbaiki data.</p>' : '') +
    '<label class="field"><span>Modal efektif batch ini</span><input id="fsModal" class="inp num" type="number" value="' +
      (s.Harga_Modal_Batch == null ? '' : s.Harga_Modal_Batch) + '"></label>' +
    // Alasan wajib bila angka stok berubah; ikut tercatat di Log Aktivitas.
    '<label class="field"><span>Alasan perubahan stok</span><input id="fsAlasan" class="inp" placeholder="cth: hitung ulang rak, tambah stok awal, koreksi salah input">' +
      '<span class="kpi-sub" style="margin:4px 0 0">Wajib diisi bila stok berubah; boleh kosong bila hanya modal/kedaluwarsa yang diubah.</span></label>',
    [
      { label: 'Batal', aksi: modalTutup },
      { label: 'Simpan batch', kelas: 'btn-primary', aksi: function () {
          var kodeObat = val('fsKode').toUpperCase();
          var kodeBatch = val('fsBatch').trim();
          var expired = val('fsExp');
          var stok = numVal('fsStok');
          var modal = numVal('fsModal');
          var alasan = val('fsAlasan').trim();
          if (!kodeObat || !kodeBatch || !expired) { toast('Kode obat, kode batch, dan tanggal kedaluwarsa wajib diisi.', true); return; }
          if (stok < 0 || modal < 0) { toast('Stok dan harga modal tidak boleh negatif.', true); return; }
          if (stok !== Number(s.Stok_Real || 0) && !alasan) { toast('Alasan perubahan stok wajib diisi.', true); return; }
          if (edit) {
            var kodeObatLama = String(s.Kode_Obat || '').toUpperCase();
            var kodeBatchLama = String(s.Kode_Batch || '').trim();
            if (kodeObat !== kodeObatLama || kodeBatch !== kodeBatchLama) {
              var pesan = 'Kode obat berubah: ' + (kodeObatLama || '—') + ' → ' + kodeObat + '.\n' +
                'Kode batch berubah: ' + (kodeBatchLama || '—') + ' → ' + kodeBatch + '.\n\n' +
                'Stok batch ini akan berpindah barang. Pastikan kode baru benar. Lanjutkan?';
              if (!confirm(pesan)) return;
            }
          }
          api('stok.simpanBatch', {
            ID_Batch: s.ID_Batch || '', Kode_Obat: kodeObat, Kode_Batch: kodeBatch, Expired_Date: expired,
            Stok_Real: stok, Harga_Modal_Batch: modal, Keterangan: alasan
          }).then(function () {
            modalTutup(); toast('Batch tersimpan.'); muatStok();
          }).catch(function (e) { toast(e.message, true); });
        } }
    ]);
}

/* --------------------------------------------------- Stok Opname ---------
   Hitung fisik (SO) dilakukan Apoteker/Kasir dan bersifat buta bagi mereka:
   stok sistem, selisih, dan harga tidak pernah ditampilkan maupun dikirim
   server (lihat opname.kandidat/opname.list di API). Hasil hitung menjadi
   usulan MENUNGGU untuk Owner.
   Owner tidak ikut mengisi stok fisik; menunya hanya meninjau usulan — stok
   sistem, stok fisik, dan selisih (opname.list + opname.pratinjau) — lalu
   menyetujui (stok batch diset ke angka fisik) atau menolak. */
var OPNAME_ROWS = [];
var OPNAME_FILTER = 'belum';
var OPNAME_DRAFT = {};
var OPNAME_PAGE = 0;
var OPNAME_LIMIT = 50;
var OPNAME_TOTAL = 0;
var OPNAME_TOTAL_SEMUA = 0;
var OPNAME_TERSIMPAN_HARI_INI = {};
var OPNAME_TANGGAL = '';
var OPNAME_RIWAYAT = [];
var OPNAME_REQ = 0;
var OPNAME_CARI_OWNER = '';   // kata kunci pencarian (huruf kecil) di layar SO Owner

VIEWS.opname = {
  title: 'Stok Opname',
  render: function (el) {
    // Owner tidak ikut melakukan SO / input stok fisik: layarnya khusus
    // meninjau usulan (stok sistem, fisik, selisih) lalu menyetujui/menolak.
    if (bolehEditStok()) { renderOpnameOwner(el); return; }
    el.innerHTML =
      '<div class="op-head card">' +
        '<div class="op-head-main"><span class="eyebrow">PENGHITUNGAN STOK</span><h3>Stok Opname</h3>' +
          '<p class="kpi-sub">Hitung stok fisik per batch. Stok sistem disembunyikan; hasil hitung diajukan ke Owner dan stok baru berubah setelah disetujui.</p></div>' +
        '<button id="opMuat" class="btn">Muat ulang</button>' +
      '</div>' +
      '<div class="op-kpi-grid" id="opKpi"></div>' +
      '<div class="card op-workspace">' +
        '<div class="op-toolbar">' +
          '<div class="op-search"><label class="field"><span>Cari obat atau batch</span><input id="opCari" class="inp" placeholder="Nama, kode obat, atau kode batch"></label></div>' +
          '<div class="op-filter"><label class="field"><span>Tampilkan</span><select id="opFilter" class="inp"><option value="belum">Belum dihitung</option><option value="semua">Semua item</option><option value="sudah">Sudah dihitung</option></select></label></div>' +
          '<div class="op-sort"><label class="field"><span>Urutkan</span><select id="opSort" class="inp"><option value="nama">Nama obat</option><option value="expired">Kedaluwarsa terdekat</option></select></label></div>' +
        '</div>' +
        '<div class="op-progress" id="opProgress"></div>' +
        '<div class="op-list-wrap"><table class="op-table" data-tk="off"><thead><tr><th>Obat / kode</th><th>Batch & ED</th><th class="c">Stok fisik</th><th>Status</th></tr></thead><tbody id="opBody"></tbody></table></div>' +
        '<div class="op-empty" id="opEmpty" hidden></div>' +
        '<div class="op-pager" id="opPager"></div>' +
        '<div class="op-actions"><span class="sub" id="opSaveHint">Isi stok fisik pada item yang dihitung.</span><button id="opSimpan" class="btn btn-primary" disabled>Simpan hasil SO</button></div>' +
      '</div>' +
      '<div class="card op-history"><div class="card-head"><h3>Riwayat hitung fisik terakhir</h3><span class="sub">Maksimal 200 catatan terbaru</span></div>' +
        '<div class="table-wrap"><table data-tk="1"><thead><tr><th>Tanggal</th><th>Obat</th><th>Batch</th><th class="c">Fisik</th><th>Keterangan</th><th>Petugas</th><th>Status</th></tr></thead><tbody id="opHistory"></tbody></table></div></div>';

    document.getElementById('opMuat').onclick = function () { muatOpnameKerja(); };
    var opCariTimer = null;
    document.getElementById('opCari').oninput = function () {
      clearTimeout(opCariTimer); opCariTimer = setTimeout(function () { muatOpnameKerja(0); }, 250);
    };
    // Samakan dropdown dengan filter yang benar-benar dipakai. OPNAME_FILTER
    // bisa tersisa dari kunjungan sebelumnya saat menu dibuka ulang, sedangkan
    // <select> hasil render selalu menampilkan opsi pertama ("Belum dihitung").
    document.getElementById('opFilter').value = OPNAME_FILTER;
    document.getElementById('opFilter').onchange = function () { OPNAME_FILTER = this.value; renderOpnameRows(); };
    document.getElementById('opSort').onchange = function () { muatOpnameKerja(0); };
    document.getElementById('opSimpan').onclick = simpanHasilOpname;
    // Pulihkan draft hitungan yang tersimpan di perangkat ini (per cabang & user).
    OPNAME_TANGGAL = opnameTanggalHariIni();
    OPNAME_DRAFT = opnameMuatDraft();
    OPNAME_TERSIMPAN_HARI_INI = {};
    muatOpnameKerja();
    muatRiwayatOpname();
  }
};

/* Layar Stok Opname untuk Owner: tanpa tabel hitung/input stok fisik.
   Hanya kartu usulan yang menunggu keputusan (dengan stok sistem, stok fisik,
   dan selisih) + riwayat. */
function renderOpnameOwner(el) {
  el.innerHTML =
    '<div class="op-head card">' +
      '<div class="op-head-main"><span class="eyebrow">PERSETUJUAN STOK OPNAME</span><h3>Stok Opname</h3>' +
        '<p class="kpi-sub">Owner tidak mengisi stok fisik. Tinjau usulan hitung fisik dari Apoteker/Kasir — periksa stok sistem, stok fisik, dan selisihnya sebelum menyetujui.</p></div>' +
      '<button id="opMuat" class="btn">Muat ulang</button>' +
    '</div>' +
    '<div class="card op-cari-owner">' +
      '<div class="op-cari-baris">' +
        '<label class="field"><span>Cari barang</span><input id="opCariOwner" class="inp" type="search" placeholder="Nama obat, kode obat, kode batch, keterangan, atau petugas"></label>' +
        '<button id="opCariOwnerBtn" class="btn" type="button">Cari</button>' +
      '</div>' +
    '</div>' +
    '<div class="card op-approval" id="opApprovalCard">' +
      '<div class="card-head"><h3>Menunggu persetujuan Owner</h3><span class="sub" id="opApprovalInfo"></span>' +
        '<button id="opSetujuiMassal" class="btn btn-primary btn-sm" hidden>Setujui semua tanpa selisih</button></div>' +
      '<div class="table-wrap"><table data-tk="1"><thead><tr><th>Tanggal</th><th>Obat</th><th>Batch</th><th class="c">Stok sistem</th><th class="c">Stok fisik</th><th class="c">Selisih</th><th>Keterangan</th><th>Diajukan oleh</th><th></th></tr></thead><tbody id="opApproval"></tbody></table></div></div>' +
    '<div class="card op-history"><div class="card-head"><h3>Riwayat hitung fisik terakhir</h3><span class="sub">Maksimal 200 catatan terbaru</span></div>' +
      '<div class="table-wrap"><table data-tk="1"><thead><tr><th>Tanggal</th><th>Obat</th><th>Batch</th><th class="c">Stok sistem</th><th class="c">Fisik</th><th class="c">Selisih</th><th>Keterangan</th><th>Petugas</th><th>Status</th></tr></thead><tbody id="opHistory"></tbody></table></div></div>';
  document.getElementById('opMuat').onclick = function () { muatRiwayatOpname(); };
  document.getElementById('opSetujuiMassal').onclick = setujuiOpnameMassal;
  // Kotak pencarian Owner: menyaring kartu "Menunggu persetujuan" dan tabel
  // riwayat tanpa memuat ulang data. Tombol "Cari" menjalankan hal yang sama
  // dengan mengetik (dan mengembalikan fokus ke kotak isian).
  OPNAME_CARI_OWNER = '';
  var inCariOwner = document.getElementById('opCariOwner');
  var terapkanCariOwner = function () {
    OPNAME_CARI_OWNER = String(inCariOwner.value || '').trim().toLocaleLowerCase();
    renderOpnameApproval();
    tampilkanRiwayatOpname();
  };
  inCariOwner.oninput = terapkanCariOwner;
  document.getElementById('opCariOwnerBtn').onclick = function () { terapkanCariOwner(); inCariOwner.focus(); };
  muatRiwayatOpname();
}

/** Angka selisih berwarna: negatif merah, positif hijau, 0 netral. */
function opnameSelisihTeks(sel) {
  if (sel === null || sel === undefined || sel === '') return '<span class="sub">—</span>';
  var n = Number(sel);
  if (!isFinite(n)) return '<span class="sub">—</span>';
  var warna = n < 0 ? 'var(--bad)' : (n > 0 ? 'var(--ok)' : '');
  return '<strong' + (warna ? ' style="color:' + warna + '"' : '') + '>' + (n > 0 ? '+' : '') + angka(n) + '</strong>';
}

/** Chip penanda ada/tidaknya selisih untuk popup persetujuan Owner. */
function opnameSelisihBadge(sel) {
  if (sel === null || sel === undefined || sel === '') return '<span class="chip">Selisih tidak tersedia</span>';
  var n = Number(sel);
  if (!isFinite(n)) return '<span class="chip">Selisih tidak tersedia</span>';
  if (n === 0) return '<span class="chip chip-ok">Tidak ada selisih (fisik = sistem)</span>';
  return '<span class="chip chip-warn">Ada selisih ' + (n > 0 ? '+' : '') + angka(n) + ' unit (' + (n > 0 ? 'fisik lebih banyak' : 'fisik lebih sedikit') + ')</span>';
}

/** Ringkasan stok sistem / stok fisik / selisih untuk popup Setujui & Tolak. */
function opnameInfoPersetujuan(p) {
  return '<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:10px 0 8px;text-align:center">' +
      '<div><span class="sub" style="display:block">Stok sistem saat ini</span><strong style="display:block;font-size:20px">' + angka(p.Stok_Sistem) + '</strong></div>' +
      '<div><span class="sub" style="display:block">Stok fisik dihitung</span><strong style="display:block;font-size:20px">' + angka(p.Stok_Fisik) + '</strong></div>' +
      '<div><span class="sub" style="display:block">Selisih</span><strong style="display:block;font-size:20px">' + opnameSelisihTeks(p.Selisih) + '</strong></div>' +
    '</div>' +
    '<p style="margin:0 0 8px">' + opnameSelisihBadge(p.Selisih) + '</p>';
}

function opnameKey(r) { return String(r.Kode_Obat || '') + '|' + String(r.Kode_Batch || ''); }
/** Label batch untuk ditampilkan: kode batch kosong (data stok awal lama yang
 *  diinput tanpa kode batch) ditulis "Tanpa batch" supaya barisnya tetap jelas. */
function opnameBatchLabel(kode) { return String(kode == null ? '' : kode).trim() ? String(kode) : 'Tanpa batch'; }
/** Cocokkan baris SO dengan kata kunci pencarian Owner (q sudah huruf kecil &
 *  di-trim): nama/kode obat, kode batch + labelnya, keterangan, atau petugas. */
function opnameCocokCari(r, q) {
  if (!q) return true;
  return [r.Nama_Obat, r.Kode_Obat, r.Kode_Batch, opnameBatchLabel(r.Kode_Batch), r.Keterangan, r.Petugas]
    .join(' ').toLocaleLowerCase().indexOf(q) >= 0;
}
function opnameIsCounted(r) { return r._fisik !== undefined && r._fisik !== null && r._fisik !== ''; }
function opnameIsValid(r) { return opnameIsCounted(r) && Number.isFinite(Number(r._fisik)) && Number.isInteger(Number(r._fisik)) && Number(r._fisik) >= 0; }
function opnameDraftRows() { return Object.keys(OPNAME_DRAFT).map(function (k) { return OPNAME_DRAFT[k]; }); }
function opnameTanggalHariIni() {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date()); }
  catch (e) { return new Date().toISOString().slice(0, 10); }
}
/* Progres harian adalah gabungan kunci unik yang sudah tersimpan dan draft lokal. */
function opnameJumlahTerhitung() {
  var kunci = Object.create(null);
  Object.keys(OPNAME_TERSIMPAN_HARI_INI || {}).forEach(function (key) {
    var r = OPNAME_TERSIMPAN_HARI_INI[key];
    if (String(r.Status || 'DISETUJUI') !== 'DITOLAK') kunci[key] = true;
  });
  Object.keys(OPNAME_DRAFT || {}).forEach(function (key) { kunci[key] = true; });
  return Object.keys(kunci).length;
}
/* Draft lokal dipisah per cabang, user, dan tanggal SO agar progres mulai baru
   esok hari tanpa menghapus draft lama yang masih tersimpan di perangkat. */
function opnameDraftKey() {
  var u = (typeof SESSION !== 'undefined' && SESSION && SESSION.user) || {};
  return 'famitra_opname_draft_' + String(u.cabang_id || '') + '_' + String(u.username || '') + '_' + String(OPNAME_TANGGAL || opnameTanggalHariIni());
}
function opnameDraftLegacyKey() {
  var u = (typeof SESSION !== 'undefined' && SESSION && SESSION.user) || {};
  return 'famitra_opname_draft_' + String(u.cabang_id || '') + '_' + String(u.username || '');
}
function opnameMuatDraft() {
  try {
    if (typeof localStorage === 'undefined') return {};
    var kunci = opnameDraftKey(), mentah = localStorage.getItem(kunci);
    if (!mentah) {
      var kunciLama = opnameDraftLegacyKey();
      mentah = localStorage.getItem(kunciLama);
      if (mentah) { localStorage.setItem(kunci, mentah); localStorage.removeItem(kunciLama); }
    }
    var isi = mentah ? JSON.parse(mentah) : {};
    return isi && typeof isi === 'object' && !Array.isArray(isi) ? isi : {};
  } catch (e) { return {}; }
}
function opnameSimpanDraft() {
  try {
    if (typeof localStorage === 'undefined') return;
    var kunci = opnameDraftKey();
    if (!Object.keys(OPNAME_DRAFT).length) { localStorage.removeItem(kunci); return; }
    localStorage.setItem(kunci, JSON.stringify(OPNAME_DRAFT));
  } catch (e) { /* localStorage bisa diblokir; draft tetap di memori */ }
}
/** Apakah baris cocok dengan filter tampilan aktif (Belum / Semua / Sudah dihitung). */
function opnameBarisCocokFilter(r) {
  var counted = opnameIsCounted(r);
  if (OPNAME_FILTER === 'belum' && counted) return false;
  if (OPNAME_FILTER === 'sudah' && !counted) return false;
  return true;
}
function opnameInfoTotal() {
  return val('opCari')
    ? ' · ' + angka(OPNAME_TOTAL) + ' cocok pencarian dari ' + angka(OPNAME_TOTAL_SEMUA) + ' batch aktif.'
    : 'Total ' + angka(OPNAME_TOTAL_SEMUA) + ' batch aktif.';
}
function gambarProgresOpname(jumlah) {
  var el = document.getElementById('opProgress');
  if (!el) return;
  el.innerHTML = '<strong>' + angka(jumlah) + '</strong> item di halaman ini' + (OPNAME_FILTER === 'belum' ? ' untuk dihitung' : '') + '<span class="sub">' + opnameInfoTotal() + '</span>';
}
function opnameVisibleRows() {
  var q = val('opCari').toLocaleLowerCase();
  var sort = val('opSort') || 'nama';
  var rows = OPNAME_ROWS.filter(function (r) {
    if (q && [r.Nama_Obat, r.Kode_Obat, r.Kode_Batch, opnameBatchLabel(r.Kode_Batch)].join(' ').toLocaleLowerCase().indexOf(q) < 0) return false;
    return opnameBarisCocokFilter(r);
  });
  rows.sort(function (a, b) {
    if (sort === 'expired') return String(a.Expired_Date || '9999').localeCompare(String(b.Expired_Date || '9999'));
    return String(a.Nama_Obat || '').localeCompare(String(b.Nama_Obat || ''), 'id') || String(a.Kode_Batch || '').localeCompare(String(b.Kode_Batch || ''), 'id');
  });
  return rows;
}
function opnameBadge(r) {
  if (opnameIsCounted(r)) {
    if (r._so_status === 'MENUNGGU') return '<span class="chip chip-warn">Sudah dihitung · menunggu persetujuan</span>';
    if (r._so_status === 'DISETUJUI') return '<span class="chip chip-ok">Sudah dihitung · disetujui</span>';
    return '<span class="chip chip-ok">Sudah dihitung</span>';
  }
  if (r._so_status === 'DITOLAK') return '<span class="chip chip-bad">Ditolak · hitung ulang</span>';
  return '<span class="chip">Belum dihitung</span>';
}
function opnameInput(r, i) {
  var terkunci = r._so_status === 'MENUNGGU' || r._so_status === 'DISETUJUI';
  return '<input class="inp op-qty" type="number" min="0" step="1" inputmode="numeric" value="' + (opnameIsCounted(r) ? esc(r._fisik) : '') + '" placeholder="Isi" data-op-index="' + i + '" aria-label="Stok fisik ' + esc(r.Nama_Obat) + ' batch ' + esc(opnameBatchLabel(r.Kode_Batch)) + '"' + (terkunci ? ' readonly title="Hasil SO hari ini sudah tersimpan"' : '') + '>';
}
function renderOpnameKpi() {
  // Progres selalu dihitung terhadap seluruh batch kandidat cabang (total_semua),
  // bukan total hasil pencarian, supaya tidak melebihi 100% saat mencari.
  var total = typeof OPNAME_TOTAL_SEMUA === 'number' && OPNAME_TOTAL_SEMUA > 0 ? OPNAME_TOTAL_SEMUA : OPNAME_TOTAL;
  var counted = opnameJumlahTerhitung(), drafts = opnameDraftRows().length, sisa = Math.max(0, total - counted);
  var persen = total ? Math.min(100, Math.round(counted / total * 100)) : 0;
  var kpi = document.getElementById('opKpi');
  if (!kpi) return;
  kpi.innerHTML = '<div class="op-kpi"><span>Progress</span><strong>' + angka(counted) + ' <small>/ ' + angka(total) + '</small></strong><div class="op-bar"><i style="width:' + persen + '%"></i></div><em>' + persen + '% selesai</em></div>' +
    '<div class="op-kpi"><span>Sudah dihitung</span><strong>' + angka(counted) + '</strong><em>Batch terisi stok fisik</em></div>' +
    '<div class="op-kpi"><span>Belum dihitung</span><strong>' + angka(sisa) + '</strong><em>Batch belum diisi</em></div>' +
    '<div class="op-kpi"><span>Total batch aktif</span><strong>' + angka(total) + '</strong><em>Seluruh batch cabang ini</em></div>';
  var btn = document.getElementById('opSimpan');
  if (btn) btn.disabled = !drafts;
  var hint = document.getElementById('opSaveHint');
  if (hint) hint.textContent = drafts ? angka(drafts) + ' item siap disimpan.' : (counted ? angka(counted) + ' item sudah dihitung hari ini.' : 'Isi stok fisik pada item yang dihitung.');
}
function renderOpnameRows() {
  renderOpnameKpi();
  var body = document.getElementById('opBody'), empty = document.getElementById('opEmpty');
  if (!body) return;
  var rows = opnameVisibleRows();
  gambarProgresOpname(rows.length);
  if (!rows.length) { body.innerHTML = ''; empty.hidden = false; empty.textContent = OPNAME_TOTAL_SEMUA ? 'Tidak ada item yang cocok dengan filter ini di halaman ini.' : 'Belum ada batch yang dapat dihitung.'; gambarPagerOpname(); return; }
  empty.hidden = true;
  body.innerHTML = rows.map(function (r) {
    var idx = OPNAME_ROWS.indexOf(r);
    return '<tr><td data-label="Obat"><strong>' + esc(r.Nama_Obat) + '</strong><div class="sub">' + esc(r.Kode_Obat) + '</div></td>' +
      '<td data-label="Batch & ED"><strong>' + esc(opnameBatchLabel(r.Kode_Batch)) + '</strong><div class="sub">ED ' + esc(tglIndo(r.Expired_Date)) + '</div></td>' +
      '<td data-label="Stok fisik" class="c op-input-cell">' + opnameInput(r, idx) + '</td>' +
      '<td data-label="Status">' + opnameBadge(r) + '</td></tr>';
  }).join('');
  body.querySelectorAll('.op-qty').forEach(function (input) {
    input.oninput = function () {
      var r = OPNAME_ROWS[Number(this.dataset.opIndex)], raw = this.value;
      if (raw === '') { delete r._fisik; delete OPNAME_DRAFT[opnameKey(r)]; }
      else { r._fisik = raw; OPNAME_DRAFT[opnameKey(r)] = Object.assign({}, r); }
      opnameSimpanDraft();
      renderOpnameKpi();
      var row = this.closest('tr');
      row.querySelector('[data-label="Status"]').innerHTML = opnameBadge(r);
    };
    // Isian dikunci (blur / Tab / Enter / klik tombol): bila status baris tidak
    // lagi cocok dengan filter aktif — mis. baru dihitung saat filter "Belum
    // dihitung", atau dikosongkan saat filter "Sudah dihitung" — keluarkan
    // barisnya dari daftar. Hanya baris itu yang dibuang (bukan render ulang
    // seluruh tabel) supaya fokus input lain tidak hilang. Data & draft tetap;
    // baris muncul lagi di filter "Semua item"/"Sudah dihitung".
    input.onchange = function () {
      var r = OPNAME_ROWS[Number(this.dataset.opIndex)];
      if (!r || opnameBarisCocokFilter(r)) return;
      var tr = this.closest('tr');
      if (tr && tr.parentNode) tr.parentNode.removeChild(tr);
      var sisa = body.querySelectorAll('.op-qty').length;
      gambarProgresOpname(sisa);
      if (!sisa) { empty.hidden = false; empty.textContent = OPNAME_TOTAL_SEMUA ? 'Tidak ada item yang cocok dengan filter ini di halaman ini.' : 'Belum ada batch yang dapat dihitung.'; }
    };
  });
  gambarPagerOpname();
}
function gambarPagerOpname() {
  var el = document.getElementById('opPager'); if (!el) return;
  var total = Number(OPNAME_TOTAL) || 0, halaman = Math.floor(OPNAME_PAGE / OPNAME_LIMIT) + 1, jumlah = Math.max(1, Math.ceil(total / OPNAME_LIMIT));
  if (!total) { el.innerHTML = ''; return; }
  var awal = OPNAME_PAGE + 1, akhir = Math.min(OPNAME_PAGE + OPNAME_ROWS.length, total);
  el.innerHTML = '<span class="sub">' + angka(awal) + '–' + angka(akhir) + ' dari ' + angka(total) + ' batch</span><span class="pager-tombol"><button class="btn btn-sm" data-op-page="' + Math.max(0, OPNAME_PAGE - OPNAME_LIMIT) + '"' + (OPNAME_PAGE === 0 ? ' disabled' : '') + '>‹ Sebelumnya</button><span class="sub">Halaman ' + angka(halaman) + ' dari ' + angka(jumlah) + '</span><button class="btn btn-sm" data-op-page="' + (OPNAME_PAGE + OPNAME_LIMIT) + '"' + (OPNAME_PAGE + OPNAME_ROWS.length >= total ? ' disabled' : '') + '>Berikutnya ›</button></span>';
  el.onclick = function (e) { var b = e.target.closest('[data-op-page]'); if (b && !b.disabled) muatOpnameKerja(Number(b.dataset.opPage)); };
}
function muatOpnameKerja(offset) {
  var body = document.getElementById('opBody');
  if (!body) return;
  body.innerHTML = '<tr><td colspan="4" class="empty">Memuat daftar batch…</td></tr>';
  var req = ++OPNAME_REQ;
  OPNAME_PAGE = Math.max(0, Number(offset) || 0);
  OPNAME_ROWS = [];
  var apiSort = val('opSort') === 'expired' ? 'expired_asc' : 'nama';
  api('opname.kandidat', { q: val('opCari'), sort: apiSort, limit: OPNAME_LIMIT, offset: OPNAME_PAGE }).then(function (res) {
    if (req !== OPNAME_REQ) return;
    var tanggal = String(res.tanggal || opnameTanggalHariIni());
    if (OPNAME_TANGGAL !== tanggal) { OPNAME_TANGGAL = tanggal; OPNAME_DRAFT = opnameMuatDraft(); }
    OPNAME_TERSIMPAN_HARI_INI = {};
    (res.tersimpan_hari_ini || []).forEach(function (r) { OPNAME_TERSIMPAN_HARI_INI[opnameKey(r)] = r; });
    OPNAME_TOTAL = Number(res.total) || 0;
    OPNAME_TOTAL_SEMUA = Number(res.total_semua != null ? res.total_semua : res.total) || 0;
    var draftDibersihkan = false;
    (res.rows || []).forEach(function (r) {
      // Batch dengan kode kosong (stok awal lama) ikut ditampilkan; labelnya
      // "Tanpa batch" dan penyimpanan memakai ID_Batch.
      if (!r.Belum_Ada_Batch) {
        var key = opnameKey(r), d = OPNAME_DRAFT[key], tersimpan = OPNAME_TERSIMPAN_HARI_INI[key];
        if (tersimpan) {
          r._so_status = String(r.Status_SO || tersimpan.Status || 'DISETUJUI');
          if (r._so_status !== 'DITOLAK') {
            var fisikTersimpan = r.Stok_Fisik != null ? r.Stok_Fisik : tersimpan.Stok_Fisik;
            if (fisikTersimpan != null) r._fisik = String(fisikTersimpan);
            if (d) { delete OPNAME_DRAFT[key]; draftDibersihkan = true; }
          } else {
            delete r._fisik;
            if (d) r._fisik = d._fisik;
          }
        } else {
          delete r._so_status;
          if (d) r._fisik = d._fisik;
        }
        OPNAME_ROWS.push(r);
      }
    });
    if (draftDibersihkan) opnameSimpanDraft();
    renderOpnameRows();
  }).catch(function (e) { if (req === OPNAME_REQ) body.innerHTML = '<tr><td colspan="4" class="empty">' + esc(e.message) + '</td></tr>'; });
}
function simpanHasilOpname() {
  var drafts = opnameDraftRows();
  if (!drafts.length) { toast('Belum ada stok fisik yang diisi.', true); return; }
  var invalid = drafts.filter(function (r) { return !opnameIsValid(r); });
  if (invalid.length) { toast('Stok fisik harus berupa bilangan bulat nol atau lebih.', true); return; }
  var olehOwner = typeof bolehEditStok === 'function' && bolehEditStok();
  var catatan = olehOwner
    ? 'Selisih terhadap stok sistem dihitung otomatis oleh sistem saat disimpan.'
    : 'Hasil hitung diajukan ke Owner; stok baru berubah setelah disetujui.';
  // Semua item yang dihitung dikirim; selisih terhadap stok sistem dihitung server.
  var ringkas = drafts.slice(0, 8).map(function (r) { return esc(r.Nama_Obat) + ' · ' + esc(opnameBatchLabel(r.Kode_Batch)) + ' — ' + angka(r._fisik) + ' unit'; }).join('<br>');
  modalBuka('Tinjau hasil SO', '<p class="op-review-lead">' + angka(drafts.length) + ' item akan disimpan sebagai hasil hitung fisik. ' + catatan + '</p><div class="op-review-list">' + ringkas + (drafts.length > 8 ? '<br><span class="sub">dan ' + angka(drafts.length - 8) + ' item lainnya…</span>' : '') + '</div><label class="field"><span>Keterangan SO untuk semua item</span><input id="opAlasan" class="inp" placeholder="Contoh: SO Desember 2026"></label><p class="sub">Keterangan ini dicatat ke seluruh item yang disimpan.</p>', [
    { label: 'Kembali', aksi: modalTutup },
    { label: 'Simpan hasil SO', kelas: 'btn-primary', aksi: function () {
      var alasan = val('opAlasan'); if (!alasan) { toast('Keterangan SO wajib diisi.', true); document.getElementById('opAlasan').focus(); return; }
      // Ambil ulang draft saat tombol diklik supaya percobaan ulang setelah gagal
      // hanya mengirim item yang belum tersimpan (tidak menduplikasi yang sudah).
      var sisa = opnameDraftRows();
      if (!sisa.length) { toast('Belum ada stok fisik yang diisi.', true); return; }
      if (sisa.some(function (r) { return !opnameIsValid(r); })) { toast('Stok fisik harus berupa bilangan bulat nol atau lebih.', true); return; }
      var tombol = this; tombol.disabled = true; tombol.textContent = 'Menyimpan…';
      var selesai = 0, itemGagal = null;
      sisa.reduce(function (p, r) {
        return p.then(function () {
          var kirim = { Kode_Obat: r.Kode_Obat, Kode_Batch: r.Kode_Batch, Stok_Fisik: Number(r._fisik), Keterangan: r._alasan || alasan };
          // ID_Batch membuat batch berkode kosong/berspasi tetap cocok persis.
          if (r.ID_Batch) kirim.ID_Batch = r.ID_Batch;
          return api('opname.simpan', kirim).then(function () {
            OPNAME_TERSIMPAN_HARI_INI[opnameKey(r)] = { Kode_Obat: r.Kode_Obat, Kode_Batch: r.Kode_Batch, Stok_Fisik: Number(r._fisik), Status: olehOwner ? 'DISETUJUI' : 'MENUNGGU' };
            delete OPNAME_DRAFT[opnameKey(r)];
            if (typeof opnameSimpanDraft === 'function') opnameSimpanDraft();
            selesai++;
          });
        }).catch(function (e) { if (!itemGagal) itemGagal = r; throw e; });
      }, Promise.resolve()).then(function () {
        modalTutup();
        toast(olehOwner ? 'SO tersimpan (' + selesai + ' item).' : 'SO diajukan (' + selesai + ' item). Menunggu persetujuan Owner.');
        muatOpnameKerja(); muatRiwayatOpname();
      }).catch(function (e) {
        tombol.disabled = false; tombol.textContent = 'Simpan hasil SO';
        var nama = itemGagal ? (' pada ' + itemGagal.Nama_Obat + ' · ' + opnameBatchLabel(itemGagal.Kode_Batch)) : '';
        toast('Gagal' + nama + ': ' + e.message + '. ' + selesai + ' item sebelumnya sudah tersimpan. Klik "Simpan hasil SO" lagi untuk mengulang sisanya saja.', true);
      });
    } }
  ]);
}
function opnameStatusBadge(r) {
  var st = String(r.Status || 'DISETUJUI');
  if (st === 'MENUNGGU') return '<span class="chip chip-warn">Menunggu persetujuan</span>';
  if (st === 'DITOLAK') {
    return '<span class="chip chip-bad"' + (r.Alasan_Tolak ? ' title="' + esc(r.Alasan_Tolak) + '"' : '') + '>Ditolak</span>' +
      (r.Diputuskan_Oleh ? '<div class="cart-line-meta">oleh ' + esc(r.Diputuskan_Oleh) + '</div>' : '');
  }
  return '<span class="chip chip-ok">Disetujui</span>' + (r.Diputuskan_Oleh ? '<div class="cart-line-meta">oleh ' + esc(r.Diputuskan_Oleh) + '</div>' : '');
}
function renderOpnameApproval() {
  var kartu = document.getElementById('opApprovalCard'), tb = document.getElementById('opApproval');
  if (!kartu || !tb) return;
  var semuaTunggu = OPNAME_RIWAYAT.filter(function (r) { return String(r.Status || '') === 'MENUNGGU'; });
  // Pencarian Owner (OPNAME_CARI_OWNER) hanya menyaring tampilan; tombol
  // "Setujui semua tanpa selisih" tetap memproses SEMUA usulan cabang.
  var q = typeof OPNAME_CARI_OWNER === 'string' ? OPNAME_CARI_OWNER : '';
  var tunggu = semuaTunggu.filter(function (r) { return !q || opnameCocokCari(r, q); });
  kartu.hidden = false;
  var info = document.getElementById('opApprovalInfo');
  if (info) info.textContent = q
    ? angka(tunggu.length) + ' dari ' + angka(semuaTunggu.length) + ' usulan SO cocok dengan pencarian.'
    : angka(tunggu.length) + ' usulan SO menunggu keputusan Owner.';
  // Tombol persetujuan massal hanya tampil bila ada usulan yang menunggu.
  var btnMassal = document.getElementById('opSetujuiMassal');
  if (btnMassal) { btnMassal.hidden = !semuaTunggu.length; btnMassal.disabled = false; btnMassal.textContent = 'Setujui semua tanpa selisih'; }
  if (!semuaTunggu.length) {
    tb.innerHTML = '<tr><td colspan="9" class="empty">Tidak ada usulan SO yang menunggu persetujuan.</td></tr>';
    tb.onclick = null;
    return;
  }
  if (!tunggu.length) {
    tb.innerHTML = '<tr><td colspan="9" class="empty">Tidak ada usulan menunggu yang cocok dengan pencarian.</td></tr>';
    tb.onclick = null;
    return;
  }
  tb.innerHTML = tunggu.map(function (r) {
    return '<tr><td>' + tglIndo(r.Tanggal) + '</td><td><strong>' + esc(r.Nama_Obat || r.Kode_Obat) + '</strong>' + (r.Nama_Obat ? '<div class="sub">' + esc(r.Kode_Obat) + '</div>' : '') + '</td><td>' + esc(opnameBatchLabel(r.Kode_Batch)) + '</td>' +
      '<td class="c num">' + (r.Stok_Sistem == null ? '—' : angka(r.Stok_Sistem)) + '</td>' +
      '<td class="c num">' + angka(r.Stok_Fisik) + '</td>' +
      '<td class="c num">' + opnameSelisihTeks(r.Selisih) + '</td>' +
      '<td>' + esc(r.Keterangan) + '</td><td>' + esc(r.Petugas) + '</td>' +
      '<td class="c" style="white-space:nowrap"><button class="btn btn-sm btn-primary" data-op-setujui="' + esc(r.ID) + '">Setujui</button> ' +
      '<button class="btn btn-sm btn-danger" data-op-tolak="' + esc(r.ID) + '">Tolak</button></td></tr>';
  }).join('');
  tb.onclick = function (e) {
    var ok = e.target.closest('[data-op-setujui]');
    if (ok) { setujuiOpname(ok.dataset.opSetujui); return; }
    var no = e.target.closest('[data-op-tolak]');
    if (no) tolakOpname(no.dataset.opTolak);
  };
}
function setujuiOpname(id) {
  // Ambil selisih terkini dulu (stok sistem bisa berubah sejak usulan dibuat).
  modalBuka('Setujui hasil SO', '<p class="kpi-sub">Memeriksa selisih terhadap stok terbaru…</p>', [{ label: 'Tutup', aksi: modalTutup }]);
  api('opname.pratinjau', { ID: id }).then(function (p) {
    var sel = Number(p.Selisih), tanpaSelisih = sel === 0;
    modalBuka('Setujui hasil SO',
      '<p class="op-review-lead">Setujui hasil hitung fisik <strong>' + esc(p.Kode_Obat || '') + '</strong> batch <strong>' + esc(opnameBatchLabel(p.Kode_Batch)) + '</strong> — <strong>' + angka(p.Stok_Fisik || 0) + '</strong> unit?</p>' +
      opnameInfoPersetujuan(p) +
      '<p class="sub">' + (tanpaSelisih
        ? 'Stok fisik sama dengan stok sistem — menyetujui tidak mengubah jumlah stok. '
        : 'Stok batch akan diset ke angka fisik tersebut (selisih ' + (sel > 0 ? '+' : '') + angka(sel) + ' unit). ') +
        'Tercatat atas nama Anda sebagai penyetuju. Diajukan oleh ' + esc(p.Petugas || '-') + ' · ' + esc(p.Keterangan || 'tanpa keterangan') + '.</p>',
      [{ label: 'Batal', aksi: modalTutup }, { label: 'Setujui', kelas: 'btn-primary', aksi: function () {
        var t = this; t.disabled = true; t.textContent = 'Menyetujui…';
        api('opname.setujui', { ID: id }).then(function () {
          modalTutup(); toast('SO disetujui; stok batch diperbarui.'); muatRiwayatOpname();
        }).catch(function (e) { t.disabled = false; t.textContent = 'Setujui'; toast(e.message, true); });
      } }]);
  }).catch(function (e) {
    modalBuka('Setujui hasil SO', '<p class="kpi-sub">' + esc(e.message) + '</p>', [{ label: 'Tutup', aksi: modalTutup }]);
  });
}
function tolakOpname(id) {
  modalBuka('Tolak hasil SO', '<p class="kpi-sub">Memeriksa selisih terhadap stok terbaru…</p>', [{ label: 'Tutup', aksi: modalTutup }]);
  api('opname.pratinjau', { ID: id }).then(function (p) {
    modalBuka('Tolak hasil SO',
      '<p class="op-review-lead">Tolak usulan SO <strong>' + esc(p.Kode_Obat || '') + '</strong> batch <strong>' + esc(opnameBatchLabel(p.Kode_Batch)) + '</strong> — <strong>' + angka(p.Stok_Fisik || 0) + '</strong> unit?</p>' +
      opnameInfoPersetujuan(p) +
      '<p class="sub">Stok tidak berubah bila usulan ditolak. Diajukan oleh ' + esc(p.Petugas || '-') + ' · ' + esc(p.Keterangan || 'tanpa keterangan') + '.</p>' +
      '<label class="field"><span>Alasan penolakan (opsional)</span><input id="opTolakAlasan" class="inp" placeholder="cth: hitung ulang, angka tidak wajar"></label>',
      [{ label: 'Batal', aksi: modalTutup }, { label: 'Tolak', kelas: 'btn-danger', aksi: function () {
        var t = this; t.disabled = true; t.textContent = 'Menolak…';
        api('opname.tolak', { ID: id, Alasan: val('opTolakAlasan') }).then(function () {
          modalTutup(); toast('Usulan SO ditolak; stok tidak berubah.'); muatRiwayatOpname();
        }).catch(function (e) { t.disabled = false; t.textContent = 'Tolak'; toast(e.message, true); });
      } }]);
  }).catch(function (e) {
    modalBuka('Tolak hasil SO', '<p class="kpi-sub">' + esc(e.message) + '</p>', [{ label: 'Tutup', aksi: modalTutup }]);
  });
}
function muatRiwayatOpname() {
  var tb = document.getElementById('opHistory'); if (!tb) return;
  // Tampilan Owner (penyetuju) menyertakan stok sistem & selisih; Kasir/Apoteker
  // tetap buta (API tidak mengirim kolom itu untuk mereka).
  var owner = bolehEditStok(), kolom = owner ? 9 : 7;
  tb.innerHTML = tabelKosong('Memuat riwayat…', kolom);
  api('opname.list', {}).then(function (rows) {
    OPNAME_RIWAYAT = rows || [];
    renderOpnameApproval();
    tampilkanRiwayatOpname();
  }).catch(function (e) { tb.innerHTML = '<tr><td colspan="' + kolom + '" class="empty">' + esc(e.message) + '</td></tr>'; });
}
function tampilkanRiwayatOpname() {
  var tb = document.getElementById('opHistory'); if (!tb) return;
  // Tampilan Owner (penyetuju) menyertakan stok sistem & selisih; Kasir/Apoteker
  // tetap buta (API tidak mengirim kolom itu untuk mereka).
  var owner = bolehEditStok(), kolom = owner ? 9 : 7;
  var q = typeof OPNAME_CARI_OWNER === 'string' ? OPNAME_CARI_OWNER : '';
  var rows = OPNAME_RIWAYAT.filter(function (r) { return !q || opnameCocokCari(r, q); });
  tb.innerHTML = rows.length ? rows.map(function (r) {
    return '<tr><td>' + tglIndo(r.Tanggal) + '</td><td>' + (r.Nama_Obat ? '<strong>' + esc(r.Nama_Obat) + '</strong><div class="sub">' + esc(r.Kode_Obat) + '</div>' : esc(r.Kode_Obat)) + '</td><td>' + esc(opnameBatchLabel(r.Kode_Batch)) + '</td>' +
      (owner ? '<td class="c num">' + (r.Stok_Sistem == null ? '—' : angka(r.Stok_Sistem)) + '</td>' : '') +
      '<td class="c num">' + angka(r.Stok_Fisik) + '</td>' +
      (owner ? '<td class="c num">' + opnameSelisihTeks(r.Selisih) + '</td>' : '') +
      '<td>' + esc(r.Keterangan) + '</td><td>' + esc(r.Petugas) + '</td><td>' + opnameStatusBadge(r) + '</td></tr>';
  }).join('') : tabelKosong(OPNAME_RIWAYAT.length ? 'Tidak ada riwayat yang cocok dengan pencarian.' : 'Belum ada riwayat hitung fisik.', kolom);
}

/* Persetujuan massal usulan SO tanpa selisih (khusus Owner). Server menghitung
   ulang stok sistem live per usulan: hanya usulan yang selisihnya TEPAT 0 yang
   disetujui; yang berselisih dilewati dan tetap menunggu untuk ditinjau manual.
   Dikirim bertahap per OPNAME_MASSAL_BATCH usulan agar aman untuk ratusan item. */
var OPNAME_MASSAL_BATCH = 20;
function setujuiOpnameMassal() {
  var btn = document.getElementById('opSetujuiMassal');
  if (btn) { btn.disabled = true; btn.textContent = 'Memeriksa selisih…'; }
  api('opname.pratinjauMassal', {}).then(function (p) {
    var siap = (p && p.siap) || [], berselisih = (p && p.berselisih) || [];
    if (!siap.length) {
      if (btn) { btn.disabled = false; btn.textContent = 'Setujui semua tanpa selisih'; }
      modalBuka('Setujui semua tanpa selisih',
        '<p class="kpi-sub">' + (berselisih.length
          ? 'Tidak ada usulan tanpa selisih yang bisa disetujui otomatis. ' + angka(berselisih.length) + ' usulan masih berselisih dan perlu ditinjau manual.'
          : 'Tidak ada usulan SO yang menunggu persetujuan.') + '</p>',
        [{ label: 'Tutup', aksi: modalTutup }]);
      return;
    }
    var contoh = berselisih.slice(0, 5).map(function (x) {
      return esc(x.Kode_Obat) + ' · ' + esc(opnameBatchLabel(x.Kode_Batch)) + ' — selisih ' + opnameSelisihTeks(x.Selisih);
    }).join('<br>');
    modalBuka('Setujui semua tanpa selisih',
      '<p class="op-review-lead"><strong>' + angka(siap.length) + '</strong> usulan SO tanpa selisih (stok fisik = stok sistem saat ini) akan disetujui atas nama Anda.</p>' +
      (berselisih.length
        ? '<p class="sub">' + angka(berselisih.length) + ' usulan lain berselisih dan <strong>tidak</strong> ikut disetujui — tetap menunggu untuk ditinjau manual:</p><div class="op-review-list">' + contoh + (berselisih.length > 5 ? '<br><span class="sub">dan ' + angka(berselisih.length - 5) + ' lainnya…</span>' : '') + '</div>'
        : '<p class="sub">Tidak ada usulan berselisih yang tertinggal.</p>') +
      '<p class="sub">Stok tidak berubah untuk usulan tanpa selisih. Status menjadi Disetujui, tercatat atas nama Anda dan masuk Log Aktivitas.</p>',
      [
        { label: 'Batal', aksi: function () { modalTutup(); if (btn) { btn.disabled = false; btn.textContent = 'Setujui semua tanpa selisih'; } } },
        { label: 'Setujui ' + angka(siap.length) + ' usulan', kelas: 'btn-primary', aksi: function () {
          jalankanSetujuiMassal(siap.map(function (x) { return x.ID; }), this);
        } }
      ]);
  }).catch(function (e) {
    if (btn) { btn.disabled = false; btn.textContent = 'Setujui semua tanpa selisih'; }
    modalBuka('Setujui semua tanpa selisih', '<p class="kpi-sub">' + esc(e.message) + '</p>', [{ label: 'Tutup', aksi: modalTutup }]);
  });
}
function jalankanSetujuiMassal(ids, tombol) {
  var total = ids.length, pos = 0, disetujui = 0, dilewati = [];
  var ukuran = typeof OPNAME_MASSAL_BATCH === 'number' && OPNAME_MASSAL_BATCH > 0 ? OPNAME_MASSAL_BATCH : 20;
  if (tombol) { tombol.disabled = true; tombol.textContent = 'Menyetujui… 0/' + angka(total); }
  function lanjut() {
    var potong = ids.slice(pos, pos + ukuran);
    if (!potong.length) {
      modalTutup();
      toast('Selesai: ' + angka(disetujui) + ' usulan disetujui tanpa selisih' +
        (dilewati.length ? '. ' + angka(dilewati.length) + ' dilewati karena selisih berubah / sudah diproses — tetap menunggu tinjauan manual.' : '.'));
      muatRiwayatOpname();
      return Promise.resolve();
    }
    return api('opname.setujuiMassal', { IDs: potong }).then(function (r) {
      disetujui += Number(r && r.disetujui) || 0;
      if (r && r.dilewati && r.dilewati.length) dilewati = dilewati.concat(r.dilewati);
      pos += potong.length;
      if (tombol) tombol.textContent = 'Menyetujui… ' + angka(Math.min(pos, total)) + '/' + angka(total);
      return lanjut();
    }).catch(function (e) {
      modalTutup();
      toast('Gagal: ' + e.message + '. ' + angka(disetujui) + ' usulan sudah disetujui sebelum gagal; klik "Muat ulang" lalu ulangi sisanya.', true);
      muatRiwayatOpname();
    });
  }
  return lanjut();
}

/* --------------------------------------------------- Log Aktivitas ------
   Riwayat perubahan stok & master barang dari tabel public.log_audit (diisi
   trigger database, lihat migrasi 20261224020000_log_audit_stok.sql). Hanya
   Owner; selalu dibatasi ke cabang sesi oleh log.list. */
var LOG_LIMIT = 50;
var LOG_STATE = { offset: 0, total: 0, rows: [] };

var LOG_LABEL_KOLOM = {
  stok_real: 'Stok', kode_batch: 'Kode batch', kode_obat: 'Kode obat', expired_date: 'Kedaluwarsa', harga_modal_batch: 'Modal batch',
  nama_obat: 'Nama barang', kategori: 'Kategori', golongan: 'Golongan', satuan: 'Satuan', barcode: 'Barcode', stok_min: 'Stok minimum',
  harga_modal: 'Harga modal', harga_jual_umum: 'Harga jual umum', harga_khusus: 'Harga khusus', harga_jual_mutasi: 'Harga mutasi',
  ppn: 'PPN', aktif: 'Status aktif'
};
var LOG_KOLOM_RUPIAH = { harga_modal_batch: 1, harga_modal: 1, harga_jual_umum: 1, harga_khusus: 1, harga_jual_mutasi: 1 };
var LOG_LABEL_SUMBER = {
  FORM_BATCH: 'Form batch', STOK_OPNAME: 'Stok Opname', PERSETUJUAN_SO: 'Persetujuan SO', PENJUALAN: 'Penjualan',
  PEMBELIAN: 'Pembelian', EDIT_FAKTUR: 'Edit faktur', BATAL_FAKTUR: 'Batal faktur', RETUR_JUAL: 'Retur jual',
  RETUR_BELI: 'Retur beli', MARKUP_HARGA: 'Markup harga', MASTER_BARANG: 'Master barang', HAPUS_PERMANEN: 'Hapus permanen',
  LANGSUNG_DB: 'Langsung DB'
};

/** Tanggal WIB (YYYY-MM-DD) hari ini dikurangi `mundurHari`. WIB tetap UTC+7. */
function logTanggalWib(mundurHari) {
  return new Date(Date.now() + 7 * 3600000 - (mundurHari || 0) * 86400000).toISOString().slice(0, 10);
}

function logWaktu(iso) {
  if (!iso) return '—';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  try {
    return new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  } catch (e) { return d.toLocaleString(); }
}

function logNilaiTeks(kolom, nilai) {
  if (nilai === null || nilai === undefined) return '—';
  if (LOG_KOLOM_RUPIAH[kolom]) return rupiah(nilai);
  if (kolom === 'stok_real' || kolom === 'stok_min' || kolom === 'ppn') return angka(nilai);
  if (kolom === 'expired_date') return tglIndo(nilai);
  return String(nilai);
}

/** Ringkasan kolom yang berubah, mis. "Stok 450 → 0 (−450)" atau "Harga jual umum: Rp12.000 → Rp13.500". */
function logPerubahan(r) {
  var p = r.Perubahan || {};
  var kunci = Object.keys(p);
  if (!kunci.length) return '<span class="sub">—</span>';
  var baris = [];
  var stokBerubah = r.Tabel === 'stok_batch' && p.stok_real && r.Aksi === 'UBAH';
  if (stokBerubah) {
    var lama = Number(p.stok_real.lama || 0), baru = Number(p.stok_real.baru || 0), sel = baru - lama;
    var warna = sel < 0 ? 'var(--bad)' : (sel > 0 ? 'var(--ok)' : '');
    baris.push('<strong>Stok ' + angka(lama) + ' → ' + angka(baru) + '</strong> ' +
      '<span style="color:' + warna + ';font-weight:700">(' + (sel > 0 ? '+' : '') + angka(sel) + ')</span>');
  }
  if (r.Tabel === 'stok_batch' && (r.Aksi === 'TAMBAH' || r.Aksi === 'HAPUS') && p.stok_real) {
    var n = r.Aksi === 'TAMBAH' ? p.stok_real.baru : p.stok_real.lama;
    baris.push('<strong>' + (r.Aksi === 'TAMBAH' ? 'Batch baru' : 'Batch dihapus') + ', stok ' + angka(n || 0) + '</strong>');
  }
  kunci.forEach(function (k) {
    if (r.Tabel === 'stok_batch' && k === 'stok_real' && (stokBerubah || r.Aksi === 'TAMBAH' || r.Aksi === 'HAPUS')) return;
    var a = p[k] || {};
    baris.push('<span class="sub">' + esc(LOG_LABEL_KOLOM[k] || k) + ':</span> ' +
      esc(logNilaiTeks(k, a.lama)) + ' → ' + esc(logNilaiTeks(k, a.baru)));
  });
  return baris.join('<br>');
}

function gambarPagerLog(res) {
  var el = document.getElementById('logPager'); if (!el) return;
  var total = Number(res.total) || 0, limit = LOG_LIMIT, offset = Number(res.offset) || 0;
  if (!total) { el.innerHTML = ''; return; }
  var halaman = Math.floor(offset / limit) + 1, jumlah = Math.ceil(total / limit);
  var akhir = Math.min(offset + ((res.rows || []).length), total);
  el.innerHTML = '<span class="sub">' + angka(offset + 1) + '–' + angka(akhir) + ' dari ' + angka(total) + ' baris</span>' +
    '<span class="pager-tombol"><button class="btn btn-sm" data-logoffset="' + Math.max(0, offset - limit) + '"' + (offset <= 0 ? ' disabled' : '') + '>‹ Sebelumnya</button>' +
    '<span class="sub">Halaman ' + angka(halaman) + ' dari ' + angka(jumlah) + '</span>' +
    '<button class="btn btn-sm" data-logoffset="' + Number(res.next_offset || offset + limit) + '"' + (!res.has_more ? ' disabled' : '') + '>Berikutnya ›</button></span>';
  el.onclick = function (e) {
    var b = e.target.closest('[data-logoffset]');
    if (!b || b.disabled) return;
    muatLog(Number(b.dataset.logoffset));
  };
}

function muatLog(offset) {
  var tb = document.getElementById('logBody'); if (!tb) return;
  tb.innerHTML = tabelKosong('Memuat log…', 6);
  LOG_STATE.offset = offset;
  api('log.list', {
    tabel: val('logTabel') === 'semua' ? '' : val('logTabel'),
    dari: val('logDari'), sampai: val('logSampai'), q: val('logCari'),
    limit: LOG_LIMIT, offset: offset
  }).then(function (res) {
    var rows = (res && res.rows) || [];
    LOG_STATE.rows = rows; LOG_STATE.total = Number(res && res.total) || 0;
    if (!rows.length) { tb.innerHTML = tabelKosong('Belum ada perubahan tercatat pada rentang ini.', 6); gambarPagerLog(res || {}); return; }
    tb.innerHTML = rows.map(function (r) {
      var barang = '<strong>' + esc(r.Kode_Obat) + '</strong>' +
        (r.Nama_Obat ? '<div class="cart-line-meta">' + esc(r.Nama_Obat) + '</div>' : '') +
        (r.Kode_Batch ? '<div class="cart-line-meta">Batch ' + esc(r.Kode_Batch) + '</div>' : '');
      var ket = (r.Keterangan ? esc(r.Keterangan) : '') +
        (r.Ref ? '<div class="cart-line-meta">Ref: ' + esc(r.Ref) + '</div>' : '');
      return '<tr><td>' + esc(logWaktu(r.Waktu)) + '</td>' +
        '<td>' + (r.Oleh ? esc(r.Oleh) : '<span class="sub">—</span>') + '</td>' +
        '<td>' + esc(LOG_LABEL_SUMBER[r.Sumber] || r.Sumber) + '</td>' +
        '<td>' + barang + '</td>' +
        '<td>' + logPerubahan(r) + '</td>' +
        '<td>' + (ket || '<span class="sub">—</span>') + '</td></tr>';
    }).join('');
    gambarPagerLog(res || {});
  }).catch(function (e) {
    tb.innerHTML = '<tr><td colspan="6" class="empty">' + esc(e.message) + '</td></tr>';
  });
}

VIEWS.log = {
  title: 'Log Aktivitas',
  render: function (el) {
    el.innerHTML =
      '<div class="card"><div class="card-head">' +
        '<h3>Log perubahan stok &amp; master barang</h3>' +
        '<select id="logTabel" class="inp" aria-label="Jenis log">' +
          '<option value="semua">Semua</option><option value="stok_batch">Stok &amp; Batch</option><option value="master_barang">Master Barang</option>' +
        '</select>' +
        '<input id="logDari" class="inp" type="date" value="' + logTanggalWib(6) + '" aria-label="Dari tanggal">' +
        '<input id="logSampai" class="inp" type="date" value="' + logTanggalWib(0) + '" aria-label="Sampai tanggal">' +
        '<input id="logCari" class="inp" placeholder="Cari kode obat / batch / nama barang">' +
        '<button id="logMuat" class="btn btn-primary">Tampilkan</button>' +
      '</div>' +
      '<p class="kpi-sub" style="margin-top:0">Setiap perubahan stok (penjualan, pembelian, edit faktur, retur, Stok Opname, persetujuan SO, form batch) dan master barang (harga, nama, status) tercatat otomatis: siapa, kapan, jalurnya, dan nilai lama → baru.</p>' +
      '<div class="table-wrap"><table data-tk="1"><thead><tr><th>Waktu</th><th>Oleh</th><th>Jalur</th><th>Barang</th><th>Perubahan</th><th>Keterangan / Ref</th></tr></thead><tbody id="logBody"></tbody></table></div>' +
      '<div id="logPager" class="pager"></div></div>';
    document.getElementById('logMuat').onclick = function () { muatLog(0); };
    document.getElementById('logTabel').onchange = function () { muatLog(0); };
    var timer = null;
    document.getElementById('logCari').addEventListener('input', function () {
      clearTimeout(timer); timer = setTimeout(function () { muatLog(0); }, 300);
    });
    muatLog(0);
  }
};

/* --------------------------------------------------- Pelanggan / CRM ---- */

var CRM_ROWS = [];
var CRM_FILTER = { q: '', tipe: '', segment: '', tier: '' };

function crmDays(c) {
  if (!c.Tanggal_Terakhir_Beli) return null;
  var t = new Date(String(c.Tanggal_Terakhir_Beli).substring(0, 10) + 'T00:00:00');
  return Math.max(0, Math.floor((Date.now() - t.getTime()) / 86400000));
}
function crmSegment(c) {
  var d = crmDays(c), n = Number(c.Jumlah_Transaksi || 0), spend = Number(c.Total_Belanja || 0);
  if (!c.Tanggal_Terakhir_Beli || n === 0) return 'Baru';
  if (d > 180) return 'Dormant';
  if (d > 60) return 'At-Risk';
  if (spend >= 2000000 || n >= 8) return 'VIP';
  return 'Active Routine';
}
function crmBadge(value, type) {
  var v = String(value || 'Baru'), cls = '';
  if (type === 'segment') cls = v === 'VIP' ? 'chip-brand' : (v === 'Active Routine' ? 'chip-ok' : (v === 'At-Risk' || v === 'Dormant' ? 'chip-bad' : 'chip-warn'));
  if (type === 'tier') cls = v === 'gold' ? 'chip-brand' : (v === 'silver' ? 'chip-ok' : '');
  return '<span class="chip ' + cls + '">' + esc(v) + '</span>';
}
function crmBar(label, count, total, color) {
  var pct = total ? Math.max(3, count / total * 100) : 0;
  return '<div class="crm-bar-row"><div class="crm-bar-label"><span>' + esc(label) + '</span><strong>' + count + '</strong></div><div class="crm-bar-track"><i style="width:' + pct.toFixed(1) + '%;background:' + color + '"></i></div></div>';
}
function crmMoney(n) { return rupiah(n); }

VIEWS.crm = {
  title: 'CRM Pelanggan',
  render: function (el) {
    el.innerHTML =
      '<div class="crm-shell">' +
      '<div class="crm-head"><div><div class="eyebrow">CUSTOMER INTELLIGENCE</div><h2>Hubungan pelanggan</h2><p class="sub">Pantau nilai, kebiasaan belanja, loyalti, dan pelanggan yang perlu ditindaklanjuti.</p></div>' +
      '<button id="crTambah" class="btn btn-primary">+ Tambah pelanggan</button></div>' +
      '<div id="crmKpi" class="crm-kpi-grid"></div>' +
      '<div class="crm-grid-main"><div class="card crm-chart-card"><div class="card-head"><div><h3>Segmen pelanggan</h3><p class="sub">Dihitung dari recency, frekuensi, dan nilai belanja per cabang.</p></div></div><div id="crmSegments"></div></div>' +
      '<div class="card crm-chart-card"><div class="card-head"><div><h3>Tier loyalti</h3><p class="sub">Distribusi berdasarkan total belanja bulanan.</p></div></div><div id="crmTiers"></div></div></div>' +
      '<div class="card crm-priority"><div class="card-head"><div><h3>Prioritas hari ini</h3><p class="sub">Pelanggan yang paling membutuhkan perhatian.</p></div><span id="crmBranchChip" class="chip chip-brand"></span></div><div id="crmPriorityList" class="crm-priority-list"></div></div>' +
      ''+'<div class="card crm-refill"><div class="card-head"><div><h3>Refill & Notifikasi</h3><p class="sub">Atur pengingat isi ulang per pelanggan. Pesan masuk antrean sebelum dikirim.</p></div><button id="crmGenerateRefill" class="btn btn-primary">Buat antrean reminder</button></div><div id="crmRefillForm" class="crm-refill-form"><select id="crmRefillCustomer" class="inp"><option value="">Pilih pelanggan</option></select><input id="crmRefillObat" class="inp" placeholder="Kode obat"><input id="crmRefillCycle" class="inp" type="number" min="1" value="30" placeholder="Siklus hari"><input id="crmRefillNext" class="inp" type="date"><button id="crmSaveRefill" class="btn">+ Simpan program</button></div><div id="crmRefillList" class="crm-refill-list"></div></div>' + '<div class="card crm-directory"><div class="card-head"><div><h3>Eksplorasi pelanggan</h3><p class="sub">Cari dan filter profil pelanggan secara menyeluruh.</p></div><div class="crm-tools"><input id="crCari" class="inp" placeholder="Cari nama atau nomor WA"><select id="crSegment" class="inp"><option value="">Semua segmen</option><option>Baru</option><option>Active Routine</option><option>VIP</option><option>At-Risk</option><option>Dormant</option></select><select id="crTier" class="inp"><option value="">Semua tier</option><option value="reguler">Reguler</option><option value="silver">Silver</option><option value="gold">Gold</option></select><select id="crTipe" class="inp"><option value="">Semua tipe</option><option>Umum</option><option>Tenaga Kesehatan</option><option>Apotek Lain</option></select></div></div><div class="table-wrap"><table><thead><tr><th>Pelanggan</th><th>Segmen</th><th>Tier</th><th class="r">Poin</th><th class="r">Belanja bulan ini</th><th class="r">Lifetime value</th><th class="c">Transaksi</th><th>Aktivitas terakhir</th><th></th></tr></thead><tbody id="crBody"></tbody></table></div></div></div>';
    document.getElementById('crTambah').onclick = function () { formCustomer(null); };
    ['crCari','crSegment','crTier','crTipe'].forEach(function (id) { document.getElementById(id).oninput = crmRender; });
    muatCRM();
  }
};

VIEWS.marketing = {
  title: 'Marketing',
  render: function (el) {
    var isOwner = SESSION && SESSION.user && SESSION.user.role === 'Owner';
    el.innerHTML =
      '<div class="crm-shell marketing-shell">' +
        '<section class="marketing-hero">' +
          '<div class="marketing-hero-copy">' +
            '<div class="marketing-eyebrow"><span class="marketing-live-dot"></span> MARKETING WORKSPACE</div>' +
            '<h2>Marketing &amp; Promosi</h2>' +
            '<p>Kelola kampanye, kupon, bundle, dan loyalitas pelanggan dari satu tempat. Pantau hasilnya agar setiap promo punya tujuan yang jelas.</p>' +
            '<div class="marketing-hero-meta"><span>◷ Performa promo</span><span>↗ Aktivasi pelanggan</span><span>◎ Loyalitas</span></div>' +
          '</div>' +
          '<div class="marketing-hero-actions">' +
            '<button id="crmPromoTambahHero" class="btn btn-primary"><span aria-hidden="true">＋</span> Buat kampanye</button>' +
            '<button id="lotOpen" class="btn marketing-btn-ghost">Kupon undian <span aria-hidden="true">↗</span></button>' +
          '</div>' +
          '<div class="marketing-hero-orb marketing-orb-one"></div><div class="marketing-hero-orb marketing-orb-two"></div>' +
        '</section>' +
        '<section class="marketing-shortcuts" aria-label="Akses cepat">' +
          '<button type="button" class="marketing-shortcut" data-marketing-jump="marketing-campaign-section"><span class="marketing-shortcut-icon icon-promo">%</span><span><strong>Promo &amp; bundle</strong><small>Buat dan kelola penawaran</small></span><span class="marketing-shortcut-arrow">→</span></button>' +
          '<button type="button" class="marketing-shortcut" data-marketing-jump="marketing-report-section"><span class="marketing-shortcut-icon icon-report">↗</span><span><strong>Efektivitas promo</strong><small>Pantau omzet dan ROI</small></span><span class="marketing-shortcut-arrow">→</span></button>' +
          '<button type="button" class="marketing-shortcut" id="marketingShortcutLottery"><span class="marketing-shortcut-icon icon-lottery">✦</span><span><strong>Kupon undian</strong><small>Campaign, peserta, pemenang</small></span><span class="marketing-shortcut-arrow">→</span></button>' +
          (isOwner ? '<button type="button" class="marketing-shortcut" data-marketing-jump="mpCard"><span class="marketing-shortcut-icon icon-loyalty">♡</span><span><strong>Poin &amp; reward</strong><small>Program loyalitas pelanggan</small></span><span class="marketing-shortcut-arrow">→</span></button>' : '') +
          (isOwner && MENU.some(function (m) { return m.id === 'targetOmset'; }) ? '<button type="button" class="marketing-shortcut" id="marketingShortcutTarget"><span class="marketing-shortcut-icon icon-target">◎</span><span><strong>Target omset</strong><small>Target dan laba setelah target</small></span><span class="marketing-shortcut-arrow">→</span></button>' : '') +
        '</section>' +
        '<div class="marketing-section-heading"><div><span class="marketing-section-kicker">KELOLA AKTIVITAS</span><h3>Promo yang sedang berjalan</h3><p class="sub">Atur penawaran untuk pelanggan dan evaluasi dampaknya.</p></div>' +
          '<button id="crmPromoTambah" class="btn btn-primary">＋ Kampanye baru</button>' +
        '</div>' +
        '<section id="marketing-campaign-section" class="marketing-panel-wrap">' +
          '<div id="crmPromoCard" class="card crm-refill marketing-panel" style="display:none">' +
            '<div class="card-head"><div><h3>Manajemen promo</h3><p class="sub">Kelola kupon berdasarkan segmen pelanggan serta fixed bundle.</p></div><div class="marketing-panel-actions"><button id="crmBundleTambah" class="btn btn-sm">＋ Bundle</button></div></div>' +
            '<div id="crmPromoForm" class="crm-refill-form" hidden></div>' +
            '<div id="crmPromoList" class="crm-refill-list"></div>' +
            '<div id="crmBundleList" class="crm-refill-list"></div>' +
          '</div>' +
        '</section>' +
        '<section id="marketing-report-section" class="marketing-panel-wrap">' +
          '<div class="marketing-section-heading marketing-report-heading"><div><span class="marketing-section-kicker">HASIL &amp; ANALITIK</span><h3>Efektivitas kampanye</h3><p class="sub">Lihat pendapatan, subsidi diskon, laba, ROAS, dan ROI promo.</p></div><button id="crmPromoReportRefresh" class="btn btn-sm">↻ Muat ulang</button></div>' +
          '<div id="crmPromoReportCard" class="card crm-directory marketing-panel" style="display:none">' +
            '<div id="crmPromoReportKpi" class="crm-kpi-grid"></div>' +
            '<div id="crmPromoCampaignSummary" class="marketing-campaign-summary"></div>' +
            '<div class="table-wrap"><table><thead><tr><th>Tanggal</th><th>Kampanye</th><th>Kupon</th><th>Pelanggan</th><th>Invoice</th><th class="r">Diskon</th><th>Status</th></tr></thead><tbody id="crmPromoReportBody"></tbody></table></div>' +
          '</div>' +
        '</section>' +
      '</div>';
    var tambah = document.getElementById('crmPromoTambah');
    var tambahHero = document.getElementById('crmPromoTambahHero');
    if (tambah) tambah.onclick = function () { formPromoKampanye(); };
    if (tambahHero) tambahHero.onclick = function () { formPromoKampanye(); };
    el.querySelectorAll('[data-marketing-jump]').forEach(function (b) {
      b.onclick = function () {
        var target = document.getElementById(b.getAttribute('data-marketing-jump'));
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    });
    var lotBtn = document.getElementById('lotOpen');
    var lotShortcut = document.getElementById('marketingShortcutLottery');
    function bukaLottery() {
      el.innerHTML = '<div class="crm-shell marketing-shell marketing-subpage"><button type="button" class="btn marketing-back" id="marketingBack">← Kembali ke Marketing</button><div class="marketing-subpage-heading"><span class="marketing-section-kicker">MARKETING WORKSPACE</span><h2>Kupon Undian</h2><p class="sub">Kelola campaign, peserta, hadiah, dan laporan undian.</p></div><div id="lottery-root"></div></div>';
      var back = document.getElementById('marketingBack');
      if (back) back.onclick = function () { gantiHalaman('marketing'); };
      if (window.MarketingLottery) window.MarketingLottery.mount('lottery-root');
    }
    if (lotBtn) lotBtn.onclick = bukaLottery;
    if (lotShortcut) lotShortcut.onclick = bukaLottery;
    var targetBtn = document.getElementById('marketingShortcutTarget');
    if (targetBtn) targetBtn.onclick = function () { gantiHalaman('targetOmset'); };
    muatPromo();
    muatPromoReport();
  }
};
function muatCRM() {
  var body = document.getElementById('crBody');
  if (body) body.innerHTML = '<tr><td colspan="9" class="empty">Memuat data pelanggan…</td></tr>';
  api('crm.list', {}).then(function (rows) { CRM_ROWS = rows || []; crmRender(); muatRefill(); }).catch(function (e) { if (body) body.innerHTML = '<tr><td colspan="9" class="empty">' + esc(e.message) + '</td></tr>'; });
}
function crmRender() {
  var q = String(val('crCari') || '').toLowerCase(), seg = val('crSegment'), tier = val('crTier'), tipe = val('crTipe');
  var rows = CRM_ROWS.map(function (c) { c._segment = crmSegment(c); c._days = crmDays(c); return c; }).filter(function (c) {
    return (!q || String(c.Nama || '').toLowerCase().indexOf(q) >= 0 || String(c.Nomor_WA || '').indexOf(q) >= 0) && (!seg || c._segment === seg) && (!tier || String(c.Tier || 'reguler') === tier) && (!tipe || c.Tipe_Customer === tipe);
  });
  var total = CRM_ROWS.length, spend = CRM_ROWS.reduce(function (n,c){return n+Number(c.Total_Belanja||0);},0), mtd = CRM_ROWS.reduce(function (n,c){return n+Number(c.Total_Spend_MTD||0);},0), points = CRM_ROWS.reduce(function (n,c){return n+Number(c.Total_Points||0);},0);
  var atRisk = CRM_ROWS.filter(function(c){return c._segment === 'At-Risk';}), vip = CRM_ROWS.filter(function(c){return c._segment === 'VIP';});
  var avg = total ? spend / total : 0;
  var kpi = document.getElementById('crmKpi');
  if (kpi) kpi.innerHTML = '<div class="crm-kpi"><span class="crm-kpi-icon">◉</span><div><small>Total pelanggan</small><strong>' + angka(total) + '</strong><em>Profil di cabang aktif</em></div></div>' +
    '<div class="crm-kpi"><span class="crm-kpi-icon crm-green">↗</span><div><small>Lifetime value</small><strong>' + crmMoney(spend) + '</strong><em>Rata-rata ' + crmMoney(avg) + '</em></div></div>' +
    '<div class="crm-kpi"><span class="crm-kpi-icon crm-gold">✦</span><div><small>Poin beredar</small><strong>' + angka(points) + '</strong><em>Saldo loyalti pelanggan</em></div></div>' +
    '<div class="crm-kpi crm-alert"><span class="crm-kpi-icon crm-red">!</span><div><small>Perlu perhatian</small><strong>' + angka(atRisk.length) + '</strong><em>' + angka(vip.length) + ' pelanggan VIP aktif</em></div></div>';
  var counts = {}; CRM_ROWS.forEach(function(c){counts[c._segment]=(counts[c._segment]||0)+1;});
  var segEl=document.getElementById('crmSegments'); if(segEl) segEl.innerHTML=crmBar('Active Routine',counts['Active Routine']||0,total,'#2e8b78')+crmBar('VIP',counts.VIP||0,total,'#a57b27')+crmBar('At-Risk',counts['At-Risk']||0,total,'#c45c5c')+crmBar('Baru',counts.Baru||0,total,'#7d8795')+crmBar('Dormant',counts.Dormant||0,total,'#b5a99b');
  var tierCounts={reguler:0,silver:0,gold:0}; CRM_ROWS.forEach(function(c){tierCounts[String(c.Tier||'reguler')]++;});
  var tierEl=document.getElementById('crmTiers'); if(tierEl) tierEl.innerHTML=crmBar('Gold',tierCounts.gold,total,'#b4872b')+crmBar('Silver',tierCounts.silver,total,'#5c9c91')+crmBar('Reguler',tierCounts.reguler,total,'#8c96a3')+'<div class="crm-tier-note">Belanja bulan berjalan: <strong>'+crmMoney(mtd)+'</strong></div>';
  var branch=document.getElementById('crmBranchChip'); if(branch) branch.textContent=(SESSION&&SESSION.user&&SESSION.user.cabang_id)||'—';
  var priorities=atRisk.slice().sort(function(a,b){return (b._days||0)-(a._days||0);}).slice(0,4).concat(vip.slice(0,2));
  var pl=document.getElementById('crmPriorityList'); if(pl) pl.innerHTML=priorities.length ? priorities.map(function(c){return '<div class="crm-priority-item"><div class="crm-avatar">'+esc(String(c.Nama||'?').charAt(0).toUpperCase())+'</div><div class="crm-priority-main"><strong>'+esc(c.Nama)+'</strong><span>'+crmBadge(c._segment,'segment')+' <span class="cart-line-meta">'+(c._days===null?'Belum transaksi':c._days+' hari lalu')+'</span></span></div><div class="crm-priority-value">'+crmMoney(c.Total_Belanja)+'</div><button class="btn btn-sm" data-cust-detail="'+esc(JSON.stringify(c))+'">Detail</button></div>';}).join('') : '<div class="empty">Belum ada pelanggan yang perlu ditindaklanjuti.</div>';
  var tb=document.getElementById('crBody'); if(!tb)return;
  if(!rows.length){tb.innerHTML=tabelKosong('Belum ada pelanggan yang cocok.',9);return;}
  tb.innerHTML=rows.map(function(c){return '<tr><td><div class="crm-person"><div class="crm-avatar small">'+esc(String(c.Nama||'?').charAt(0).toUpperCase())+'</div><div><strong>'+esc(c.Nama)+'</strong><span>'+esc(c.Nomor_WA)+'</span></div></div></td><td>'+crmBadge(c._segment,'segment')+'</td><td>'+crmBadge(c.Tier||'reguler','tier')+'</td><td class="r num">'+angka(c.Total_Points||0)+'</td><td class="r num">'+crmMoney(c.Total_Spend_MTD||0)+'</td><td class="r num">'+crmMoney(c.Total_Belanja||0)+'</td><td class="c num">'+angka(c.Jumlah_Transaksi||0)+'</td><td>'+(c._days===null?'Belum transaksi':tglIndo(c.Tanggal_Terakhir_Beli)+'<span class="cart-line-meta">'+c._days+' hari lalu</span>')+'</td><td><button class="btn btn-sm" data-cust-detail=\''+esc(JSON.stringify(c))+'\'>Lihat</button> <button class="btn btn-sm" data-cust-edit=\''+esc(JSON.stringify(c))+'\'>Ubah</button></td></tr>';}).join('');
  tb.onclick=function(e){var edit=e.target.closest('[data-cust-edit]');if(edit){formCustomer(JSON.parse(edit.dataset.custEdit));return;}var b=e.target.closest('[data-cust-detail]');if(b)crmDetail(JSON.parse(b.dataset.custDetail));};
  if(pl) pl.onclick=function(e){var b=e.target.closest('[data-cust-detail]');if(b)crmDetail(JSON.parse(b.dataset.custDetail));};
}
function crmDetail(c) {
  var seg=c._segment||crmSegment(c), days=c._days===null?null:c._days;
  modalBuka('Profil pelanggan', '<div class="crm-detail-head"><div class="crm-avatar large">'+esc(String(c.Nama||'?').charAt(0).toUpperCase())+'</div><div><h3>'+esc(c.Nama)+'</h3><p class="sub">'+esc(c.Nomor_WA)+' · '+esc(c.Tipe_Customer||'Umum')+'</p></div></div><div class="crm-detail-grid"><div><small>Segmen</small><strong>'+crmBadge(seg,'segment')+'</strong></div><div><small>Tier</small><strong>'+crmBadge(c.Tier||'reguler','tier')+'</strong></div><div><small>Saldo poin</small><strong>'+angka(c.Total_Points||0)+'</strong></div><div><small>Belanja bulan ini</small><strong>'+crmMoney(c.Total_Spend_MTD||0)+'</strong></div><div><small>Lifetime value</small><strong>'+crmMoney(c.Total_Belanja||0)+'</strong></div><div><small>Transaksi</small><strong>'+angka(c.Jumlah_Transaksi||0)+'</strong></div></div><div class="crm-detail-note">'+(days===null?'Pelanggan belum memiliki transaksi.':days>60?'Perlu follow-up: tidak bertransaksi selama '+days+' hari.':'Aktif terakhir '+days+' hari yang lalu.')+'</div>', [{label:'Tutup',aksi:modalTutup},{label:'WhatsApp',kelas:'btn-primary',aksi:function(){window.open('https://wa.me/'+encodeURIComponent(c.Nomor_WA),'_blank');}}]);
}

function muatRefill() {
  var list = document.getElementById('crmRefillList');
  if (!list) return;
  var sel = document.getElementById('crmRefillCustomer');
  sel.innerHTML = '<option value="">Pilih pelanggan</option>' + CRM_ROWS.filter(function(c){return c.Nomor_WA;}).map(function(c){return '<option value="'+esc(c.ID||'')+'">'+esc(c.Nama)+' · '+esc(c.Nomor_WA)+'</option>';}).join('');
  api('refill.list', {}).then(function(rows) {
    list.innerHTML = rows.length ? rows.map(function(r){return '<div class="crm-refill-item"><div class="crm-avatar small">↻</div><div class="crm-refill-main"><strong>'+esc(r.Nama||'Pelanggan')+'</strong><span>'+esc(r.Kode_Obat)+' · setiap '+angka(r.Cycle_Days)+' hari · reminder '+tglIndo(r.Next_Reminder)+'</span></div><span class="chip '+(r.Status==='ACTIVE'?'chip-ok':'chip-warn')+'">'+esc(r.Status)+'</span><button class="btn btn-sm" data-refill-id="'+esc(r.ID)+'" data-refill-status="'+esc(r.Status)+'">'+(r.Status==='ACTIVE'?'Jeda':'Aktifkan')+'</button></div>';}).join('') : '<div class="empty">Belum ada program refill aktif.</div>';
    list.onclick=function(e){var b=e.target.closest('[data-refill-id]');if(!b)return;api('refill.status',{id:b.dataset.refillId,status:b.dataset.refillStatus}).then(function(){toast('Status program diperbarui.');muatRefill();}).catch(function(err){toast(err.message,true);});};
  }).catch(function(e){list.innerHTML='<div class="empty">'+esc(e.message)+'</div>';});
  document.getElementById('crmGenerateRefill').onclick=function(){api('refill.generate',{}).then(function(r){toast('Antrean reminder dibuat: '+angka(r.queued||0));}).catch(function(e){toast(e.message,true);});};
  document.getElementById('crmSaveRefill').onclick=function(){var c=CRM_ROWS.filter(function(x){return String(x.ID||'')===val('crmRefillCustomer');})[0]; if(!c){toast('Pilih pelanggan terlebih dahulu.',true);return;} api('refill.simpan',{customer_id:c.ID,kode_obat:val('crmRefillObat'),cycle_days:Number(val('crmRefillCycle')||30),next_reminder_date:val('crmRefillNext')}).then(function(){toast('Program refill tersimpan.');muatRefill();}).catch(function(e){toast(e.message,true);});};
}

function formCustomer(c) {
  var edit = !!c;
  c = c || {};
  modalBuka(edit ? 'Ubah ' + c.Nama : 'Tambah pelanggan',
    '<label class="field"><span>Nomor WhatsApp</span><input id="fcWA" class="inp" value="' +
      esc(c.Nomor_WA || '') + '"' + (edit ? ' readonly' : '') + '></label>' +
    '<label class="field"><span>Nama</span><input id="fcNama" class="inp" value="' + esc(c.Nama || '') + '"></label>' +
    '<label class="field"><span>Tipe customer</span><select id="fcTipe" class="inp">' +
      ['Umum', 'Tenaga Kesehatan', 'Apotek Lain'].map(function (t) {
        return '<option' + (c.Tipe_Customer === t ? ' selected' : '') + '>' + t + '</option>';
      }).join('') + '</select></label>' +
    '<label class="field"><span>Alamat</span><input id="fcAlamat" class="inp" value="' + esc(c.Alamat || '') + '"></label>' +
    '<label class="field"><span>Nomor izin (SIP/SIA)</span><input id="fcIzin" class="inp" value="' +
      esc(c.Nomor_Izin || '') + '"></label>',
    [
      { label: 'Batal', aksi: modalTutup },
      { label: 'Simpan', kelas: 'btn-primary', aksi: function () {
          if (!val('fcWA') || !val('fcNama')) { toast('Nomor WhatsApp dan nama wajib diisi.', true); return; }
          api('crm.simpan', {
            Nomor_WA: val('fcWA'), Nama: val('fcNama'), Tipe_Customer: val('fcTipe'),
            Alamat: val('fcAlamat'), Nomor_Izin: val('fcIzin')
          }).then(function () {
            modalTutup(); toast('Data pelanggan tersimpan.'); muatCRM();
          }).catch(function (e) { toast(e.message, true); });
        } }
    ]);
}

/* ------------------------------------------------------ Manajemen user -- */

VIEWS.user = {
  title: 'Manajemen User',
  render: function (el) {
    el.innerHTML =
      '<div class="card"><div class="card-head"><h3>Akun pengguna</h3>' +
        '<button id="usTambah" class="btn btn-primary">Tambah user</button></div>' +
      '<div class="table-wrap"><table><thead><tr><th>Username</th><th>Nama</th>' +
        '<th>Role</th><th>Cabang</th><th>Status</th><th>Dibuat</th><th></th></tr></thead>' +
        '<tbody id="usBody"></tbody></table></div></div>';
    document.getElementById('usTambah').onclick = function () { formUser(null); };
    muatUser();
  }
};

function muatUser() {
  var tb = document.getElementById('usBody');
  if (!tb) return;
  api('user.list', {}).then(function (rows) {
    tb.innerHTML = rows.map(function (u) {
      var aktif = String(u.Aktif).toUpperCase() === 'YA';
      return '<tr' + (aktif ? '' : ' style="opacity:.5"') + '>' +
        '<td>' + esc(u.Username) + '</td><td>' + esc(u.Nama) + '</td>' +
        '<td><span class="chip">' + esc(labelRole_(u.Role)) + '</span></td>' +
        '<td>' + esc({ KARLA: 'Karla', PUCUK: 'Pucuk', KENDAL: 'Kendal', PULE: 'Pule' }[u.Cabang_ID] || u.Cabang_ID || 'Karla') + '</td>' +
        '<td>' + (aktif ? '<span class="chip chip-ok">Aktif</span>' :
                          '<span class="chip chip-bad">Nonaktif</span>') + '</td>' +
        '<td>' + esc(String(u.Created_At).substring(0, 10)) + '</td>' +
        '<td class="c" style="white-space:nowrap">' +
          '<button class="btn btn-sm" data-user=\'' + esc(JSON.stringify(u)) + '\'>Ubah</button> ' +
          (aktif ? '<button class="btn btn-sm btn-danger" data-off="' + esc(u.Username) + '">Nonaktifkan</button>' : '') +
        '</td></tr>';
    }).join('');
    tb.onclick = function (e) {
      var ed = e.target.closest('[data-user]');
      if (ed) { formUser(JSON.parse(ed.dataset.user)); return; }
      var off = e.target.closest('[data-off]');
      if (off) {
        api('user.hapus', { Username: off.dataset.off })
          .then(function () { toast('Akun dinonaktifkan.'); muatUser(); })
          .catch(function (er) { toast(er.message, true); });
      }
    };
  }).catch(function (e) {
    tb.innerHTML = '<tr><td colspan="7" class="empty">' + esc(e.message) + '</td></tr>';
  });
}

async function formUser(u) {
  var edit = !!u;
  u = u || {};
  var cabangList = [];
  try { cabangList = await api('cabang.list', {}); } catch (e) { toast(e.message, true); return; }
  var cabangSelect = '<select id="fuCabang" class="inp">' + cabangList.map(function (c) {
    return '<option value="' + esc(c.kode_cabang) + '"' + (u.Cabang_ID === c.kode_cabang ? ' selected' : '') + '>' + esc(c.nama_cabang) + '</option>';
  }).join('') + '</select>';
  modalBuka(edit ? 'Ubah akun ' + u.Username : 'Tambah user',
    '<label class="field"><span>Username</span><input id="fuUser" class="inp" value="' +
      esc(u.Username || '') + '"' + (edit ? ' readonly' : '') + '></label>' +
    '<label class="field"><span>Nama lengkap</span><input id="fuNama" class="inp" value="' + esc(u.Nama || '') + '"></label>' +
    '<label class="field"><span>Role</span><select id="fuRole" class="inp">' +
      ['Owner', 'Apoteker', 'Kasir'].map(function (r) {
        return '<option value="' + r + '"' + (u.Role === r ? ' selected' : '') + '>' + labelRole_(r) + '</option>';
      }).join('') + '</select></label>' +
    '<label class="field"><span>Cabang</span>' + cabangSelect + '</label>' +
    '<label class="field"><span>Password' + (edit ? ' baru (kosongkan bila tidak diubah)' : '') +
      '</span><input id="fuPass" class="inp" type="password" placeholder="Minimal 6 karakter"></label>' +
    '<label class="field"><span>Status</span><select id="fuAktif" class="inp">' +
      '<option value="YA"' + (u.Aktif !== 'TIDAK' ? ' selected' : '') + '>Aktif</option>' +
      '<option value="TIDAK"' + (u.Aktif === 'TIDAK' ? ' selected' : '') + '>Nonaktif</option></select></label>',
    [
      { label: 'Batal', aksi: modalTutup },
      { label: 'Simpan akun', kelas: 'btn-primary', aksi: function () {
          api('user.simpan', {
            Username: val('fuUser'), Nama: val('fuNama'), Role: val('fuRole'),
            Password: val('fuPass'), Aktif: val('fuAktif'),
            Cabang: val('fuCabang'),
            mode: edit ? 'edit' : 'create'
          }).then(function () {
            modalTutup(); toast('Akun tersimpan.'); muatUser();
          }).catch(function (e) { toast(e.message, true); });
        } }
    ]
  );
}

function muatCabang() {
  if (typeof window.G_BRANCHES === 'undefined') window.G_BRANCHES = {};
  api('cabang.list', {}).then(function (rows) {
    rows.forEach(function (c) { window.G_BRANCHES[c.kode_cabang] = c.nama_cabang; });
  }).catch(function () {});
}

function muatPromo() {
  var card=document.getElementById('crmPromoCard'), list=document.getElementById('crmPromoList'); if(!card||!list)return; card.style.display='block';
  document.getElementById('crmPromoTambah').onclick=function(){formPromoKampanye();};
  document.getElementById('crmBundleTambah').onclick=function(){formFixedBundle();};
  muatBundle();
  promoApi('campaignList',{}).then(function(rows){list.innerHTML=rows.length?rows.map(function(c){var targets=(c.promo_segment_targets||[]).map(function(t){return t.segment;}).join(', ');var coupons=(c.promo_coupons||[]).map(function(x){return x.code+' · '+(x.discount_type==='PERCENT'?x.discount_value+'%':rupiah(x.discount_value));}).join(' | ');return '<div class="crm-refill-item"><div class="crm-avatar small">%</div><div class="crm-refill-main"><strong>'+esc(c.name)+'</strong><span>'+esc(targets||'Tanpa target')+' · '+esc(coupons||'Belum ada kupon')+'</span></div><span class="chip '+(c.status==='ACTIVE'?'chip-ok':'chip-warn')+'">'+esc(c.status)+'</span><button class="btn btn-sm" data-promo-status="'+esc(c.id)+'" data-status="'+(c.status==='ACTIVE'?'PAUSED':'ACTIVE')+'">'+(c.status==='ACTIVE'?'Jeda':'Aktifkan')+'</button></div>';}).join(''):'<div class="empty">Belum ada kampanye promo.</div>';list.onclick=function(e){var b=e.target.closest('[data-promo-status]');if(!b)return;promoApi('campaignStatus',{id:b.dataset.promoStatus,status:b.dataset.status}).then(function(){toast('Status kampanye diperbarui.');muatPromo();}).catch(function(err){toast(err.message,true);});};}).catch(function(e){list.innerHTML='<div class="empty">'+esc(e.message)+'</div>';});
}
function muatPromoReport() {
  var card=document.getElementById('crmPromoReportCard'), kpi=document.getElementById('crmPromoReportKpi'), summary=document.getElementById('crmPromoCampaignSummary'), body=document.getElementById('crmPromoReportBody');
  if(!card||!kpi||!summary||!body)return; card.style.display='block';
  var refresh=document.getElementById('crmPromoReportRefresh'); if(refresh) refresh.onclick=muatPromoReport;
  body.innerHTML='<tr><td colspan="7" class="empty">Memuat analitik promo…</td></tr>';
  promoApi('report',{}).then(function(r){
    kpi.innerHTML='<div class="crm-kpi"><span class="crm-kpi-icon">↗</span><div><small>Pendapatan promo & bundle</small><strong>'+rupiah(r.revenue||0)+'</strong><em>Kupon dan fixed bundle</em></div></div><div class="crm-kpi"><span class="crm-kpi-icon crm-green">✦</span><div><small>Laba kotor setelah promo</small><strong>'+rupiah(r.profit_after_promo||0)+'</strong><em>Pendapatan dikurangi HPP</em></div></div><div class="crm-kpi"><span class="crm-kpi-icon crm-gold">%</span><div><small>ROI subsidi diskon (proxy)</small><strong>'+(r.roi_direct===null||r.roi_direct===undefined?'—':r.roi_direct.toFixed(1)+'%')+'</strong><em>Kupon dan bundle</em></div></div><div class="crm-kpi"><span class="crm-kpi-icon crm-red">◉</span><div><small>ROAS promo & bundle</small><strong>'+(r.roas===null||r.roas===undefined?'—':r.roas.toFixed(2)+'x')+'</strong><em>Pendapatan per Rp1 diskon</em></div></div>';
    var campaigns=r.campaigns||[], bundles=r.bundles||[];
    var campaignHtml=campaigns.length?'<h4 style="margin:0 0 8px">ROI proxy per kampanye kupon</h4><div class="table-wrap"><table><thead><tr><th>Kampanye</th><th class="c">Redemption</th><th class="c">Pelanggan</th><th class="r">Pendapatan</th><th class="r">Diskon</th><th class="r">Laba</th><th class="r">Margin</th><th class="r">ROAS</th><th class="r">ROI</th></tr></thead><tbody>'+campaigns.map(function(x){return '<tr><td><strong>'+esc(x.name)+'</strong><span class="cart-line-meta">AOV '+rupiah(x.average_order_value||0)+'</span></td><td class="c">'+angka(x.redemptions||0)+'</td><td class="c">'+angka(x.unique_customers||0)+'</td><td class="r num">'+rupiah(x.revenue||0)+'</td><td class="r num">'+rupiah(x.discount_total||0)+'</td><td class="r num">'+rupiah(x.profit_after_promo||0)+'</td><td class="r">'+(x.margin_after_promo===null?'—':x.margin_after_promo.toFixed(1)+'%')+'</td><td class="r">'+(x.roas===null?'—':x.roas.toFixed(2)+'x')+'</td><td class="r">'+(x.roi_direct===null?'—':x.roi_direct.toFixed(1)+'%')+'</td></tr>';}).join('')+'</tbody></table></div>':'<div class="empty">Belum ada data kampanye kupon.</div>';
    var bundleHtml=bundles.length?'<h4 style="margin:16px 0 8px">ROI proxy per fixed bundle</h4><div class="table-wrap"><table><thead><tr><th>Bundle</th><th class="c">Transaksi</th><th class="c">Pelanggan</th><th class="r">Pendapatan</th><th class="r">Diskon</th><th class="r">Laba</th><th class="r">Margin</th><th class="r">ROAS</th><th class="r">ROI</th></tr></thead><tbody>'+bundles.map(function(x){return '<tr><td><strong>'+esc(x.name)+'</strong><span class="cart-line-meta">AOV '+rupiah(x.average_order_value||0)+'</span></td><td class="c">'+angka(x.redemptions||0)+'</td><td class="c">'+angka(x.unique_customers||0)+'</td><td class="r num">'+rupiah(x.revenue||0)+'</td><td class="r num">'+rupiah(x.discount_total||0)+'</td><td class="r num">'+rupiah(x.profit_after_promo||0)+'</td><td class="r">'+(x.margin_after_promo===null?'—':x.margin_after_promo.toFixed(1)+'%')+'</td><td class="r">'+(x.roas===null?'—':x.roas.toFixed(2)+'x')+'</td><td class="r">'+(x.roi_direct===null?'—':x.roi_direct.toFixed(1)+'%')+'</td></tr>';}).join('')+'</tbody></table></div>':'<div class="empty">Belum ada transaksi fixed bundle.</div>';
    summary.innerHTML='<div class="crm-detail-note" style="margin-bottom:12px"><strong>Interpretasi metrik:</strong> ROI proxy berbasis subsidi diskon = laba kotor setelah promo ÷ total diskon × 100. Ringkasan ini sekarang mencakup redemption kupon dan transaksi fixed bundle; angka ini belum mengukur uplift inkremental.</div>'+campaignHtml+bundleHtml;
    var details=(r.rows||[]).map(function(x){var c=x.master_customer||{};return '<tr><td>'+tglIndo(x.redeemed_at)+'</td><td>'+esc((x.promo_campaigns&&x.promo_campaigns.name)||'—')+'</td><td><span class="chip chip-brand">'+esc((x.promo_coupons&&x.promo_coupons.code)||'—')+'</span></td><td><strong>'+esc(c.nama||'Pelanggan')+'</strong><span class="cart-line-meta">'+esc(c.nomor_wa||'')+'</span></td><td>'+esc(x.invoice_no||'—')+'</td><td class="r num">'+rupiah(x.discount_amount||0)+'</td><td><span class="chip '+(x.status==='APPLIED'?'chip-ok':'chip-warn')+'">'+esc(x.status||'—')+'</span></td></tr>';});
    details=details.concat((r.bundle_rows||[]).map(function(x){return '<tr><td>'+tglIndo(x.timestamp||x.tanggal)+'</td><td>Fixed bundle</td><td><span class="chip chip-brand">'+esc(x.bundle_code||'—')+'</span></td><td><strong>'+esc(x.nama_pelanggan||'Pelanggan')+'</strong><span class="cart-line-meta">'+esc(x.nomor_wa||'')+'</span></td><td>'+esc(x.no_nota||'—')+'</td><td class="r num">'+rupiah(x.bundle_discount||0)+'</td><td><span class="chip chip-ok">BUNDLE</span></td></tr>'; }));
    body.innerHTML=details.length?details.join(''):'<tr><td colspan="7" class="empty">Belum ada transaksi promo atau bundle.</td></tr>';
  }).catch(function(e){kpi.innerHTML='';summary.innerHTML='';body.innerHTML='<tr><td colspan="7" class="empty">'+esc(e.message)+'</td></tr>';});
}

function muatBundle(){var box=document.getElementById('crmBundleList');if(!box)return;promoApi('bundleList',{}).then(function(rows){box.innerHTML=rows.length?'<h4 style="margin:16px 0 8px">Fixed bundle SKU</h4>'+rows.map(function(b){var items=(b.promo_bundle_items||[]).map(function(i){return i.kode_obat+' ×'+i.qty;}).join(', ');return '<div class="crm-refill-item"><div class="crm-avatar small">B</div><div class="crm-refill-main"><strong>'+esc(b.name)+'</strong><span>'+esc(b.code)+' · '+rupiah(b.bundle_price)+' · '+esc(items)+'</span></div><span class="chip '+(b.status==='ACTIVE'?'chip-ok':'chip-warn')+'">'+esc(b.status)+'</span><button class="btn btn-sm" data-bundle-status="'+esc(b.id)+'" data-status="'+(b.status==='ACTIVE'?'PAUSED':'ACTIVE')+'">'+(b.status==='ACTIVE'?'Jeda':'Aktifkan')+'</button></div>';}).join(''):'<div class="empty">Belum ada fixed bundle.</div>';box.onclick=function(e){var b=e.target.closest('[data-bundle-status]');if(!b)return;promoApi('bundleStatus',{id:b.dataset.bundleStatus,status:b.dataset.status}).then(function(){toast('Status bundle diperbarui.');muatBundle();}).catch(function(err){toast(err.message,true);});};}).catch(function(e){box.innerHTML='<div class="empty">'+esc(e.message)+'</div>';});}
function formFixedBundle(){modalBuka('Buat fixed bundle SKU','<label class="field"><span>Nama bundle</span><input id="fbNama" class="inp" placeholder="Paket perawatan luka"></label><label class="field"><span>Kode bundle</span><input id="fbKode" class="inp" placeholder="BUNDLE-LUKA"></label><label class="field"><span>SKU dan kuantitas</span><input id="fbItems" class="inp" placeholder="SKU001:1, SKU002:1"><small class="sub">Pisahkan dengan koma. Server hanya menerima produk aktif golongan Bebas.</small></label><label class="field"><span>Harga paket</span><input id="fbHarga" class="inp num" type="number" min="0"></label><div class="grid g2"><label class="field"><span>Mulai</span><input id="fbMulai" class="inp" type="datetime-local"></label><label class="field"><span>Selesai</span><input id="fbSelesai" class="inp" type="datetime-local"></label></div><label class="field"><span>Deskripsi</span><input id="fbDesc" class="inp" placeholder="Bundle produk non-resep"></label>',[{label:'Batal',aksi:modalTutup},{label:'Simpan bundle',kelas:'btn-primary',aksi:function(){var items=val('fbItems').split(',').map(function(x){var p=x.trim().split(':');return {kode_obat:p[0].trim(),qty:Number(p[1]||1)};}).filter(function(x){return x.kode_obat;});promoApi('bundleSave',{name:val('fbNama'),code:val('fbKode'),items:items,bundle_price:numVal('fbHarga'),starts_at:val('fbMulai')?val('fbMulai')+':00+07:00':'',ends_at:val('fbSelesai')?val('fbSelesai')+':00+07:00':'',description:val('fbDesc'),status:'ACTIVE'}).then(function(){modalTutup();toast('Fixed bundle tersimpan.');muatBundle();}).catch(function(e){toast(e.message,true);});}}]);}

function formPromoKampanye(){
  modalBuka('Buat kampanye promo','<label class="field"><span>Nama kampanye</span><input id="pmNama" class="inp" placeholder="Promo pelanggan aktif"></label><label class="field"><span>Segmen sasaran</span><select id="pmSeg" class="inp" multiple size="5"><option>Baru</option><option>Active Routine</option><option>VIP</option><option>At-Risk</option><option>Dormant</option></select></label><div class="grid g2"><label class="field"><span>Mulai</span><input id="pmMulai" class="inp" type="datetime-local"></label><label class="field"><span>Selesai</span><input id="pmSelesai" class="inp" type="datetime-local"></label></div><label class="field"><span>Kode kupon</span><input id="pmKode" class="inp" placeholder="VIPHEMAT"></label><div class="grid g3"><label class="field"><span>Jenis</span><select id="pmJenis" class="inp"><option value="FIXED">Nominal</option><option value="PERCENT">Persentase</option></select></label><label class="field"><span>Nilai</span><input id="pmNilai" class="inp num" type="number" min="1"></label><label class="field"><span>Min. belanja</span><input id="pmMin" class="inp num" type="number" min="0" value="0"></label></div><label class="field"><span>Batas diskon persen (opsional)</span><input id="pmMax" class="inp num" type="number" min="0"></label>',[{label:'Batal',aksi:modalTutup},{label:'Simpan kampanye',kelas:'btn-primary',aksi:function(){var seg=Array.prototype.slice.call(document.getElementById('pmSeg').selectedOptions).map(function(x){return x.value;});promoApi('campaignSave',{name:val('pmNama'),segments:seg,starts_at:val('pmMulai') ? val('pmMulai') + ':00+07:00' : '',ends_at:val('pmSelesai') ? val('pmSelesai') + ':00+07:00' : '',status:'ACTIVE'}).then(function(c){return promoApi('couponSave',{campaign_id:c.id,code:val('pmKode'),discount_type:val('pmJenis'),discount_value:numVal('pmNilai'),min_purchase:numVal('pmMin'),max_discount:val('pmMax')});}).then(function(){modalTutup();toast('Kampanye dan kupon tersimpan.');muatPromo();}).catch(function(e){toast(e.message,true);});}}]);
}
