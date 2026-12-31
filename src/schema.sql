CREATE TABLE IF NOT EXISTS invitations (
  token TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
  seats INTEGER NOT NULL CHECK(seats BETWEEN 1 AND 50),
  side TEXT NOT NULL DEFAULT 'Sin asignar' CHECK(side IN ('Paula','Felipe','Sin asignar')),
  rsvp_count INTEGER CHECK(rsvp_count BETWEEN 0 AND seats),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  responded_at TEXT
);
CREATE TABLE IF NOT EXISTS login_attempts (
  address TEXT PRIMARY KEY,
  bucket INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);
