export function migrateElementCapabilities(db) {
  if (db.prepare('SELECT 1 FROM wiki_schema WHERE version=51').get()) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`CREATE TABLE element_capabilities (
      element_id INTEGER NOT NULL REFERENCES elements(id) ON DELETE CASCADE,
      kind INTEGER NOT NULL CHECK(kind=1),
      data TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
      PRIMARY KEY(element_id,kind)
    ); INSERT INTO wiki_schema VALUES(51); COMMIT;`);
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
