import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type SetStateAction,
} from "react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { emptyFilter, type CatalogFilter } from "../shared/contracts";
import {
  emptyCatalogSession,
  type PanelPosition,
} from "../shared/workspace-session";
import { readSession, useSessionWriter } from "./workspace-session";
import {
  panelScrollResolvers,
  preservedScrollTop,
  type ViewportAnchor,
} from "./panel-scroll";

const panelIds = [
  "libraries",
  "genres",
  "artists",
  "albums",
  "tracks",
  "playlists",
] as const;
const catalogQueries = new Set([
  "libraries",
  "library-folders",
  "genres",
  "artists",
  "albums",
  "tracks",
  "playlist",
  "playlist-tracks",
]);
const panelSurface = (id: string) =>
  document.querySelector<HTMLElement>(
    `[data-panel-id="${id}"] .selection-surface`,
  );
type SearchSelectionRestore = {
  requestId: number;
  artist: string | null;
  album: string | null;
  track: string | null;
};

export type CatalogPanelId =
  "libraries" | "genres" | "artists" | "albums" | "tracks";

// A panel's context consists only of selections upstream of it.
// Keep search and catalog-wide filters when opening a new branch.
export function catalogFilterForSelection(
  filter: CatalogFilter,
  panel: CatalogPanelId,
): CatalogFilter {
  if (panel === "libraries")
    return {
      ...filter,
      libraryIds: [],
      folders: [],
      genres: [],
      artists: [],
      albumIds: [],
    };
  if (panel === "genres")
    return { ...filter, genres: [], artists: [], albumIds: [] };
  if (panel === "artists") return { ...filter, artists: [], albumIds: [] };
  if (panel === "albums") return { ...filter, albumIds: [] };
  return filter;
}

export function filterForCatalogPanel(
  filter: CatalogFilter,
  panel: CatalogPanelId,
): CatalogFilter {
  if (filter.search.trim()) return filter;
  return catalogFilterForSelection(filter, panel);
}

export function effectiveCatalogFilter(
  saved: CatalogFilter,
  search: string,
): CatalogFilter {
  return search.trim() ? { ...emptyFilter, search: search.trim() } : saved;
}

export function useCatalogBrowsing(ready = true, visible = true) {
  const queryClient = useQueryClient();
  const [initial] = useState(
    () => readSession("catalog") ?? emptyCatalogSession(),
  );
  const [savedFilter, setSavedFilter] = useState<CatalogFilter>(
    initial.savedFilter,
  );
  const [search, setSearchText] = useState(initial.search);
  const [settledSearch, setSettledSearch] = useState(initial.search.trim());
  const [selectedArtists, setSelectedArtists] = useState<string[]>(
    initial.selectedArtists,
  );
  const [selectedAlbums, setSelectedAlbums] = useState<string[]>(
    initial.selectedAlbums,
  );
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(initial.selected),
  );
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(
    initial.selectedAlbumId,
  );
  const [expandedLibraryIds, setExpandedLibraryIds] = useState<Set<string>>(
    () => new Set(initial.expandedLibraryIds),
  );
  const [expandedFolderKeys, setExpandedFolderKeys] = useState<Set<string>>(
    () => new Set(initial.expandedFolderKeys),
  );
  const isSearching = Boolean(search.trim());
  const searchPending = isSearching && settledSearch !== search.trim();
  const filter = useMemo(
    () => effectiveCatalogFilter(savedFilter, search),
    [savedFilter, search],
  );
  const snapshot = useRef<{
    selectedArtists: string[];
    selectedAlbums: string[];
    selected: Set<string>;
    selectedAlbumId: string | null;
    searchSelectedArtists: string[] | null;
    searchSelectedAlbums: string[] | null;
    searchSelectedTracks: Set<string> | null;
    expandedLibraryIds: Set<string>;
    expandedFolderKeys: Set<string>;
    positions: PanelPosition[];
    queries: { key: QueryKey; data: unknown; updatedAt: number }[];
  } | null>(
    initial.beforeSearch
      ? {
          ...initial.beforeSearch,
          selected: new Set(initial.beforeSearch.selected),
          expandedLibraryIds: new Set(initial.beforeSearch.expandedLibraryIds),
          expandedFolderKeys: new Set(initial.beforeSearch.expandedFolderKeys),
          searchSelectedTracks: initial.beforeSearch.searchSelectedTracks
            ? new Set(initial.beforeSearch.searchSelectedTracks)
            : null,
          queries: [],
        }
      : null,
  );
  const restorePositions = useRef<
    NonNullable<typeof snapshot.current>["positions"] | null
  >(initial.positions.length ? initial.positions : null);
  const pendingSearchTrackSelection = useRef<Set<string> | null>(null);
  const selectionFilter = useRef(savedFilter);
  const sessionPositions = useRef(initial.positions);
  const [navigationEpoch, setNavigationEpoch] = useState(0);
  const [searchSelectionRestore, setSearchSelectionRestore] =
    useState<SearchSelectionRestore | null>(null);
  const panelPositions = useCallback(
    (
      anchors: Partial<Record<CatalogPanelId, string>> = {},
      skipped: readonly CatalogPanelId[] = [],
      clicked?: ViewportAnchor,
    ) =>
      panelIds.flatMap((id) => {
        if (skipped.includes(id as CatalogPanelId)) return [];
        const node = panelSurface(id);
        return node
          ? [
              {
                id,
                top: node.scrollTop,
                left: node.scrollLeft,
                anchorKey:
                  clicked?.panelId === id
                    ? clicked.key
                    : anchors[id as CatalogPanelId],
                anchorY: clicked?.panelId === id ? clicked.y : undefined,
              },
            ]
          : [];
      }),
    [],
  );

  useSessionWriter("catalog", () => {
    // Never checkpoint temporary zero offsets while queries or restoration are
    // laying out. Hidden/unmounted panels retain their last visible position.
    if (ready && visible && !restorePositions.current) {
      const positions = panelPositions().filter((p) => {
        const node = panelSurface(p.id);
        if (!node?.clientHeight) return false;
        const box = node.getBoundingClientRect();
        const anchor = [
          ...node.querySelectorAll<HTMLElement>("[data-selection-key]"),
        ].find(
          (item) =>
            item.getBoundingClientRect().bottom > box.top &&
            item.getBoundingClientRect().top < box.bottom,
        );
        if (anchor) {
          p.anchorKey = anchor.dataset.selectionKey;
          p.anchorY = anchor.getBoundingClientRect().top - box.top;
        }
        return true;
      });
      sessionPositions.current = [
        ...sessionPositions.current.filter(
          (p) => !positions.some((next) => next.id === p.id),
        ),
        ...positions,
      ];
    }
    const before = snapshot.current;
    return {
      savedFilter,
      search,
      selectedArtists,
      selectedAlbums,
      selected: [...selected],
      selectedAlbumId,
      expandedLibraryIds: [...expandedLibraryIds],
      expandedFolderKeys: [...expandedFolderKeys],
      positions: restorePositions.current ?? sessionPositions.current,
      beforeSearch: before
        ? {
            selectedArtists: before.selectedArtists,
            selectedAlbums: before.selectedAlbums,
            selected: [...before.selected],
            selectedAlbumId: before.selectedAlbumId,
            expandedLibraryIds: [...before.expandedLibraryIds],
            expandedFolderKeys: [...before.expandedFolderKeys],
            positions: before.positions,
            searchSelectedArtists: before.searchSelectedArtists,
            searchSelectedAlbums: before.searchSelectedAlbums,
            searchSelectedTracks: before.searchSelectedTracks
              ? [...before.searchSelectedTracks]
              : null,
          }
        : null,
    };
  });

  useEffect(() => {
    const timer = setTimeout(() => setSettledSearch(search.trim()), 200);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (selectionFilter.current === savedFilter) return;
    selectionFilter.current = savedFilter;
    if (pendingSearchTrackSelection.current) {
      setSelected(pendingSearchTrackSelection.current);
      pendingSearchTrackSelection.current = null;
      return;
    }
    setSelected(new Set());
  }, [savedFilter]);

  const replaceFilter = useCallback((next: CatalogFilter) => {
    snapshot.current = null;
    restorePositions.current = null;
    setSearchText("");
    setSettledSearch("");
    setSavedFilter(next);
    setSelectedArtists(next.artists);
    setSelectedAlbums(next.albumIds);
    setNavigationEpoch((value) => value + 1);
  }, []);

  const setFilter = useCallback(
    (update: SetStateAction<CatalogFilter>) => {
      if (!isSearching) setSavedFilter(update);
    },
    [isSearching],
  );

  const setSearch = useCallback(
    (text: string) => {
      const nextSearching = Boolean(text.trim());
      if (nextSearching && !isSearching) {
        snapshot.current = {
          selectedArtists,
          selectedAlbums,
          selected,
          selectedAlbumId,
          searchSelectedArtists: null,
          searchSelectedAlbums: null,
          searchSelectedTracks: null,
          expandedLibraryIds,
          expandedFolderKeys,
          positions: panelPositions(),
          queries: queryClient
            .getQueryCache()
            .findAll()
            .filter(
              (query) =>
                catalogQueries.has(String(query.queryKey[0])) &&
                query.getObserversCount() > 0 &&
                query.state.data !== undefined,
            )
            .map((query) => ({
              key: query.queryKey,
              data: query.state.data,
              updatedAt: query.state.dataUpdatedAt,
            })),
        };
        setSelectedArtists([]);
        setSelectedAlbums([]);
        setSelected(new Set());
        setSelectedAlbumId(null);
      } else if (!nextSearching && isSearching && snapshot.current) {
        const saved = snapshot.current;
        for (const query of saved.queries) {
          if (queryClient.getQueryData(query.key) === undefined)
            queryClient.setQueryData(query.key, query.data, {
              updatedAt: query.updatedAt,
            });
        }
        const searchedArtists = saved.searchSelectedArtists;
        const searchedAlbums = saved.searchSelectedAlbums;
        const searchedTracks = saved.searchSelectedTracks;
        const hasSearchedArtists = Boolean(searchedArtists?.length);
        const hasSearchedAlbums = Boolean(searchedAlbums?.length);
        const hasSearchFacetSelection = hasSearchedArtists || hasSearchedAlbums;
        const hasSearchedTracks = Boolean(searchedTracks?.size);
        if (hasSearchFacetSelection) {
          pendingSearchTrackSelection.current = searchedTracks
            ? new Set(searchedTracks)
            : null;
          setSavedFilter({
            ...emptyFilter,
            artists: searchedArtists || [],
            albumIds: searchedAlbums || [],
          });
          setSelectedArtists(searchedArtists || []);
          setSelectedAlbums(searchedAlbums || []);
          setSelected(searchedTracks || new Set());
          setSelectedAlbumId(null);
          setExpandedLibraryIds(new Set());
          setExpandedFolderKeys(new Set());
          restorePositions.current = null;
        } else {
          setSelectedArtists(saved.selectedArtists);
          setSelectedAlbums(saved.selectedAlbums);
          setSelected(searchedTracks?.size ? searchedTracks : saved.selected);
          setSelectedAlbumId(
            searchedTracks?.size ? null : saved.selectedAlbumId,
          );
          setExpandedLibraryIds(saved.expandedLibraryIds);
          setExpandedFolderKeys(saved.expandedFolderKeys);
          restorePositions.current = saved.positions.filter(
            (position) =>
              !(
                (position.id === "tracks" && hasSearchedTracks) ||
                (position.id === "artists" && hasSearchedArtists) ||
                (position.id === "albums" && hasSearchedAlbums)
              ),
          );
        }
        if (hasSearchedArtists || hasSearchedAlbums || hasSearchedTracks)
          setSearchSelectionRestore((current) => ({
            requestId: (current?.requestId || 0) + 1,
            artist: hasSearchedArtists ? searchedArtists!.at(-1)! : null,
            album: hasSearchedAlbums ? searchedAlbums!.at(-1)! : null,
            track: hasSearchedTracks ? [...searchedTracks!].at(-1)! : null,
          }));
        snapshot.current = null;
      } else if (nextSearching && text.trim() !== search.trim()) {
        setSelectedArtists([]);
        setSelectedAlbums([]);
        setSelected(new Set());
        setSelectedAlbumId(null);
        if (snapshot.current) {
          snapshot.current.searchSelectedArtists = null;
          snapshot.current.searchSelectedAlbums = null;
          snapshot.current.searchSelectedTracks = null;
        }
      }
      if (nextSearching) restorePositions.current = null;
      setNavigationEpoch((value) => value + 1);
      setSearchText(text);
    },
    [
      isSearching,
      search,
      selectedArtists,
      selectedAlbums,
      selected,
      selectedAlbumId,
      expandedLibraryIds,
      expandedFolderKeys,
      queryClient,
      panelPositions,
    ],
  );

  // Cached pages are retained in the snapshot even if a long search lets them expire.
  // Allow the virtualizers and folder queries to lay out before restoring offsets.
  useEffect(() => {
    if (!ready || !visible || !restorePositions.current) return;
    let frame = 0;
    let stableFrames = 0;
    let settledFrames = 0;
    const automatedOffsets = new Map<HTMLElement, number>();
    const restore = () => {
      const positions = restorePositions.current;
      if (!positions) return;
      let complete = true;
      for (const position of positions) {
        const node = panelSurface(position.id);
        if (!node?.clientHeight) continue;
        const anchor = position.anchorKey
          ? [
              ...node.querySelectorAll<HTMLElement>("[data-selection-key]"),
            ].find((item) => item.dataset.selectionKey === position.anchorKey)
          : undefined;
        const resolved = position.anchorKey
          ? panelScrollResolvers.get(node)?.(position.anchorKey)
          : undefined;
        if (resolved?.pending) {
          complete = false;
        }
        if (anchor) {
          const box = node.getBoundingClientRect();
          const item = anchor.getBoundingClientRect();
          node.scrollTo({
            top:
              node.scrollTop +
              item.top -
              box.top -
              (position.anchorY ?? (node.clientHeight - item.height) / 2),
            left: position.left,
            behavior: "instant",
          });
        } else if (
          resolved?.top !== undefined &&
          position.anchorY !== undefined
        ) {
          node.scrollTo({
            top: preservedScrollTop(
              resolved.top,
              position.anchorY,
              node.scrollHeight - node.clientHeight,
            ),
            left: position.left,
            behavior: "instant",
          });
        } else
          node.scrollTo({
            top: position.top,
            left: position.left,
            behavior: "instant",
          });
        automatedOffsets.set(node, node.scrollTop);
        if (
          !anchor &&
          resolved?.top === undefined &&
          Math.abs(node.scrollTop - position.top) > 1
        )
          complete = false;
      }
      const fetching = queryClient.isFetching({
        predicate: (query) => catalogQueries.has(String(query.queryKey[0])),
      });
      settledFrames = fetching ? 0 : settledFrames + 1;
      // A rescan, resize, or failed page request can make an anchor unreachable.
      // Do not leave an idle restoration loop running after fetching stops.
      if (settledFrames >= 10) complete = true;
      if (fetching) complete = false;
      stableFrames = complete ? stableFrames + 1 : 0;
      if (stableFrames >= 3) restorePositions.current = null;
      else frame = requestAnimationFrame(restore);
    };
    frame = requestAnimationFrame(restore);
    const cancel = () => {
      restorePositions.current = null;
    };
    const onScroll = (event: Event) => {
      const node = event.target;
      if (
        node instanceof HTMLElement &&
        automatedOffsets.has(node) &&
        Math.abs(node.scrollTop - automatedOffsets.get(node)!) > 1
      )
        cancel();
    };
    window.addEventListener("pointerdown", cancel, true);
    window.addEventListener("wheel", cancel, true);
    window.addEventListener("keydown", cancel, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", cancel, true);
      window.removeEventListener("wheel", cancel, true);
      window.removeEventListener("keydown", cancel, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [navigationEpoch, queryClient, ready, visible]);

  const setSearchArtistSelection = useCallback((artists: string[]) => {
    setSelectedArtists(artists);
    if (snapshot.current) snapshot.current.searchSelectedArtists = artists;
  }, []);

  const setSearchAlbumSelection = useCallback((albumIds: string[]) => {
    setSelectedAlbums(albumIds);
    if (snapshot.current) snapshot.current.searchSelectedAlbums = albumIds;
  }, []);

  const setSearchTrackSelection = useCallback((trackIds: Set<string>) => {
    setSelected(trackIds);
    if (snapshot.current)
      snapshot.current.searchSelectedTracks = new Set(trackIds);
  }, []);

  const filterBySelection = useCallback(
    (kind: "artist" | "album", ids: string[]) => {
      snapshot.current = null;
      restorePositions.current = null;
      setSearchText("");
      setSettledSearch("");
      setSavedFilter((current) => ({
        ...(isSearching ? emptyFilter : current),
        [kind === "artist" ? "artists" : "albumIds"]: ids,
      }));
      if (kind === "artist") setSelectedArtists(ids);
      else setSelectedAlbums(ids);
      if (isSearching) {
        setExpandedLibraryIds(new Set());
        setExpandedFolderKeys(new Set());
      }
      setSelected(new Set());
      setSelectedAlbumId(null);
      setNavigationEpoch((value) => value + 1);
    },
    [isSearching],
  );

  const applyPlayerArtistSelection = useCallback(
    (artists: string[]) => {
      if (isSearching) {
        setSelectedArtists(artists);
        return;
      }
      snapshot.current = null;
      restorePositions.current = null;
      setSavedFilter((current) => ({ ...current, artists }));
      setSelectedArtists(artists);
      setNavigationEpoch((value) => value + 1);
    },
    [isSearching],
  );

  const preservePanelPositions = useCallback(
    (
      update: () => void,
      anchors: Partial<Record<CatalogPanelId, string>> = {},
      skipped: readonly CatalogPanelId[] = [],
      clicked?: ViewportAnchor,
    ) => {
      restorePositions.current = panelPositions(anchors, skipped, clicked);
      update();
      setNavigationEpoch((value) => value + 1);
    },
    [panelPositions],
  );

  const releasePanelPosition = useCallback((id: CatalogPanelId) => {
    restorePositions.current =
      restorePositions.current?.filter((position) => position.id !== id) ??
      null;
  }, []);

  const discardArtistPosition = useCallback(() => {
    releasePanelPosition("artists");
    if (snapshot.current)
      snapshot.current.positions = snapshot.current.positions.filter(
        (position) => position.id !== "artists",
      );
  }, [releasePanelPosition]);

  return {
    filter,
    savedFilter,
    setFilter,
    replaceFilter,
    search,
    setSearch,
    preservePanelPositions,
    releasePanelPosition,
    discardArtistPosition,
    isSearching,
    searchPending,
    filterBySelection,
    applyPlayerArtistSelection,
    setSearchArtistSelection,
    setSearchAlbumSelection,
    setSearchTrackSelection,
    searchSelectionRestore,
    navigationEpoch,
    selectedArtists,
    setSelectedArtists,
    selectedAlbums,
    setSelectedAlbums,
    selected,
    setSelected,
    selectedAlbumId,
    setSelectedAlbumId,
    expandedLibraryIds,
    setExpandedLibraryIds,
    expandedFolderKeys,
    setExpandedFolderKeys,
  };
}
