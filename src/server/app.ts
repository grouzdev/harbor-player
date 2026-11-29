import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import staticFiles from "@fastify/static";
import { randomBytes, randomUUID } from "node:crypto";
import { createReadStream, existsSync, type ReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  artistSortSchema,
  emptyFilter,
  filterSchema,
  perTrackTagPatchSchema,
  selectionSchema,
  tagPatchSchema,
} from "../shared/contracts.js";
import { apiResponseContract } from "../shared/api-contracts.js";
import { MAX_BACKGROUND_IMAGE_BASE64_LENGTH } from "../shared/appearance-background.js";
import type {
  BookmarkKind,
  CatalogUserStatePatch,
  Track,
} from "../shared/contracts.js";
import { MusicService } from "./service.js";
import { LyricsSearch, readEmbeddedLyrics } from "./lyrics.js";
import { AutomaticLyricsService } from "./automatic-lyrics.js";
import { lyricsSearchSchema, lyricsTextSchema } from "../shared/lyrics.js";
import { errorMessage } from "./config.js";
import { normalizeWebpCover } from "./cover-image.js";
import { analyzeTagEncoding } from "./tag-encoding.js";
import { badRequest, conflict, HttpError, notFound } from "./http-error.js";
import { openInExplorer, type ExplorerLauncher } from "./explorer.js";
import type { MusicBrainzOptions } from "./musicbrainz.js";
import type { ServiceEvent } from "./service-events.js";
import type { TagWriter } from "./isolated-tag-writer.js";
import { AutoScanScheduler } from "./auto-scan-scheduler.js";
import { readScanSettings } from "./scan-settings.js";
import { scanSettingsSchema } from "../shared/scan-settings.js";
import { recoverySettingsSchema } from "../shared/recovery-settings.js";
import { registerPulseRoutes } from "./pulse-routes.js";
import { workspaceSessionStore } from "./workspace-session.js";
import {
  pathTemplatePatternSchema,
  playlistEntryInputSchema,
  playlistExportFormatSchema,
} from "../shared/playlists.js";
import {
  appearanceBackgroundPath,
  clearAppearanceBackground,
  importAppearanceBackground,
  readAppearance,
  writeAppearance,
} from "./appearance.js";

const pageSchema = z.object({
  offset: z.coerce.number().int().min(0).max(100000).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  filter: z.string().max(100000).default("{}"),
});
const artistPageQuerySchema = pageSchema.extend({
  sort: artistSortSchema.default("alphabetical"),
});
const quickSearchSchema = z.object({
  query: z.string().trim().min(1).max(300),
  limit: z.coerce.number().int().min(1).max(10).default(6),
});
const idParam = z.object({ id: z.string().min(1).max(100) });
export function rangeFor(
  header: string | undefined,
  size: number,
): { start: number; end: number } | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2]) || !size) throw new Error("range");
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end = match[1]
    ? match[2]
      ? Math.min(Number(match[2]), size - 1)
      : size - 1
    : size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start > end ||
    start >= size
  )
    throw new Error("range");
  return { start, end };
}
type AppOptions = {
  dataDir: string;
  port?: number;
  dev?: boolean;
  logger?: boolean;
  openExplorer?: ExplorerLauncher;
  musicBrainz?: MusicBrainzOptions;
  tagWriter?: TagWriter;
  lyricsFetch?: typeof fetch;
};
export async function createApp(options: AppOptions) {
  const app = Fastify({
    logger: options.logger || false,
    bodyLimit: 16 * 1024 * 1024,
    requestTimeout: 120000,
  });
  const service = new MusicService(
    options.dataDir,
    options.musicBrainz,
    options.tagWriter,
  );
  try {
    return await configureApp(app, service, options);
  } catch (error) {
    // Hooks may not exist yet, or plugin boot may have failed. Always release
    // the owner explicitly even when closing the partially built app rejects.
    try {
      await app.close();
    } finally {
      await service.close();
    }
    throw error;
  }
}
async function configureApp(
  app: FastifyInstance,
  service: MusicService,
  options: AppOptions,
) {
  const scanScheduler = new AutoScanScheduler(service);
  const openExplorer = options.openExplorer || openInExplorer;
  const lyricsSearch = new LyricsSearch(options.lyricsFetch);
  const automaticLyrics = new AutomaticLyricsService(service, lyricsSearch);
  await service.initialize();
  const port = options.port ?? 4317;
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  if (options.dev) {
    hosts.add("127.0.0.1:5173");
    hosts.add("localhost:5173");
  }
  const origins = new Set([...hosts].map((host) => `http://${host}`));
  const allowLocalPort = (localPort: number) => {
    for (const host of [`127.0.0.1:${localPort}`, `localhost:${localPort}`]) {
      hosts.add(host);
      origins.add(`http://${host}`);
    }
  };
  const session = randomBytes(32).toString("hex");
  const csrf = randomBytes(32).toString("hex");
  const streams = new Map<string, Set<ReadStream>>();
  const blocked = new Set<string>();
  const eventConnections = new Set<import("node:http").ServerResponse>();
  await app.register(cookie);
  app.addHook("onRequest", async (request, reply) => {
    if (!hosts.has(request.headers.host || ""))
      return reply.code(403).send({ error: "Недопустимый Host" });
    const origin = request.headers.origin;
    if (
      (origin && !origins.has(origin)) ||
      request.headers["sec-fetch-site"] === "cross-site"
    )
      return reply
        .code(403)
        .send({ error: "Доступ разрешён только из локального приложения" });
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header(
      "Content-Security-Policy",
      `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'${options.dev ? " ws://127.0.0.1:5173 ws://localhost:5173" : ""}; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`,
    );
    if (request.url.startsWith("/api/")) {
      if (service.isStopping)
        return reply
          .code(503)
          .send({ error: "Сервис подготавливается к обновлению" });
      reply.header("Cache-Control", "no-store");
      if (
        request.url.split("?")[0] !== "/api/session" &&
        request.cookies.harbor_player_session !== session
      )
        return reply
          .code(401)
          .send({ error: "Локальная сессия завершена. Обновите страницу." });
      if (
        !["GET", "HEAD"].includes(request.method) &&
        request.headers["x-csrf-token"] !== csrf
      )
        return reply.code(403).send({ error: "Недопустимый запрос" });
    }
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof z.ZodError)
      return reply.code(400).send({
        error: error.issues.map((i) => i.message).join("; "),
      });
    if (error instanceof HttpError)
      return reply.code(error.statusCode).send({ error: error.message });
    if (
      typeof error === "object" &&
      error !== null &&
      "statusCode" in error &&
      "message" in error &&
      typeof error.statusCode === "number" &&
      error.statusCode >= 400 &&
      error.statusCode < 500
    )
      return reply.code(error.statusCode).send({
        error: String(error.message),
      });
    app.log.error(error);
    return reply
      .code(500)
      .send({ error: "Внутренняя ошибка локального сервера" });
  });
  app.addHook("onSend", async (request, reply, payload) => {
    if (
      reply.statusCode < 200 ||
      reply.statusCode >= 300 ||
      typeof payload !== "string"
    )
      return payload;
    const contract = apiResponseContract(
      request.method,
      request.url.split("?")[0],
    );
    if (!contract) return payload;
    return JSON.stringify(contract.parse(JSON.parse(payload)));
  });
  app.get("/api/session", async (_request, reply) => {
    if (options.dev) reply.header("x-harbor-dev-server", "1");
    reply.setCookie("harbor_player_session", session, {
      path: "/",
      httpOnly: true,
      sameSite: "strict",
    });
    return { csrf, capabilities: service.capabilities };
  });
  app.get("/api/libraries", async (request) => {
    await service.refreshAvailability();
    const q = pageSchema.parse(request.query);
    return service.catalog.libraries(filterSchema.parse(JSON.parse(q.filter)));
  });
  const appearanceSchema = z
    .object({
      theme: z.enum(["dark", "light"]),
      accent: z.string().regex(/^#[0-9a-f]{6}$/i),
      backgroundRevision: z.number().int().min(0),
      backgroundPreset: z.number().int().min(1).max(5).optional(),
      surfaceTransparency: z.number().int().min(0).max(100).default(20),
      backgroundBlur: z.number().int().min(0).max(40).default(14),
      surfaceDarkness: z.number().int().min(0).max(100).default(0),
    })
    .strict();
  app.get("/api/appearance", async () => readAppearance(service.dataDir));
  const workspaceSession = workspaceSessionStore(service.dataDir);
  app.get("/api/workspace-session", async () => workspaceSession.get());
  app.post("/api/workspace-session", async (request) =>
    workspaceSession.set(request.body),
  );
  app.get("/api/scan-settings", async () => readScanSettings(service.dataDir));
  app.post("/api/scan-settings", async (request) =>
    scanScheduler.update(scanSettingsSchema.parse(request.body)),
  );
  app.get("/api/recovery", async () => service.recoveryStatus());
  app.post("/api/recovery/settings", async (request) =>
    service.updateRecoverySettings(recoverySettingsSchema.parse(request.body)),
  );
  app.delete("/api/recovery", async () => service.clearRecovery());
  app.post("/api/appearance", async (request) => {
    const settings = appearanceSchema.parse(request.body);
    if (settings.backgroundRevision === 0)
      return clearAppearanceBackground(service.dataDir).then((saved) =>
        writeAppearance(service.dataDir, {
          ...settings,
          backgroundRevision: saved.backgroundRevision,
        }),
      );
    const current = await readAppearance(service.dataDir);
    return writeAppearance(service.dataDir, {
      ...settings,
      backgroundRevision: current.backgroundRevision,
    });
  });
  app.post(
    "/api/appearance/background",
    {
      // Base64 source plus bounded JSON metadata; other routes retain 16 MiB.
      bodyLimit: MAX_BACKGROUND_IMAGE_BASE64_LENGTH + 64 * 1024,
    },
    async (request) => {
      const body = z
        .object({
          data: z
            .string()
            .min(1)
            .max(MAX_BACKGROUND_IMAGE_BASE64_LENGTH)
            .optional(),
          path: z.string().trim().min(1).max(32000).optional(),
          theme: z.enum(["dark", "light"]),
          accent: z.string().regex(/^#[0-9a-f]{6}$/i),
        })
        .strict()
        .refine((value) => Boolean(value.data) !== Boolean(value.path), {
          message: "Укажите один источник изображения",
        })
        .parse(request.body);
      const saved = await importAppearanceBackground(
        service.dataDir,
        body.data ? Buffer.from(body.data, "base64") : path.resolve(body.path!),
      );
      return writeAppearance(service.dataDir, {
        ...saved,
        theme: body.theme,
        accent: body.accent.toLowerCase(),
      });
    },
  );
  app.get("/api/appearance/background", async (_request, reply) => {
    const file = appearanceBackgroundPath(service.dataDir);
    if (!existsSync(file)) return reply.code(404).send();
    return reply
      .header("Cache-Control", "private, max-age=86400")
      .type("image/jpeg")
      .send(createReadStream(file));
  });
  app.get("/api/libraries/:id/folders", async (request) => {
    const { id } = idParam.parse(request.params);
    const query = z
      .object({
        parent: z.string().max(32000).default(""),
        filter: z.string().max(100000).default("{}"),
      })
      .parse(request.query);
    return service.catalog.folders(
      id,
      query.parent || null,
      filterSchema.parse(JSON.parse(query.filter)),
    );
  });
  app.get("/api/bookmarks", async () => service.catalog.bookmarks());
  app.post("/api/bookmarks", async (request) => {
    const body = z
      .object({
        kind: z.enum(["artist", "album", "track"]),
        id: z.string().max(1000),
        bookmarked: z.boolean(),
      })
      .strict()
      .parse(request.body);
    service.catalog.setBookmark(
      body.kind as BookmarkKind,
      body.id,
      body.bookmarked,
    );
    return service.catalog.bookmarks();
  });
  app.post("/api/catalog-user-state", async (request) => {
    const body = z
      .object({
        kind: z.enum(["album", "track"]),
        ids: z.array(z.string().min(1).max(1000)).min(1).max(100000),
        patch: z
          .object({
            rating: z.number().int().min(1).max(5).nullable().optional(),
            viewed: z.boolean().optional(),
          })
          .strict()
          .refine((patch) => Object.keys(patch).length > 0),
      })
      .strict()
      .parse(request.body);
    service.catalog.setUserState(
      body.kind,
      body.ids,
      body.patch as CatalogUserStatePatch,
    );
    return { ok: true as const };
  });
  app.post("/api/libraries", async (request) => {
    const body = z
      .object({
        name: z.string().max(100).default(""),
        path: z.string().min(1).max(32000),
      })
      .parse(request.body);
    return service.addLibrary(body.name, body.path);
  });
  app.post("/api/libraries/:id/rename", async (request) => {
    const body = z
      .object({ name: z.string().trim().min(1).max(100) })
      .strict()
      .parse(request.body);
    return service.renameLibrary(idParam.parse(request.params).id, body.name);
  });
  app.post("/api/libraries/:id/remove", async (request) =>
    service.removeLibrary(idParam.parse(request.params).id),
  );
  app.post("/api/libraries/scan", async (request) =>
    service.scanAll(
      z.object({ force: z.boolean().default(false) }).parse(request.body || {})
        .force,
    ),
  );
  app.post("/api/libraries/:id/scan", async (request) =>
    service.scan(
      idParam.parse(request.params).id,
      z.object({ force: z.boolean().default(false) }).parse(request.body || {})
        .force,
    ),
  );
  app.get("/api/tracks", async (request) => {
    const q = pageSchema.parse(request.query);
    return service.catalog.tracks(
      filterSchema.parse(JSON.parse(q.filter)),
      q.offset,
      q.limit,
    );
  });
  app.post("/api/track-ids", async (request) => {
    const filter = filterSchema.parse(request.body);
    return service.catalog.trackIdResult(filter);
  });
  app.get("/api/albums", async (request) => {
    const q = pageSchema.parse(request.query);
    return service.catalog.albums(
      filterSchema.parse(JSON.parse(q.filter)),
      q.offset,
      q.limit,
    );
  });
  app.post("/api/albums/merge-context", async (request) => {
    const { albumIds } = z
      .object({
        albumIds: z.array(z.string().min(1)).min(2).max(10000),
      })
      .strict()
      .parse(request.body);
    if (new Set(albumIds).size < 2)
      throw new Error("Выберите как минимум два разных альбома");
    return service.catalog.albumMergeContext(albumIds);
  });
  app.get("/api/genres", async (request) => {
    const q = pageSchema.parse(request.query);
    return service.catalog.genres(filterSchema.parse(JSON.parse(q.filter)));
  });
  app.get("/api/facet-relevance", async (request) => {
    const q = pageSchema.parse(request.query);
    return service.catalog.facetRelevance(
      filterSchema.parse(JSON.parse(q.filter)),
    );
  });
  app.get("/api/artists", async (request) => {
    const q = artistPageQuerySchema.parse(request.query);
    return service.catalog.artists(
      filterSchema.parse(JSON.parse(q.filter)),
      q.offset,
      q.limit,
      q.sort,
    );
  });
  app.post("/api/artist-folders", async (request) => {
    const body = z
      .object({ artists: z.array(z.string()).min(1).max(500) })
      .strict()
      .parse(request.body);
    return service.catalog.artistFolders([...new Set(body.artists)]);
  });
  app.get("/api/quick-search", async (request) => {
    const query = quickSearchSchema.parse(request.query);
    return service.catalog.quickSearch(query.query, query.limit);
  });
  app.get("/api/filter-validity", async (request) => {
    const q = pageSchema.parse(request.query);
    const filter = filterSchema.parse(JSON.parse(q.filter));
    return service.catalog.filterValidity(filter);
  });
  app.get(
    "/api/tracks/:id",
    async (request, reply) =>
      service.catalog.track(idParam.parse(request.params).id) ||
      reply.code(404).send({ error: "Трек не найден" }),
  );
  app.get("/api/tracks/:id/lyrics", async (request) => {
    const id = idParam.parse(request.params).id;
    const track = service.catalog.track(id);
    if (!track) throw notFound("Трек не найден");
    const local = service.catalog.localLyrics(id);
    let embedded: string | null = null;
    let readable = track.available;
    if (track.available) {
      const file = path.join(
        service.catalog.library(track.libraryId).path,
        track.relativePath,
      );
      try {
        await service.safePath(file);
        embedded = await readEmbeddedLyrics(file);
      } catch (error) {
        if (local === null) throw error;
        readable = false;
      }
    }
    return {
      local,
      embedded,
      writable:
        readable &&
        ["mp3", "flac"].includes(track.format) &&
        service.capabilities.writableFormats.includes(track.format),
    };
  });
  app.post("/api/tracks/:id/lyrics", async (request) => {
    const id = idParam.parse(request.params).id;
    if (!service.catalog.track(id)) throw notFound("Трек не найден");
    const { text } = z
      .object({ text: lyricsTextSchema })
      .strict()
      .parse(request.body);
    service.catalog.saveLocalLyrics(id, text);
    return { ok: true };
  });
  app.post("/api/lyrics/search", async (request) => {
    const { artist, title } = lyricsSearchSchema.parse(request.body);
    return lyricsSearch.search(artist, title);
  });
  app.post("/api/tracks/:id/lyrics/auto", async (request) => {
    z.object({}).strict().parse(request.body);
    return automaticLyrics.open(idParam.parse(request.params).id);
  });
  app.post("/api/tracks/:id/lyrics/fill", async (request) => {
    const { text } = z
      .object({
        text: lyricsTextSchema.refine((value) => Boolean(value.trim())),
      })
      .strict()
      .parse(request.body);
    return automaticLyrics.fill(idParam.parse(request.params).id, text);
  });
  app.post("/api/explorer", async (request) => {
    const body = z
      .object({
        kind: z.enum(["album", "track", "library", "folder"]),
        id: z.string().min(1).max(100).optional(),
        libraryId: z.string().min(1).max(100).optional(),
        relativePath: z.string().min(1).max(32000).optional(),
      })
      .strict()
      .parse(request.body);
    if (
      (body.kind === "folder" && (!body.libraryId || !body.relativePath)) ||
      (body.kind === "library" && !body.libraryId) ||
      ((body.kind === "album" || body.kind === "track") && !body.id)
    )
      throw badRequest("Некорректная цель Проводника");
    if (
      body.relativePath &&
      (path.isAbsolute(body.relativePath) ||
        path.normalize(body.relativePath) !== body.relativePath ||
        body.relativePath.split(path.sep).includes(".."))
    )
      throw badRequest("Некорректный путь папки");
    if (body.kind === "library" || body.kind === "folder") {
      const library = service.catalog.library(body.libraryId!);
      if (!library.available) throw conflict("Библиотека недоступна");
      if (
        body.kind === "folder" &&
        !service.catalog.hasFolder(library.id, body.relativePath!)
      )
        throw notFound("Папка не найдена");
      const directory =
        body.kind === "folder"
          ? path.join(library.path, body.relativePath!)
          : library.path;
      await service.safePath(directory, false, false, body.kind === "library");
      await openExplorer({ directory });
      return { ok: true };
    }
    const track =
      body.kind === "track"
        ? service.catalog.track(body.id!)
        : service.catalog.firstAlbumTrack(body.id!);
    if (!track || !track.available)
      throw notFound(
        body.kind === "track" ? "Трек не найден" : "Альбом не найден",
      );
    const library = service.catalog.library(track.libraryId);
    if (!library.available) throw conflict("Библиотека недоступна");
    const file = path.join(library.path, track.relativePath);
    await service.safePath(file);
    await openExplorer(
      body.kind === "track"
        ? { directory: path.dirname(file), selectFile: file }
        : { directory: path.dirname(file) },
    );
    return { ok: true };
  });
  app.get("/api/covers/:id", async (request, reply) => {
    const id = z
      .object({ id: z.string().regex(/^[a-f0-9]{64}\.(jpg|png)$/) })
      .parse(request.params).id;
    const current = path.join(service.dataDir, "covers", id);
    const historical = path.join(service.dataDir, "pulse-covers", id);
    const file = existsSync(current)
      ? current
      : existsSync(historical)
        ? historical
        : path.join(`${historical}.archive`, "image");
    if (!existsSync(file)) return reply.code(404).send();
    return reply
      .header("Cache-Control", "private, max-age=86400")
      .type(id.endsWith(".png") ? "image/png" : "image/jpeg")
      .send(createReadStream(file));
  });
  app.get("/api/albums/:id/cover-directory", async (request) => {
    const albumId = idParam.parse(request.params).id;
    const track = service.catalog.firstAlbumTrack(albumId);
    if (!track) throw notFound("Альбом не найден");
    const library = service.catalog.library(track.libraryId);
    if (!library.available) throw conflict("Библиотека недоступна");
    const directory = path.dirname(path.join(library.path, track.relativePath));
    await service.safePath(directory);
    return { directory };
  });
  app.post("/api/covers/normalize-webp", async (request) => {
    const body = z
      .object({ data: z.string().min(1).max(14_000_000) })
      .parse(request.body);
    return normalizeWebpCover(Buffer.from(body.data, "base64"));
  });
  app.get("/api/audio/:id", async (request, reply) => {
    const id = idParam.parse(request.params).id;
    if (blocked.has(id))
      return reply.code(409).send({ error: "Файл обрабатывается" });
    const track = service.catalog.track(id);
    if (!track || !track.available)
      return reply.code(404).send({ error: "Трек недоступен" });
    const file = path.join(
      service.catalog.library(track.libraryId).path,
      track.relativePath,
    );
    await service.safePath(file);
    const { size } = await stat(file);
    let range;
    try {
      range = rangeFor(request.headers.range, size);
    } catch {
      return reply.code(416).header("Content-Range", `bytes */${size}`).send();
    }
    reply.header("Accept-Ranges", "bytes");
    reply.type(
      (
        {
          mp3: "audio/mpeg",
          flac: "audio/flac",
          m4a: "audio/mp4",
          aac: "audio/aac",
          wav: "audio/wav",
          ogg: "audio/ogg",
          oga: "audio/ogg",
          opus: "audio/ogg",
        } as Record<string, string>
      )[track.format] || "application/octet-stream",
    );
    if (range)
      reply
        .code(206)
        .header("Content-Range", `bytes ${range.start}-${range.end}/${size}`)
        .header("Content-Length", range.end - range.start + 1);
    else reply.header("Content-Length", size);
    const stream = createReadStream(file, range || {});
    if (!streams.has(id)) streams.set(id, new Set());
    streams.get(id)!.add(stream);
    stream.on("close", () => {
      streams.get(id)?.delete(stream);
      if (!streams.get(id)?.size) streams.delete(id);
    });
    reply.raw.on("close", () => stream.destroy());
    return reply.send(stream);
  });
  service.closeStreams = async (ids) => {
    for (const id of ids) blocked.add(id);
    service.publishEvent({ type: "operation-start", trackIds: ids });
    await Promise.all(
      ids.flatMap((id) =>
        [...(streams.get(id) || [])].map(
          (stream) =>
            new Promise<void>((resolve) => {
              stream.once("close", resolve);
              stream.destroy();
            }),
        ),
      ),
    );
  };
  service.onChange((event) => {
    if (event.type === "operation-finished") blocked.clear();
  });
  app.get("/api/events", (request, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    eventConnections.add(reply.raw);
    reply.raw.write(": connected\n\n");
    const send = (event: ServiceEvent) => {
      if (!reply.raw.destroyed)
        reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    service.onChange(send);
    const heartbeat = setInterval(
      () => reply.raw.write(": heartbeat\n\n"),
      15000,
    );
    reply.raw.on("close", () => {
      clearInterval(heartbeat);
      service.offChange(send);
      eventConnections.delete(reply.raw);
    });
  });
  app.get("/api/jobs", async () => service.catalog.jobs());
  app.get("/api/playlists", async () => service.catalog.playlists());
  app.post("/api/playlists", async (request) => {
    const { name } = z
      .object({ name: z.string().trim().min(1).max(100) })
      .strict()
      .parse(request.body);
    return service.catalog.createPlaylist(name);
  });
  app.get("/api/playlists/:id", async (request) =>
    service.catalog.playlist(idParam.parse(request.params).id),
  );
  app.post("/api/playlists/:id", async (request) => {
    const id = idParam.parse(request.params).id;
    const body = z
      .object({
        name: z.string().trim().min(1).max(100).optional(),
      })
      .strict()
      .parse(request.body);
    const result = service.catalog.updatePlaylist(id, body);
    service.schedulePlaylistSync(id);
    return result;
  });
  app.delete("/api/playlists/:id", async (request) => {
    const id = idParam.parse(request.params).id;
    const { cleanup } = z
      .object({ cleanup: z.coerce.boolean().default(false) })
      .parse(request.query);
    await service.deletePlaylist(id, cleanup);
    return { ok: true as const };
  });
  app.post("/api/playlists/:id/entries", async (request) =>
    service.addPlaylistEntries(
      idParam.parse(request.params).id,
      playlistEntryInputSchema.parse(request.body),
    ),
  );
  app.delete("/api/playlists/:id/entries/:entryId", async (request) => {
    const { id, entryId } = z
      .object({
        id: z.string().min(1).max(100),
        entryId: z.string().min(1).max(100),
      })
      .parse(request.params);
    const result = service.catalog.removePlaylistEntry(id, entryId);
    service.schedulePlaylistSync(id);
    return result;
  });
  app.post("/api/playlists/:id/reorder", async (request) => {
    const id = idParam.parse(request.params).id;
    const { entryIds } = z
      .object({ entryIds: z.array(z.string().min(1).max(100)).max(100000) })
      .strict()
      .parse(request.body);
    const result = service.catalog.reorderPlaylistEntries(id, entryIds);
    service.schedulePlaylistSync(id);
    return result;
  });
  app.get("/api/playlists/:id/tracks", async (request) => {
    const id = idParam.parse(request.params).id;
    const query = z
      .object({
        offset: z.coerce.number().int().nonnegative().default(0),
        limit: z
          .union([z.literal("all"), z.coerce.number().int().min(1).max(5000)])
          .default(200),
      })
      .parse(request.query);
    return service.catalog.playlistTracks(
      id,
      query.offset,
      query.limit === "all" ? Number.MAX_SAFE_INTEGER : query.limit,
    );
  });
  app.get("/api/playlists/:id/sync", async (request) =>
    service.catalog.playlistSyncSettings(idParam.parse(request.params).id),
  );
  app.post("/api/playlists/:id/sync/settings", async (request) => {
    const id = idParam.parse(request.params).id;
    const body = z
      .object({
        targetPath: z.string().max(32000).nullable(),
        templateId: z.string().min(1).max(100),
        autoSync: z.boolean(),
        cleanupOld: z.boolean().optional(),
      })
      .strict()
      .parse(request.body);
    return service.updatePlaylistSyncSettings(id, body);
  });
  app.post("/api/playlists/:id/sync", async (request) =>
    service.syncPlaylist(idParam.parse(request.params).id),
  );
  app.post("/api/playlists/:id/export", async (request) => {
    const id = idParam.parse(request.params).id;
    const body = z
      .object({
        format: playlistExportFormatSchema,
        destination: z.string().min(1).max(32000),
        source: z.enum(["libraries", "sync"]),
      })
      .strict()
      .parse(request.body);
    return service.exportPlaylist(id, body);
  });
  app.post("/api/playlist-import/preview", async (request) => {
    const { path: file } = z
      .object({ path: z.string().min(1).max(32000) })
      .strict()
      .parse(request.body);
    return service.previewPlaylistImport(file);
  });
  app.post("/api/playlist-import", async (request) => {
    const body = z
      .object({
        path: z.string().min(1).max(32000),
        name: z.string().trim().min(1).max(100).optional(),
      })
      .strict()
      .parse(request.body);
    return service.importPlaylist(body.path, body.name);
  });
  app.get("/api/path-templates", async () => service.catalog.pathTemplates());
  app.post("/api/path-templates", async (request) => {
    const body = z
      .object({
        id: z.string().min(1).max(100).optional(),
        name: z.string().trim().min(1).max(100),
        directories: z.array(pathTemplatePatternSchema).min(1).max(8),
        fileName: pathTemplatePatternSchema,
      })
      .strict()
      .parse(request.body);
    const saved = service.catalog.savePathTemplate(body);
    for (const playlistId of service.catalog.autoSyncPlaylistIds())
      service.schedulePlaylistSync(playlistId);
    return saved;
  });
  app.delete("/api/path-templates/:id", async (request) => {
    service.catalog.deletePathTemplate(idParam.parse(request.params).id);
    return { ok: true as const };
  });
  app.post("/api/metadata/encoding/analyze", async (request) => {
    const { selection } = z
      .object({ selection: selectionSchema })
      .strict()
      .parse(request.body);
    return analyzeTagEncoding(service, selection);
  });
  app.post("/api/selection-summary", async (request) => {
    const selection = selectionSchema.parse(request.body);
    const tracks = service.catalog.selected(selection);
    const fields: Record<string, { mixed: boolean; value: unknown }> = {};
    for (const key of [
      "title",
      "artists",
      "albumTitle",
      "albumArtists",
      "genres",
      "year",
      "trackNumber",
      "discNumber",
    ] as const) {
      const value = tracks[0]?.[key] ?? null;
      fields[key] = {
        value,
        mixed: tracks.some(
          (t) => JSON.stringify(t[key]) !== JSON.stringify(value),
        ),
      };
    }
    return {
      count: tracks.length,
      formats: [...new Set(tracks.map((t) => t.format))],
      fields,
      musicBrainz: service.musicBrainz.context(selection),
    };
  });
  app.post("/api/metadata/musicbrainz/search", async (request) => {
    const body = z
      .object({
        selection: selectionSchema,
        title: z.string().max(1000),
        artist: z.string().max(1000).default(""),
      })
      .strict()
      .parse(request.body);
    return service.musicBrainz.search(body.selection, {
      title: body.title,
      artist: body.artist,
    });
  });
  app.post("/api/metadata/musicbrainz/proposal", async (request) => {
    const body = z
      .object({
        selection: selectionSchema,
        releaseId: z.string().uuid(),
        recordingId: z.string().uuid().optional(),
      })
      .strict()
      .parse(request.body);
    return service.musicBrainz.proposal(
      body.selection,
      body.releaseId,
      body.recordingId,
    );
  });
  app.get("/api/metadata/musicbrainz/thumbnail/:id", async (request, reply) => {
    const id = z.object({ id: z.string().uuid() }).parse(request.params).id;
    const image = await service.musicBrainz.thumbnail(id);
    if (!image) return reply.code(404).send();
    return reply
      .header("Cache-Control", "private, max-age=86400")
      .type(image.mime)
      .send(image.data);
  });
  app.get("/api/operations", async () =>
    service.catalog
      .visibleHistory()
      .slice(0, 100)
      .map((o) => ({
        id: o.id,
        kind: o.kind,
        createdAt: o.createdAt,
        status: o.status,
        total: o.items.length,
        completed: o.items.filter((i) => i.phase === "done").length,
        errors: o.items
          .filter((i) => i.error)
          .map((i) => `${i.title}: ${i.error}`),
        recoverable: o.recoverable,
        intent: o.intent,
        deletable: o.deletable,
      })),
  );
  app.get("/api/operations/history", async () =>
    service.catalog.historyStats(),
  );
  app.delete("/api/operations/history", async (request) => {
    const { scope } = z
      .object({
        scope: z.enum(["all", "successful"]).default("all"),
      })
      .strict()
      .parse(request.query);
    return service.catalog.clearHistory(scope);
  });
  app.delete("/api/operations/:id/history", async (request) =>
    service.catalog.clearHistory("all", idParam.parse(request.params).id),
  );
  app.get("/api/operations/:id", async (request) =>
    service.catalog.operation(idParam.parse(request.params).id),
  );
  app.post("/api/operations/preview", async (request) => {
    const body = z
      .object({
        kind: z.enum(["move", "trash", "tags"]),
        selection: selectionSchema,
        targetLibraryId: z.string().optional(),
        patch: tagPatchSchema.optional(),
        itemPatches: z
          .record(z.string().min(1).max(100), perTrackTagPatchSchema)
          .optional(),
        coverId: z
          .string()
          .regex(/^[a-f0-9]{64}\.(jpg|png)$/)
          .optional(),
        coverTrackIds: z.array(z.string()).max(100000).optional(),
        companions: z.boolean().default(true),
        folderRoots: z
          .array(
            z
              .object({
                libraryId: z.string().min(1).max(100),
                relativePath: z.string().min(1).max(32000),
              })
              .strict(),
          )
          .max(10000)
          .optional(),
        intent: z.enum(["album-merge"]).optional(),
      })
      .parse(request.body);
    if (body.patch?.cover && body.coverId)
      throw new Error("Выберите только один источник обложки");
    if (body.coverId) {
      const file = path.join(service.dataDir, "covers", body.coverId);
      if (!existsSync(file)) throw new Error("Обложка больше недоступна");
      const data = await readFile(file);
      body.patch = {
        ...(body.patch || {}),
        cover: {
          data: data.toString("base64"),
          mime: body.coverId.endsWith(".png") ? "image/png" : "image/jpeg",
        },
      };
    }
    if (body.patch?.cover) {
      const b = Buffer.from(body.patch.cover.data, "base64");
      const png = b
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      const jpeg = b[0] === 255 && b[1] === 216 && b[2] === 255;
      if (
        b.length > 10 * 1024 * 1024 ||
        !(png || jpeg) ||
        (png ? "image/png" : "image/jpeg") !== body.patch.cover.mime
      )
        throw new Error("Выберите JPEG или PNG размером до 10 МБ");
    }
    return service.preview(
      body.kind,
      body.selection,
      body.targetLibraryId,
      body.patch,
      body.companions,
      body.itemPatches,
      body.coverId ? body.coverTrackIds : undefined,
      body.folderRoots,
      body.intent,
    );
  });
  app.post("/api/operations/:id/execute", async (request) =>
    service.execute(idParam.parse(request.params).id),
  );
  app.post("/api/operations/:id/retry", async (request) =>
    service.retry(idParam.parse(request.params).id),
  );
  app.post("/api/operations/:id/restore", async (request) =>
    service.previewRestore(idParam.parse(request.params).id),
  );
  app.post("/api/queue", async (request) => {
    const input = z
      .union([
        z.object({ filter: filterSchema, startId: z.string().optional() }),
        z.object({ albumId: z.string(), startId: z.string().optional() }),
        z.object({ pulseAlbumId: z.string().min(1).max(500) }),
        z.object({
          playlistId: z.string(),
          startId: z.string().optional(),
          startEntryId: z.string().optional(),
        }),
      ])
      .parse(request.body);
    const body =
      "pulseAlbumId" in input
        ? {
            albumId: service.catalog.pulse.playbackAlbumKey(input.pulseAlbumId),
          }
        : input;
    const items =
      "playlistId" in body
        ? service.catalog.playlistQueueItems(body.playlistId)
        : undefined;
    const result =
      "playlistId" in body
        ? {
            trackIds: items!.map((item) => item.trackId),
            total: items!.length,
            truncated: false,
          }
        : "albumId" in body
          ? service.catalog.trackIdResult({
              ...emptyFilter,
              albumIds: [body.albumId],
            })
          : service.catalog.trackIdResult(body.filter);
    const { trackIds: ids } = result;
    const position =
      "startEntryId" in body && body.startEntryId
        ? items!.findIndex(
            (item) =>
              item.entryId === body.startEntryId &&
              (!body.startId || item.trackId === body.startId),
          )
        : body.startId
          ? ids.indexOf(body.startId)
          : 0;
    if (position < 0 || !ids.length)
      throw conflict(
        "albumId" in body
          ? "В альбоме нет доступных треков"
          : "playlistId" in body
            ? "В плейлисте нет доступных треков"
            : "Трек больше не входит в результат",
      );
    const id = randomUUID();
    service.catalog.saveQueue(
      id,
      new Date().toISOString(),
      ids,
      "playlistId" in body
        ? {
            playlistId: body.playlistId,
            entryIds: items!.map((item) => item.entryId),
          }
        : undefined,
    );
    return {
      id,
      position,
      total: ids.length,
      sourceTotal: result.total,
      truncated: result.truncated,
      ...("playlistId" in body
        ? { playlistId: body.playlistId, entryId: items![position].entryId }
        : {}),
      track: service.catalog.track(ids[position]),
    };
  });
  app.get("/api/queue/:id", async (request) => {
    const id = idParam.parse(request.params).id;
    const position = z
      .object({ position: z.coerce.number().int().min(0).max(100000) })
      .parse(request.query).position;
    const snapshot = service.catalog.queueSnapshot(id);
    if (!snapshot) throw new Error("Очередь больше недоступна");
    const ids = snapshot.trackIds;
    return {
      id,
      position,
      total: ids.length,
      ...(snapshot.playlistId ? { playlistId: snapshot.playlistId } : {}),
      ...(snapshot.entryIds?.[position]
        ? { entryId: snapshot.entryIds[position] }
        : {}),
      track: ids[position]
        ? service.catalog.track(ids[position]) || null
        : null,
    };
  });
  app.get("/api/queue/:id/album-block", async (request) => {
    const id = idParam.parse(request.params).id;
    const query = z
      .object({
        position: z.coerce.number().int().min(0).max(100000).optional(),
        albumKey: z.string().min(1).optional(),
        fallbackPosition: z.coerce.number().int().min(0).max(100000).optional(),
      })
      .refine(({ position, albumKey }) => position !== undefined || albumKey, {
        message: "Укажите позицию или альбом",
      })
      .parse(request.query);
    const ids = service.catalog.queueTrackIds(id);
    if (!ids) throw new Error("Очередь больше недоступна");

    const blocks: { position: number; albumKey: string; tracks: Track[] }[] =
      [];
    for (const [position, trackId] of ids.entries()) {
      const track = service.catalog.track(trackId);
      if (!track) continue;
      const previous = blocks.at(-1);
      if (previous?.albumKey === track.albumKey) previous.tracks.push(track);
      else blocks.push({ position, albumKey: track.albumKey, tracks: [track] });
    }
    if (!blocks.length) throw notFound("В очереди нет доступных треков");

    let blockIndex =
      query.albumKey === undefined
        ? blocks.findIndex((block, index) => {
            const nextPosition = blocks[index + 1]?.position ?? ids.length;
            return (
              query.position! >= block.position &&
              query.position! < nextPosition
            );
          })
        : blocks.findIndex((block) => block.albumKey === query.albumKey);
    if (blockIndex < 0 && query.fallbackPosition !== undefined)
      blockIndex = blocks.findIndex((block, index) => {
        const nextPosition = blocks[index + 1]?.position ?? ids.length;
        return (
          query.fallbackPosition! >= block.position &&
          query.fallbackPosition! < nextPosition
        );
      });
    if (blockIndex < 0) throw notFound("Альбом больше не входит в очередь");

    const block = blocks[blockIndex];
    return {
      id,
      position: block.position,
      totalBlocks: blocks.length,
      blocks: blocks.map((item) => ({
        position: item.position,
        albumKey: item.albumKey,
        title: item.tracks[0].albumTitle || "Без альбома",
      })),
      previousPosition:
        blocks.length > 1
          ? blocks[(blockIndex - 1 + blocks.length) % blocks.length].position
          : null,
      nextPosition:
        blocks.length > 1
          ? blocks[(blockIndex + 1) % blocks.length].position
          : null,
      tracks: block.tracks,
    };
  });
  const clientDir = fileURLToPath(new URL("../client", import.meta.url));
  registerPulseRoutes(app, service.catalog.pulse);
  if (existsSync(path.join(clientDir, "index.html")))
    await app.register(staticFiles, { root: clientDir });
  app.addHook("preClose", async () => {
    for (const connection of eventConnections) connection.end();
    for (const list of streams.values())
      for (const stream of list) stream.destroy();
  });
  app.addHook("onClose", async () => {
    scanScheduler.stop();
    for (const list of streams.values())
      for (const stream of list) stream.destroy();
    await service.close();
  });
  return { app, service, scanScheduler, allowLocalPort };
}
