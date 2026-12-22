import test from "node:test";
import assert from "node:assert/strict";
import { unbackedActionClaim } from "../src/lib/pocky/ai/agent-loop.ts";
import { pocky } from "../src/lib/i18n/modules/pocky.ts";

/** No card and no confirmed action: every claim is unbacked. */
const NOTHING_BACKS_IT = { hasCard: false, actionConfirmed: false };

test("action claims are detected when nothing backs them", () => {
  const replies = [
    // Indonesian: marker + write verb, active or passive.
    "Sudah aku catat ya, 18rb bakso.",
    "Sudah dijalankan.",
    "Transaksi berhasil dihapus.",
    "Sudah kusimpan ke akun BCA.",
    "Aku sudah mencatat pengeluarannya.",
    "Budget sudah diperbarui.",
    // English: the same rule.
    "Done, I recorded your expense.",
    "Already saved!",
    "I've updated the budget.",
    "The transaction was deleted.",
    "Successfully transferred to Mandiri.",
  ];
  for (const reply of replies) {
    assert.equal(unbackedActionClaim(reply, NOTHING_BACKS_IT), true, reply);
  }
});

test("a real card or a confirmed action backs the claim", () => {
  assert.equal(
    unbackedActionClaim("Sudah aku catat.", { hasCard: true, actionConfirmed: false }),
    false,
  );
  assert.equal(
    unbackedActionClaim("Sudah dijalankan.", { hasCard: false, actionConfirmed: true }),
    false,
  );
});

test("read answers, references, questions, negations and conditionals never match", () => {
  const replies = [
    // Read completions are not action claims.
    "Sudah selesai dibaca.",
    "Data sudah dimuat dan dihitung.",
    // The undo answer reports a real action and uses no write verb.
    "Aksi berhasil dibatalkan: Hapus transaksi.",
    // Nothing was undone: the honest "nothing to undo" answer.
    "Tidak ada aksi terakhir yang bisa dibatalkan.",
    // A reference to an existing card is not a claim about this turn.
    'Maksudnya yang mana ya? Sebutkan perubahannya (mis. "ubah nominalnya jadi 30rb") atau kutip kartu yang sudah dijalankan.',
    // Questions, missing/negated facts and conditionals are honest.
    "Belum tercatat, mau aku catat sekarang?",
    "Mau aku catat sekarang?",
    "Kalau sudah dibayar, bilang ya.",
    "Aksi gagal dibatalkan: koneksi putus.",
    "Nothing was saved.",
    "",
  ];
  for (const reply of replies) {
    assert.equal(unbackedActionClaim(reply, NOTHING_BACKS_IT), false, reply);
  }
});

test("the honest copy exists in both languages and never triggers itself", () => {
  for (const language of ["id", "en"]) {
    const copy = pocky[language].unbackedActionClaim;
    assert.equal(typeof copy, "string", language);
    assert.ok(copy.length > 0, language);
    assert.equal(unbackedActionClaim(copy, NOTHING_BACKS_IT), false, language);
  }
});
