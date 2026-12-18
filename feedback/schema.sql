CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status TEXT NOT NULL DEFAULT 'New',
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  severity TEXT,
  version TEXT NOT NULL,
  diagnostics TEXT,
  contact TEXT
);
