import { createHash } from "node:crypto";
import Database from "better-sqlite3";

// Compare the v12 portion of the catalog. New tables are checked separately.
const originalCatalog = `tbl_name NOT LIKE 'pulse_%' AND tbl_name NOT IN ('operation_history_hidden', 'track_lyrics')`;
const v17TrackColumns = ["firstScanAt", "firstFileCreatedAt"];

/** @param {Database.Database} db @param {number} [expectedVersion] */
export function originalCatalogDigest(db, expectedVersion) {
  const version = db.pragma("user_version", { simple: true });
  const schema = db
    .prepare(
      `SELECT type,name,tbl_name,sql FROM sqlite_master WHERE ${originalCatalog} ORDER BY type,name`,
    )
    .all();
  if (version < 17 && expectedVersion >= 17) {
    // Compute the one expected DDL change on an empty database. SQLite
    // places the new definitions before any table constraints.
    const tracks = schema.find(
      (entry) => entry.type === "table" && entry.name === "tracks",
    );
    const scratch = new Database(":memory:");
    try {
      scratch.exec(tracks.sql);
      for (const column of v17TrackColumns)
        scratch.exec(`ALTER TABLE tracks ADD COLUMN ${column} TEXT`);
      tracks.sql = scratch
        .prepare("SELECT sql FROM sqlite_master WHERE name = 'tracks'")
        .get().sql;
    } finally {
      scratch.close();
    }
  }

  const hash = createHash("sha256");
  hash.update(JSON.stringify(schema));
  const quoteIdentifier = (name) => `"${name.replaceAll('"', '""')}"`;
  for (const { name } of schema.filter((entry) => entry.type === "table")) {
    hash.update(name);
    const table = quoteIdentifier(name);
    const columns =
      name === "tracks" && version >= 17
        ? db
            .pragma(`table_info(${table})`)
            .map((column) => column.name)
            .filter((column) => !v17TrackColumns.includes(column))
            .map(quoteIdentifier)
            .join(", ")
        : "*";
    for (const row of db
      .prepare(`SELECT ${columns} FROM ${table} ORDER BY rowid`)
      .iterate())
      hash.update(JSON.stringify(row));
  }
  return hash.digest("hex");
}
