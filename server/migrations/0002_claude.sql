CREATE TABLE claude_notes (
  note_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  tags TEXT NOT NULL,
  images TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE claude_inbox (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  note_id TEXT,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  leased_to TEXT,
  lease_until INTEGER
);
