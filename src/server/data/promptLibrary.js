export function migratePromptLibrary(db) {
  if (db.prepare('SELECT 1 FROM wiki_schema WHERE version=56').get()) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`CREATE TABLE agent_prompt_library (
      id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('pool','story','quick')),
      group_key TEXT NOT NULL, fingerprint TEXT UNIQUE, created_at INTEGER NOT NULL, data TEXT NOT NULL
    );
    CREATE INDEX agent_prompt_library_group ON agent_prompt_library(kind,group_key,id);
    INSERT INTO wiki_schema VALUES(56);
    COMMIT;`);
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

export function createPromptLibraryRepository(db) {
  const entry = row => row && { ...JSON.parse(row.data), id: row.id, kind: row.kind, createdAt: row.created_at };
  return {
    hasLegacy() { return Boolean(db.prepare('SELECT 1 FROM agent_prompt_library WHERE id=0').get()); },
    savedFingerprints(values) {
      const rows = db.prepare('SELECT fingerprint FROM agent_prompt_library WHERE fingerprint IN (SELECT value FROM json_each(?))')
        .all(JSON.stringify(values));
      return new Set(rows.map(row => row.fingerprint));
    },
    add(kind, data, group, { fingerprint = null, legacy = false, time = Date.now() } = {}) {
      db.prepare(`INSERT INTO agent_prompt_library(id,kind,group_key,fingerprint,created_at,data)
        VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING`).run(legacy ? 0 : null, kind, group, fingerprint, time, JSON.stringify(data));
    },
    latestPool() { return entry(db.prepare("SELECT * FROM agent_prompt_library WHERE kind='pool' ORDER BY id DESC LIMIT 1").get()); },
    poolGroup(group) {
      return db.prepare("SELECT data FROM agent_prompt_library WHERE kind='pool' AND group_key=? ORDER BY id DESC").all(group).map(row => JSON.parse(row.data));
    },
    page(kind, query, before) {
      const rows = db.prepare(`SELECT * FROM agent_prompt_library
        WHERE (?='' OR kind=?) AND id < ? AND (?='' OR instr(lower(data),lower(?))>0)
        ORDER BY id DESC LIMIT 13`).all(kind, kind, before, query, query);
      const items = rows.slice(0, 12).map(entry);
      return { items, before: rows.length > items.length ? items.at(-1).id : null };
    },
  };
}
