// Structure only. Call on disposable migration fixtures to model an original
// collector library without importing any catalog entries or personal data.
export function addCollector(db, { missingGuards = true } = {}) {
  db.exec(`CREATE TABLE items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_url TEXT,
                source_page TEXT,
                detail_url TEXT NOT NULL UNIQUE,
                title TEXT,
                category TEXT,
                size TEXT,
                date TEXT,
                seeders INTEGER DEFAULT 0,
                leechers INTEGER DEFAULT 0,
                completed INTEGER DEFAULT 0,
                download_url TEXT,
                magnet TEXT,
                image_url TEXT,
                info_text TEXT,
                status TEXT NOT NULL DEFAULT 'new',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            , product_code TEXT NOT NULL DEFAULT '', image_source TEXT NOT NULL DEFAULT '', image_confidence INTEGER DEFAULT 0, detail_state INTEGER NOT NULL DEFAULT 0, detail_fetched_at TEXT);
    CREATE INDEX idx_items_date ON items(date);
    CREATE INDEX idx_items_product_code ON items(product_code);
    CREATE UNIQUE INDEX idx_items_product_code_unique
      ON items(product_code)
      WHERE product_code != '';
    CREATE INDEX idx_items_seeders ON items(seeders);
    CREATE INDEX idx_items_status ON items(status);
    INSERT INTO items(detail_url,created_at,updated_at) VALUES('fixture', '2020', '2020');`);
  if (missingGuards) {
    for (const table of ["element_relations", "tag_relations"]) {
      for (const event of ["insert", "update"]) db.exec(`DROP TRIGGER ${table}_direction_${event}`);
    }
  }
}
