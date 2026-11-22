export function migrateReferenceCollections(db) {
  if (db.prepare('SELECT 1 FROM wiki_schema WHERE version=53').get()) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      ALTER TABLE album_meta ADD COLUMN display_type INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE album_reference_meta (
        album_id INTEGER PRIMARY KEY REFERENCES elements(id) ON DELETE CASCADE,
        metadata TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE album_reference_records (
        album_id INTEGER NOT NULL,
        image_id INTEGER NOT NULL,
        source_item_id TEXT NOT NULL, variant_key TEXT NOT NULL,
        group_key TEXT NOT NULL, view_key TEXT NOT NULL,
        position INTEGER NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY(album_id,source_item_id,variant_key),
        UNIQUE(album_id,group_key,view_key,variant_key),
        FOREIGN KEY(album_id,image_id) REFERENCES album_items(album_id,image_id) ON DELETE CASCADE
      );
      CREATE INDEX idx_reference_records_image ON album_reference_records(image_id);
      CREATE TABLE reference_imports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        directory TEXT NOT NULL, space_id INTEGER NOT NULL REFERENCES spaces(id), title TEXT NOT NULL,
        metadata TEXT NOT NULL, manifest_hash TEXT NOT NULL,
        album_id INTEGER REFERENCES elements(id) ON DELETE SET NULL,
        started INTEGER NOT NULL DEFAULT 0, target_revision INTEGER,
        created_at TEXT NOT NULL
      );
      CREATE TABLE reference_import_items (
        import_id INTEGER NOT NULL REFERENCES reference_imports(id) ON DELETE CASCADE,
        position INTEGER NOT NULL, data TEXT NOT NULL,
        state INTEGER NOT NULL DEFAULT 0 CHECK(state IN(0,1,2)),
        error TEXT NOT NULL DEFAULT '',
        image_id INTEGER REFERENCES elements(id) ON DELETE SET NULL,
        PRIMARY KEY(import_id,position)
      );
      CREATE TRIGGER reference_element_changed AFTER UPDATE ON elements BEGIN
        UPDATE album_reference_meta SET revision=revision+1 WHERE album_id=NEW.id
          OR album_id IN(SELECT album_id FROM album_items WHERE image_id=NEW.id);
      END;
      CREATE TRIGGER reference_album_changed AFTER UPDATE ON album_meta BEGIN
        UPDATE album_reference_meta SET revision=revision+1 WHERE album_id=NEW.element_id;
      END;
      CREATE TRIGGER reference_membership_added AFTER INSERT ON album_items BEGIN
        UPDATE album_reference_meta SET revision=revision+1 WHERE album_id=NEW.album_id;
      END;
      CREATE TRIGGER reference_membership_removed AFTER DELETE ON album_items BEGIN
        UPDATE album_reference_meta SET revision=revision+1 WHERE album_id=OLD.album_id;
      END;
      CREATE TRIGGER reference_membership_changed AFTER UPDATE ON album_items BEGIN
        UPDATE album_reference_meta SET revision=revision+1 WHERE album_id IN(OLD.album_id,NEW.album_id);
      END;
      INSERT INTO wiki_schema VALUES(53);
    `);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
