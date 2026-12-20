// Bilingual content for the public legal pages (/privacy and /terms).
// These pages are server-rendered and read the `pocketly_lang` cookie
// directly, so the whole document (sections and UI labels) is available in
// both languages here instead of going through the client LanguageProvider.

export type PolicyLanguage = "id" | "en";

export type PolicyBlock =
  | { kind: "p"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "note"; text: string };

export type PolicySection = { title: string; blocks: PolicyBlock[] };

export type PolicyDocument = {
  badge: string;
  title: string;
  subtitle: string;
  lastUpdatedLabel: string;
  summaryLabel: string;
  summary: string;
  sections: PolicySection[];
  alsoReadLabel: string;
  relatedLabel: string;
  relatedHref: "/privacy" | "/terms";
  backLabel: string;
  navPrivacyLabel: string;
  navTermsLabel: string;
  languageName: string;
  languageHintTitle: string;
};

// Static by design: the pages show one date shared by both languages.
export const POLICY_LAST_UPDATED = "18 December 2026";

// 'id' only when the cookie is exactly 'id'; anything else (missing,
// invalid, 'en') resolves to English.
export function resolvePolicyLanguage(
  cookieValue: string | undefined,
): PolicyLanguage {
  return cookieValue === "id" ? "id" : "en";
}

const PRIVACY_ID: PolicyDocument = {
  badge: "Privasi",
  title: "Kebijakan Privasi",
  subtitle: "Bagaimana Pocketly menangani data keuanganmu.",
  lastUpdatedLabel: "Terakhir diperbarui:",
  summaryLabel: "Ringkasan:",
  summary:
    "Pocketly menyimpan data keuanganmu di Supabase dan hanya kamu yang dapat mengaksesnya (row-level security). Fitur AI memproses konten yang kamu kirim dengan Google Gemini; pada free tier, konten tersebut dapat digunakan Google untuk meningkatkan produknya. Kami tidak menjual datamu, dan kamu bisa mengekspor (JSON/CSV) atau menghapus datamu.",
  sections: [
    {
      title: "1. Cakupan",
      blocks: [
        {
          kind: "p",
          text: "Pocketly adalah aplikasi keuangan pribadi multi-mata uang. Kebijakan ini menjelaskan data apa yang disimpan aplikasi, siapa yang memprosesnya, dan pilihan yang kamu miliki. Kebijakan ini berlaku untuk situs web ini, aplikasi web Pocketly, dan fitur AI di dalamnya.",
        },
      ],
    },
    {
      title: "2. Data yang kami simpan",
      blocks: [
        {
          kind: "p",
          text: "Saat kamu membuat akun dan menggunakan Pocketly, data berikut disimpan:",
        },
        {
          kind: "list",
          items: [
            "Data akun dan autentikasi yang dikelola Supabase Auth: alamat emailmu dan sesi yang diperlukan agar kamu tetap masuk.",
            "Catatan keuangan yang kamu masukkan: akun, transaksi, transfer, kategori, anggaran, tujuan, utang dan cicilan, entri berulang, investasi, tagihan patungan, tag, pengaturan, dan preferensi yang tersimpan.",
            "Jika kamu menggunakan asisten AI Pocky: riwayat obrolanmu, balasan AI, dan memori AI apa pun yang kamu pilih untuk disimpan.",
            "Data langganan notifikasi push, hanya jika kamu mengaktifkan notifikasi.",
            "Data teknis yang diperlukan untuk menjalankan layanan, seperti log server dan analitik penggunaan agregat.",
          ],
        },
        {
          kind: "p",
          text: "Pocketly tidak meminta atau menyimpan kredensial login bankmu. Setiap catatan terikat pada ID penggunamu, dan kebijakan Supabase Row Level Security (RLS) membatasi setiap pengguna hanya pada barisnya sendiri.",
        },
      ],
    },
    {
      title: "3. Di mana data diproses",
      blocks: [
        {
          kind: "list",
          items: [
            "Supabase: database Postgres, autentikasi, dan penyimpanan datamu.",
            "Vercel: hosting serverless dan penyajian aplikasi web.",
            "Google (Gemini API): memproses konten hanya saat kamu menggunakan fitur AI.",
            "Browsermu: menyimpan preferensi lokal seperti tema, bahasa, zona waktu, dan petunjuk kunci aplikasi.",
          ],
        },
        {
          kind: "p",
          text: "Penyedia ini bertindak sebagai pemroses data atas nama Pocketly dan dapat memproses data di wilayah di luar negaramu, dengan mengandalkan perlindungan yang mereka sediakan untuk transfer internasional.",
        },
      ],
    },
    {
      title: "4. Fitur AI dan Google Gemini",
      blocks: [
        {
          kind: "p",
          text: "Pemindaian struk, penguraian teks menjadi transaksi, dan asisten obrolan Pocky mengirim konten ke Google Gemini. Hanya yang dibutuhkan fitur tersebut yang dikirim: foto atau kalimat yang kamu berikan, atau pesan obrolanmu beserta konteks akun minimal yang diperlukan untuk menjawab (misalnya saldo atau ringkasan transaksi saat kamu menanyakannya). Pocketly tidak pernah mengirim kredensial login, kunci API, token sesi, atau detail rekening bank ke model AI.",
        },
        {
          kind: "note",
          text: "Pengungkapan free tier: Pocketly saat ini menggunakan Gemini API pada free tier. Pada tier tersebut, konten yang dikirim ke Gemini dapat digunakan Google untuk meningkatkan produk dan layanannya. Hindari memindai atau mengirim dokumen yang tidak nyaman kamu bagikan dengan Google. Ketentuan dan kebijakan privasi Gemini API Google juga berlaku untuk pemrosesan tersebut.",
        },
        {
          kind: "p",
          text: "Hasil AI bisa salah. Hasil pindai dan uraian muncul sebagai draf yang dapat diedit, dan kamu sebaiknya memeriksanya sebelum menyimpan. Jawaban obrolan bersifat informatif, bukan nasihat profesional.",
        },
      ],
    },
    {
      title: "5. Notifikasi push",
      blocks: [
        {
          kind: "p",
          text: "Jika kamu mengaktifkan notifikasi push, browsermu membuat langganan (endpoint dan kunci) yang disimpan di database kami dan digunakan untuk mengirim pengingat. Kamu dapat menonaktifkan notifikasi di Pengaturan atau di browsermu kapan saja, dan langganan yang tersimpan dapat dihapus saat kamu melakukannya.",
        },
      ],
    },
    {
      title: "6. Cookie dan penyimpanan lokal",
      blocks: [
        {
          kind: "p",
          text: "Pocketly menggunakan cookie dan penyimpanan lokal hanya untuk fungsi penting: sesi login, tema, bahasa, zona waktu, petunjuk kunci aplikasi, dan draf yang belum kamu simpan. Kami tidak menggunakan cookie iklan. Situs ini menggunakan Vercel Analytics untuk statistik lalu lintas agregat.",
        },
      ],
    },
    {
      title: "7. Berbagi dan penjualan",
      blocks: [
        {
          kind: "p",
          text: "Kami tidak menjual, menyewakan, atau memperdagangkan data pribadi. Data hanya dibagikan kepada penyedia layanan yang tercantum di atas yang menghosting atau memprosesnya untuk kami, atau jika diwajibkan hukum. Penyedia AI menerima konten hanya saat kamu menggunakan fitur AI.",
        },
      ],
    },
    {
      title: "8. Penyimpanan data dan pilihanmu",
      blocks: [
        {
          kind: "list",
          items: [
            "Ekspor: kamu dapat mengunduh data keuanganmu sebagai JSON atau CSV dari Pengaturan kapan saja.",
            "Hapus: kamu dapat menghapus catatan individual, riwayat obrolan, dan memori AI di aplikasi.",
            "Penghapusan akun penuh: hubungi pemilik akun Pocketly; akun dan datanya yang tersimpan akan dihapus dari Supabase saat akun dihapus.",
            "Menonaktifkan notifikasi menghentikan penggunaan aktif langganan push yang tersimpan.",
          ],
        },
        {
          kind: "p",
          text: "Data yang dihapus dapat tetap berada di cadangan penyedia untuk periode terbatas hingga cadangan tersebut berganti.",
        },
      ],
    },
    {
      title: "9. Keamanan",
      blocks: [
        {
          kind: "p",
          text: "Data dikirim melalui HTTPS dan dibatasi per pengguna dengan Row Level Security. Akses backend terbatas pada server aplikasi. Tidak ada sistem yang sepenuhnya aman, jadi gunakan kata sandi unik dan jaga kerahasiaan kredensialmu.",
        },
      ],
    },
    {
      title: "10. Anak-anak",
      blocks: [
        {
          kind: "p",
          text: "Pocketly adalah alat keuangan pribadi untuk orang dewasa dan tidak ditujukan untuk anak di bawah 13 tahun.",
        },
      ],
    },
    {
      title: "11. Perubahan kebijakan ini",
      blocks: [
        {
          kind: "p",
          text: "Kebijakan ini dapat diperbarui seiring perkembangan aplikasi. Tanggal di bagian atas selalu menunjukkan versi terbaru, dan perubahan penting akan terlihat di sini atau di aplikasi.",
        },
      ],
    },
    {
      title: "12. Kontak",
      blocks: [
        {
          kind: "p",
          text: "Untuk pertanyaan privasi atau permintaan penghapusan data, hubungi pemilik akun Pocketly melalui saluran dukungan tempat kamu mendapatkan akses ke aplikasi.",
        },
      ],
    },
  ],
  alsoReadLabel: "Baca juga:",
  relatedLabel: "Ketentuan Layanan",
  relatedHref: "/terms",
  backLabel: "Kembali",
  navPrivacyLabel: "Privasi",
  navTermsLabel: "Ketentuan",
  languageName: "Bahasa Indonesia",
  languageHintTitle:
    "Bahasa mengikuti pengaturan aplikasi Pocketly. Buka halaman ini lagi setelah mengubahnya.",
};

const PRIVACY_EN: PolicyDocument = {
  badge: "Privacy",
  title: "Privacy Policy",
  subtitle: "How Pocketly handles your financial data.",
  lastUpdatedLabel: "Last updated:",
  summaryLabel: "Summary:",
  summary:
    "Pocketly stores your financial data in Supabase and only you can access it (row-level security). AI features process the content you send with Google Gemini; on the free tier, that content may be used by Google to improve its products. We do not sell your data, and you can export (JSON/CSV) or delete it.",
  sections: [
    {
      title: "1. Scope",
      blocks: [
        {
          kind: "p",
          text: "Pocketly is a multi-currency personal finance app. This policy explains what data the app stores, who processes it, and the choices you have. It applies to this website, the Pocketly web app and the AI features inside it.",
        },
      ],
    },
    {
      title: "2. Data we store",
      blocks: [
        {
          kind: "p",
          text: "When you create an account and use Pocketly, the following is stored:",
        },
        {
          kind: "list",
          items: [
            "Account and authentication data handled by Supabase Auth: your email address and the session needed to keep you signed in.",
            "The financial records you enter: accounts, transactions, transfers, categories, budgets, goals, debts and installments, recurring entries, investments, split bills, tags, settings and saved preferences.",
            "If you use the Pocky AI assistant: your chat history, the AI replies and any AI memory you choose to keep.",
            "Push notification subscription data, only if you enable notifications.",
            "Technical data needed to run the service, such as server logs and aggregate usage analytics.",
          ],
        },
        {
          kind: "p",
          text: "Pocketly does not ask for or store your bank login credentials. Every record is tied to your user ID, and Supabase Row Level Security (RLS) policies restrict each user to their own rows.",
        },
      ],
    },
    {
      title: "3. Where data is processed",
      blocks: [
        {
          kind: "list",
          items: [
            "Supabase: Postgres database, authentication and storage for your data.",
            "Vercel: serverless hosting and delivery of the web app.",
            "Google (Gemini API): processes content only when you use an AI feature.",
            "Your browser: keeps local preferences such as theme, language, timezone and the app-lock hint.",
          ],
        },
        {
          kind: "p",
          text: "These providers act as data processors on behalf of Pocketly and may process data in regions outside your country, relying on the safeguards they offer for international transfers.",
        },
      ],
    },
    {
      title: "4. AI features and Google Gemini",
      blocks: [
        {
          kind: "p",
          text: "Receipt scanning, text-to-transaction parsing and the Pocky chat assistant send content to Google Gemini. Only what the feature needs is sent: the photo or sentence you provide, or your chat message together with the minimal account context needed to answer (for example balances or transaction summaries when you ask about them). Pocketly never sends login credentials, API keys, session tokens or bank account details to the AI model.",
        },
        {
          kind: "note",
          text: "Free-tier disclosure: Pocketly currently uses the Gemini API on a free tier. On that tier, content sent to Gemini may be used by Google to improve its products and services. Avoid scanning or sending documents you are not comfortable sharing with Google. Google's Gemini API terms and privacy policy also apply to that processing.",
        },
        {
          kind: "p",
          text: "AI output can be wrong. Scanned and parsed results appear as editable drafts, and you should check them before saving. Chat answers are informational, not professional advice.",
        },
      ],
    },
    {
      title: "5. Push notifications",
      blocks: [
        {
          kind: "p",
          text: "If you enable push notifications, your browser creates a subscription (an endpoint and keys) that is stored in our database and used to deliver reminders. You can disable notifications in Settings or in your browser at any time, and the stored subscription can be removed when you do.",
        },
      ],
    },
    {
      title: "6. Cookies and local storage",
      blocks: [
        {
          kind: "p",
          text: "Pocketly uses cookies and local storage only for essential functions: your login session, theme, language, timezone, app-lock hint and drafts you have not saved yet. We do not use advertising cookies. The site uses Vercel Analytics for aggregate traffic statistics.",
        },
      ],
    },
    {
      title: "7. Sharing and selling",
      blocks: [
        {
          kind: "p",
          text: "We do not sell, rent or trade personal data. Data is shared only with the service providers listed above that host or process it for us, or when required by law. AI providers receive content only when you use an AI feature.",
        },
      ],
    },
    {
      title: "8. Retention and your choices",
      blocks: [
        {
          kind: "list",
          items: [
            "Export: you can download your financial data as JSON or CSV from Settings at any time.",
            "Delete: you can delete individual records, chat history and AI memory in the app.",
            "Full account deletion: contact the Pocketly account owner; the account and its stored data are removed from Supabase when it is deleted.",
            "Disabling notifications removes the stored push subscription from active use.",
          ],
        },
        {
          kind: "p",
          text: "Deleted data may remain in provider backups for a limited period until those backups rotate.",
        },
      ],
    },
    {
      title: "9. Security",
      blocks: [
        {
          kind: "p",
          text: "Data is transmitted over HTTPS and scoped per user with Row Level Security. Backend access is limited to the app's server. No system is perfectly secure, so use a unique password and keep your credentials private.",
        },
      ],
    },
    {
      title: "10. Children",
      blocks: [
        {
          kind: "p",
          text: "Pocketly is a personal finance tool for adults and is not directed at children under 13.",
        },
      ],
    },
    {
      title: "11. Changes to this policy",
      blocks: [
        {
          kind: "p",
          text: "This policy may be updated as the app evolves. The date at the top always shows the latest version, and material changes will be visible here or in the app.",
        },
      ],
    },
    {
      title: "12. Contact",
      blocks: [
        {
          kind: "p",
          text: "For privacy questions or data deletion requests, contact the Pocketly account owner through the support channel where you received access to the app.",
        },
      ],
    },
  ],
  alsoReadLabel: "Also read:",
  relatedLabel: "Terms of Service",
  relatedHref: "/terms",
  backLabel: "Back",
  navPrivacyLabel: "Privacy",
  navTermsLabel: "Terms",
  languageName: "English",
  languageHintTitle:
    "Language follows your Pocketly app setting. Reload this page after changing it.",
};

const TERMS_ID: PolicyDocument = {
  badge: "Ketentuan",
  title: "Ketentuan Layanan",
  subtitle: "Aturan dasar penggunaan Pocketly.",
  lastUpdatedLabel: "Terakhir diperbarui:",
  summaryLabel: "Ringkasan:",
  summary:
    "Pocketly adalah alat pencatatan keuangan pribadi, bukan penasihat keuangan atau investasi. Gunakan dengan risiko sendiri; hasil scan dan jawaban AI bisa salah, jadi periksa sebelum menyimpan. Datamu milikmu dan kamu bertanggung jawab menjaga keamanan akunmu.",
  sections: [
    {
      title: "1. Penerimaan",
      blocks: [
        {
          kind: "p",
          text: "Dengan menggunakan Pocketly, kamu menyetujui ketentuan ini. Jika kamu tidak setuju, jangan gunakan aplikasi ini.",
        },
      ],
    },
    {
      title: "2. Apa itu Pocketly",
      blocks: [
        {
          kind: "p",
          text: "Pocketly adalah alat pencatatan keuangan pribadi untuk melacak akun, transaksi, anggaran, tujuan, utang, dan investasi lintas mata uang. Aplikasi ini mencatat dan menghitung apa yang kamu masukkan; aplikasi ini tidak terhubung ke bankmu dan tidak pernah memindahkan uang.",
        },
      ],
    },
    {
      title: "3. Bukan nasihat keuangan, investasi, atau pajak",
      blocks: [
        {
          kind: "p",
          text: "Laporan, proyeksi, kalkulator, kurs, dan jawaban AI hanya bersifat informatif dan mungkin tidak lengkap atau sudah usang. Semua itu bukan nasihat profesional keuangan, investasi, hukum, atau pajak. Keputusan yang kamu ambil dengan bantuan Pocketly adalah tanggung jawabmu sendiri.",
        },
      ],
    },
    {
      title: "4. Fitur AI bisa salah",
      blocks: [
        {
          kind: "p",
          text: "Hasil pindai struk, penguraian kalimat, dan jawaban obrolan Pocky dihasilkan secara otomatis dan bisa mengandung kesalahan. Selalu periksa draf sebelum menyimpannya dan verifikasi sendiri angka-angka penting.",
        },
      ],
    },
    {
      title: "5. Datamu",
      blocks: [
        {
          kind: "list",
          items: [
            "Kamu memiliki data yang kamu masukkan. Kamu memberi Pocketly izin terbatas yang diperlukan untuk menyimpan, memproses, dan menampilkannya agar aplikasi dapat berfungsi.",
            "Kamu dapat mengekspor data keuanganmu sebagai JSON atau CSV dan menghapusnya di aplikasi; lihat Kebijakan Privasi untuk detailnya.",
            "Jaga keamanan kredensial akunmu. Kamu bertanggung jawab atas aktivitas di akunmu dan atas akurasi data yang kamu masukkan.",
          ],
        },
      ],
    },
    {
      title: "6. Penggunaan yang dapat diterima",
      blocks: [
        {
          kind: "p",
          text: "Jangan gunakan Pocketly untuk melanggar hukum, menyerang atau membebani layanan, mencoba mengakses data pengguna lain, atau mengunggah konten yang tidak berhak kamu bagikan.",
        },
      ],
    },
    {
      title: "7. Ketersediaan dan perubahan",
      blocks: [
        {
          kind: "p",
          text: "Pocketly disediakan apa adanya dan sesuai ketersediaan. Fitur dapat berubah, rusak, atau dihapus, dan layanan mungkin tidak tersedia selama pemeliharaan. Kami tidak menjamin setiap perhitungan, harga, atau kurs akurat atau bahwa data tidak akan pernah hilang; simpan ekspor untuk hal-hal yang penting bagimu.",
        },
      ],
    },
    {
      title: "8. Batasan tanggung jawab",
      blocks: [
        {
          kind: "p",
          text: "Sejauh diizinkan hukum, Pocketly dan pemiliknya tidak bertanggung jawab atas kerugian tidak langsung atau konsekuensial, kehilangan keuntungan, atau keputusan yang dibuat berdasarkan hasil aplikasi. Tidak ada yang dalam ketentuan ini membatasi hak yang menurut hukum tidak dapat dibatasi.",
        },
      ],
    },
    {
      title: "9. Hukum yang berlaku",
      blocks: [
        {
          kind: "p",
          text: "Ketentuan ini tidak mengesampingkan perlindungan konsumen wajib yang berlaku bagimu. Tidak ada yurisdiksi tertentu yang diklaim selain itu.",
        },
      ],
    },
    {
      title: "10. Perubahan dan kontak",
      blocks: [
        {
          kind: "p",
          text: "Ketentuan ini dapat berubah seiring aplikasi; tanggal di bagian atas menunjukkan versi terbaru, dan terus menggunakan Pocketly setelah perubahan berarti kamu menerima ketentuan yang diperbarui. Ada pertanyaan? Hubungi pemilik akun Pocketly melalui saluran dukungan tempat kamu mendapatkan akses ke aplikasi.",
        },
      ],
    },
  ],
  alsoReadLabel: "Baca juga:",
  relatedLabel: "Kebijakan Privasi",
  relatedHref: "/privacy",
  backLabel: "Kembali",
  navPrivacyLabel: "Privasi",
  navTermsLabel: "Ketentuan",
  languageName: "Bahasa Indonesia",
  languageHintTitle:
    "Bahasa mengikuti pengaturan aplikasi Pocketly. Buka halaman ini lagi setelah mengubahnya.",
};

const TERMS_EN: PolicyDocument = {
  badge: "Terms",
  title: "Terms of Service",
  subtitle: "The ground rules for using Pocketly.",
  lastUpdatedLabel: "Last updated:",
  summaryLabel: "Summary:",
  summary:
    "Pocketly is a personal finance record-keeping tool, not a financial or investment advisor. Use it at your own risk; AI scans and answers can be wrong, so review them before saving. Your data is yours and you are responsible for keeping your account secure.",
  sections: [
    {
      title: "1. Acceptance",
      blocks: [
        {
          kind: "p",
          text: "By using Pocketly you agree to these terms. If you do not agree, do not use the app.",
        },
      ],
    },
    {
      title: "2. What Pocketly is",
      blocks: [
        {
          kind: "p",
          text: "Pocketly is a personal finance record-keeping tool for tracking accounts, transactions, budgets, goals, debts and investments across currencies. It records and calculates what you enter; it does not connect to your bank and it never moves money.",
        },
      ],
    },
    {
      title: "3. Not financial, investment or tax advice",
      blocks: [
        {
          kind: "p",
          text: "Reports, projections, calculators, exchange rates and AI answers are informational only and may be incomplete or out of date. They are not professional financial, investment, legal or tax advice. Decisions you make with the help of Pocketly are your own responsibility.",
        },
      ],
    },
    {
      title: "4. AI features can be wrong",
      blocks: [
        {
          kind: "p",
          text: "Receipt scans, sentence parsing and Pocky chat answers are generated automatically and can contain mistakes. Always review a draft before saving it and verify important numbers yourself.",
        },
      ],
    },
    {
      title: "5. Your data",
      blocks: [
        {
          kind: "list",
          items: [
            "You own the data you enter. You give Pocketly the limited permission needed to store, process and display it so the app can work.",
            "You can export your financial data as JSON or CSV and delete it in the app; see the Privacy Policy for details.",
            "Keep your account credentials safe. You are responsible for activity under your account and for the accuracy of what you enter.",
          ],
        },
      ],
    },
    {
      title: "6. Acceptable use",
      blocks: [
        {
          kind: "p",
          text: "Do not use Pocketly to break the law, to attack or overload the service, to try to access other users' data, or to upload content you have no right to share.",
        },
      ],
    },
    {
      title: "7. Availability and changes",
      blocks: [
        {
          kind: "p",
          text: "Pocketly is provided as is and as available. Features may change, break or be removed, and the service may be unavailable during maintenance. We do not guarantee that every calculation, price or exchange rate is accurate or that data will never be lost; keep exports of anything that matters to you.",
        },
      ],
    },
    {
      title: "8. Limitation of liability",
      blocks: [
        {
          kind: "p",
          text: "To the extent permitted by law, Pocketly and its owner are not liable for indirect or consequential losses, lost profits, or decisions made based on the app's output. Nothing in these terms limits rights that the law says cannot be limited.",
        },
      ],
    },
    {
      title: "9. Applicable law",
      blocks: [
        {
          kind: "p",
          text: "These terms do not override any mandatory consumer protection that applies to you. No specific jurisdiction is claimed beyond that.",
        },
      ],
    },
    {
      title: "10. Changes and contact",
      blocks: [
        {
          kind: "p",
          text: "These terms may change together with the app; the date at the top shows the latest version, and continuing to use Pocketly after a change means you accept the updated terms. Questions? Contact the Pocketly account owner through the support channel where you received access to the app.",
        },
      ],
    },
  ],
  alsoReadLabel: "Also read:",
  relatedLabel: "Privacy Policy",
  relatedHref: "/privacy",
  backLabel: "Back",
  navPrivacyLabel: "Privacy",
  navTermsLabel: "Terms",
  languageName: "English",
  languageHintTitle:
    "Language follows your Pocketly app setting. Reload this page after changing it.",
};

export const privacyPolicy: Record<PolicyLanguage, PolicyDocument> = {
  id: PRIVACY_ID,
  en: PRIVACY_EN,
};

export const termsOfService: Record<PolicyLanguage, PolicyDocument> = {
  id: TERMS_ID,
  en: TERMS_EN,
};
