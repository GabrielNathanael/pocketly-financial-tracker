// guide translations — split from translations.ts (refactor per module)
export const guide = {
  id: {
    title: "Buku Panduan Penggunaan Pocketly",
    subtitle: "Semua fitur Pocketly dijelaskan langkah demi langkah.",
    badge: "Panduan Resmi",
    searchPlaceholder: "Cari fitur atau kata kunci…",
    expandAll: "Buka semua",
    collapseAll: "Tutup semua",
    noResults: "Tidak ada section yang cocok dengan pencarianmu.",
    groups: {
      start: "Mulai dari sini",
      daily: "Pencatatan harian",
      planning: "Rencana & kewajiban",
      wealth: "Aset & kekayaan",
      insights: "Wawasan, data & keamanan",
    },
    sections: {
      quickStart: {
        short: "Catat Transaksi",
        title: "Pencatatan Kilat & Ringkasan",
        subtitle:
          "Catat transaksi dalam hitungan detik, satu per satu atau sekaligus",
        content:
          "Pocketly dibuat agar mencatat pengeluaran dan pemasukan terasa cepat: tombol (+), papan angka, dan pintasan untuk hal yang sering kamu ulang.",
        steps: [
          "Tekan tombol (+) di navigasi bawah (atau header di desktop) untuk membuka form Catat Transaksi.",
          "Pilih Pengeluaran atau Pemasukan, ketik nominal di papan angka, lalu tekan Simpan.",
          "Tombol Tanggal, Akun, dan Kategori membuka kalender, daftar dompet, dan pos kategori; kategori yang paling sering kamu pakai muncul lebih dulu.",
          "Sematkan template favorit (ikon Pin, maksimal 10) supaya transaksi rutin bisa dicatat satu klik dari Dashboard.",
          "Tambah tagar (#liburan, #proyek) langsung dari form; saran tag muncul dari tag yang pernah kamu pakai.",
          "Tulis memo bebas bila perlu; draft yang belum disimpan tetap tersimpan saat sheet ditutup.",
          "Saldo rekening langsung menyesuaikan saat tersimpan: pengeluaran mengurangi, pemasukan menambah.",
        ],
      },
      accounts: {
        short: "Rekening & Transfer",
        title: "Rekening Multi-Valas, Transfer & Koreksi Saldo",
        subtitle:
          "Kelola dompet IDR/USD/SGD, transfer dengan kurs alami, dan rekonsiliasi saldo",
        content:
          "Pocketly mendukung lima tipe rekening dalam banyak mata uang, dengan kurs dan riwayat mutasi yang jelas:",
        steps: [
          "Lima tipe akun: Bank, Dompet Digital (E-Wallet), Kas Tunai, Kartu Kredit, dan Investasi.",
          "Halaman Akun menampilkan total likuiditas yang dikonversi ke mata uang tampilanmu, plus catatan kurs dan peringatan bila kurs belum tersedia.",
          "Transfer antar rekening: isi nominal kirim dan Pocketly menghitung jumlah terima. Kamu bisa mengedit kurs dengan angka wajar (misal 1 SGD = Rp 12.000), menyinkronkan kurs pasar, atau menukar arah transfer.",
          "Biaya transfer opsional dicatat otomatis sebagai pengeluaran 'Transfer Fee'.",
          "Halaman rincian akun menampilkan riwayat mutasi (transaksi + transfer) dengan filter tanggal dan halaman per 50 baris.",
          "Koreksi Saldo: samakan saldo catatan dengan uang riil; selisihnya dicatat sebagai transaksi penyesuaian kategori Discrepancy.",
          "Rekening yang masih terhubung ke transaksi, template, atau investasi tidak bisa dihapus; kartu kredit dihitung sebagai utang, bukan saldo likuid.",
        ],
      },
      creditCards: {
        short: "Kartu Kredit",
        title: "Kartu Kredit: Belanja, Tagihan & Bunga",
        subtitle:
          "Akun kartu sebagai utang: belanja jadi pengeluaran, bayar tagihan lewat transfer",
        content:
          "Kartu kredit adalah akun bertipe khusus yang dihitung sebagai liabilitas, bukan saldo likuid:",
        steps: [
          "Saldo kartu boleh minus, dan minus berarti utang. Sisa limit = limit kredit + saldo; pemakaian limit tampil sebagai bar di halaman detail.",
          "Belanja dengan kartu dicatat sebagai pengeluaran biasa, jadi langsung terhitung di anggaran dan laporan.",
          "Membayar tagihan kartu adalah transfer dari rekening bank ke kartu, bukan pengeluaran, supaya tidak dihitung dua kali.",
          "Atur limit, tanggal cetak tagihan, tanggal jatuh tempo, bunga per bulan, pembayaran minimum, dan denda di form akun.",
          "Setiap periode tagihan menyimpan saldo tagihan, minimum, jatuh tempo, bunga, dan denda; pembayaran dialokasikan ke tagihan tertua lebih dulu.",
          "Riwayat tagihan di halaman detail kartu menampilkan periode, total tagihan, yang sudah dibayar, sisa, serta status lunas/sebagian/berjalan/terlambat.",
          "Gunakan kalkulator Credit Card Minimum di Utilities untuk melihat berapa lama lunas bila hanya membayar minimum.",
        ],
      },
      tagsAndBulk: {
        short: "Tag & Aksi Massal",
        title: "Tagar Cerdas, Analitik & Aksi Massal",
        subtitle:
          "Kelompokkan lintas kategori, otomatisasi tag, dan kelola banyak transaksi sekaligus",
        content:
          "Sistem tagar Pocketly membantu mengelompokkan transaksi lintas kategori, menganalisis total per tag, dan mempercepat pengelolaan data:",
        steps: [
          "Halaman Tag punya tiga tab: Analitik (statistik per tag, breakdown kategori, tren bulanan per mata uang, transaksi terbaru), Aturan Otomatis, dan Kelola Tag.",
          "Aturan otomatis dibuat dari deskripsi/nama toko, kategori, akun, atau tipe transaksi; aturan hanya menambahkan tag saat transaksi dibuat, dan tidak menimpa tag manual.",
          "Aturan bisa diberi prioritas, dilihat jumlah kecocokannya, dan diterapkan ke transaksi lama.",
          "Kelola Tag: cari, ganti nama, gabungkan duplikat, atau hapus satu tag dari semua transaksi sekaligus.",
          "Filter multi-tag di halaman Transaksi dan Laporan mendukung mode 'salah satu tag' atau 'semua tag'.",
          "Aksi massal: pilih sampai 200 transaksi, lalu tambah/hapus tag, ubah kategori, atau hapus; total terpilih ditampilkan per mata uang.",
          "Batasan: tag dinormalisasi (huruf kecil, tanpa #), maksimal 10 per transaksi; analitik selalu per mata uang tanpa konversi.",
        ],
      },
      ocrReceiptScanner: {
        short: "Scan Struk",
        title: "Scan Struk Belanja",
        subtitle: "Foto struk jadi draft transaksi lengkap dengan item dan potongan",
        content:
          "Scan struk memakai AI untuk membaca foto struk menjadi draft yang kamu periksa dulu sebelum disimpan:",
        steps: [
          "Buka form Catat Transaksi (+) lalu tekan ikon kamera, atau scan dari form transaksi (saat buat maupun edit).",
          "Ambil foto atau pilih dari galeri; kamu bisa crop bagian struk dengan kotak yang digeser sebelum scan.",
          "Hasil scan mengisi nama toko, tanggal, mata uang terdeteksi, total, rincian item (jumlah, harga satuan, potongan per item), serta pajak/service/diskon di level tagihan.",
          "Bila mata uang struk berbeda dari akun terpilih, Pocketly menawarkan akun yang cocok; jika tidak ada, muncul peringatan dan akun tidak diganti otomatis.",
          "Di Split Bill, sampai 3 foto struk bisa dipindai dan digabung menjadi satu tagihan.",
          "Mata uang yang didukung: IDR, USD, SGD. Gambar struk dikirim ke layanan AI untuk dibaca, jadi butuh koneksi internet.",
          "Periksa hasil scan sebelum menyimpan.",
        ],
      },
      splitBill: {
        short: "Split Bill",
        title: "Split Bill & Porsi Saya",
        subtitle: "Bagi tagihan dengan teman, lalu catat porsimu sendiri",
        content:
          "Split Bill membantu membagi struk bersama teman dan mencatat bagianmu ke buku kas:",
        steps: [
          "Buat tagihan dari foto struk (scan, sampai 3 foto) atau manual: tambah peserta dari kontak, lalu tandai 'Saya' dengan long-press avatar (atau klik dua kali).",
          "Tambahkan item dengan stepper jumlah, lalu bagikan ke peserta: mode jumlah (porsi per orang) atau 'Berbagi item ini' (total jumlah dibagi ke peserta terpilih).",
          "Potongan per item bisa nominal tetap atau persen; pajak, service, diskon, dan biaya lain di level tagihan juga bisa nominal tetap atau persen.",
          "Pilih pembagian proporsional atau rata, dan lengkapi mata uang tagihan (bisa terdeteksi dari scan).",
          "Ringkasan menampilkan bagian tiap orang; sisa pembulatan jatuh ke 'Saya' lebih dulu, lalu peserta sesuai urutan tagihan.",
          "Tekan 'Catat porsi saya' untuk membuat transaksi dari bagianmu; transaksi itu ikut disinkronkan setiap kali tagihan berubah.",
          "Draft tersimpan otomatis dengan jeda minimum, jadi aman ditinggal sebentar; riwayat tagihan ada di halaman terpisah.",
        ],
      },
      budgets: {
        short: "Anggaran",
        title: "Anggaran Bulanan & Kategori",
        subtitle: "Batas pengeluaran per kategori, per mata uang",
        content:
          "Pantau pemakaian anggaran belanja secara terpisah untuk setiap mata uang dengan perhitungan yang rapi:",
        steps: [
          "Atur batas anggaran per kategori untuk bulan berjalan; tiap kategori dan mata uang punya pagu sendiri.",
          "Pagu bulan sebelumnya otomatis dilanjutkan ke bulan berikutnya; yang dilanjutkan adalah batasnya, bukan sisa uangnya.",
          "Ringkasan periode dihitung per mata uang, dengan filter status (aman, hampir habis, lebih), mata uang, dan pencarian.",
          "Saran batas dari median pengeluaran 3 bulan terakhir membantumu menentukan pagu wajar.",
          "Riwayat 6 bulan per kategori membandingkan batas vs realisasi dari bulan ke bulan.",
          "Mengubah mata uang anggaran meminta konfirmasi dan tidak mengonversi nominalnya.",
          "Kategori dikelola di halaman Kategori (pengeluaran/pemasukan); kategori sistem dilindungi dari penghapusan.",
          "Pembagian 50/30/20 (Needs/Wants/Savings) disimpan per kategori dan bisa dianalisis di Utilities → Budget Ratio.",
        ],
      },
      recurring: {
        short: "Tagihan Rutin",
        title: "Tagihan Rutin & Pemasukan Tetap",
        subtitle: "Jadwal otomatis untuk langganan, tagihan, dan gaji",
        content:
          "Otomatisasi pengingat dan pencatatan tagihan berkala agar tidak ada kewajiban yang terlewat:",
        steps: [
          "Buat jadwal harian, mingguan, bulanan, atau tahunan dengan rekening, kategori, tanggal mulai, jatuh tempo berikutnya, dan tanggal akhir opsional.",
          "Tandai sebagai pengeluaran atau pemasukan: WiFi, sewa, listrik, langganan, gaji, dividen, dan sebagainya.",
          "Aktifkan auto-process agar jadwal diproses otomatis saat jatuh tempo; kamu juga bisa membayar manual lewat Bayar Sekarang (dengan konfirmasi).",
          "Pause atau resume kapan saja; daftar bisa difilter per tipe dan dicari.",
          "Ringkasan komitmen bulanan menunjukkan total tagihan rutin per mata uang.",
          "Halaman rincian menampilkan proyeksi tahunan, riwayat pembayaran, dan selisih terhadap tagihan aktual terakhir.",
          "Pocketly menyarankan jadwal berdasarkan riwayat pembayaranmu (mingguan/bulanan, maksimal 3 saran).",
          "Bila app sempat tidak aktif, Pocketly menangkap pembayaran yang terlewat (maksimal 36 periode per jadwal setiap kali) dan tidak pernah mencatat periode yang sama dua kali.",
        ],
      },
      dueCenter: {
        short: "Pusat Jatuh Tempo",
        title: "Pusat Jatuh Tempo (Due Center)",
        subtitle: "Tagihan, cicilan utang, dan target tabungan dalam satu kalender",
        content:
          "Due Center menyatukan semua komitmen finansialmu dalam satu tempat:",
        steps: [
          "Satu feed menggabungkan tagihan rutin berikutnya, cicilan utang berikutnya, dan target tabungan yang sedang berjalan.",
          "Filter berdasarkan sumber (semua/rutin/utang/tujuan), urgensi (terlambat, hari ini, 7 hari ke depan, nanti), atau pencarian bebas.",
          "Chip total per mata uang menampilkan kewajiban pengeluaran dan pemasukan tanpa menjumlahkan mata uang berbeda.",
          "Kalender 30 hari bisa digeser per bulan; hari yang terlewat ditandai warna.",
          "Dari panel hari kamu bisa membayar tagihan rutin (dengan peringatan bayar lebih awal atau menunggak), membayar cicilan utang, atau menyetor ke target tabungan.",
          "Banner ringkas di Dashboard mengingatkan kewajiban mendesak.",
          "Notifikasi push opsional: aktifkan dari Pengaturan agar ringkasan jatuh tempo dikirim ke perangkatmu (di iPhone perlu Pocketly terpasang sebagai PWA).",
        ],
      },
      debts: {
        short: "Utang & Piutang",
        title: "Utang & Piutang dengan Jadwal Cicilan",
        subtitle:
          "Kontrak utang/piutang, bunga, alokasi pembayaran, dan simulasi pelunasan",
        content:
          "Catat utang dan piutang sebagai kontrak yang rapi, bukan sekadar angka:",
        steps: [
          "Catat Utang (kamu yang berutang) atau Piutang (orang lain berutang), lengkap dengan pihak terkait, mata uang, dan nominal pokok.",
          "Jadwal cicilan mendukung bunga menurun (reducing balance), biaya di muka pada cicilan pertama, dan interval custom (setiap N hari/minggu/bulan).",
          "Bisa juga tanpa jadwal: satu kewajiban tanpa tanggal jatuh tempo, yang tidak pernah dianggap telat.",
          "Setiap pembayaran dialokasikan berurutan: bunga → biaya → pokok, dari cicilan tertua. Sisa kewajiban (remaining) hanya menghitung pokok.",
          "Pembayaran boleh sebagian, bisa diedit, atau dihapus; transaksi kas yang tertaut ikut dibalik.",
          "Tersedia reschedule per cicilan, write-off (pelunasan dengan potongan), dan simulasi payoff dengan slider pembayaran ekstra di halaman detail.",
          "Tampilan per pihak dan per bulan membantu melihat siapa yang masih berutang; piutang dikelompokkan per usia.",
          "Opsional: tautkan transaksi pencairan/pembayaran di kategori Loan & Debt agar kas dan buku utang tetap sinkron.",
        ],
      },
      savingsGoals: {
        short: "Target Tabungan",
        title: "Target Tabungan & Celengan Impian",
        subtitle:
          "Rencanakan dana darurat, liburan, dan impian dengan progres nyata",
        content:
          "Rencanakan dan wujudkan target tabungan dengan kalkulasi yang terukur:",
        steps: [
          "Buat target dengan nama, nominal, tanggal target, mata uang, kategori, ikon, dan catatan.",
          "Setor atau tarik dana lewat bottom sheet: Pocketly mencatat transaksi ke buku kas (kategori Savings) dan menyesuaikan saldo rekening pilihanmu.",
          "Setoran dibatasi sisa target, penarikan dibatasi saldo terkumpul, dan target yang di-pause menolak setoran.",
          "Status otomatis: berjalan, selesai saat target tercapai, atau pause yang bisa dilanjutkan lagi.",
          "Kalkulator pace menghitung kebutuhan tabungan per bulan/minggu/hari, dengan opsi return tahunan (bunga compound).",
          "Mode tantangan tabungan: pola 52 minggu (naik/turun), 365 harian, mingguan tetap, atau linear custom; target dan tenggat dihitung otomatis, dan setoran tertinggal bisa diisi lewat tombol catch-up.",
          "Mata uang rekening harus sama dengan mata uang target; menghapus target juga menghapus transaksi yang tertaut.",
        ],
      },
      investments: {
        short: "Investasi",
        title: "Portofolio Investasi: Saham, Crypto & ETF",
        subtitle: "Catat transaksi jual-beli dan pantau laba/rugi realisasi",
        content:
          "Pocketly mencatat seluruh instrumen investasi yang didukung secara terstruktur tanpa mengganggu anggaran harian:",
        steps: [
          "Saham IDX: beli/jual dalam lot (1 lot = 100 lembar) dari akun investasi; Pocketly menghitung harga beli rata-rata dan laba/rugi realisasi per penjualan.",
          "Bea transaksi Rp 10.000 otomatis dipotong dari kas akun investasi (RDN) dan dicatat sebagai biaya trading setelah nilai transaksi harian melewati Rp 10 juta.",
          "Crypto: transaksi berbasis nominal dengan fee, kuantitas dihitung otomatis, plus slider persentase.",
          "ETF: transaksi berbasis unit/harga dengan fee broker, harga perolehan proporsional, dan akumulasi pembelian berkala.",
          "Harga pasar diambil dari penyedia harga (Yahoo untuk saham IDX/US, CoinGecko untuk crypto, layanan kurs untuk forex) dan diperbarui otomatis setiap hari atau lewat refresh manual.",
          "Tab Portfolio, Activity, dan Reporting menyediakan filter periode, rasio transaksi untung, laba/rugi realisasi, rincian fee, audit bea transaksi, grafik alokasi, dan grafik laba/rugi kumulatif.",
          "Pembelian butuh saldo cukup dan penjualan tidak bisa melebihi kepemilikan; bila harga belum tersedia, valuasi kembali ke harga perolehan.",
        ],
      },
      netWorth: {
        short: "Net Worth",
        title: "Kekayaan Bersih (Net Worth)",
        subtitle: "Aset, liabilitas, dan tren kekayaan dalam satu neraca",
        content:
          "Neraca menghitung total kekayaan bersih dan komposisinya secara akurat:",
        steps: [
          "Neraca menampilkan Aset − Liabilitas dalam mata uang tampilanmu, plus padanan IDR.",
          "Donut alokasi membagi aset per jenis: kas/bank, saham, crypto, ETF, target tabungan, dan piutang; klik slice untuk detail.",
          "Grafik tren dari snapshot harian: 1M, 3M, 6M, 1Y, atau ALL, dengan tooltip aset/liabilitas/net worth.",
          "Tiap kategori bisa dibuka untuk rincian per item, lengkap dengan persentase laba/rugi investasi.",
          "Daftar liabilitas menautkan ke halaman utang; catatan 'market price as of' dan 'FX as of' menunjukkan umur data.",
          "Bila kurs atau harga aset belum tersedia, item tersebut dikeluarkan dari total dan ditandai peringatan, bukan dihitung nol diam-diam.",
          "Snapshot harian dibuat otomatis sehingga tren tetap konsisten; angka inti dihitung dalam IDR lalu dikonversi saat ditampilkan.",
        ],
      },
      cashflowAnalytics: {
        short: "Laporan",
        title: "Laporan & Analitik Arus Kas",
        subtitle:
          "Rasio tabungan, tren kas, heatmap belanja, dan ekspor PDF/AI",
        content:
          "Halaman Laporan menyajikan metrik kesehatan keuangan yang mendalam:",
        steps: [
          "Pilih periode: bulan ini, bulan lalu, tahun ini, atau rentang kustom.",
          "KPI utama dibanding periode sebelumnya: pemasukan, pengeluaran, dan rasio tabungan (sehat/waspada/defisit).",
          "Grafik arus kas, heatmap belanja harian, donut kategori, dan insight otomatis.",
          "Filter tag dan mata uang, serta kecualikan kategori atau transaksi tertentu agar analisis lebih fokus.",
          "Angka tidak pernah dijumlahkan lintas mata uang; perbandingan skalar disembunyikan saat mata uang berbeda.",
          "Ekspor PDF asli atau AI Export: teks markdown atau paket zip dengan preset, mode ringkas, CSV opsional, dan file konteks.",
          "Ekspor dari Pengaturan: CSV per bagian (plus CSV split dan manifest) atau JSON backup penuh.",
        ],
      },
      utilities: {
        short: "Utilities",
        title: "Utilitas: 36 Tool Keuangan",
        subtitle: "Analisis, kalkulator, perencana, dan data health",
        content:
          "Halaman Utilities adalah launcher statis; data buku kas baru diambil saat kamu menekan Analyze di tool masing-masing, selalu per mata uang:",
        steps: [
          "Analisis buku kas (15): Need Analysis, Purchase Interval, Safe to Spend, Emergency Fund, Price Tracker, Micro Spending, Spending Patterns, Cashflow Forecast, Payday Pattern, Yearly Bills, Fixed-Cost Ratio, Age of Money, Budget Ratio, Spending-Cut Simulator, Roundup Savings.",
          "Kalkulator cepat (9): Currency Converter, Discount Bill, Percentage, Unit Price Compare, Salary, Freelance Rate, UMKM Tax, Electricity Cost, HPP.",
          "Perencana & simulator (9): Loan, Investment, Inflation, Credit Card Minimum, Rent vs Buy, Rental Compare, Vehicle Cost, Retirement, Wishlist.",
          "Data Health (3): Data Health, Tag Candidates, dan Text Merge (satukan variasi teks seperti 'deterjen' → 'detergen' di deskripsi atau nama item).",
          "Analisis membaca transaksi milikmu (maksimal 5000 baris) dan dikelompokkan per mata uang; satu mata uang dianalisis pada satu waktu tanpa konversi implisit.",
          "Window tanggal mengikuti zona waktumu. Sebagian preferensi tersimpan otomatis (analisis kebutuhan, item yang disembunyikan, skenario, profil listrik, wishlist); kalkulator lain berjalan langsung di browser.",
        ],
      },
      pockyAi: {
        short: "Pocky AI",
        title: "Tanya Pocky: Chat dengan Data Kamu",
        subtitle:
          "Jawaban dari buku kas sendiri, draft aksi yang perlu dikonfirmasi",
        content:
          "Pocky, teman finansialmu di Pocketly, sekarang bisa diajak chat. Buka dari tombol Pocky di layar, lalu tanya apa pun soal uangmu:",
        steps: [
          "Tanya soal saldo akun, pengeluaran bulan ini, sisa anggaran, tagihan jatuh tempo, target tabungan, utang, investasi, net worth, split bill, tag, laporan, sampai cara memakai sebuah fitur.",
          "Pocky hanya membaca datamu saat kamu bertanya; setiap tool bersifat read-only, dibatasi ke akunmu sendiri, dan tidak pernah menjalankan SQL bebas.",
          "Pertanyaan umum dijawab langsung dari buku kas tanpa memanggil AI (deterministik), jadi cepat dan hemat kuota; pertanyaan bebas baru diproses Gemini.",
          "Nominal selalu ditampilkan per mata uang dan tidak pernah dijumlahkan lintas mata uang.",
          "Pocky bisa menyiapkan draft transaksi, anggaran, atau target tabungan. Tidak ada yang tersimpan sebelum kamu menekan Konfirmasi; draft bisa diubah atau dibatalkan lebih dulu.",
          "Chat memakai Google Gemini. Di free tier, pemakaian dibatasi (jeda singkat antar pesan dan batas harian) dan konten yang dikirim bisa dipakai Google untuk meningkatkan produknya; baca halaman /privacy sebelum mulai.",
        ],
      },
      auditTrail: {
        short: "Riwayat Aktivitas",
        title: "Riwayat Aktivitas (Audit Trail)",
        subtitle: "Semua perubahan data tercatat, bisa difilter dan dicari",
        content:
          "Seluruh aktivitas keuangan di akunmu tercatat secara transparan:",
        steps: [
          "Halaman Activity History mencatat aksi di seluruh module: transaksi, transfer, saham, target tabungan, tagihan rutin, utang, akun, kategori, anggaran, split bill, dan lainnya.",
          "Filter berdasarkan module, tipe aksi (baru/ubah/hapus), rentang tanggal, dan pencarian teks.",
          "Detail entri menyimpan nilai sebelum dan sesudah perubahan.",
          "Transaksi split payment menyimpan snapshot leg rekening di baris audit induk; tabel anak split bill tidak diaudit per baris, tapi total header tetap tercatat.",
          "Riwayat per transaksi juga tersedia di halaman detail transaksi.",
          "Riwayat disimpan 12 bulan dan dibersihkan otomatis.",
          "Mode privasi menyamarkan nominal di halaman riwayat saat ikon mata aktif.",
        ],
      },
      search: {
        short: "Pencarian",
        title: "Pencarian Global (Ctrl + K / Cmd + K)",
        subtitle: "Lompat ke halaman, transaksi, akun, tag, atau utang",
        content: "Tekan Ctrl+K (Windows) atau Cmd+K (Mac) dari halaman mana saja:",
        steps: [
          "Cari transaksi berdasarkan deskripsi bersih, kategori, atau tag.",
          "Cari akun, tag, dan utang berdasarkan nama atau pihak terkait.",
          "Hasil juga mencakup menu/navigasi, jadi kamu bisa pindah halaman tanpa mouse.",
          "Pencarian berjalan instan pada data yang sudah dimuat di app.",
        ],
      },
      backup: {
        short: "Keamanan & Backup",
        title: "Keamanan, Privasi & Backup",
        subtitle: "App lock, tema, bahasa, dan cadangan data",
        content:
          "Kelola keamanan perangkat, preferensi tampilan, dan cadangan data di menu Pengaturan:",
        steps: [
          "App Lock: kunci Pocketly dengan Face ID, sidik jari, atau kunci layar perangkat; berlaku per perangkat dan aktif kembali 5 menit setelah dibuka.",
          "Mode Privasi: ikon mata menyamarkan seluruh nominal saat kamu berada di tempat umum.",
          "Tema: Terang, Gelap, atau Ikuti Sistem. Bahasa: Indonesia atau English, bisa diganti kapan saja.",
          "Zona waktu: otomatis mengikuti perangkat, atau atur manual agar tanggal dan laporan konsisten.",
          "Kurs: tombol sinkronisasi dan halaman semua kurs tersedia di Pengaturan.",
          "Backup JSON: unduh seluruh data (14 bagian, termasuk anggaran, goal, recurring, split bill, utilities, wishlist) atau CSV per bagian dengan rentang tanggal.",
          "Backup JSON bisa dipulihkan lewat Import ke akun kosong; ekspor CSV cocok untuk laporan dan analisis.",
          "PWA: pasang Pocketly ke layar HP lewat menu browser ('Add to Home Screen').",
        ],
      },
    },
  },
  en: {
    title: "Pocketly User Manual & Guide",
    subtitle: "Every Pocketly feature explained step by step.",
    badge: "Official Guide",
    searchPlaceholder: "Search features or keywords…",
    expandAll: "Expand all",
    collapseAll: "Collapse all",
    noResults: "No sections match your search.",
    groups: {
      start: "Start here",
      daily: "Everyday logging",
      planning: "Planning & obligations",
      wealth: "Assets & wealth",
      insights: "Insights, data & security",
    },
    sections: {
      quickStart: {
        short: "Log Transaction",
        title: "Quick Logging & Overview",
        subtitle: "Record transactions in seconds, one at a time or in bulk",
        content:
          "Pocketly is built to make logging expenses and income feel fast: the (+) button, a numpad, and shortcuts for the things you repeat.",
        steps: [
          "Tap the (+) button in the bottom navigation (or the desktop header) to open Log Transaction.",
          "Choose Expense or Income, type the amount on the numpad, then tap Save.",
          "The Date, Account, and Category buttons open the calendar, wallet list, and category picker; your most-used categories appear first.",
          "Pin favorite templates (pin icon, max 10) so recurring entries become one-tap buttons on the Dashboard.",
          "Add tags (#vacation, #project) right in the form; suggestions come from tags you've used before.",
          "Write a free-text memo when needed; unsaved drafts survive closing the sheet.",
          "Account balances update immediately on save: expenses reduce them, income adds to them.",
        ],
      },
      accounts: {
        short: "Accounts & Transfers",
        title: "Multi-Currency Accounts, Transfers & Balance Correction",
        subtitle:
          "Manage IDR/USD/SGD wallets, transfer with natural exchange rates, and reconcile balances",
        content:
          "Pocketly supports five account types across many currencies, with clear rates and mutation history:",
        steps: [
          "Five account types: Bank, E-Wallet, Cash, Credit Card, and Investment.",
          "The Accounts page shows your total liquidity converted to your display currency, with an FX as-of note and a warning when a rate is missing.",
          "Transfers between accounts: enter the amount sent and Pocketly computes the amount received. Edit the rate with natural numbers (e.g. 1 SGD = Rp 12,000), sync the market rate, or swap the transfer direction.",
          "An optional transfer fee is recorded automatically as a 'Transfer Fee' expense.",
          "The account detail page lists mutations (transactions + transfers) with a date filter and 50 rows per page.",
          "Adjust Balance: reconcile the recorded balance with real money; the difference becomes a correction transaction under the Discrepancy category.",
          "Accounts still linked to transactions, templates, or investments can't be deleted; a credit card counts as debt, not liquid cash.",
        ],
      },
      creditCards: {
        short: "Credit Cards",
        title: "Credit Cards: Spending, Statements & Interest",
        subtitle:
          "A card account is a liability: purchases are expenses, paying the bill is a transfer",
        content:
          "A credit card is a special account type counted as a liability, not liquid cash:",
        steps: [
          "A card balance may go negative, and negative means outstanding debt. Available credit = credit limit + balance; utilization is shown as a bar on the detail page.",
          "Card purchases are ordinary expenses, so they hit budgets and reports immediately.",
          "Paying the card bill is a transfer from a bank account into the card, not an expense, so it is never counted twice.",
          "Set the limit, statement day, due day, monthly interest, minimum payment, and late fee in the account form.",
          "Each statement period stores the statement balance, minimum, due date, interest, and late fee; payments allocate to the oldest statement first.",
          "Statement history on the card detail page shows the period, total due, paid, remaining, and paid/partial/open/overdue status.",
          "Use the Credit Card Minimum calculator in Utilities to see how long payoff takes when paying only the minimum.",
        ],
      },
      tagsAndBulk: {
        short: "Tags & Bulk",
        title: "Smart Tags, Analytics & Bulk Actions",
        subtitle:
          "Group across categories, automate tagging, and manage many transactions at once",
        content:
          "Pocketly's tag system groups transactions across categories, analyzes totals per tag, and speeds up large-scale data management:",
        steps: [
          "The Tags page has three tabs: Analytics (per-tag stats, category breakdown, monthly trend per currency, recent transactions), Auto Rules, and Manage Tags.",
          "Auto rules match description/store name, category, account, or transaction type; rules only add tags when a transaction is created and never override manual tags.",
          "Rules support priority, a match-count preview, and can be applied to old transactions.",
          "Manage Tags: search, rename, merge duplicates, or remove one tag from every transaction at once.",
          "The multi-tag filter on Transactions and Reports supports 'any of these tags' or 'all of these tags'.",
          "Bulk actions: select up to 200 transactions, then add/remove tags, change category, or delete; selected totals are shown per currency.",
          "Limits: tags are normalized (lowercase, no #), max 10 per transaction; analytics always stay per currency without conversion.",
        ],
      },
      ocrReceiptScanner: {
        short: "Receipt Scan",
        title: "Receipt Scanning",
        subtitle: "Turn a receipt photo into a full draft with items and discounts",
        content:
          "Receipt scan uses AI to read a receipt photo into a draft you review before saving:",
        steps: [
          "Open Log Transaction (+) and tap the camera icon, or scan from the transaction form (create or edit).",
          "Take a photo or pick one from your gallery; optionally crop the receipt with a draggable box before scanning.",
          "The scan fills store name, date, detected currency, total, line items (quantity, unit price, per-item discounts), and bill-level tax/service/discount charges.",
          "If the receipt currency differs from the selected account, Pocketly offers a matching account; when none exists, it warns you and does not switch automatically.",
          "In Split Bill, up to 3 receipt photos can be scanned and merged into one bill.",
          "Supported currencies: IDR, USD, SGD. Receipt images are sent to the AI service to be read, so an internet connection is required.",
          "Review the scan before saving.",
        ],
      },
      splitBill: {
        short: "Split Bill",
        title: "Split Bill & My Portion",
        subtitle: "Share a bill with friends, then record your own portion",
        content:
          "Split Bill helps you divide a receipt with friends and record your share into the ledger:",
        steps: [
          "Create a bill from receipt photos (scan, up to 3) or manually: add participants from contacts, then mark 'me' by long-pressing an avatar (or double-clicking).",
          "Add items with the quantity stepper, then assign them: quantity mode (amount per person) or 'Share this item' (total quantity split across selected participants).",
          "Per-item discounts can be a fixed amount or percent; bill-level tax, service, discount, and other charges can be fixed amount or percent too.",
          "Choose proportional or equal splitting, and set the bill currency (it can be detected from a scan).",
          "The summary shows each person's share; rounding remainders go to 'me' first, then participants in bill order.",
          "Tap 'Record my portion' to create a transaction from your share; it re-syncs whenever the bill changes.",
          "Drafts autosave with a minimum gap, so you can step away safely; bill history lives on a separate page.",
        ],
      },
      budgets: {
        short: "Budgets",
        title: "Monthly Budgets & Categories",
        subtitle: "Spending limits per category, per currency",
        content:
          "Track your spending budget separately for each currency with clean math:",
        steps: [
          "Set a budget limit per category for the current month; each category and currency has its own limit.",
          "Last month's limit automatically carries into the next month; the limit carries over, not the leftover money.",
          "The period summary is computed per currency, with status (safe, near limit, over), currency, and search filters.",
          "A limit suggestion from your 3-month median spending helps you pick a sensible number.",
          "The 6-month history per category compares limits against actuals month by month.",
          "Changing a budget's currency asks for confirmation and does not convert the amount.",
          "Categories are managed on the Categories page (expense/income); system categories are protected from deletion.",
          "50/30/20 buckets (Needs/Wants/Savings) are stored per category and analyzed in Utilities → Budget Ratio.",
        ],
      },
      recurring: {
        short: "Recurring",
        title: "Recurring Bills & Fixed Income",
        subtitle: "Automated schedules for subscriptions, bills, and salary",
        content:
          "Stay ahead of recurring obligations with automated tracking:",
        steps: [
          "Create a daily, weekly, monthly, or yearly schedule with account, category, start date, next due date, and an optional end date.",
          "Mark it as expense or income: WiFi, rent, utilities, subscriptions, salary, dividends, and more.",
          "Enable auto-process so it is booked automatically when due; you can also pay manually with Pay Now (with a confirmation).",
          "Pause or resume anytime; the list can be filtered by type and searched.",
          "The monthly commitment summary shows your recurring total per currency.",
          "The detail page shows the annual projection, payment history, and drift against the latest actual bill.",
          "Pocketly also suggests schedules based on your payment history (weekly/monthly, up to 3 suggestions).",
          "If the app was inactive, Pocketly catches up missed periods (max 36 per schedule each time) and never books the same period twice.",
        ],
      },
      dueCenter: {
        short: "Due Center",
        title: "Due Center",
        subtitle: "Bills, debt installments, and savings goals on one calendar",
        content:
          "The Due Center gathers every financial commitment in one place:",
        steps: [
          "One feed merges the next recurring occurrences, the next debt installment, and in-progress savings goals.",
          "Filter by source (all/recurring/debt/goal), urgency (overdue, today, next 7 days, later), or free-text search.",
          "Per-currency total chips show outgoing and incoming obligations without summing different currencies.",
          "The 30-day calendar scrolls month by month; overdue days are tinted.",
          "From the day panel you can pay a recurring bill (with early/overdue warnings), pay a debt installment, or deposit into a savings goal.",
          "A compact Dashboard banner flags urgent obligations.",
          "Optional push notifications: enable them in Settings to get the due digest on your device (on iPhone, Pocketly must be installed as a PWA).",
        ],
      },
      debts: {
        short: "Debts",
        title: "Debts & Receivables with Installment Schedules",
        subtitle:
          "Obligation contracts, interest, payment allocation, and payoff simulation",
        content:
          "Track what you owe and what you're owed as proper contracts, not just numbers:",
        steps: [
          "Record a Payable (you owe) or Receivable (someone owes you), with counterparty, currency, and principal amount.",
          "Installment schedules support reducing-balance interest, an upfront fee on the first row, and custom intervals (every N days/weeks/months).",
          "No-schedule debts are supported too: a single obligation without a due date that is never considered overdue.",
          "Each payment is allocated in order: interest → fee → principal, oldest installment first. The remaining amount counts principal only.",
          "Payments can be partial, edited, or deleted; the linked cash transaction is reversed too.",
          "Per-installment rescheduling, write-offs (settle with a discount), and a payoff simulator with an extra-payment slider are available on the detail page.",
          "Per-counterparty and per-month views show who still owes what; receivables are grouped by aging.",
          "Optional: link disbursement/payment transactions in the Loan & Debt category so cash and the debt book stay in sync.",
        ],
      },
      savingsGoals: {
        short: "Savings Goals",
        title: "Savings Goals & Dream Piggybanks",
        subtitle: "Plan emergency funds, vacations, and dreams with real progress",
        content:
          "Plan and reach savings targets with measurable math:",
        steps: [
          "Create a goal with a name, target amount, target date, currency, category, icon, and notes.",
          "Deposit or withdraw from the bottom sheet: Pocketly writes a ledger transaction (Savings category) and adjusts the chosen account balance.",
          "Deposits are capped at the remaining target, withdrawals at the saved balance, and paused goals reject deposits.",
          "Status is automatic: in progress, completed when the target is reached, or paused (resumable anytime).",
          "Pace calculators work out the monthly/weekly/daily savings needed, with an optional annual return (compound interest).",
          "Savings challenge mode: 52-week (climb/reverse), daily-365, fixed weekly, or custom linear; target and deadline are derived automatically, and missed deposits can be filled with the catch-up action.",
          "The account currency must match the goal currency; deleting a goal also deletes its linked transactions.",
        ],
      },
      investments: {
        short: "Investments",
        title: "Investment Portfolio: Stocks, Crypto & ETFs",
        subtitle: "Record trades and track realized profit/loss",
        content:
          "Pocketly records every supported investment instrument cleanly without polluting daily budgets:",
        steps: [
          "IDX stocks: buy/sell in lots (1 lot = 100 shares) from an investment account; Pocketly computes the average buy price and realized profit/loss per sale.",
          "A Rp 10,000 trading stamp fee is deducted automatically from the investment account (RDN) cash and logged as a trading fee once a day's trading value passes Rp 10 million.",
          "Crypto: nominal-based trades with a fee, auto-calculated quantity, and a percentage slider.",
          "ETF: unit/price trades with broker fees, proportional cost basis, and regular-buy accumulation.",
          "Market prices come from price providers (Yahoo for IDX/US tickers, CoinGecko for crypto, an FX service for rates), refreshed automatically every day or on demand.",
          "Portfolio, Activity, and Reporting tabs offer period filters, win rate, realized profit/loss, fee breakdown, stamp-fee audit, allocation charts, and cumulative profit/loss charts.",
          "Buys require sufficient balance and sells can't exceed what you own; when a quote is missing, valuation falls back to cost basis.",
        ],
      },
      netWorth: {
        short: "Net Worth",
        title: "Net Worth",
        subtitle: "Assets, liabilities, and wealth trend in one balance sheet",
        content:
          "The balance sheet computes your net wealth and its composition accurately:",
        steps: [
          "The balance sheet shows Assets − Liabilities in your display currency, with an IDR equivalent.",
          "The allocation donut splits assets by kind: cash/bank, stocks, crypto, ETF, savings goals, and receivables; click a slice for details.",
          "A trend chart from daily snapshots: 1M, 3M, 6M, 1Y, or ALL, with an assets/liabilities/net-worth tooltip.",
          "Each category expands into per-item details, including investment profit/loss percentages.",
          "The liabilities list links to the Debts page; 'market price as of' and 'FX as of' notes show how fresh the data is.",
          "When an FX rate or asset price is missing, that item is excluded from totals and flagged, never silently counted as zero.",
          "Daily snapshots are written automatically so the trend stays consistent; the core math is done in IDR and converted for display.",
        ],
      },
      cashflowAnalytics: {
        short: "Reports",
        title: "Reports & Cashflow Analytics",
        subtitle: "Savings rate, cash trends, spending heatmap, and PDF/AI export",
        content:
          "The Reports page turns your ledger into deep financial health metrics:",
        steps: [
          "Pick a period: this month, last month, this year, or a custom range.",
          "Headline KPIs versus the prior period: income, expenses, and savings rate (healthy/warning/deficit).",
          "Cashflow chart, daily spending heatmap, category donut, and automatic insights.",
          "Filter by tag and currency, and exclude specific categories or transactions to sharpen the analysis.",
          "Amounts are never summed across currencies; scalar comparisons are hidden when currencies differ.",
          "Export a real PDF, or use AI Export: markdown text or a zip bundle with presets, compact mode, optional CSVs, and a context file.",
          "Exports from Settings: CSV per section (plus splits CSV and a manifest) or a full JSON backup.",
        ],
      },
      utilities: {
        short: "Utilities",
        title: "Utilities: 36 Financial Tools",
        subtitle: "Analyses, calculators, planners, and data health",
        content:
          "The Utilities home is a static launcher; ledger data is fetched only when you press Analyze in a tool, always per currency:",
        steps: [
          "Ledger analyses (15): Need Analysis, Purchase Interval, Safe to Spend, Emergency Fund, Price Tracker, Micro Spending, Spending Patterns, Cashflow Forecast, Payday Pattern, Yearly Bills, Fixed-Cost Ratio, Age of Money, Budget Ratio, Spending-Cut Simulator, Roundup Savings.",
          "Quick calculators (9): Currency Converter, Discount Bill, Percentage, Unit Price Compare, Salary, Freelance Rate, UMKM Tax, Electricity Cost, HPP.",
          "Planners & simulators (9): Loan, Investment, Inflation, Credit Card Minimum, Rent vs Buy, Rental Compare, Vehicle Cost, Retirement, Wishlist.",
          "Data Health (3): Data Health, Tag Candidates, and Text Merge (unify text variants like 'deterjen' → 'detergen' across descriptions or item names).",
          "Analyses read your own transactions (max 5000 rows) grouped per currency; one currency is analyzed at a time with no implicit conversion.",
          "Date windows follow your timezone. Some preferences persist automatically (needs, dismissals, scenarios, electricity profile, wishlist); other calculators run purely in the browser.",
        ],
      },
      pockyAi: {
        short: "Pocky AI",
        title: "Ask Pocky: Chat With Your Data",
        subtitle:
          "Answers from your own ledger, action drafts that need confirmation",
        content:
          "Pocky, your finance companion in Pocketly, can now chat with you. Open it from the Pocky button on screen, then ask anything about your money:",
        steps: [
          "Ask about account balances, this month's spending, remaining budgets, bills due, savings goals, debts, investments, net worth, split bills, tags, reports, or how a feature works.",
          "Pocky reads your data only when you ask; every tool is read-only, scoped to your own account, and can never run free-form SQL.",
          "Common questions are answered straight from your ledger without calling the AI model (deterministic), so they're fast and quota-friendly; only free-form questions go to Gemini.",
          "Amounts are always shown per currency and never summed across currencies.",
          "Pocky can prepare drafts for a transaction, budget, or savings goal. Nothing is saved until you press Confirm, and you can edit or cancel a draft first.",
          "Chat runs on Google Gemini. On the free tier usage is rate-limited (a short cooldown between messages and a daily cap) and content sent may be used by Google to improve its products; read the /privacy page before you start.",
        ],
      },
      auditTrail: {
        short: "Activity History",
        title: "Activity History (Audit Trail)",
        subtitle: "Every data change is recorded, filterable and searchable",
        content: "All financial activity in your account is recorded transparently:",
        steps: [
          "The Activity History page logs actions across modules: transactions, transfers, stocks, savings goals, recurring bills, debts, accounts, categories, budgets, split bills, and more.",
          "Filter by module, action type (created/updated/deleted), date range, and text search.",
          "Each entry keeps the before and after values of the change.",
          "Split-payment transactions snapshot their account legs into the parent audit row; split-bill child tables aren't audited per row, but header totals are still captured.",
          "Per-transaction history is also available on the transaction detail page.",
          "History is kept for 12 months and cleaned up automatically.",
          "Privacy mode masks amounts on the history page while the eye icon is active.",
        ],
      },
      search: {
        short: "Search",
        title: "Global Search (Ctrl + K / Cmd + K)",
        subtitle: "Jump to a page, transaction, account, tag, or debt",
        content: "Press Ctrl+K (Windows) or Cmd+K (Mac) from any screen:",
        steps: [
          "Find transactions by clean description, category, or tag.",
          "Find accounts, tags, and debts by name or counterparty.",
          "Results also include menu routes, so you can move around without a mouse.",
          "Search runs instantly on the data already loaded in the app.",
        ],
      },
      backup: {
        short: "Security & Backup",
        title: "Security, Privacy & Backup",
        subtitle: "App lock, theme, language, and data backups",
        content:
          "Manage device security, display preferences, and data backups in Settings:",
        steps: [
          "App Lock: protect Pocketly with Face ID, fingerprint, or your device screen lock; it applies per device and relocks 5 minutes after unlocking.",
          "Privacy Mode: the eye icon masks every amount while you're in public.",
          "Theme: Light, Dark, or System. Language: English or Indonesian, switchable anytime.",
          "Timezone: follow the device automatically, or set it manually so dates and reports stay consistent.",
          "Rates: sync and view all exchange rates from Settings.",
          "JSON backup: download everything (14 sections, including budgets, goals, recurring, split bills, utilities, wishlist) or per-section CSVs with a date range.",
          "JSON backups can be restored through Import into an empty account; CSV exports are great for reports and analysis.",
          "PWA: install Pocketly on your phone from the browser menu ('Add to Home Screen').",
        ],
      },
    },
  },
};
