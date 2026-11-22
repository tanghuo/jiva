export function migrateMagnetImportLog(db) {
  if (db.prepare('SELECT 1 FROM wiki_schema WHERE version=52').get()) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`CREATE TABLE magnet_import_events(
      id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL REFERENCES magnet_imports(id) ON DELETE CASCADE,
      execution_id TEXT, at INTEGER NOT NULL, type TEXT NOT NULL, stage TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX idx_magnet_import_events_run ON magnet_import_events(run_id,id);
      INSERT INTO wiki_schema VALUES(52);`);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
