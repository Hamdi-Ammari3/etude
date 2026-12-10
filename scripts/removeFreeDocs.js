// Removes the free (open) documents feature from the data.
//
// Every document with isOpen: true becomes a normal document (isOpen: false):
// only for subscribers / free-trial students, counted and paid like the others.
// Only the free-document fields change — title, views, earnings, status… are untouched.
//
// Usage (from the project root):
//   node scripts/removeFreeDocs.js            → dry run: lists what would change
//   node scripts/removeFreeDocs.js --write    → applies the change
//
// Safe to run again: it only touches documents still marked isOpen: true.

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
const { FieldValue } = admin.firestore;

const BATCH_SIZE = 400;
const icon = (d) => (d.type === "pdf" ? "📄" : "🎬");

async function main() {
  const write = process.argv.includes("--write");

  const snap = await db.collection("videos").where("isOpen", "==", true).get();
  console.log(`\n${snap.size} document(s) gratuit(s) trouvé(s) :\n`);
  snap.docs.forEach((d) => {
    const v = d.data();
    console.log(`   🔓 ${icon(v)} ${v.title}  [${v.status}]  — ${v.teacherName || v.teacherId}  (${d.id})`);
  });

  if (snap.empty) {
    console.log("Rien à faire.\n");
    return;
  }
  if (!write) {
    console.log("\nDry run — relancez avec --write pour les rendre normaux (payants).\n");
    return;
  }

  for (let i = 0; i < snap.docs.length; i += BATCH_SIZE) {
    const batch = db.batch();
    snap.docs.slice(i, i + BATCH_SIZE).forEach((d) =>
      batch.update(d.ref, {
        isOpen: false,
        openChangedAt: FieldValue.delete(),
        openAutoReason: FieldValue.delete(),
        freeRemovedAt: FieldValue.serverTimestamp(), // trace of the migration
        updatedAt: FieldValue.serverTimestamp(),
      })
    );
    await batch.commit();
  }
  console.log(`\n✅ ${snap.size} document(s) redevenu(s) normal(aux).\n`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error("Échec :", err.message);
    process.exit(1);
  }
);
