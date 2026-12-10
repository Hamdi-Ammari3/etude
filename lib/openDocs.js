// Free (open) documents were removed in Dec 2026: every document is for subscribers
// (and free-trial students). Existing documents were switched back with
// scripts/removeFreeDocs.js.
//
// Kept as a single switch so every access check (catalog, players, view counting)
// treats all documents as paid, even an old doc that still has isOpen: true.

/** Always false: there are no free documents anymore. */
export function isOpenDoc() {
  return false;
}
