import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// Compare the v12 portion of the catalog. New tables are checked separately.
const originalCatalog = `tbl_name NOT LIKE 'pulse_%' AND tbl_name NOT IN ('operation_history_hidden', 'track_lyrics')`;
const v17TrackColumns = ", firstScanAt TEXT, firstFileCreatedAt TEXT)";

export function originalCatalogDigest(db) {
  const version = db.pragma("user_version", { simple: true });
  const schema = db
    .prepare(
      `SELECT type,name,tbl_name,sql FROM sqlite_master WHERE ${originalCatalog} ORDER BY type,name`,
    )
    .all();
  if (version >= 17) {
    // SQLite appends these definitions immediately before the closing `)`.
    // Accept exactly this addition, keeping the rest of the original DDL checked.
    const tracks = schema.find(
      (entry) => entry.type === "table" && entry.name === "tracks",
    );
    assert(
      tracks?.sql.endsWith(v17TrackColumns),
      "Expected v17 track timestamp columns",
    );
    tracks.sql = `${tracks.sql.slice(0, -v17TrackColumns.length)})`;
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
            .filter(
              (column) =>
                column !== "firstScanAt" && column !== "firstFileCreatedAt",
            )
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
