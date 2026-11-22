export function migrateAgentDraftRequests(db) {
  if (db.prepare('SELECT 1 FROM wiki_schema WHERE version=43').get()) return;
  db.exec('BEGIN IMMEDIATE');
  try { db.exec('ALTER TABLE agent_drafts ADD COLUMN request_key TEXT; INSERT INTO wiki_schema VALUES(43)'); db.exec('COMMIT'); }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}

export function migrateAgentDraftImageContext(db) {
  if (db.prepare('SELECT 1 FROM wiki_schema WHERE version=54').get()) return;
  db.exec('BEGIN IMMEDIATE');
  try { db.exec('ALTER TABLE agent_drafts ADD COLUMN fresh_image_context INTEGER NOT NULL DEFAULT 0; INSERT INTO wiki_schema VALUES(54)'); db.exec('COMMIT'); }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}
