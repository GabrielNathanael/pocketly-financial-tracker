/**
 * Bilingual copy shared by the Pocky server actions and the undo core.
 *
 * Plain module (no "use server"): both sides import the same strings, so the
 * Undo button and the chat undo can never drift apart.
 */

import type { PockyLanguage } from "@/lib/pocky/ai/deterministic";

export const COPY = {
  unauthorized: {
    id: "Sesi kamu habis. Login dulu ya.",
    en: "Your session expired. Please sign in again.",
  },
  empty: {
    id: "Pesannya kosong. Tulis sesuatu dulu ya.",
    en: "The message is empty. Write something first.",
  },
  storage: {
    id: "Chat-nya belum bisa gue simpan sekarang. Coba lagi sebentar lagi.",
    en: "I can't save this chat right now. Try again in a moment.",
  },
  rateCooldown: {
    id: "Pelan-pelan ya - tunggu beberapa detik sebelum kirim pesan lagi.",
    en: "Easy there - wait a few seconds before sending another message.",
  },
  rateDaily: {
    id: "Kuota chat hari ini sudah habis. Coba lagi besok ya.",
    en: "Today's chat quota is used up. Try again tomorrow.",
  },
  invalidPayload: {
    id: "Datanya tidak valid. Coba ulangi dari chat ya.",
    en: "That data isn't valid. Try again from the chat.",
  },
  unsupportedKind: {
    id: "Jenis aksi ini belum didukung.",
    en: "This action type isn't supported yet.",
  },
  alreadyExecuted: {
    id: "Aksi ini sudah diproses sebelumnya, jadi tidak dijalankan dua kali.",
    en: "This action was already processed, so it wasn't run twice.",
  },
  transactionMissing: {
    id: "Transaksinya sudah tidak ada. Mungkin sudah dihapus sebelumnya.",
    en: "That transaction no longer exists. It may have been deleted already.",
  },
  splitAmountUpdate: {
    id: "Transaksi ini dibayar dari beberapa akun. Ubah nominalnya lewat halaman transaksi ya.",
    en: "This transaction is paid from several accounts. Change the amount from the transaction page.",
  },
  noChanges: {
    id: "Tidak ada perubahan yang perlu disimpan.",
    en: "Nothing changed, so there was nothing to save.",
  },
  systemCategoryRename: {
    id: "Nama kategori sistem tidak bisa diubah. Kamu masih bisa mengganti ikonnya.",
    en: "A system category's name can't be changed. You can still change its icon.",
  },
  goalUpdatePaused: {
    id: "Goal ini sedang dijeda. Lanjutkan dulu goal-nya sebelum mengubah target atau tanggalnya.",
    en: "This goal is paused. Resume it before changing its target or deadline.",
  },
  goalUpdateChallenge: {
    id: "Goal tantangan menabung mengatur target dan tanggalnya sendiri. Ubah lewat halaman goal ya.",
    en: "A savings challenge derives its target and deadline. Change it from the goal page.",
  },
  goalDeleteRestricted: {
    id: "Goal tantangan atau yang dijeda belum bisa dihapus lewat Pocky karena Undo belum bisa memulihkannya persis.",
    en: "Challenge or paused goals can't be deleted through Pocky yet because Undo can't restore them exactly.",
  },
  goalDepositDeleteRestricted: {
    id: "Goal yang dijeda belum bisa dihapus setorannya lewat Pocky karena Undo belum bisa memulihkannya persis.",
    en: "Deposits of a paused goal can't be deleted through Pocky yet because Undo can't restore them exactly.",
  },
  goalRestoreChanged: {
    id: "Goal hasil Undo sudah berubah, jadi pemulihan tidak dilanjutkan. Hapus goal itu dulu kalau ingin memulihkan ulang.",
    en: "The restored goal changed since Undo started, so the restore stopped. Delete that goal first to restore it again.",
  },
  goalRestoreIncomplete: {
    id: "Undo belum selesai: {reason} Coba lagi.",
    en: "Undo didn't finish: {reason} Try again.",
  },
  goalDepositRestorePaused: {
    id: "Goal-nya sedang dijeda. Aktifkan kembali dulu sebelum Undo.",
    en: "The goal is paused. Resume it before undoing.",
  },
  receiptMissing: {
    id: "Catatan aksi ini tidak ditemukan.",
    en: "That action record wasn't found.",
  },
  alreadyUndone: {
    id: "Aksi ini sudah dibatalkan sebelumnya.",
    en: "This action was already undone.",
  },
  undoBusy: {
    id: "Aksi ini sudah dibatalkan atau Undo-nya sedang berjalan.",
    en: "This action was already undone or its Undo is still running.",
  },
  notUndoable: {
    id: "Aksi ini tidak bisa dibatalkan.",
    en: "This action can't be undone.",
  },
  entityMissing: {
    id: "Datanya sudah tidak ada. Mungkin sudah dihapus sebelumnya.",
    en: "That record no longer exists. It may have been deleted already.",
  },
  tagRuleSlotTaken: {
    id: "Rule tag dengan kriteria yang sama sudah ada. Hapus atau ubah rule itu dulu sebelum Undo.",
    en: "A tag rule with the same criteria already exists. Remove or change it before undoing.",
  },
  budgetSlotTaken: {
    id: "Budget untuk kategori, periode, dan mata uang ini sudah ada. Hapus dulu sebelum Undo.",
    en: "A budget for this category, period and currency already exists. Remove it before undoing.",
  },
  undoNoLongerPossible: {
    id: "Kondisi datanya berubah, jadi aksi ini tidak lagi bisa di-undo. Buat draft ulang ya.",
    en: "The data changed, so this action can no longer be undone. Please create the draft again.",
  },
  restoreChanged: {
    id: "Data hasil Undo sudah berubah, jadi pemulihan tidak dilanjutkan. Hapus data itu dulu kalau ingin memulihkan ulang.",
    en: "The restored data changed since Undo started, so the restore stopped. Delete it first to restore it again.",
  },
  restoreIncomplete: {
    id: "Undo belum selesai: {reason} Coba lagi.",
    en: "Undo didn't finish: {reason} Try again.",
  },
  restoreRetry: {
    id: "Undo belum selesai. Coba lagi ya.",
    en: "Undo didn't finish. Please try again.",
  },
  forexRefreshFailed: {
    id: "Gagal memperbarui kurs. Coba lagi sebentar lagi.",
    en: "Couldn't refresh exchange rates. Try again in a moment.",
  },
  actionNotRecorded: {
    id: "Aksi ini tidak tercatat di chat, jadi tidak dijalankan. Buat draft ulang ya.",
    en: "This action isn't recorded in the chat, so it wasn't run. Please create the draft again.",
  },
  cardChanged: {
    id: "Kartu ini sudah berubah di tempat lain. Muat ulang chat lalu coba lagi.",
    en: "This card changed elsewhere. Reload the chat and try again.",
  },
  cardLocked: {
    id: "Kartu ini sudah diproses, jadi tidak bisa diubah lagi.",
    en: "This card was already processed, so it can't be edited anymore.",
  },
  actionUncertain: {
    id: "Aksi ini mungkin sudah berjalan sebagian. Cek datanya dulu sebelum mencoba lagi.",
    en: "This action may have partially run. Check your data before trying again.",
  },
  receiptNotStored: {
    id: "Aksi berhasil, tapi catatan Undo-nya gagal disimpan. Aksi ini tidak bisa dibatalkan lewat chat.",
    en: "The action succeeded, but its Undo record couldn't be saved. It can't be undone from the chat.",
  },
  undoUnavailable: {
    id: "Aksi berhasil, tapi Undo tidak tersedia karena datanya tidak bisa ditemukan kembali dengan pasti.",
    en: "The action succeeded, but Undo isn't available because its data couldn't be found again exactly.",
  },
  undoStateChanged: {
    id: "Status Undo berubah di tengah jalan. Muat ulang chat-nya ya.",
    en: "The Undo state changed midway. Reload the chat.",
  },
  releaseFailed: {
    id: "Aksi gagal, tapi status kartunya gagal dikembalikan. Muat ulang chat sebelum mencoba lagi.",
    en: "The action failed, but its card status couldn't be released. Reload the chat before retrying.",
  },
} as const;

export function copy(entry: { id: string; en: string }, language: PockyLanguage): string {
  return language === "en" ? entry.en : entry.id;
}
