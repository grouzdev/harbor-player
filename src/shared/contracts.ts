import { z } from "zod";

export interface Library {
  id: string;
  name: string;
  path: string;
  available: boolean;
  lastScan: string | null;
  trackCount: number;
}
export interface LibraryFolder {
  relativePath: string;
  name: string;
  trackCount: number;
  hasChildren: boolean;
}
export interface ArtistFolder {
  libraryId: string;
  relativePath: string;
  trackCount: number;
}
export interface FolderMoveRoot {
  libraryId: string;
  relativePath: string;
}
export interface Track {
  id: string;
  libraryId: string;
  relativePath: string;
  title: string;
  artists: string[];
  albumTitle: string;
  albumArtists: string[];
  albumKey: string;
  rating: number | null;
  albumRating: number | null;
  albumViewed: boolean;
  albumFormats?: string[];
  /** Unique non-empty genres found across all available tracks of this album. */
  albumGenres?: string[];
  genres: string[];
  year: number | null;
  trackNumber: number | null;
  discNumber: number | null;
  duration: number;
  format: string;
  size: number;
  mtimeMs: number;
  coverId: string | null;
  missingTagFields?: TagField[];
  musicBrainzRecordingId?: string | null;
  musicBrainzReleaseId?: string | null;
  musicBrainzReleaseGroupId?: string | null;
  available: boolean;
}
export interface Album {
  id: string;
  title: string;
  artists: string[];
  year: number | null;
  coverId: string | null;
  trackCount: number;
  rating: number | null;
  viewed: boolean;
}
export type AlbumPage = Page<Album>;
export interface AlbumMergeSource {
  albumId: string;
  title: string;
  albumArtists: string[];
  year: number | null;
  coverId: string | null;
  trackCount: number;
  formats: string[];
  musicBrainzReleaseIds: string[];
}
export interface AlbumMergeContext {
  compatible: boolean;
  blockers: string[];
  library: { id: string; name: string } | null;
  relativeFolder: string | null;
  trackCount: number;
  sources: AlbumMergeSource[];
}
export interface QuickSearchFacet {
  name: string;
  count: number;
}
export interface QuickSearchResults {
  genres: QuickSearchFacet[];
  artists: QuickSearchFacet[];
  albums: Album[];
  tracks: Track[];
}
export type BookmarkKind = "artist" | "album" | "track";
export type UserStateKind = "album" | "track";
export interface CatalogUserStatePatch {
  rating?: 1 | 2 | 3 | 4 | 5 | null;
  viewed?: boolean;
}
export interface CatalogBookmark {
  kind: BookmarkKind;
  id: string;
}
export interface Page<T> {
  items: T[];
  total: number;
  offset: number;
}
export const artistSortSchema = z.enum(["alphabetical", "recent"]);
export type ArtistSort = z.infer<typeof artistSortSchema>;
export interface ArtistFacet {
  name: string;
  count: number;
  /** Newest matching album's original index date. Only returned in recent mode. */
  latestAlbumAddedAt?: string | null;
}
export interface ArtistPage extends Page<ArtistFacet> {
  /** Average number of artists in each visible letter or # group. */
  averageGroupSize?: number;
}
export interface FacetRelevance {
  libraryIds: string[];
  genres: string[];
  artists: string[];
  folders: { libraryId: string; relativePath: string }[];
}
export interface FilterValidity {
  genres: string[];
  artists: string[];
  albumIds: string[];
}
export const filterSchema = z.object({
  libraryIds: z.array(z.string()).max(100).default([]),
  folders: z
    .array(
      z
        .object({
          libraryId: z.string().min(1).max(100),
          relativePath: z.string().min(1).max(32000),
        })
        .strict(),
    )
    .max(100)
    .default([]),
  genres: z.array(z.string()).max(500).default([]),
  artists: z.array(z.string()).max(500).default([]),
  albumIds: z.array(z.string()).max(10000).default([]),
  search: z.string().max(300).default(""),
  bookmarksOnly: z.boolean().default(false),
  recentlyAddedDays: z.number().int().min(1).max(30).nullable().default(null),
  albumRatingMin: z.number().int().min(1).max(5).nullable().default(null),
  albumRatingMax: z.number().int().min(1).max(5).nullable().default(null),
  albumUnrated: z.boolean().default(false),
  albumViewed: z.enum(["all", "unviewed", "viewed"]).default("all"),
  trackRatingMin: z.number().int().min(1).max(5).nullable().default(null),
  trackRatingMax: z.number().int().min(1).max(5).nullable().default(null),
  trackUnrated: z.boolean().default(false),
});
export type CatalogFilter = z.infer<typeof filterSchema>;
export const tagPatchSchema = z
  .object({
    title: z.string().max(1000).optional(),
    artists: z.array(z.string().max(500)).max(100).optional(),
    albumTitle: z.string().max(1000).optional(),
    albumArtists: z.array(z.string().max(500)).max(100).optional(),
    genres: z.array(z.string().max(200)).max(100).optional(),
    year: z.number().int().min(0).max(9999).nullable().optional(),
    trackNumber: z.number().int().min(0).max(99999).nullable().optional(),
    discNumber: z.number().int().min(0).max(9999).nullable().optional(),
    lyrics: z.string().max(100_000).optional(),
    cover: z
      .object({
        data: z.string().max(14_000_000),
        mime: z.enum(["image/jpeg", "image/png"]),
      })
      .nullable()
      .optional(),
  })
  .strict();
export type TagPatch = z.infer<typeof tagPatchSchema>;
export type TagField = keyof TagPatch;
export const perTrackTagPatchSchema = tagPatchSchema.omit({ cover: true });
export type PerTrackTagPatch = z.infer<typeof perTrackTagPatchSchema>;
export const selectionSchema = z.union([
  z.object({ trackIds: z.array(z.string()).min(1).max(100000) }).strict(),
  z
    .object({
      filter: filterSchema,
      excludeTrackIds: z.array(z.string()).max(100000).optional(),
    })
    .strict(),
]);
export type Selection = z.infer<typeof selectionSchema>;
export type OperationKind = "move" | "trash" | "tags" | "restore";
export const operationItemSchema = z
  .object({
    id: z.string(),
    trackId: z.string().nullable(),
    source: z.string(),
    destination: z.string(),
    size: z.number(),
    mtimeMs: z.number(),
    hash: z.string(),
    title: z.string(),
    error: z.string().optional(),
    phase: z.enum([
      "preview",
      "prepared",
      "copied",
      "done",
      "error",
      "interrupted",
    ]),
    companion: z.boolean().optional(),
    directory: z.boolean().optional(),
    result: z.string().optional(),
    before: z.record(z.string(), z.unknown()).optional(),
    patch: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();
export type OperationItem = z.infer<typeof operationItemSchema>;
export const operationPreviewSchema = z
  .object({
    id: z.string(),
    kind: z.enum(["move", "trash", "tags", "restore"]),
    createdAt: z.string(),
    status: z.enum(["preview", "running", "done", "interrupted"]),
    items: z.array(operationItemSchema),
    patch: tagPatchSchema.optional(),
    coverTrackIds: z.array(z.string()).optional(),
    lyricsOnlyIfMissing: z.boolean().optional(),
    targetLibraryId: z.string().optional(),
    restoreOf: z.string().optional(),
    recoverable: z.boolean().optional(),
    intent: z.enum(["album-merge"]).optional(),
  })
  .strict();
export type OperationPreview = z.infer<typeof operationPreviewSchema>;
export const jobSchema = z
  .object({
    id: z.string(),
    kind: z.enum(["scan", "operation", "library", "playlist-sync"]),
    label: z.string(),
    status: z.enum(["queued", "running", "done", "error"]),
    completed: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    errors: z.array(z.string()),
    createdAt: z.string(),
    operationId: z.string().optional(),
  })
  .strict();
export type Job = z.infer<typeof jobSchema>;
export type OperationRetryResult =
  | { action: "resume"; job: Job }
  | { action: "preview"; preview: OperationPreview };
export interface Capabilities {
  writableFormats: string[];
  verificationDate: string | null;
}
export interface SelectionSummary {
  count: number;
  formats: string[];
  fields: Record<
    string,
    { mixed: boolean; value: string | string[] | number | null }
  >;
  musicBrainz: MusicBrainzSearchContext;
}

export interface MusicBrainzSearchContext {
  supported: boolean;
  mode: "track" | "album" | null;
  title: string;
  artist: string;
  reason?: string;
}
export interface MusicBrainzCandidate {
  id: string;
  releaseId: string;
  recordingId?: string;
  title: string;
  artists: string[];
  date: string | null;
  country: string | null;
  status: string | null;
  formats: string[];
  discCount: number;
  trackCount: number;
  score: number;
  thumbnailUrl: string;
}
export interface MetadataProposalItem {
  trackId: string;
  title: string;
  patch?: PerTrackTagPatch;
  missingFields: TagField[];
  changedFields: TagField[];
  match: "position" | "title-duration" | "order" | "recording" | "none";
  warning?: string;
}
export interface MetadataProposal {
  releaseId: string;
  recordingId?: string;
  releaseTitle: string;
  items: MetadataProposalItem[];
  cover?: {
    id: string;
    source: "release" | "release-group";
    warning?: string;
  };
}
export interface OperationSummary {
  id: string;
  kind: OperationKind;
  createdAt: string;
  status: OperationPreview["status"];
  total: number;
  completed: number;
  errors: string[];
  recoverable?: boolean;
  intent?: "album-merge";
  deletable?: boolean;
}
export interface OperationHistoryStats {
  total: number;
  successful: number;
  removable: number;
  active: number;
}
export interface OperationHistoryRemoval {
  removed: number;
  skippedActive: number;
}
export const emptyFilter: CatalogFilter = {
  libraryIds: [],
  folders: [],
  genres: [],
  artists: [],
  albumIds: [],
  search: "",
  bookmarksOnly: false,
  recentlyAddedDays: null,
  albumRatingMin: null,
  albumRatingMax: null,
  albumUnrated: false,
  albumViewed: "all",
  trackRatingMin: null,
  trackRatingMax: null,
  trackUnrated: false,
};
