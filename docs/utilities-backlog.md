# Utilities Backlog

Ide utility yang sudah dipilih untuk dibuat nanti. Status semua item: **belum dibuat** — disimpan sebagai antrean saja, jangan diimplementasikan sebelum diprioritaskan ulang.

**Status implementasi (selesai semua):** batch Utilities menyelesaikan item 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 18, dan 19, plus penghapusan utility Savings Target Calculator. Batch Goals/Budget menyelesaikan sisanya: item 8 (Tantangan Menabung sebagai template di Goals, konfigurasi di kolom `savings_goals.challenge_config` via migration 044), item 13 (refactor Goals: template starter, pratinjau pace dengan asumsi return opsional di form, pace mingguan/harian di detail), dan item 17 yang ternyata **sudah terimplementasi sebelumnya** di form Budget (saran median pengeluaran 3 periode terakhir per kategori+mata uang) sehingga tidak dibuat ulang.

Aturan umum (dari pelajaran Tier 1 yang dihapus karena redundan):

- Fitur baru tidak boleh menduplikasi fitur yang sudah jadi canonical di modul lain.
- Analisis ledger hanya fetch saat user klik Analisis di route-nya sendiri (`getUtilityAnalysisTransactions`, per mata uang, bounded window).
- Kalkulator murni tidak fetch apa pun.

## 1. Pola Gajian (Payday Effect)

Analisis belanja sebelum vs sesudah gajian.

- Deteksi tanggal gajian dari pemasukan berulang, atau user memilih tanggal manual.
- Bandingkan rata-rata belanja 7 hari setelah gajian vs 7 hari sebelum gajian berikutnya, per mata uang.
- Output: pengganda belanja pasca-gajian, kategori yang paling naik, dan perkiraan pola habisnya gaji.

Belum ada di modul lain: Reports berbasis periode kalender, Spending Patterns berbasis hari/jam.

## 2. Tes Harga Barang (di dalam Safe to Spend)

Section tambahan di halaman Safe to Spend, **bukan menu utility baru**.

- User memasukkan harga satu barang.
- Tool menghitung ulang jatah aman per hari setelah pembelian tersebut.
- Output berupa verdict sederhana (aman / mepet / tidak disarankan), bukan hanya angka baru.

Safe to Spend yang ada sekarang hanya menjawab jatah per hari secara umum tanpa konteks barang tertentu.

## 3. Tagihan Tahunan (Sinking Fund Planner)

Mendeteksi pengeluaran besar yang jarang datang, lalu menghitung setoran bulanan untuk menyiapkannya.

- Contoh: pajak kendaraan, asuransi, biaya semester, servis kendaraan.
- Bekerja dari histori transaksi 365 hari berdasarkan jarak antar kemunculan merchant/kategori.
- Output: estimasi jatuh tempo berikutnya, total biaya setahun, dan anjuran sisihan per bulan.

Berbeda dari Subscription Scanner (Tier 1, sudah dihapus): scanner itu untuk cadence 15–50 hari, sedangkan ide ini untuk gap berbulan-bulan dengan output sinking fund.

## 4. Sewa vs Beli (Rent vs Buy)

Kalkulator murni untuk membandingkan biaya menyewa vs membeli properti dalam jangka panjang.

- Input: harga properti, uang muka, bunga dan tenor KPR, sewa per bulan, kenaikan sewa tahunan, apresiasi properti, biaya perawatan.
- Output: total biaya 5/10/15 tahun dan tahun impas (breakeven).

Berbeda dari Mortgage Calculator (Tier 1, sudah dihapus): Mortgage menghitung cicilan KPR dan duplikat Loan Simulator; ide ini menjawab keputusan sewa-vs-beli.

## 5. Biaya Kendaraan Total

Kalkulator murni (manual, tanpa fetch Pocketly) untuk menghitung biaya motor/mobil per bulan dan per kilometer.

- Input pemakaian: jarak per bulan (km), konsumsi BBM (km/liter), harga BBM per liter.
- Input biaya tahunan: servis, pajak kendaraan, asuransi, ban/onderdil lain — masing-masing dibagi 12 untuk biaya bulanan.
- Input opsional: parkir & tol per bulan; harga beli dan nilai sekarang untuk menghitung depresiasi per bulan (selisih dibagi lama pemakaian).
- Output: rincian biaya per bulan (BBM, servis, pajak, asuransi, depresiasi, lainnya), total per bulan, dan biaya per kilometer.
- MVP: satu kendaraan per perhitungan, semua input manual.

## 6. Daftar Keinginan Berurutan (Wishlist)

Wishlist terstruktur: banyak barang dalam satu daftar, disusun berdasarkan prioritas, bukan sekadar catatan nama barang.

- Input per barang: nama, harga, tingkat kepentingan, target ingin dibeli (opsional).
- Output: urutan pembelian yang disarankan, total semua barang, dan simulasi urutan selesai dibiayai bila menabung sejumlah tetap per bulan (barang prioritas pertama selesai paling dulu).
- Berbeda dari Goals/Savings Target yang menangani satu target tersimpan; wishlist adalah tahap perencanaan daftarnya.

## 7. Rasio Beban Tetap terhadap Pemasukan

**Data Pocketly: Ya.** Membandingkan beban tetap dengan pemasukan rata-rata 90 hari per mata uang.

- Beban tetap: tagihan recurring expense yang aktif (dinormalisasi per bulan) + cicilan debt payable aktif per bulan.
- Output: persentase beban tetap dari pemasukan, dengan penanda rentang sehat yang bisa diatur user (mis. target <= 30–40%).
- Fetch hanya saat Analisis diklik, memakai engine kewajiban yang sama dengan Safe to Spend / Cashflow Forecast.

## 8. Tantangan Menabung (52 Minggu / Harian) — di modul Goals, bukan Utilities

**Data Pocketly: Tidak untuk hitung jadwal** (progres memakai deposit goal yang memang sudah tercatat di Goals). Referensi: tantangan bank seperti NatWest 52-week / 1p-a-day challenge.

Placement diputuskan: **fitur Goals, bukan utility tersendiri**. Tantangan pada dasarnya adalah goal dengan jadwal setoran terstruktur, jadi progresnya memakai deposit goal yang sudah ada (termasuk mata uang target dan riwayat deposit), bukan checklist terpisah.

- Bentuk: template saat membuat goal — pilih pola (52 minggu naik tetap, harian naik tetap, atau varian menurun), nominal awal, dan kenaikan per periode.
- Otomatis terisi: `target_amount` = total semua setoran tantangan, `target_date` = akhir periode tantangan.
- Di detail/list goal: tampilkan setoran periode berjalan dari jadwal tantangan selain pace bulanan yang sudah ada.
- Keputusan implementasi nanti: konfigurasi tantangan disimpan sebagai kolom/konfigurasi baru pada goal, atau diturunkan dari template saat goal dibuat.

Konsekuensi placement ini: **modul Goals dipertahankan** (tidak dibongkar), karena Goals adalah rumah canonical untuk komitmen menabung terstruktur. Tidak ada versi Utilities dari ide ini yang dibuat.

## 9. Kalkulator Pembayaran Minimum Kartu Kredit

**Data Pocketly: Tidak.** Simulasi revolving kartu kredit, berbeda dari cicilan tetap di modul Debts.

- Input: saldo, APR/bunga tahunan, rumus minimum dari bank (persen saldo / nominal tetap), dan jumlah tetap yang ingin dibayar per bulan.
- Output: bulan sampai lunas dan total bunga pada skenario minimum vs nominal tetap pilihan user.

## 10. Kalkulator Pensiun

**Data Pocketly: Tidak.** Referensi: NerdWallet Retirement Calculator.

- Input: umur sekarang, umur pensiun, tabungan saat ini, setoran bulanan, asumsi return dan inflasi, perkiraan biaya hidup bulanan saat pensiun.
- Output: proyeksi dana di umur pensiun, kebutuhan dana, dan selisih yang harus dikejar.
- Catatan overlap: komponen hitungnya tumpang tindih dengan Investment Simulator + Inflation Calculator. Keputusan placement (menu baru vs preset terpandu di Investment Simulator) dibuat saat implementasi.

## 11. Umur Uang (Age of Money)

**Data Pocketly: Ya.** Metrik ala YNAB: uang yang dibelanjakan berasal dari pemasukan berapa hari lalu (FIFO, uang tertua dipakai lebih dulu).

- Input data: transaksi income + expense 90–180 hari per mata uang (transfer antar akun sendiri dikecualikan).
- Output: umur uang rata-rata/terbaru dalam hari, tren dari waktu ke waktu.
- Fetch hanya saat Analisis diklik.

## 12. Cek Pola 50/30/20

**Data Pocketly: Ya.** Referensi: NerdWallet 50/30/20 Budget Calculator (50% kebutuhan, 30% keinginan, 20% tabungan & pelunasan utang dari pemasukan bersih).

Cara penggolongan — per kategori, ditetapkan sekali (bukan per transaksi):

- **Kebutuhan** (default): Housing, Groceries, Bills & Utilities, Transportation, Health & Medical, Education, Family & Kids.
- **Keinginan** (default): Food & Drinks, Entertainment, Game, Shopping, Travel, Personal Care, Giving.
- **Tabungan & Pelunasan Utang**: kategori expense Savings dan Investment, pembayaran Loan & Debt, serta deposit goal bertanda `[Ref:goal-...]` bila modul Goals masih ada (dihitung sekali, tidak dobel).
- **Dikecualikan dari ketiga bucket**: Discrepancy, Transfer Fee, Trading Fees (ditampilkan sebagai catatan terpisah).
- Kategori buatan user yang belum terpetakan masuk **Belum digolongkan**; user menetapkan golongannya sekali per kategori di dalam tool (penyimpanan MVP: localStorage per perangkat).

Perhitungan:

- Penyebut: rata-rata pemasukan per bulan dari transaksi income, **mengecualikan** income berkategori Loan & Debt (dana pinjaman bukan pemasukan), Savings (penarikan tabungan), dan Discrepancy. Dihitung per mata uang.
- Persentase ditampilkan terhadap pemasukan, bukan terhadap total pengeluaran — sisa yang belum terpakai dan porsi belum digolongkan tetap terlihat apa adanya.

## 13. Refactor Goals + Hapus Savings Target Calculator (utility)

Keputusan: **Savings Target Calculator dihapus sebagai utility tersendiri, fitur uniknya dilebur ke refactor Goals.** Status: **selesai.** Utility Savings Target Calculator sudah dihapus langsung (route, view, entry menu, dan key i18n `savingsTarget*` dibuang) sesuai instruksi pemilik repo, dan refactor Goals-nya sudah dikerjakan: pratinjau pace (termasuk asumsi return opsional khusus pratinjau) di form goal, pace mingguan/harian di detail goal, template starter, dan template Tantangan Menabung (item 8).

Alasan: pada return 0%, rumus utility (`gap / bulan`) sama persis dengan pace goal yang sudah ada (`remaining / monthsLeft` di goal detail/list). Utility hanya mengulang data goal secara manual. Dua hal unik utility yang harus dipertahankan di Goals:

1. **Pratinjau pace saat membuat goal** — dari target, jumlah awal, dan tanggal target, tampilkan kebutuhan per bulan sebelum goal disimpan. Bonus: asumsi return tahunan opsional khusus untuk pratinjau perencanaan (uang goal diasumsikan bertumbuh), mengikuti rumus utility saat ini.
2. **Pace per minggu dan per hari** — turunan dari pace bulanan di goal detail (dan pratinjau buat-goal), setara `monthly * 12 / 52` dan `monthly * 12 / 365`.

Urutan eksekusi (satu paket refactor, jangan dibalik):

1. Tambahkan pratinjau pace + pace mingguan/harian ke form dan detail goal (paritas fitur dengan utility).
2. Tambahkan template Tantangan Menabung (item 8) ke alur buat goal.
3. Setelah paritas live, baru hapus utility: route `/utilities/savings-target`, view-nya, entry menu, dan key i18n `savingsTarget*` (key bersama seperti `toolMonthlyLabel`, `toolTargetLabel`, `emergencyFundGap` tetap dipertahankan). Perbarui hitungan/docs yang menyebut utility ini.

## 14. Kalkulator Tarif Freelance

**Data Pocketly: Tidak.** Kalkulator murni untuk menentukan tarif freelance (referensi: Harvest Freelancer Take-Home Calculator, Upwork Freelance Rate Calculator).

- Input: target penghasilan bersih per bulan/tahun, biaya usaha per tahun, persentase cadangan pajak, minggu kerja per tahun, jam kerja per minggu, dan persentase jam yang bisa ditagihkan (billable).
- Output: tarif minimum per jam, tarif per hari, dan tarif yang disarankan dengan buffer.
- Berbeda dari Salary Calculator yang ada (untuk karyawan): tool ini menjawab harga jasa minimum agar target bersih tercapai setelah pajak, biaya, dan waktu non-billable.

## 15. Kalkulator Pajak UMKM Final 0,5%

**Data Pocketly: Tidak.** Estimasi PPh Final UMKM 0,5% dari omzet (referensi resmi: Kalkulator Pajak DJP). Omzet diketik manual.

- Input: omzet bruto per bulan/tahun dan jenis wajib pajak.
- Output: estimasi pajak per bulan/setahun dan jumlah yang sebaiknya disisihkan dari setiap penerimaan.
- Wajib disclaimer estimasi, bukan nasihat pajak; aturan (ambang omzet, perlakuan WP orang pribadi, batas waktu tarif) harus diverifikasi ulang ke regulasi DJP yang berlaku saat implementasi.

## 16. Kalkulator Listrik Rumah per Alat

**Data Pocketly: Tidak.** Estimasi biaya listrik per alat (referensi: Calculator.net Electricity Calculator).

- Input: daftar alat (watt, jam pakai per hari, hari pakai per bulan, preset umum seperti AC, kulkas, TV, lampu) dan tarif Rp/kWh dari tagihan PLN user.
- Output: kWh dan biaya per alat per bulan, peringkat alat paling boros, dan total perkiraan tagihan dalam satu periode.

## 17. Usulan Nominal Budget dari Riwayat — di modul Budget, bukan Utilities

**Data Pocketly: Ya.** Fitur ini ditempatkan di modul Budget (alur buat budget), bukan sebagai menu Utilities baru.

- Saat membuat budget kategori, tampilkan usulan nominal dari median pengeluaran kategori yang sama selama 3–6 bulan terakhir per mata uang (fetch transaksi hanya di halaman Budget saat user membuka form).
- User dapat menerima usulan atau mengubahnya; faktor penyesuaian opsional (mis. median saat ini, atau median × faktor keamanan yang dipilih user).
- Alasan tidak di Utilities: aksi akhirnya adalah membuat budget, jadi rumah canonical-nya Budget.

## 18. Kalkulator HPP & Margin Jualan

**Data Pocketly: Tidak.** Kalkulator murni penetapan harga jual produk makanan/UMKM (referensi: kalkulator HPP AjakTeman).

- Input: daftar bahan per resep/batch (harga beli dan jumlah terpakai), jumlah porsi per batch, biaya lain per batch (gas, kemasan), margin target, dan biaya tetap bulanan opsional.
- Output: HPP per porsi, saran harga jual dari margin target, keuntungan per porsi, dan jumlah porsi minimum untuk menutup biaya tetap.
- Berbeda dari Kalkulator Pajak UMKM (item 15) yang menghitung pajak dari omzet; ini menghitung biaya dan harga jual produknya.

## 19. Bandingkan Total Biaya Tempat Tinggal

**Data Pocketly: Tidak.** Membandingkan dua atau lebih pilihan sewa secara total biaya (referensi: Zillow Rent Affordability Calculator, Bear Property Rent Budget Calculator).

- Input per pilihan: sewa per bulan, listrik/air/internet, biaya transportasi dari lokasi tersebut, deposit/biaya awal, dan lama masa sewa.
- Output: total per bulan, biaya awal pindah, dan total selama masa sewa, berdampingan antar pilihan.
- Berbeda dari Sewa vs Beli (item 4) yang membandingkan sewa dengan membeli properti; ini membandingkan antar-tempat sewa termasuk biaya yang sering terlupakan.

## Catatan

- Ide yang **tidak** dipilih dari daftar sebelumnya dan tidak masuk backlog ini: Cicilan 0% vs Diskon Tunai, Deteksi Dana Menganggur, Pajak Jual Aset, Biaya Liburan, Penyangga Pemasukan Tidak Tetap. Boleh diangkat lagi nanti sebagai ide baru.
- Zakat sengaja tidak dimasukkan atas permintaan pemilik repo.
- **Goals dipertahankan**: pemilik repo menyatakan Goals selama ini tidak pernah dipakai (data aktif hanya di akun demo) dan tidak keberatan modulnya dibongkar total — namun diputuskan Tantangan Menabung (item 8) ditempatkan di Goals, sehingga Goals tetap ada sebagai rumah canonical komitmen menabung terstruktur. Rekomendasi pembongkaran Goals sebelumnya dicabut. Item lain di file ini tidak wajib bergantung ke Goals; deposit goal bertanda `[Ref:goal-...]` tetap sumber data bucket tabungan pada item 12 selama Goals ada.
