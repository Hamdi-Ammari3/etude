// Gives trimestre 1 to every document that doesn't have a trimestre yet.
// Works 100 documents at a time (documents sorted by id, always the same order).
//
// Before each run, change START: 0, then 100, then 200… (the script prints the next value).
//
// Usage (from the project root):
//   node scripts/setDefaultTrimestre.js            → dry run: shows what would change
//   node scripts/setDefaultTrimestre.js --write    → applies the change
//
// Safe to run again: documents that already have a trimestre (1, 2 or 3) are never touched.

const START = 3400; // ← change before each run: 0, 100, 200, 300…
const COUNT = 100; // documents per run
const DEFAULT_TRIMESTRE = 1;

require("dotenv").config();
const admin = require("firebase-admin");

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.FIREBASE_ADMIN_PROJECT_ID,
      clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_ADMIN_PRIVATE_KEY.replace(/\\n/g, "\n"),
    }),
  });
}
const db = admin.firestore();
const { FieldValue, FieldPath } = admin.firestore;

const VALID = [1, 2, 3];
const icon = (d) => (d.type === "pdf" ? "📄" : "🎬");
const short = (s, n = 60) => (String(s || "").length > n ? `${String(s).slice(0, n - 1)}…` : String(s || ""));

async function main() {
  const write = process.argv.includes("--write");

  let total = null;
  try {
    total = (await db.collection("videos").count().get()).data().count;
  } catch {
    /* count not available — not needed */
  }

  const snap = await db
    .collection("videos")
    .orderBy(FieldPath.documentId())
    .offset(START)
    .limit(COUNT)
    .get();

  console.log(
    `\nDocuments ${START + 1} → ${START + snap.size}${total != null ? ` sur ${total}` : ""} ${write ? "" : "(dry run)"}\n`
  );

  const toSet = []; // no trimestre → 1
  const toFix = []; // trimestre saved as text ("2") → number
  let alreadyOk = 0;
  let deleted = 0;

  snap.docs.forEach((d) => {
    const v = d.data();
    if (v.status === "deleted") {
      deleted++;
      return;
    }
    if (VALID.includes(v.trimestre)) {
      alreadyOk++;
      return;
    }
    const asNumber = Number(v.trimestre);
    if (v.trimestre != null && v.trimestre !== "" && VALID.includes(asNumber)) {
      toFix.push({ d, v, value: asNumber });
    } else {
      toSet.push({ d, v });
    }
  });

  toSet.forEach(({ d, v }) =>
    console.log(`   ➕ T${DEFAULT_TRIMESTRE}  ${icon(v)} ${short(v.title)}  [${v.gradeName || v.gradeId} · ${v.subjectName || v.subjectId}]  ${d.id}`)
  );
  toFix.forEach(({ d, v, value }) => console.log(`   🔧 "${v.trimestre}" → ${value}  ${icon(v)} ${short(v.title)}  ${d.id}`));

  console.log(
    `\n   ✅ déjà un trimestre : ${alreadyOk}` +
      `\n   ➕ trimestre ${DEFAULT_TRIMESTRE} ajouté : ${toSet.length}` +
      (toFix.length ? `\n   🔧 texte → nombre : ${toFix.length}` : "") +
      (deleted ? `\n   🗑️ supprimés (ignorés) : ${deleted}` : "")
  );

  if (write && (toSet.length || toFix.length)) {
    const batch = db.batch(); // ≤ 100 updates: one batch is enough
    toSet.forEach(({ d }) =>
      batch.update(d.ref, {
        trimestre: DEFAULT_TRIMESTRE,
        trimestreSource: "default",
        updatedAt: FieldValue.serverTimestamp(),
      })
    );
    toFix.forEach(({ d, value }) => batch.update(d.ref, { trimestre: value, updatedAt: FieldValue.serverTimestamp() }));
    await batch.commit();
    console.log(`\n💾 ${toSet.length + toFix.length} document(s) mis à jour.`);
  } else if (!write) {
    console.log("\nDry run — relancez avec --write pour appliquer.");
  }

  if (snap.size < COUNT) {
    console.log("\n🏁 Fin de la collection atteinte.\n");
  } else {
    console.log(`\n➡️  Prochain lot : mettez START = ${START + COUNT} puis relancez.\n`);
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error("Échec :", err.message);
    process.exit(1);
  }
);