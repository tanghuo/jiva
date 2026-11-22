export function migrateAgentSessionUnread(db) {
  if (db.prepare('SELECT 1 FROM wiki_schema WHERE version=55').get()) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      CREATE TABLE agent_session_unread (
        session_id INTEGER PRIMARY KEY,
        seq INTEGER NOT NULL,
        FOREIGN KEY (session_id, seq) REFERENCES agent_events(session_id, seq) ON DELETE CASCADE
      );
      INSERT INTO wiki_schema VALUES(55);
    `);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
