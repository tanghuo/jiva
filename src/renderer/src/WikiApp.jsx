import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, X, Trash2, Download, Search, Plus, Upload, Images, ListChecks, MessageCircle, NotebookPen } from "lucide-react";
import { apiUrl, request } from "./api.js";
import useWikiResource from "./useWikiResource.js";
import MediaStackCard from "./MediaStackCard.jsx";
import MediaStackDialog from "./MediaStackDialog.jsx";
import TagFilter from "./TagFilter.jsx";
import LibraryBatchBar from "./LibraryBatchBar.jsx";
import Landscape from "./ui/Landscape.jsx";
import { elementLabel, maxElementBody, maxElementBatch } from "../../shared/domain/elements.js";
import ElementDetail from "./ElementDetail.jsx";
import ElementEditor from "./ElementEditor.jsx";
import useWikiList from "./useWikiList.js";
import WikiGrid from "./WikiGrid.jsx";
import WindowedWikiGrid from "./WindowedWikiGrid.jsx";
import AddContentDialog from "./AddContentDialog.jsx";
import AlbumPage from "./AlbumPage.jsx";
import AlbumImportDialog from "./AlbumImportDialog.jsx";
import ReferenceImportDialog from './ReferenceImportDialog.jsx';
import { collectDataTransferAlbums, summarizeDroppedFiles } from "./albumFolders.js";
import { Button, ConfirmDialog, EmptyState, FloatingLayer, Menu } from "./ui/index.js";
import { MoveToSpaceDialog } from "./SpaceSwitcher.jsx";
import WikiSidebar, { contentSections, wikiSections as tabs } from "./WikiSidebar.jsx";
import CanvasBoundary from "./CanvasBoundary.jsx";
import WikiContextMenu from "./WikiContextMenu.jsx";
import { isEditableTarget, overlayOpen } from "./shortcuts.js";
import { appendMediaDrafts, clipboardMedia, isContentFile, savedContentStatus, textDraft } from "./contentDrafts.js";
import Select from "./Select.jsx";
import { torrentFiles, openMagnetImport, clipboardMagnet } from './magnetImportInput.js';
import LibraryViewControls, { useLibraryView } from "./LibraryViewControls.jsx";
import LibrarySearch, { useLocalSearch } from "./LibrarySearch.jsx";
import LibraryFilters from "./features/desk/FilterEditor.jsx";
import useLibraryShortcuts from "./features/desk/useLibraryShortcuts.js";
import { libraryFilter } from "../../shared/domain/libraryFilters.js";

const NoteExportDialog = lazy(() => import("./NoteExportDialog.jsx"));
const ReadingList = lazy(() => import("./ReadingList.jsx"));
const WikiCanvas = lazy(() => import("./WikiCanvas.jsx"));
export default function WikiApp({ onBusyChange, readOnly = false, local = false, workspaceNavigation, initialTab = "all", tabRequest, onTabHandled, onTabChange, onAddReference, onAskAgent, onStartImage, openRequest, externalRevision = 0, onChanged, searchRequest, spaceProps = {}, spaceSwitching = false }) {
  const [tab, setTab] = useState(initialTab);
  const [noteExport, setNoteExport] = useState(null);
  const settings = useLibraryView(spaceProps.currentSpace?.id);
  const [localOnly, setLocalOnly] = useLocalSearch();
  const localSearch = local && !readOnly && tab !== "trash" && localOnly;
  const { view, stackSimilar, materialOnly, setMaterialOnly, textSort, cardWidth } = settings;
  const [mediaStackId, setMediaStackId] = useState(null);
  const [albumViewId, setAlbumViewId] = useState(null);
  const albumReadingStates = useRef(new Map());
  const readingPositions = useRef(new Map());
  const tabContexts = useRef(new Map());
  const restoringTab = useRef(false);
  const [albumImport, setAlbumImport] = useState(null);
  const [referenceImportOpen, setReferenceImportOpen] = useState(false);
  const albumFolderInput = useRef(null);
  const [q, setQ] = useState("");
  const [tags, setTags] = useState([]);
  const [tagMatch, setTagMatch] = useState("any");
  const [untagged, setUntagged] = useState(false);
  const [revision, setRevision] = useState(0);
  const [stack, setStack] = useState([]);
  const [backMenu, setBackMenu] = useState(null);
  const [editing, setEditing] = useState(null);
  const [detailScroll, setDetailScroll] = useState(0);
  const [creation, setCreation] = useState(null);
  const [creationBusy, setCreationBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailNavigation, setDetailNavigation] = useState(null);
  const navigationRequest = useRef(null);
  const [canvasBusy, setCanvasBusy] = useState(false);
  const [canvasAdded, setCanvasAdded] = useState([]);
  const [imports, setImports] = useState([]);
  const [lastDeleted, setLastDeleted] = useState([]);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveBusy, setMoveBusy] = useState(false);
  const [detailMoveIds, setDetailMoveIds] = useState(null);
  const [managing, setManaging] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [error, setError] = useState("");
  const [purgeConfirmation, setPurgeConfirmation] = useState(null);
  const [purgeConfirmPhrase, setPurgeConfirmPhrase] = useState("");
  const [purgeNotice, setPurgeNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const files = useRef(null);
  const writeLock = useRef(false);
  const savedScroll = useRef([]);
  const listOpener = useRef(null);
  const lastOpenRequest = useRef(null);
  const lastTabRequest = useRef(null);
  const resourceRevision = revision + externalRevision;
  const spaceId = local && !readOnly ? spaceProps.currentSpace?.id : null;
  const shortcuts = useLibraryShortcuts(spaceId, resourceRevision, setPurgeNotice, setError);
  const fromDesk = useRef(false);
  useEffect(() => {
    if (readOnly) return;
    const refreshUsage = () => setRevision((value) => value + 1);
    window.addEventListener("element-usage-recorded", refreshUsage);
    return () => window.removeEventListener("element-usage-recorded", refreshUsage);
  }, [readOnly]);
  const searchTerm = q.trim();
  const query = new URLSearchParams({ q: searchTerm, kind: ["text", "image", "video", "album"].includes(tab) ? tab : "", scope: tab === "trash" ? "trash" : "library" });
  if (tab === "text" && local) query.set("sort", textSort);
  if (untagged) query.set("untagged", "1");
  if (materialOnly && tab !== "trash") query.set("material", "1");
  tags.forEach((tag) => query.append("tag", tag));
  if (tags.length > 1) query.set("tagMatch", tagMatch);
  const stacking = stackSimilar && !managing && ["all", "text", "image", "video"].includes(tab);
  if (stacking) query.set("stackSimilar", "1");
  if (!readOnly && tab !== "trash") query.set("semantic", localSearch ? "local" : "1");
  const listPath = tab === "canvas" || albumViewId ? null : `/api/elements?${query}`;
  const savedTab = tabContexts.current.get(tab);
  const savedList = savedTab?.listPath === listPath ? savedTab : null;
  const savedBlockSizes = savedList?.blockSizes;
  const blockSizes = useMemo(() => savedBlockSizes ?? new Map(), [tab, listPath, savedBlockSizes]);
  const reading = view === "reader" && tab !== "trash" && tab !== "canvas" && !managing;
  const readingPage = useMemo(() => reading ? readingPositions.current.get(listPath)?.page : undefined, [reading, listPath]);
  const list = useWikiList(listPath, resourceRevision, q.trim() ? 350 : 0,
    !reading && !stack.length && Boolean(listPath) && !busy && !creation, readingPage ?? savedList?.page);
  const hasCollapsedMembers = stacking && list.data?.totalElements > list.data?.pagination.total;
  useLayoutEffect(() => {
    if (!restoringTab.current) return;
    if (stack.length) { restoringTab.current = false; return; }
    if (listPath && !list.data) return;
    // The grid's layout effects have sized its offscreen blocks before this scroll.
    window.scrollTo(0, savedList?.scroll || 0);
    restoringTab.current = false;
  }, [tab, listPath, list.data, savedList, stack.length]);
  const availableTags = useWikiResource("/api/tags", resourceRevision);
  const browsingElements = list.data?.elements.length ? list.data.elements : list.data?.possible || [];
  const browsingIndex = stack.length === 1 && !stack[0].deskItem && tab !== "canvas" ? browsingElements.findIndex((element) => element.id === stack[0].id) : -1;
  const atLoadedEnd = browsingIndex >= 0 && browsingIndex === browsingElements.length - 1 && list.hasMore;
  useEffect(() => {
    if (atLoadedEnd && !list.loading && !list.error) void list.loadMore();
  }, [atLoadedEnd, list.loading, list.error, list.data]);
  useEffect(() => {
    setDetailNavigation(null);
    return () => { navigationRequest.current?.abort(); navigationRequest.current = null; };
  }, [stack, resourceRevision]);
  async function navigateDetail(id) {
    if (!id || busy || detailBusy || creationBusy || canvasBusy || navigationRequest.current) return;
    if (browsingElements.some(item => item.id === id && item.kind === "album")) {
      setStack([]); setAlbumViewId(id); setBackMenu(null);
      window.scrollTo(0, 0);
      return;
    }
    const controller = new AbortController();
    navigationRequest.current = controller;
    setBackMenu(null); setDetailNavigation({ id, loading: true, error: "" });
    try {
      const [element, relations] = await Promise.all([
        request(`/api/elements/${id}`, { signal: controller.signal }),
        request(`/api/elements/${id}/relations?page=1`, { signal: controller.signal }),
      ]);
      if (controller.signal.aborted) return;
      if (element.kind === "image") {
        const image = new Image();
        const cancel = () => { image.src = ""; };
        controller.signal.addEventListener("abort", cancel, { once: true });
        image.src = apiUrl(`${element.image.url}?attempt=0`);
        // Broken originals still open the detail, where the image error offers a retry.
        try { await image.decode(); } catch { /* Render the normal image error state. */ }
        finally { controller.signal.removeEventListener("abort", cancel); }
      }
      if (controller.signal.aborted) return;
      setDetailScroll(0);
      setStack([{ id, page: 1, prepared: { element, relations, revision: resourceRevision } }]);
    } catch (failure) {
      if (!controller.signal.aborted) setDetailNavigation({ id, loading: false, error: failure.message });
    } finally {
      controller.abort();
      if (navigationRequest.current === controller) navigationRequest.current = null;
    }
  }
  useEffect(() => {
    const aliases = availableTags.data?.aliases;
    if (!aliases?.length) return;
    setTags((current) => {
      const next = [...new Set(current.map((name) => aliases.find((a) => a.alias.toLowerCase() === name.toLowerCase())?.name || name))];
      return next.length === current.length && next.every((name, i) => name === current[i]) ? current : next;
    });
  }, [availableTags.data]);
  function refresh() { setRevision((n) => n + 1); onChanged?.(); }
  useEffect(() => { onTabChange?.(tab); }, [tab, onTabChange]);
  useLayoutEffect(() => {
    if (lastTabRequest.current === tabRequest) return;
    lastTabRequest.current = tabRequest;
    if (!tabRequest) return;
    if (tabRequest.filter) {
      onTabHandled(null);
      applyFilter(tabRequest.filter, tabRequest.entry, tabRequest.scroll);
      return;
    }
    if (fromDesk.current && !history.state?.jivaDeskItem) {
      fromDesk.current = false;
      setStack([]); setAlbumViewId(null); savedScroll.current = [];
    }
    // Returning to the current category keeps the user's search and detail context.
    if (tabRequest.key !== tab) restoreTab(tabRequest.key, tabRequest.scroll);
    const input = tabRequest.contentDraft;
    if (input) {
      // Consume file handles once, including when switching spaces remounts this page.
      onTabHandled(null);
      finishManaging();
      setStack([]); setAlbumViewId(null);
      if (input.directories?.length) void importFolderTransfer({ items: input.directories.map(entry => ({ webkitGetAsEntry: () => entry })) });
      else if (input.files?.length) selectFiles(input.files);
      else if (input.text?.trim()) {
        if (input.text.length > maxElementBody) setError(`文字最多 ${maxElementBody} 字，请分段添加。`);
        else setCreation({ entries: [{ ...textDraft(), body: input.text, preview: input.preview ?? true }], tags: { tags: [], draft: '' } });
      } else addContent();
    }
  }, [tabRequest, onTabHandled]);
  useEffect(() => {
    if (!openRequest || lastOpenRequest.current === openRequest) return;
    lastOpenRequest.current = openRequest; open(openRequest.id, openRequest.contextId);
  }, [openRequest]);
  const searchInput = useRef(null), lastSearchRequest = useRef(null);
  useEffect(() => {
    if (!searchRequest || lastSearchRequest.current === searchRequest) return;
    lastSearchRequest.current = searchRequest;
    fromDesk.current = false;
    if ((stack.length || albumViewId) && !busy && !detailBusy) {
      setBackMenu(null); setStack([]); setAlbumViewId(null); savedScroll.current = []; window.scrollTo(0, 0);
    }
    // Wait for the list (or canvas) to become visible before moving focus.
    const timer = setTimeout(() => {
      const input = tab === "canvas" ? document.querySelector('[aria-label="搜索画布内容"]') : searchInput.current;
      if (input && !input.disabled) { input.focus(); input.select(); }
    }, 60);
    return () => clearTimeout(timer);
  }, [searchRequest]);
  const keyboardState = useRef({});
  keyboardState.current = { stack, busy: busy || detailBusy || creationBusy || canvasBusy, backMenu, editing, creation, browsingIndex, browsingElements };
  useEffect(() => {
    function keydown(event) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const state = keyboardState.current;
      if (state.busy || state.backMenu || state.editing || state.creation || overlayOpen() || isEditableTarget(event.target)) return;
      if (event.target.closest?.(".chat-panel, .reference-tray")) return;
      if (!state.stack.length) {
        if (!readOnly && !albumViewId && !managing && tab !== "trash" && tab !== "canvas" && event.key.toLowerCase() === "n" && !event.repeat) {
          event.preventDefault(); addContent();
        }
        return;
      }
      if (event.key === "Escape") { event.preventDefault(); back(); return; }
      if (state.stack.length === 1 && state.browsingIndex >= 0 && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        const next = state.browsingElements[state.browsingIndex + (event.key === "ArrowLeft" ? -1 : 1)];
        if (next) { event.preventDefault(); void navigateDetail(next.id); }
      }
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });
  const organizationRefreshAllowed = useRef(false);
  organizationRefreshAllowed.current = !list.refreshing && !list.loading && !busy && !detailBusy && !canvasBusy && !creationBusy;
  useEffect(() => {
    if (readOnly) return;
    const controller = new AbortController(); let previous = null, loading = false;
    async function poll() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const value = await request("/api/organization/revision", { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (previous === null) previous = value.revision;
        else if (previous !== value.revision && organizationRefreshAllowed.current && !document.querySelector("dialog[open]")) {
          previous = value.revision; refresh();
        }
      } catch { /* Organizer status must not interrupt normal browsing. */ }
      finally { loading = false; }
    }
    void poll(); const timer = setInterval(poll, 3000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [readOnly, onChanged]);
  useEffect(() => { onBusyChange(busy || detailBusy || creationBusy || canvasBusy); }, [busy, detailBusy, creationBusy, canvasBusy, onBusyChange]);
  const previousSelectionFilter = useRef(listPath);
  useLayoutEffect(() => {
    if (previousSelectionFilter.current === listPath) return;
    previousSelectionFilter.current = listPath;
    setSelected(new Set());
  }, [listPath]);
  useEffect(() => {
    if (!purgeNotice) return;
    const timer = setTimeout(() => setPurgeNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [purgeNotice]);
  // Accept a paste as soon as the first frame of the library is visible.
  useLayoutEffect(() => {
    let cancelled = false, reading = false, pasteVersion = 0;
    let shortcutTimer;
    const blocked = () => readOnly || writeLock.current || busy || detailBusy || canvasBusy || creationBusy || (document.querySelector("dialog[open]") && !creation);
    async function paste(event) {
      pasteVersion++;
      clearTimeout(shortcutTimer);
      if (event.defaultPrevented || blocked()) return;
      if (!creation && !isEditableTarget(event.target) && !event.target.closest?.('.chat-panel')) {
        const torrents = torrentFiles(event.clipboardData);
        const text = event.clipboardData?.getData('text/plain')?.trim();
        if (torrents.length) { event.preventDefault(); if (torrents.length !== 1) setError('请每次粘贴一个种子文件'); else openMagnetImport(torrents[0]); return; }
        if (/^magnet:/i.test(text || '')) { event.preventDefault(); openMagnetImport(text); return; }
      }
      if (!creation && !isEditableTarget(event.target) && !event.target.closest?.('.chat-panel')) {
        const entries = Array.from(event.clipboardData?.items || []).map(item => item.webkitGetAsEntry?.()).filter(Boolean);
        if (entries.some(entry => entry.isDirectory)) {
          event.preventDefault();
          void importFolderTransfer({ items: entries.map(entry => ({ webkitGetAsEntry: () => entry })) });
          return;
        }
      }
      const pasted = clipboardMedia(event.clipboardData);
      if (pasted.length) { event.preventDefault(); selectFiles(pasted); }
      else if (!creation && !event.target.closest?.("input, textarea, select, [contenteditable], .chat-panel")) {
        const body = event.clipboardData?.getData("text/plain");
        if (!body?.trim() && !event.clipboardData?.files?.length) {
          event.preventDefault(); const version = pasteVersion;
          try { const value = await clipboardMagnet(); if (cancelled || blocked() || version !== pasteVersion) return; if (value) { openMagnetImport(value); return; } }
          catch (failure) { if (!cancelled) setError(failure.message); return; }
        }
        if (window.wikiDesktop?.readClipboardFolders) {
          event.preventDefault();
          const version = pasteVersion;
          try {
            const result = await window.wikiDesktop.readClipboardFolders();
            if (cancelled || blocked() || version !== pasteVersion) return;
            if (result) { showFolderPlan(summarizeDroppedFiles(result.files.map(row => ({ file: new File([row.bytes], row.name), relativePath: row.relativePath })))); return; }
          } catch (failure) { if (!cancelled && version === pasteVersion) setError(`无法读取文件夹：${failure.message}`); return; }
        }
        if (body?.trim()) {
          event.preventDefault();
          if (body.length > maxElementBody) { setError(`文字最多 ${maxElementBody} 字，请分段添加。`); return; }
          setCreation({ entries: [{ ...textDraft(), body, preview: true }], tags: { tags: [], draft: "" } });
        }
      }
    }
    function pasteShortcut(event) {
      if (event.defaultPrevented || event.repeat || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey)
        || event.code !== "KeyV" || blocked() || (!navigator.clipboard?.read && !window.wikiDesktop?.readClipboardFolders)) return;
      // Inputs retain native paste handling, including the chat composer's attachments.
      if (event.target.closest?.("input, textarea, select, [contenteditable], .chat-panel")) return;
      // Keep native file/video paste, but recover when a non-editable target
      // does not receive a paste event at all.
      clearTimeout(shortcutTimer);
      const version = pasteVersion;
      shortcutTimer = setTimeout(() => readClipboard(version), 150);
    }
    async function readClipboard(version) {
      if (cancelled || blocked() || version !== pasteVersion) return;
      if (reading) return;
      reading = true;
      try {
        if (!creation) { const value = await clipboardMagnet(); if (cancelled || blocked() || version !== pasteVersion) return; if (value) { openMagnetImport(value); return; } }
        if (!creation && window.wikiDesktop?.readClipboardFolders) {
          const result = await window.wikiDesktop.readClipboardFolders();
          if (cancelled || blocked() || version !== pasteVersion) return;
          if (result) { showFolderPlan(summarizeDroppedFiles(result.files.map(row => ({ file: new File([row.bytes], row.name), relativePath: row.relativePath })))); return; }
        }
        const items = await navigator.clipboard.read();
        const images = [];
        for (const item of items) {
          const type = item.types.find((value) => value.startsWith("image/"));
          if (type) images.push(new File([await item.getType(type)], `粘贴图片.${type.split("/")[1]}`, { type }));
        }
        if (cancelled || blocked() || version !== pasteVersion) return;
        if (images.length) { setError(""); selectFiles(images); }
        else setError("剪贴板里没有可读取的图片。请复制图片本身，或点「添加内容」导入文件。");
      } catch (failure) {
        if (!cancelled && version === pasteVersion) setError(`无法读取剪贴板图片：${failure.message}。可以点「添加内容」导入文件。`);
      } finally { reading = false; }
    }
    window.addEventListener("paste", paste);
    window.addEventListener("keydown", pasteShortcut);
    return () => {
      cancelled = true;
      clearTimeout(shortcutTimer);
      window.removeEventListener("paste", paste);
      window.removeEventListener("keydown", pasteShortcut);
    };
  }, [readOnly, busy, detailBusy, canvasBusy, creationBusy, creation]);

  async function moveSelected(targetSpaceId, ids, previewToken) {
    if (!ids.length || moveBusy) return;
    setMoveBusy(true); setError("");
    try {
      const result = await request("/api/elements/move", { method: "POST", body: JSON.stringify({ ids, targetSpaceId, previewToken }) });
      setMoveOpen(false); setDetailMoveIds(null); setSelected(new Set()); setManaging(false);
      if (detailMoveIds) setStack([]);
      setRevision((n) => n + 1); onChanged?.();
      setPurgeNotice(`已移动 ${ids.length} 项${result.relationsDropped ? `，已断开 ${result.relationsDropped} 条跨空间关联` : ''}。`);
    }
    finally { setMoveBusy(false); }
  }
  function finishManaging() { setManaging(false); setSelected(new Set()); }
  function toggleSelected(id) {
    if (writeLock.current) return;
    setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function listedElement(id) {
    return list.data?.elements.find(item => item.id === id) || list.data?.possible?.find(item => item.id === id);
  }
  function locateExcerpt(element, location) {
    if (!stack.length) {
      fromDesk.current = false;
      listOpener.current = document.activeElement;
    }
    setError(""); setBackMenu(null);
    showDetail({ id: element.id, anchor: { ...location, body: element.body }, prepared: { element, revision: resourceRevision } });
  }
  async function open(id, contextId, markerId, videoPosition) {
    if (!stack.length && !albumViewId) {
      fromDesk.current = false;
      listOpener.current = document.activeElement?.closest(".wiki-card-open, .reading-row");
    }
    setBackMenu(null);
    finishManaging();
    setPurgeNotice(""); setError("");
    // Albums have their own page. Reuse a detail fetched for an external link.
    const listed = listedElement(id);
    try {
      const element = listed || await request(`/api/elements/${id}`);
      if (element.kind === "album") {
        savedScroll.current.push(window.scrollY);
        setStack([]);
        setAlbumViewId(id);
        window.scrollTo(0, 0);
        return;
      }
      showDetail({ id, contextId, markerId, videoPosition,
        prepared: listed ? undefined : { element, revision: resourceRevision } });
    } catch (failure) { setError(failure.message); }
  }
  function showDetail(entry) {
    setDetailScroll(0);
    savedScroll.current.push(window.scrollY);
    setStack((current) => [...current, { ...entry, page: 1 }]);
    window.scrollTo(0, 0);
  }
  function back() {
    if (stack.length === 1 && !albumViewId && leaveDeskItem()) return;
    setBackMenu(null);
    const scroll = savedScroll.current.pop() || 0;
    setDetailScroll(scroll);
    setStack((current) => current.slice(0, -1));
    if (stack.length === 1) requestAnimationFrame(() => {
      window.scrollTo(0, scroll);
      const opener = reading ? document.querySelector(".reading-list .reading-row[aria-current=true]") : listOpener.current;
      if (!albumViewId && opener?.isConnected) opener.focus({ preventScroll: true });
    });
  }
  function applyFilter(filter, entry, scroll = window.scrollY) {
    // Opening a single desk item is a detour. Do not replace the search or
    // material filter the user previously had in the library.
    if (!entry) {
      const criteria = libraryFilter(filter);
      if (tab !== criteria.kind) restoreTab(criteria.kind, scroll, true);
      setQ(criteria.q); setTags(criteria.tags); setTagMatch(criteria.tagMatch);
      setMaterialOnly(criteria.materialOnly); setUntagged(criteria.untagged);
    }
    finishManaging();
    setImports([]); setPurgeNotice(""); setError(""); setBackMenu(null);
    setStack([]); setAlbumViewId(null); setDetailScroll(0);
    restoringTab.current = false;
    savedScroll.current = [];
    fromDesk.current = Boolean(entry);
    if (entry) {
      if (entry.kind === "album") setAlbumViewId(entry.id);
      else setStack([{ id: entry.id, page: 1, deskItem: true, highlight: entry.highlight }]);
    }
    window.scrollTo(0, 0);
  }
  function leaveDeskItem() {
    if (!fromDesk.current) return false;
    fromDesk.current = false;
    setBackMenu(null); setStack([]); setAlbumViewId(null);
    savedScroll.current = [];
    if (location.hash === "#wiki" && history.state?.jivaDeskItem) window.history.back();
    else location.hash = "desk";
    return true;
  }
  function chooseTab(key, { filter = false } = {}) {
    fromDesk.current = false;
    if (key === tab) {
      if (stack.length || albumViewId) {
        const scroll = savedScroll.current[0] || 0;
        setStack([]); setAlbumViewId(null); setBackMenu(null);
        savedScroll.current = [];
        requestAnimationFrame(() => window.scrollTo(0, scroll));
      }
      return;
    }
    history.pushState({ ...history.state, wikiTab: key, jivaDeskItem: false, jivaCanGoBack: true }, "");
    restoreTab(key, window.scrollY, filter);
  }
  function restoreTab(key, scroll = window.scrollY, filter = false) {
    if (key === tab) return;
    fromDesk.current = false;
    // Details are closed on category changes, so retain the underlying list's
    // position instead of applying a long article's offset to a shorter list.
    const listScroll = restoringTab.current ? (savedList?.scroll ?? 0) : scroll;
    tabContexts.current.set(tab, {
      albumViewId, q, listPath, blockSizes, page: list.data?.pagination.page ?? savedList?.page,
      scroll: stack.length ? (savedScroll.current[0] ?? 0) : listScroll,
      savedScroll: stack.length ? [] : [...savedScroll.current],
    });
    const context = tabContexts.current.get(key);
    setBackMenu(null);
    finishManaging();
    setImports([]); setPurgeNotice(""); setError(""); setLastDeleted([]);
    setTab(key); setStack([]); setAlbumViewId(filter ? null : context?.albumViewId || null);
    // Type filters narrow the current results. Sidebar and history restore each category's reading position.
    savedScroll.current = filter ? [] : context?.savedScroll || [];
    if (!filter) setQ(context?.q || "");
    restoringTab.current = !filter;
    window.scrollTo(0, 0);
  }
  function selectFiles(chosen) {
    if (readOnly || writeLock.current || busy || detailBusy || canvasBusy || creationBusy || !chosen.length) return;
    if (!creation) setImports([]);
    const selectedFiles = Array.from(chosen).filter(isContentFile);
    if (!selectedFiles.length) { setError("请选择图片、视频或 MD、TXT 文本文件。"); return; }
    setCreation((current) => appendMediaDrafts(current, selectedFiles));
    if (files.current) files.current.value = "";
  }
  function showFolderPlan(plan) {
    if (plan.albums.length) { setError(""); setAlbumImport(plan); }
    else setError("文件夹里没有可导入的 PNG、JPEG、WebP 或 GIF 图片。");
  }
  async function importFolderTransfer(transfer) {
    if (readOnly || writeLock.current || busy || detailBusy || canvasBusy || creationBusy || creation || document.querySelector('dialog[open]')) return;
    writeLock.current = true;
    try { showFolderPlan(await collectDataTransferAlbums(transfer)); }
    catch (failure) { setError(`无法读取文件夹：${failure.message}`); }
    finally { writeLock.current = false; }
  }
  function addContent() { finishManaging(); setImports([]); setCanvasAdded([]); setCreation({ entries: [textDraft()], tags: { tags: [], draft: "" } }); }
  async function editText(element) {
    if (readOnly || writeLock.current || busy || detailBusy || canvasBusy || creationBusy || element.kind !== "text" || element.record) return;
    writeLock.current = true; setBusy(true); setError(""); setPurgeNotice("");
    try { setEditing(await request(`/api/elements/${element.id}`)); }
    catch (failure) { setError(failure.message); }
    finally { writeLock.current = false; setBusy(false); }
  }
  function recordDeletion(elements) {
    setLastDeleted(elements);
    const ids = new Set(elements.map((element) => element.id));
    setImports((rows) => rows.filter((row) => !ids.has(row.id)));
    refresh();
  }
  async function setMaterial(ids, material) {
    if (readOnly || writeLock.current || !ids.length) return;
    writeLock.current = true; setBusy(true); setError(""); setPurgeNotice("");
    try {
      // Match the API's bounded batch size even when many pages are selected.
      for (let offset = 0; offset < ids.length; offset += maxElementBatch) {
        const batch = ids.slice(offset, offset + maxElementBatch);
        await request("/api/elements/material", { method: "PATCH", body: JSON.stringify({ ids: batch, material }) });
        setSelected(current => { const next = new Set(current); batch.forEach(id => next.delete(id)); return next; });
      }
      setPurgeNotice(material ? "已标记为资料" : "已取消资料标记");
    } catch (failure) { setError(`资料标记修改未全部完成：${failure.message}。未完成项保留选中，可重试。`); }
    finally { refresh(); writeLock.current = false; setBusy(false); }
  }
  async function trashSelected() {
    if (readOnly || writeLock.current || list.loading || !managing) return;
    const chosen = (list.data?.elements || []).filter((element) => selected.has(element.id));
    if (!chosen.length) return;
    writeLock.current = true; setBusy(true); setError("");
    const deleted = [], failed = [];
    try {
      for (const element of chosen) {
        try { await request(`/api/elements/${element.id}`, { method: "DELETE" }); deleted.push(element); }
        catch (failure) { failed.push({ id: element.id, message: failure.message }); }
      }
      if (deleted.length) recordDeletion(deleted);
      setSelected(new Set(failed.map((entry) => entry.id)));
      if (failed.length) setError(`${failed.length} 条未删除：${failed[0].message}。未删除内容仍保留选中，可重试。`);
    } finally { writeLock.current = false; setBusy(false); }
  }
  async function purgeTrash() {
    const payload = purgeConfirmation;
    if (readOnly || writeLock.current || !payload) return;
    writeLock.current = true; setBusy(true); setError(""); setPurgeNotice("");
    try {
      const result = await request("/api/trash/purge", { method: "POST", body: JSON.stringify(payload) });
      const deleted = new Set(result.deleted);
      setLastDeleted((current) => current.filter((element) => !deleted.has(element.id)));
      setImports((current) => current.filter((row) => !deleted.has(row.id)));
      setSelected(new Set(result.failed.map((entry) => entry.id)));
      setPurgeNotice(`已永久删除 ${deleted.size} 条内容。`);
      if (result.failed.length || result.cleanupFailed.length) setError([
        result.failed.length ? `${result.failed.length} 条删除失败：${result.failed[0].message}。可重试。` : "",
        result.cleanupFailed.length ? `${result.cleanupFailed.length} 个原文件未能清理，内容记录已删除；请关闭应用后运行离线文件清理工具。` : "",
      ].filter(Boolean).join(" "));
      refresh();
    } catch (failure) { setError(failure.message); refresh(); }
    finally { setPurgeConfirmation(null); setPurgeConfirmPhrase(""); writeLock.current = false; setBusy(false); }
  }
  function contentSaved(added) {
    // Publish one library revision per attempt, including partial successes.
    const receipts = added.map(({ element, entry }) => ({
      name: entry.file?.name || elementLabel(element), status: savedContentStatus(element), id: element.id,
    }));
    setImports(rows => [...rows, ...receipts]);
    if (tab === "canvas") setCanvasAdded(current => [...new Set([...current, ...receipts.map(row => row.id)])]);
    refresh();
  }
  function completeCreation(elements) {
    setCreation(null);
    if (tab !== "canvas" && elements.length === 1 && elements[0].kind === "text") {
      // Opening the saved note is the receipt. Keep results for other imports.
      setImports(rows => rows.filter(row => row.id !== elements[0].id));
      if (tab === "trash") setTab("all");
      listOpener.current = null;
      showDetail({ id: elements[0].id });
    }
  }
  async function restore(ids) {
    if (readOnly || writeLock.current) return;
    writeLock.current = true; setBusy(true); setError("");
    const restored = new Set(), failed = [];
    try {
      for (const id of ids) {
        try { await request(`/api/elements/${id}/restore`, { method: "POST" }); restored.add(id); }
        catch (failure) { failed.push(failure.message); }
      }
      if (restored.size) {
        setLastDeleted((current) => current.filter((element) => !restored.has(element.id)));
        setSelected((current) => new Set([...current].filter((id) => !restored.has(id))));
        setPurgeNotice(`已恢复 ${restored.size} 条内容`);
        refresh();
      }
      if (failed.length) setError(`${failed.length} 条恢复失败：${failed[0]}`);
    } finally { writeLock.current = false; setBusy(false); }
  }
  // 「问 Agent」 lives in each page header (library, canvas, detail) as a secondary action — no breadcrumb bar.
  const askAgent = !readOnly && onAskAgent ? <button className="wiki-ask-agent" data-agent-trigger disabled={busy || detailBusy || creationBusy || canvasBusy} onClick={onAskAgent} aria-label="问 Agent" title="问 Agent"><MessageCircle size={16} aria-hidden="true" /><span>问 Agent</span></button> : null;
  function openContentMenu(event, element) {
    if (busy || detailBusy || element.deletedAt || element.kind === "album") return;
    event.preventDefault(); event.stopPropagation();
    const anchor = event.type === "click" ? event.currentTarget.getBoundingClientRect() : null;
    setBackMenu({ x: anchor?.left ?? event.clientX, y: anchor?.bottom ?? event.clientY, element, dialog: event.target.closest('dialog[open]') });
  }
  const { label: tabLabel, icon: categoryIcon } = tabs.find((entry) => entry.key === tab);
  const showLibraryFilters = tab !== "trash" && tab !== "canvas";
  const materialFilter = showLibraryFilters && materialOnly;
  const filterCount = Number(Boolean(q.trim())) + tags.length + Number(untagged) + Number(materialFilter);
  const hasFilters = filterCount > 0;
  const firstEntry = !hasFilters && tab === "all" && !readOnly;
  const clearedQueue = untagged && filterCount === 1;
  const emptyTitle = clearedQueue ? "没有未加标签的内容" : hasFilters ? "没有找到相关内容"
    : tab === "trash" ? "回收站是空的"
    : tab !== "all" ? `暂无${tabLabel}`
    : readOnly ? "暂无共享内容" : "这个空间还没有内容";
  function clearFilters() {
    setQ("");
    setTags([]); setUntagged(false); setTagMatch("any");
    if (materialFilter) setMaterialOnly(false);
  }
  const emptyAction = hasFilters ? <button disabled={busy} onClick={clearFilters}>清空筛选</button>
    : tab !== "all" && tab !== "trash" ? <button disabled={busy} onClick={() => chooseTab("all")}>查看全部内容</button>
    : firstEntry ? <>
      <button disabled={busy} onClick={addContent}><NotebookPen size={16} />写笔记</button>
      <button disabled={busy} onClick={() => files.current?.click()}><Upload size={16} />从文件导入</button>
    </> : null;
  const emptyHint = clearedQueue ? "清空筛选即可查看其他内容。" : hasFilters ? "试试其他关键词，或清空当前筛选条件。"
    : tab === "trash" ? "移入回收站的内容会出现在这里，可以随时恢复。"
    : firstEntry ? "把图片或视频拖到这里，也可以直接粘贴文字或图片。" : undefined;
  return <div className={`wiki-shell ${spaceSwitching ? "is-space-switching" : ""}`} onContextMenu={(event) => {
    setBackMenu(null);
    const card = event.target.closest("[data-element-id]");
    const element = !stack.length && !managing && card && listedElement(Number(card.dataset.elementId));
    if (element && !document.querySelector("dialog[open]")) return openContentMenu(event, element);
    if (!stack.length || document.querySelector("dialog[open]") || window.getSelection()?.toString()
      || event.target.closest(".wiki-sidebar, a, button, input, textarea, select, summary, img, video, audio, pre, [contenteditable], [role='menu']")) return;
    event.preventDefault();
    setBackMenu({ x: event.clientX, y: event.clientY });
  }} onDragOver={(e) => {
    if (Array.from(e.dataTransfer.types).includes("Files")) { e.preventDefault(); if (!readOnly && !busy && !detailBusy && !canvasBusy) setDragging(true); }
  }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }} onDrop={(e) => {
    e.preventDefault(); setDragging(false);
    const entries = Array.from(e.dataTransfer.items || []).map(item => item.webkitGetAsEntry?.()).filter(Boolean);
    if (entries.some(entry => entry.isDirectory)) void importFolderTransfer({ items: entries.map(entry => ({ webkitGetAsEntry: () => entry })) });
    else selectFiles(e.dataTransfer.files);
  }}>
    <WikiSidebar activeTab={tab} onChooseTab={chooseTab} busy={busy || detailBusy || creationBusy || canvasBusy} readOnly={readOnly} {...spaceProps}>{workspaceNavigation}</WikiSidebar>
    <main id="main-content" data-tab={tab} data-c-surface={albumViewId ? "album" : stack.length ? "detail" : tab === "canvas" ? "canvas" : ["all", "image", "album", "video", "text", "trash"].includes(tab) ? "library" : "page"} className={`wiki-main ${albumViewId ? "is-album" : ""} ${stack.length ? "is-detail" : ""} ${tab === "canvas" && !stack.length && !albumViewId ? "is-canvas" : ""} ${view === "masonry" && tab !== "canvas" && !stack.length && !albumViewId ? "is-masonry" : ""}`}>
      <div className="toast-region">
        {lastDeleted.length > 0 && <div className="wiki-deletion-feedback" role="status"><span>{lastDeleted.length === 1 ? `“${elementLabel(lastDeleted[0])}”已移入回收站` : `${lastDeleted.length} 条内容已移入回收站`}</span><button className="text-button" disabled={busy || detailBusy} onClick={() => restore(lastDeleted.map((element) => element.id))}>撤销删除</button><button className="icon-only" aria-label="关闭删除提示" disabled={busy} onClick={() => setLastDeleted([])}><X size={16} /></button></div>}
        {purgeNotice && <p className="wiki-toast" role="status"><CheckCircle2 size={17} aria-hidden="true" /><span>{purgeNotice}</span><button className="icon-only button-sm" aria-label="关闭提示" onClick={() => setPurgeNotice("")}><X size={16} /></button></p>}
      </div>
      {error && <p className="wiki-error" role="alert">{error}<button onClick={() => setError("")}>关闭提示</button></p>}
      {stack.length === 0 && imports.length > 0 && <section className="wiki-imports" aria-label="保存结果">
        <header>
          <strong>保存结果 · {imports.length} 项</strong>
          <button className="text-button" disabled={busy || creationBusy} onClick={() => setImports([])}>收起</button>
        </header>
        <ul>{imports.map((row, index) => <li key={index}>
          <span title={row.name}>{row.name}</span>
          <span>{row.status}</span>
          <button className="text-button" disabled={busy || detailBusy || creationBusy}
            onClick={() => open(row.id)} aria-label={`查看保存结果：${row.name}`}>查看</button>
        </li>)}</ul>
      </section>}
      {tab === "canvas" && <div hidden={stack.length > 0 || Boolean(albumViewId)}><CanvasBoundary onBack={() => chooseTab("all")}><Suspense fallback={<p className="wiki-muted">正在打开画布…</p>}><WikiCanvas headerActions={askAgent} readOnly={readOnly} revision={resourceRevision} addedIds={canvasAdded} visible={stack.length === 0} externalBusy={busy || detailBusy || Boolean(creation)} onChanged={refresh} onBusyChange={setCanvasBusy} onAdd={addContent} onOpen={open} /></Suspense></CanvasBoundary></div>}
      <div hidden={stack.length > 0 || Boolean(albumViewId) || tab === "canvas"}>
        <FloatingLayer mode="inline" className="wiki-float" headerClassName="wiki-page-header page-header" filtersClassName="wiki-toolbar"
          title={<><h1>{tabLabel}</h1><span className="wiki-result-count" role="status">{list.data ? (list.data.possible?.length ? "0 条明确匹配" : hasCollapsedMembers ? `${list.data.pagination.total} 项 · ${list.data.totalElements} 条内容` : `${list.data.pagination.total} 条内容`) : list.error ? "读取失败" : "正在读取…"}</span></>}
          search={<LibrarySearch inputRef={searchInput} value={q} onChange={setQ} disabled={busy}
            semantic={!readOnly && tab !== "trash"} localOnly={localSearch} onLocalChange={local ? setLocalOnly : undefined}
            hasResults={browsingElements.length > 0 && tab !== "trash"} />}
          actions={!readOnly && (tab === "trash"
            ? <button className="danger-quiet" disabled={busy || list.loading || !hasFilters && !list.data?.elements.length} onClick={() => { setPurgeConfirmPhrase(""); setPurgeConfirmation({ all: true }); }}><Trash2 size={16} />清空回收站</button>
            : <>{askAgent}<Button variant="primary" aria-keyshortcuts="N" title="添加内容 · N" disabled={busy} onClick={addContent}><Plus size={16} />添加内容</Button></>)}
          filters={<>
          {showLibraryFilters && <div className="wiki-type-chips" data-searching={Boolean(searchTerm) || undefined} role="group" aria-label="快速筛选">
            {contentSections.filter((section) => section.key !== "canvas").map((section) => <button type="button" key={section.key}
              aria-label={`快速筛选：${section.label}`} aria-pressed={tab === section.key} disabled={busy} onClick={() => chooseTab(section.key, { filter: true })}>
              {section.key === "all" ? "全部" : section.label}
            </button>)}
          </div>}
          {showLibraryFilters && <label className="wiki-material-filter">
            <input type="checkbox" checked={materialOnly} disabled={busy} onChange={event => setMaterialOnly(event.target.checked)} />仅看资料
          </label>}
          <TagFilter aliases={availableTags.data?.aliases || []} tags={availableTags.data?.tags || []} results={list.data?.elements || []} selected={tags} disabled={busy} untagged={untagged}
            onUntagged={value => { setUntagged(value); setTags([]); }}
            onChange={next => { setTags(next); setUntagged(false); }} />
          {tags.length > 1 && <Select className="wiki-tag-match" aria-label="标签匹配方式" value={tagMatch} disabled={busy} onChange={setTagMatch}
            options={[{ value: "any", label: "任意匹配" }, { value: "all", label: "全部匹配" }]} />}
          {filterCount > 1 && !!list.data?.pagination.total &&
            <button type="button" className="text-button button-sm wiki-clear-filters" disabled={busy} onClick={clearFilters}>清空筛选</button>}
          <div className="wiki-view-actions">
            {spaceId && showLibraryFilters && !managing && <LibraryFilters
              current={{ kind: tab, q: searchTerm, tags, tagMatch: tags.length > 1 ? tagMatch : "any", materialOnly, untagged }}
              shortcuts={shortcuts.shortcuts} onChanged={shortcuts.refresh} spaceId={spaceId} disabled={busy} onUse={applyFilter} />}
            <LibraryViewControls settings={settings} tab={tab} local={local} busy={busy} managing={managing} stacking={stacking} />
            {!readOnly && !managing && <Menu className="wiki-list-menu" disabled={busy} items={[
              { label: "批量管理", icon: ListChecks, disabled: list.loading || !list.data?.elements.length, onSelect: () => { setSelected(new Set()); setManaging(true); } },
              spaceId && ["all", "text"].includes(tab) && { label: "导出空间笔记", icon: Download, onSelect: () => setNoteExport({}) },
              tab !== "trash" && { label: "导入文件夹为图集", icon: Upload, disabled: creationBusy, onSelect: () => albumFolderInput.current?.click() },
              tab !== "trash" && local && { label: "导入参考图集", icon: Images, disabled: creationBusy, onSelect: () => setReferenceImportOpen(true) },
            ]} />}
          </div></>}>
        {managing && <LibraryBatchBar selected={selected} elements={list.data?.elements} busy={busy} loading={list.loading}
          trash={tab === "trash"} stackSimilar={stackSimilar && !["trash", "album"].includes(tab)} local={local} canMove={spaceProps.spaces?.length > 1}
          onSelect={setSelected} onExport={setNoteExport} onExit={finishManaging} onBusyChange={setBusy} onMaterial={setMaterial} onRestore={restore}
          onTagged={count => {
            setSelected(new Set()); refresh();
            setPurgeNotice(count ? `已为 ${count} 项添加标签` : "所选内容已有这些标签");
          }}
          onMove={() => setMoveOpen(true)}
          onRemove={() => {
            if (tab !== "trash") return trashSelected();
            setPurgeConfirmPhrase(""); setPurgeConfirmation({ ids: [...selected] });
          }} />}
        {availableTags.error && <p className="wiki-error" role="alert">标签列表读取失败<button onClick={refresh}>重试</button></p>}
        {list.data?.searchNotice && <p className="wiki-muted wiki-search-notice" role="status">{list.data.searchNotice}</p>}
        {list.error && <p className="wiki-error" role="alert">{list.error}<button onClick={list.retry}>重试</button></p>}
        {list.loading && !list.data && <div className="wiki-list-loading" role="status"><p className="wiki-muted"><span className="spinner" aria-hidden="true" />正在读取内容…</p>
          <div className="wiki-skeleton-grid" aria-hidden="true">{Array.from({ length: 8 }, (_, index) => <span key={index} className="skeleton" />)}</div></div>}
        {!list.error && !list.data?.localPreview && list.data?.elements.length === 0 && !list.data?.possible?.length && <EmptyState className={firstEntry ? "wiki-empty wiki-first-entry" : "wiki-empty"} icon={firstEntry ? Landscape : hasFilters ? Search : categoryIcon}
          title={emptyTitle} actions={emptyAction}>{emptyHint}</EmptyState>}
        {reading && browsingElements.length > 0 ? <Suspense fallback={<p role="status">正在打开阅读视图…</p>}>
          {!!list.data?.possible?.length && <h2>可能相关 <small>（{browsingElements.length} 条）</small></h2>}
          <ReadingList key={listPath} listPath={listPath} list={list} elements={browsingElements}
            query={searchTerm} positions={readingPositions.current} visible={!stack.length && !albumViewId} busy={busy}
            onOpen={open} onMenu={openContentMenu} onLocate={locateExcerpt} onSaved={readOnly ? undefined : refresh} onEdit={readOnly ? undefined : editText} onShowStack={setMediaStackId}
            onError={setError} onNotice={setPurgeNotice} />
        </Suspense> : <>
          <WindowedWikiGrid key={query.toString()} blockSizes={blockSizes} masonry={view === "masonry"} cardWidth={cardWidth}>{list.data?.elements.map((element, index) => <MediaStackCard key={element.id} element={element} query={searchTerm} loading={index < 8 ? "eager" : "lazy"} onOpen={open} onShowStack={setMediaStackId} onMenu={openContentMenu} onRestore={(id) => restore([id])} onSelect={managing ? toggleSelected : undefined} selected={selected.has(element.id)} disabled={busy} />)}</WindowedWikiGrid>
          <div className="wiki-load-more" ref={list.sentinel}>
            {list.data && !list.data.localPreview && (list.loading ? <span className="wiki-muted" role="status">正在读取更多内容…</span> : list.hasMore ? <button className="text-button" disabled={busy} onClick={list.error ? list.retry : list.loadMore}>{list.error ? "重试加载" : "加载更多"}</button> : list.data.elements.length > 0 ? <span className="wiki-muted" role="status">已显示全部 {list.data.elements.length} {hasCollapsedMembers ? "项" : "条内容"}</span> : null)}
          </div>
          {list.data?.possible?.length > 0 && <section aria-label="可能相关">
            <h2>可能相关 <small>（{list.data.possible.length} 条）</small></h2>
            <WikiGrid masonry={view === "masonry"} cardWidth={cardWidth}>{list.data.possible.map((element, index) => <MediaStackCard key={element.id} element={element} query={searchTerm} loading={index < 8 ? "eager" : "lazy"} onOpen={open} onShowStack={setMediaStackId} onMenu={managing ? undefined : openContentMenu} disabled={busy} />)}</WikiGrid>
          </section>}
        </>}
        </FloatingLayer>
      </div>
      {albumViewId && !stack.length && <AlbumPage key={albumViewId} readingStates={albumReadingStates.current} id={albumViewId} spaceId={spaceProps.currentSpace?.id} revision={resourceRevision} readOnly={readOnly} onBusyChange={setDetailBusy}
        onDetail={open} onContentContextMenu={openContentMenu} onAddReference={readOnly ? undefined : onAddReference}
        pinAction={shortcuts.pinAction(albumViewId)}
        onBack={() => { if (leaveDeskItem()) return; const scroll = savedScroll.current.pop() || 0; setAlbumViewId(null); requestAnimationFrame(() => window.scrollTo(0, scroll)); }}
        onChanged={refresh} />}
      {stack.length > 0 && <ElementDetail readOnly={readOnly} local={local} externalBusy={busy} key={stack.length} id={stack.at(-1).id} pinAction={!albumViewId ? shortcuts.pinAction(stack.at(-1).id) : null}
        expectedSpaceId={stack.at(-1).deskItem ? spaceId : undefined} anchor={stack.at(-1).anchor} onLocate={locateExcerpt}
        searchQuery={stack.at(-1).highlight || (browsingIndex >= 0 ? searchTerm : "")} relationPage={stack.at(-1).page} externalRevision={resourceRevision}
        prepared={stack.at(-1).prepared?.revision === resourceRevision ? stack.at(-1).prepared : undefined}
        navigation={browsingIndex < 0 ? undefined : {
          previous: browsingIndex > 0 ? () => navigateDetail(browsingElements[browsingIndex - 1].id) : undefined,
          next: browsingIndex + 1 < browsingElements.length ? () => navigateDetail(browsingElements[browsingIndex + 1].id) : undefined,
          loading: atLoadedEnd && list.loading,
          switching: detailNavigation?.loading,
          error: detailNavigation?.error || (atLoadedEnd ? list.error : ""),
          retry: detailNavigation?.error ? () => navigateDetail(detailNavigation.id) : list.retry,
        }}
        contextId={stack.at(-1).contextId || stack.at(-2)?.id}
        markerId={stack.at(-1).markerId}
        videoPosition={stack.at(-1).videoPosition}
        onRelationPage={(value) => setStack((current) => current.map((entry, i) => i === current.length - 1 ? { ...entry, page: value } : entry))}
        restoreScroll={detailScroll} onBusyChange={setDetailBusy} onBack={back} onOpen={open} onChanged={refresh} onAddReference={onAddReference}
        onContentContextMenu={openContentMenu}
        headerActions={askAgent} onAskSource={readOnly ? undefined : onAskAgent} onTrashed={(element) => { recordDeletion([element]); setStack([]); savedScroll.current = []; }}
        onRequestMove={!albumViewId && (spaceProps.spaces?.length || 0) > 1 ? (element) => setDetailMoveIds([element.id]) : undefined} />}
    </main>
    {mediaStackId && <MediaStackDialog id={mediaStackId} revision={resourceRevision} readOnly={readOnly} onClose={() => setMediaStackId(null)} onOpen={(id) => { setMediaStackId(null); open(id); }} />}
    {spaceId && noteExport && <Suspense fallback={<p role="status">正在打开笔记导出…</p>}>
      <NoteExportDialog space={spaceProps.currentSpace} selection={noteExport} onClose={() => setNoteExport(null)} />
    </Suspense>}
    {backMenu && <WikiContextMenu pinAction={!albumViewId ? shortcuts.pinAction(backMenu.element?.id) : null} onStartImage={onStartImage} menu={backMenu} onClose={() => setBackMenu(null)} onSetMaterial={!local ? undefined : (element) => setMaterial([element.id], !element.material)} onAddReference={readOnly ? undefined : onAddReference} onEdit={readOnly ? undefined : editText} onBack={back} disabled={busy || detailBusy} onNotice={setPurgeNotice} onError={setError} />}
    {editing && <ElementEditor key={editing.id} element={editing} onBusyChange={setBusy} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); setPurgeNotice("文字已更新"); }} />}
    {!readOnly && <input ref={files} hidden type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime,.mp4,.m4v,.webm,.mov,.md,.markdown,.txt,text/plain,text/markdown" aria-label="导入图片、视频或文本文件" onChange={(e) => selectFiles(e.target.files)} />}
    {(moveOpen || detailMoveIds) && <MoveToSpaceDialog spaces={spaceProps.spaces || []} currentSpaceId={spaceProps.currentSpace?.id}
      ids={detailMoveIds || [...selected]}
      busy={moveBusy} onClose={() => { if (!moveBusy) { setMoveOpen(false); setDetailMoveIds(null); } }}
      onMove={moveSelected} />}
    {albumImport && <AlbumImportDialog plan={albumImport} spaceId={spaceProps.currentSpace?.id}
      onClose={() => setAlbumImport(null)} />}
    {referenceImportOpen && <ReferenceImportDialog spaces={spaceProps.spaces || []} currentSpaceId={spaceProps.currentSpace?.id}
      onClose={() => setReferenceImportOpen(false)} onChanged={refresh} onOpen={id => { setReferenceImportOpen(false); refresh(); open(id); }} />}
    {!readOnly && <input ref={albumFolderInput} hidden type="file" webkitdirectory="" directory="" multiple aria-label="导入文件夹为图集"
      onChange={(e) => { const plan = summarizeDroppedFiles(e.target.files); e.target.value = ""; showFolderPlan(plan); }} />}
    {creation && <AddContentDialog spaceName={spaceProps.currentSpace?.name} value={creation} onChange={setCreation} onChooseFiles={() => files.current.click()}
      onClose={() => setCreation(null)} onBusyChange={setCreationBusy} onSaved={contentSaved} onComplete={completeCreation} />}
    {purgeConfirmation && <ConfirmDialog label="确认永久删除" title={purgeConfirmation.all ? "清空回收站？" : `永久删除选中的 ${purgeConfirmation.ids.length} 项？`}
      busy={busy} busyLabel="正在删除…" confirmDisabled={purgeConfirmPhrase !== "永久删除"}
      confirmLabel={purgeConfirmation.all ? "清空回收站" : `永久删除 ${purgeConfirmation.ids.length} 项`}
      onCancel={() => { setPurgeConfirmation(null); setPurgeConfirmPhrase(""); }} onConfirm={purgeTrash}>
      <p>仅删除{spaceProps.currentSpace ? `「${spaceProps.currentSpace.name}」` : "当前空间"}回收站中的{purgeConfirmation.all ? "全部内容，包括被筛选隐藏和还未加载的内容" : "选中内容"}。原始图片和视频文件、视频标注、对话副本和关联都会删除，无法恢复。</p>
      <label className="wiki-purge-confirm"><span>输入「永久删除」以确认</span><input value={purgeConfirmPhrase} onChange={(e) => setPurgeConfirmPhrase(e.target.value)} autoFocus disabled={busy} placeholder="永久删除" autoComplete="off" spellCheck={false} /></label>
    </ConfirmDialog>}
    {dragging && <div className="wiki-drop-overlay"><Upload size={42} /><h2>松开后导入；拖入文件夹将识别为图集</h2></div>}
  </div>;
}
