CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
INSERT INTO meta (key, value) VALUES ('seq', '0');

CREATE TABLE items (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  stamp INTEGER NOT NULL,
  deleted INTEGER NOT NULL,
  blob TEXT,
  PRIMARY KEY (kind, id)
);
CREATE INDEX items_seq ON items (seq);

CREATE TABLE versions (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  dismissed INTEGER NOT NULL DEFAULT 0,
  blob TEXT NOT NULL
);
CREATE INDEX versions_note ON versions (note_id);
