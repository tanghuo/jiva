export function migrateLinkedNotes(db) {
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!db.prepare("SELECT 1 FROM wiki_schema WHERE version=59").get()) {
      db.exec(`
        CREATE TABLE linked_note_receipts (
          request_key TEXT PRIMARY KEY NOT NULL,
          fingerprint TEXT NOT NULL,
          source_id INTEGER NOT NULL REFERENCES elements(id) ON DELETE CASCADE,
          note_id INTEGER UNIQUE REFERENCES elements(id) ON DELETE SET NULL,
          relation_id INTEGER UNIQUE REFERENCES element_relations(id) ON DELETE SET NULL,
          source_hash TEXT,
          excerpt_start INTEGER,
          excerpt_end INTEGER,
          CHECK((excerpt_start IS NULL AND excerpt_end IS NULL) OR
            (source_hash IS NOT NULL AND excerpt_start IS NOT NULL AND excerpt_end IS NOT NULL
             AND excerpt_start >= 0 AND excerpt_end > excerpt_start))
        );
        CREATE INDEX linked_note_source ON linked_note_receipts(source_id);
        INSERT INTO wiki_schema VALUES(59);
      `);
    }
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}
