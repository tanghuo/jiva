export function migrateDesk(db) {
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!db.prepare("SELECT 1 FROM wiki_schema WHERE version=58").get()) {
      db.exec(`
        CREATE TABLE desk_drafts (
          space_id INTEGER PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
          revision INTEGER NOT NULL CHECK(revision>0),
          body TEXT NOT NULL,
          saved_id INTEGER REFERENCES elements(id) ON DELETE SET NULL
        );
        CREATE INDEX desk_draft_receipt ON desk_drafts(saved_id) WHERE saved_id IS NOT NULL;
        CREATE TABLE desk_filters (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          space_id INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          normalized_name TEXT NOT NULL,
          criteria TEXT NOT NULL CHECK(json_valid(criteria)),
          revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
          UNIQUE(space_id, normalized_name)
        );
        CREATE TABLE desk_pins (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          space_id INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
          element_id INTEGER NOT NULL UNIQUE REFERENCES elements(id) ON DELETE CASCADE
        );
        CREATE INDEX desk_space_pins ON desk_pins(space_id, id DESC);
        CREATE TRIGGER desk_after_move AFTER UPDATE OF space_id ON elements
          WHEN NEW.space_id<>OLD.space_id BEGIN
            DELETE FROM desk_pins WHERE element_id=NEW.id;
            UPDATE desk_drafts SET saved_id=NULL WHERE saved_id=NEW.id;
          END;
        INSERT INTO wiki_schema VALUES(58);
      `);
    }
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}
