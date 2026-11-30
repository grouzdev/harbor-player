import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { Catalog } from "../dist/server/database.js";
import { catalogSchemaVersion } from "../dist/server/catalog-migrations.js";
import { originalCatalogDigest } from "./pulse-migration-digest.mjs";

// Read the supplied database only. SQLite's backup API includes committed WAL
// data. Migration runs exclusively on a disposable copy, never on the source.
// No library paths, tags, playlist contents or queue data enter the report/Git.
const source = process.argv[2];
assert(
  source,
  "Usage: npm run build:server && node scripts/pulse-migrate-check.mjs <v12 catalog.sqlite>",
);
const testRoot = path.resolve(".test-data");
await mkdir(testRoot, { recursive: true });
const root = await mkdtemp(path.join(testRoot, "pulse-real-v12-"));
const copy = path.join(root, "data");
await mkdir(copy);
const integrity = (db) => {
  assert.deepEqual(db.pragma("integrity_check"), [{ integrity_check: "ok" }]);
  assert.deepEqual(db.pragma("foreign_key_check"), []);
};
let reader;
try {
  reader = new Database(path.resolve(source), {
    readonly: true,
    fileMustExist: true,
  });
  assert.equal(
    reader.pragma("user_version", { simple: true }),
    12,
    "Expected a genuine v12 database; never lower user_version to make this check pass",
  );
  await reader.backup(path.join(copy, "catalog.sqlite"));
  reader.close();
  reader = undefined;
  const baseline = new Database(path.join(copy, "catalog.sqlite"), {
    readonly: true,
  });
  let expected;
  try {
    integrity(baseline);
    expected = originalCatalogDigest(baseline, catalogSchemaVersion);
    for (const required of ["libraries", "playlists", "queues"]) {
      assert(
        baseline.prepare(`SELECT count(*) n FROM "${required}"`).get().n > 0,
        `Expected populated ${required} in the genuine v12 snapshot`,
      );
    }
  } finally {
    baseline.close();
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const catalog = new Catalog(copy);
    try {
      // Independent connection ensures the persisted schema is checked, not
      // a cached in-memory response from the migrating Catalog.
      const db = new Database(path.join(copy, "catalog.sqlite"), {
        readonly: true,
      });
      try {
        assert.equal(
          db.pragma("user_version", { simple: true }),
          catalogSchemaVersion,
        );
        assert.deepEqual(
          db.prepare("SELECT * FROM operation_history_hidden").all(),
          [],
        );
        assert.deepEqual(db.prepare("SELECT * FROM track_lyrics").all(), []);
        integrity(db);
        assert.equal(
          originalCatalogDigest(db),
          expected,
          "Original v12 catalog schema/data changed during migration",
        );
        const settings = catalog.pulse.settings();
        assert.equal(settings.historyGeneration, 1);
        assert.equal(settings.enabled, true);
      } finally {
        db.close();
      }
    } finally {
      catalog.close();
    }
  }
  const report = {
    check: "real-v12-copy-migration",
    sourceVersion: 12,
    migratedVersion: catalogSchemaVersion,
    originalCatalogRowsAndSchemaUnchanged: true,
    integrityAndForeignKeys: true,
    repeatedOpen: true,
    originalOpenedReadOnly: true,
    audioPlaybackChecked: false,
  };
  await writeFile(
    path.join(root, "evidence.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(JSON.stringify(report, null, 2));
} finally {
  reader?.close();
  // Private database copies are never retained with shareable evidence.
  assert(root.startsWith(`${testRoot}${path.sep}`), "Unsafe cleanup path");
  await rm(copy, { recursive: true, force: true });
}
