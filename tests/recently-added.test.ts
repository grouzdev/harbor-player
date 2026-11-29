import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { Catalog } from "../dist/server/database.js";
import { catalogSchemaVersion } from "../dist/server/catalog-migrations.js";
import { emptyFilter, type Track } from "../src/shared/contracts.js";

let root: string;
let catalog: Catalog;

const track = (id: string, albumKey: string, libraryId: string): Track => ({
  id,
  libraryId,
  relativePath: `${albumKey}/${id}.flac`,
  title: id,
  artists: ["Artist"],
  albumTitle: albumKey,
  albumArtists: ["Artist"],
  albumKey,
  rating: null,
  albumRating: null,
  albumViewed: false,
  genres: [],
  year: null,
  trackNumber: 1,
  discNumber: 1,
  duration: 1,
  format: "flac",
  size: 1,
  mtimeMs: 1,
  coverId: null,
  available: true,
});

beforeEach(async () => {
  await mkdir(".test-data", { recursive: true });
  root = await mkdtemp(path.resolve(".test-data", "recently-added-"));
  catalog = new Catalog(root);
});

afterEach(async () => {
  catalog.close();
  await rm(root, { recursive: true, force: true });
});

describe("artist sorting by album addition", () => {
  it("recovers the first scan from recent library job history after a rescan", () => {
    const library = catalog.addLibrary("Library", path.join(root, "music"));
    catalog.upsert(track("one", "album", library.id), "rescan");
    const firstScan = "2026-02-20T10:00:00.000Z";
    const indexed = "2026-02-20T10:10:00.000Z";
    const db = (catalog as unknown as { db: Database.Database }).db;
    db.prepare("UPDATE tracks SET firstIndexedAt=?").run(indexed);
    const insert = db.prepare("INSERT INTO jobs(id,payload) VALUES (?,?)");
    for (const [id, label, createdAt] of [
      ["initial", "Сканирование: Library", firstScan],
      ["other-library", "Сканирование: Other", indexed],
      ["rescan", "Сканирование: Library", "2026-02-21T10:00:00.000Z"],
    ]) {
      insert.run(
        id,
        JSON.stringify({ id, label, createdAt, kind: "scan", status: "done" }),
      );
    }
    db.pragma("user_version = 16");
    catalog.close();
    catalog = new Catalog(root);
    const migrated = (catalog as unknown as { db: Database.Database }).db;
    expect(
      migrated.prepare("SELECT firstScanAt,firstIndexedAt FROM tracks").get(),
    ).toEqual({ firstScanAt: firstScan, firstIndexedAt: indexed });
  });

  it("uses file arrival within the first scan, but keeps later scans ahead", () => {
    const library = catalog.addLibrary("Library", path.join(root, "music"));
    const db = (catalog as unknown as { db: Database.Database }).db;
    const time = (hours: number) => new Date(2026, 1, 20, hours).toISOString();
    for (const [name, batch, indexed, created] of [
      ["Amber", 13, 15, 9],
      ["Zeta", 13, 14, 12],
      ["Birch", 17, 18, 8],
    ] as const) {
      catalog.upsert(
        {
          ...track(name, name, library.id),
          albumArtists: [name],
        },
        `scan-${batch}`,
        time(batch),
      );
      db.prepare("UPDATE tracks SET firstIndexedAt=? WHERE id=?").run(
        time(indexed),
        name,
      );
      catalog.recordFirstFileCreation(name, time(created));
    }
    catalog.markTrackScanned("Zeta", "rescan", true);
    catalog.recordFirstFileCreation("Zeta", time(7));
    expect(
      catalog
        .artists(emptyFilter, 0, 3, "recent")
        .items.map((item) => [item.name, item.latestAlbumAddedAt]),
    ).toEqual([
      ["Birch", time(18)],
      ["Zeta", time(14)],
      ["Amber", time(15)],
    ]);
  });

  it("uses the newest matching album's original date before paginating", () => {
    const library = catalog.addLibrary("Library", path.join(root, "music"));
    const db = (catalog as unknown as { db: Database.Database }).db;
    const setDate = db.prepare("UPDATE tracks SET firstIndexedAt=? WHERE id=?");
    const add = (
      id: string,
      name: string,
      album: string,
      date: string | null,
      matchesSearch = false,
    ) => {
      catalog.upsert({
        ...track(id, album, library.id),
        title: matchesSearch ? `Single ${id}` : id,
        artists: [name],
        albumArtists: [name],
      });
      setDate.run(date && `${date}T00:00:00.000Z`, id);
    };
    add("amber-original", "Amber", "a1", "2026-01-10");
    add("amber-bonus", "Amber", "a1", "2026-02-15", true);
    add("amber-new-album", "Amber", "a2", "2026-02-01");
    add("birch", "Birch", "b", "2026-01-20", true);
    add("zeta", "Zeta", "z", "2026-01-20", true);
    add("legacy-original", "A Legacy", "l", null);
    add("legacy-bonus", "A Legacy", "l", "2026-02-20", true);

    expect(catalog.artists(emptyFilter).items.map(({ name }) => name)).toEqual([
      "A Legacy",
      "Amber",
      "Birch",
      "Zeta",
    ]);
    expect(catalog.artists(emptyFilter, 0, 2, "recent")).toMatchObject({
      items: [
        {
          name: "Amber",
          count: 2,
          latestAlbumAddedAt: "2026-02-01T00:00:00.000Z",
        },
        {
          name: "Birch",
          count: 1,
          latestAlbumAddedAt: "2026-01-20T00:00:00.000Z",
        },
      ],
      total: 4,
      offset: 0,
    });
    expect(catalog.artists(emptyFilter, 2, 2, "recent").items).toEqual([
      {
        name: "Zeta",
        count: 1,
        latestAlbumAddedAt: "2026-01-20T00:00:00.000Z",
      },
      { name: "A Legacy", count: 1, latestAlbumAddedAt: null },
    ]);
    const filtered = catalog.artists(
      { ...emptyFilter, search: "single" },
      0,
      200,
      "recent",
    );
    expect(filtered.items).toEqual([
      {
        name: "Birch",
        count: 1,
        latestAlbumAddedAt: "2026-01-20T00:00:00.000Z",
      },
      {
        name: "Zeta",
        count: 1,
        latestAlbumAddedAt: "2026-01-20T00:00:00.000Z",
      },
      {
        name: "Amber",
        count: 1,
        latestAlbumAddedAt: "2026-01-10T00:00:00.000Z",
      },
      { name: "A Legacy", count: 1, latestAlbumAddedAt: null },
    ]);
    expect(filtered.averageGroupSize).toBeUndefined();

    add("zeta-new-album", "Zeta", "z2", "2026-02-25");
    expect(catalog.artists(emptyFilter, 0, 1, "recent").items).toEqual([
      {
        name: "Zeta",
        count: 2,
        latestAlbumAddedAt: "2026-02-25T00:00:00.000Z",
      },
    ]);
    expect(
      catalog.artists({ ...emptyFilter, search: "single" }, 0, 1, "recent")
        .items[0]?.name,
    ).toBe("Birch");
  });
});

describe("recently added catalog filter", () => {
  it("migrates a v7 catalog without inventing dates for existing tracks", async () => {
    catalog.close();
    const file = path.join(root, "catalog.sqlite");
    const legacy = new Database(file);
    legacy.exec("DROP INDEX tracks_first_indexed_at");
    legacy.exec("ALTER TABLE tracks DROP COLUMN firstIndexedAt");
    legacy.pragma("user_version = 7");
    legacy.close();

    catalog = new Catalog(root);
    const db = (catalog as unknown as { db: Database.Database }).db;
    expect(db.pragma("user_version", { simple: true })).toBe(
      catalogSchemaVersion,
    );
    expect(
      (db.pragma("table_info(tracks)") as { name: string }[]).map(
        (column) => column.name,
      ),
    ).toContain("firstIndexedAt");
    expect(db.prepare("SELECT firstIndexedAt FROM tracks").all()).toEqual([]);
  });

  it("preserves the first index date through updates and temporary absence", () => {
    const library = catalog.addLibrary("Library", path.join(root, "music"));
    const original = track("one", "album", library.id);
    catalog.upsert(original);
    const db = (catalog as unknown as { db: Database.Database }).db;
    const firstIndexedAt = (
      db.prepare("SELECT firstIndexedAt FROM tracks WHERE id='one'").get() as {
        firstIndexedAt: string;
      }
    ).firstIndexedAt;

    catalog.markTrackUnavailable("one");
    catalog.upsert({ ...original, title: "updated", mtimeMs: 2 });

    expect(
      db
        .prepare("SELECT firstIndexedAt,available FROM tracks WHERE id='one'")
        .get(),
    ).toEqual({ firstIndexedAt, available: 1 });
  });

  it("filters new tracks and includes whole albums containing a new track", () => {
    const library = catalog.addLibrary("Library", path.join(root, "music"));
    catalog.upsert(track("old", "mixed", library.id));
    catalog.upsert(track("recent", "mixed", library.id));
    catalog.upsert(track("new", "new-album", library.id));
    catalog.upsert(track("expired", "old-album", library.id));
    const db = (catalog as unknown as { db: Database.Database }).db;
    const now = Date.now();
    const setDate = db.prepare("UPDATE tracks SET firstIndexedAt=? WHERE id=?");
    setDate.run(new Date(now - 31 * 24 * 60 * 60 * 1000).toISOString(), "old");
    setDate.run(
      new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(),
      "recent",
    );
    setDate.run(
      new Date(now - 30 * 24 * 60 * 60 * 1000 + 60_000).toISOString(),
      "new",
    );
    setDate.run(
      new Date(now - 30 * 24 * 60 * 60 * 1000 - 60_000).toISOString(),
      "expired",
    );

    const filter = { ...emptyFilter, recentlyAddedDays: 30 as const };
    expect(
      catalog
        .tracks(filter)
        .items.map((item) => item.id)
        .sort(),
    ).toEqual(["new", "old", "recent"]);
    expect(
      catalog
        .albums(filter)
        .items.map((item) => item.id)
        .sort(),
    ).toEqual(["mixed", "new-album"]);
    expect(
      catalog.albums(filter).items.find((item) => item.id === "mixed"),
    ).toMatchObject({ trackCount: 2 });
  });

  it.each([
    [1, 1],
    [3, 2],
    [7, 3],
    [14, 4],
    [30, 5],
  ] as const)("uses the configured %i-day period", (days, expectedCount) => {
    const library = catalog.addLibrary("Library", path.join(root, "music"));
    const db = (catalog as unknown as { db: Database.Database }).db;
    const setDate = db.prepare("UPDATE tracks SET firstIndexedAt=? WHERE id=?");
    const entries = [
      ["day-1", 0.5],
      ["day-3", 2],
      ["day-7", 6],
      ["day-14", 13],
      ["day-30", 29],
    ] as const;
    for (const [id, age] of entries) {
      catalog.upsert(track(id, id, library.id));
      setDate.run(
        new Date(Date.now() - age * 24 * 60 * 60 * 1000).toISOString(),
        id,
      );
    }

    expect(
      catalog.tracks({ ...emptyFilter, recentlyAddedDays: days }).total,
    ).toBe(expectedCount);
  });
});
