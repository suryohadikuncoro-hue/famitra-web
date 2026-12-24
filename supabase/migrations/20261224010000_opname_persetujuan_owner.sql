-- Persetujuan Owner untuk Stok Opname (keputusan pemilik 24 Des 2026).
--
-- Latar belakang:
--   SO yang disimpan Kasir/Apoteker tidak lagi langsung menimpa stok_batch.
--   Usulan disimpan di stok_opname dengan status MENUNGGU; stok baru berubah
--   setelah Owner menyetujui (opname.setujui) dan dihitung ulang selisihnya
--   terhadap stok terbaru saat persetujuan. Owner yang menyimpan SO lewat
--   opname.simpan / stok.ubah tetap langsung diterapkan (status DISETUJUI).
--
-- Isi:
--   status          MENUNGGU | DISETUJUI | DITOLAK (baris lama = DISETUJUI)
--   diajukan_at     waktu usulan dibuat (baris lama diisi dari tanggal WIB)
--   diputuskan_oleh username Owner yang menyetujui/menolak
--   diputuskan_at   waktu keputusan diambil
--   alasan_tolak    alasan penolakan (opsional)
--
-- Verifikasi setelah diterapkan (read-only):
--   select status, count(*) from public.stok_opname group by status;
--   select column_name from information_schema.columns
--    where table_schema = 'public' and table_name = 'stok_opname'
--      and column_name in ('status','diajukan_at','diputuskan_oleh','diputuskan_at','alasan_tolak');
--   -> 5 baris.
--
-- Rollback:
--   drop index if exists public.stok_opname_cabang_status_idx;
--   alter table public.stok_opname drop constraint if exists stok_opname_status_check;
--   alter table public.stok_opname
--     drop column if exists alasan_tolak,
--     drop column if exists diputuskan_at,
--     drop column if exists diputuskan_oleh,
--     drop column if exists diajukan_at,
--     drop column if exists status;

alter table public.stok_opname add column if not exists status text not null default 'DISETUJUI';
alter table public.stok_opname add column if not exists diajukan_at timestamptz;
alter table public.stok_opname add column if not exists diputuskan_oleh text;
alter table public.stok_opname add column if not exists diputuskan_at timestamptz;
alter table public.stok_opname add column if not exists alasan_tolak text;

-- Baris lama: sudah diterapkan sebelum fitur persetujuan ada.
update public.stok_opname
   set diajukan_at = (tanggal::timestamp at time zone 'Asia/Jakarta'),
       diputuskan_at = coalesce(diputuskan_at, tanggal::timestamp at time zone 'Asia/Jakarta'),
       diputuskan_oleh = coalesce(diputuskan_oleh, petugas)
 where diajukan_at is null;

alter table public.stok_opname alter column diajukan_at set default now();
alter table public.stok_opname alter column diajukan_at set not null;

alter table public.stok_opname drop constraint if exists stok_opname_status_check;
alter table public.stok_opname add constraint stok_opname_status_check
  check (status in ('MENUNGGU', 'DISETUJUI', 'DITOLAK'));

create index if not exists stok_opname_cabang_status_idx
  on public.stok_opname (cabang_id, status, tanggal desc);
