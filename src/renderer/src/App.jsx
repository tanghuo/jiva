import { Activity, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Bell, Settings, History, Keyboard } from "lucide-react";
import useSessionNotifications, { resultLabel } from './features/agentWorkbench/useSessionNotifications.js';
import SessionNotificationList, { usePendingTasks } from './SessionNotificationList.jsx';
import { Toast } from './ui/Toast.jsx';
import KeyboardShortcuts from "./KeyboardShortcuts.jsx";
import { isEditableTarget, overlayOpen } from "./shortcuts.js";
import { installBackGesture } from "./backGesture.js";
import AlbumImportStatus from "./AlbumImportStatus.jsx";
import MagnetImportStatus from './MagnetImportStatus.jsx';
import LiquidGlassController from "./LiquidGlassController.jsx";
import WikiSidebar, { wikiSections } from "./WikiSidebar.jsx";
import ReferenceTray from "./ReferenceTray.jsx";
import useReferenceTray from "./useReferenceTray.js";
import { DialogFrame } from "./ui/ConfirmDialog.jsx";
import { request } from "./api.js";
import useQuota from './useQuota.js';
import QuotaFloat, { QuotaRing } from './QuotaFloat.jsx';
import PageErrorBoundary from './PageErrorBoundary.jsx';
import { useQuotaPreferences } from './quotaPreferences.js';
import { applySpaceAccent, readStoredSpaceId, writeStoredSpaceId } from './spacePreferences.js';
import { setActiveSpaceId } from './api.js';
import { CreateSpaceDialog } from './SpaceSwitcher.jsx';
import { currentSection as pageSection, openStartupPage, rememberPage } from "./startupPage.js";
import "./wiki.css";
import "./surfaces.css";
import "./shell.css";
import "./visual-c.css";
import "./liquid-glass.css";

const access = document.querySelector('meta[name="wiki-access"]')?.content;
const readOnly = access === "read-only";
// LAN visitors never get the agent, settings or other local-only tools.
const lanGuest = readOnly || access === "lan-edit";
const loadLibrary = () => import('./WikiApp.jsx');
const WikiApp = lazy(loadLibrary);
const Desk = lazy(() => import("./features/desk/Desk.jsx"));
const SettingsDialog = lazy(() => import('./SettingsDialog.jsx'));
const AgentSourcePreview = lazy(() => import('./AgentSourcePreview.jsx'));
const TokenUsagePanel = lazy(() => import('./TokenUsagePanel.jsx'));
const OrganizationPanel = lazy(() => import('./OrganizationPanel.jsx'));
const TemporaryShares = lazy(() => import('./TemporaryShares.jsx'));
const WorkflowApp = lazy(() => import('./features/workflow/WorkflowApp.jsx'));
const MagnetImports = lazy(() => import('./MagnetImports.jsx'));
const AgentWorkbench = lazy(() => import('./features/agentWorkbench/AgentWorkbench.jsx'));
const AionuiExperiment = lazy(() => import('./features/aionui/AionuiExperiment.jsx'));
const CodeProjects = lazy(() => import('./features/codeProjects/CodeProjects.jsx'));
function DeferredDialog({ label, onClose, children }) {
  return <PageErrorBoundary fallback={<DialogFrame title={label} closeLabel={`关闭${label}`} onClose={onClose}>
    <p role="alert">暂时无法打开{label}。请先保存正在编辑的内容，再刷新页面重试。</p>
  </DialogFrame>}>
    <Suspense fallback={<DialogFrame title={`正在打开${label}…`} closeLabel={`关闭${label}`} onClose={onClose} />}>
      {children}
    </Suspense>
  </PageErrorBoundary>;
}

if (!lanGuest) openStartupPage();
const currentSection = () => pageSection(lanGuest);

export default function App() {
  const { stream: sessionStream, unread, recent } = useSessionNotifications(!lanGuest);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const pending = usePendingTasks(!lanGuest, notificationsOpen);
  const pendingCount = pending.reviews.length + pending.imports.length;
  function openNotificationPage(hash) {
    setNotificationsOpen(false);
    if (location.hash === '#' + hash) window.dispatchEvent(new Event('hashchange'));
    else location.hash = hash;
  }
  function openResult(result) {
    openNotificationPage(`workbench?session=${result.sessionId}` + (result.turnId ? `&turn=${result.turnId}` : ''));
  }
  const quotaPreferences = useQuotaPreferences();
  const quota = useQuota(!lanGuest && quotaPreferences.enabled);
  const [spaces, setSpaces] = useState([]);
  const [spacesLoaded, setSpacesLoaded] = useState(false);
  const [currentSpaceId, setCurrentSpaceId] = useState(() => readStoredSpaceId());
  const [spaceSwitching, setSpaceSwitching] = useState(false);
  const [createSpaceOpen, setCreateSpaceOpen] = useState(false);
  const [spaceBusy, setSpaceBusy] = useState(false);
  const spaceSwitchTimer = useRef(null);
  const restoreSpaceFocus = useRef(false);
  const currentSpace = spaces.find((space) => space.id === currentSpaceId) || spaces[0] || null;
  useEffect(() => {
    try {
      for (const key of Object.keys(localStorage)) if (/^wikiChat(?:Draft|Attachments|Activity):/.test(key)) localStorage.removeItem(key);
    } catch { /* Storage may be disabled. */ }
  }, []);
  const [section, setSection] = useState(currentSection);
  useEffect(() => {
    // On a direct library launch its code can load alongside the space list.
    // React.lazy owns reporting import errors when the library is rendered.
    if (section === "wiki" && !spacesLoaded) void loadLibrary().catch(() => {});
  }, [section, spacesLoaded]);
  useEffect(() => {
    if (lanGuest) return;
    rememberPage();
    window.addEventListener('pagehide', rememberPage);
    window.addEventListener('hashchange', rememberPage);
    return () => { window.removeEventListener('pagehide', rememberPage); window.removeEventListener('hashchange', rememberPage); };
  }, []);
  const [visited, setVisited] = useState(() => new Set([section]));
  const workspaceScroll = useRef({});
  const previousSection = useRef(section);
  const wikiCurrentTab = useRef(wikiSections.some(tab => tab.key === history.state?.wikiTab) ? history.state.wikiTab : "all");
  const wikiTabChanged = useCallback((key) => {
    wikiCurrentTab.current = key;
    if (currentSection() === "wiki" && history.state?.wikiTab !== key) history.replaceState({ ...history.state, wikiTab: key }, "");
    if (!lanGuest) rememberPage();
  }, []);
  const [wikiTabRequest, setWikiTabRequest] = useState(null);
  function chooseWikiTab(key, contentDraft) {
    // The current scroll position belongs to the workspace hosting this sidebar.
    setWikiTabRequest({ key, scroll: workspaceScroll.current.wiki || 0, contentDraft });
    window.location.hash = "wiki";
  }
  const deskDrafts = useRef(new Map());
  const deskOpener = useRef(null);
  useEffect(() => {
    // An unconfirmed write can belong to a space or workspace we already left.
    function flush(event) {
      for (const draft of deskDrafts.current.values()) {
        const state = draft.snapshot();
        if (state.dirty) void draft.flush();
        if (event.type === "beforeunload" && (state.dirty || state.saving || state.error && state.ready)) {
          event.preventDefault();
          event.returnValue = true;
        }
      }
    }
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    return () => { window.removeEventListener("pagehide", flush); window.removeEventListener("beforeunload", flush); };
  }, []);
  function browseDesk(filter, entry) {
    deskOpener.current = document.activeElement;
    setWikiTabRequest({ key: filter.kind || "all", filter, entry, scroll: workspaceScroll.current.wiki || 0 });
    setOpenRequest(null);
    const fromDesk = location.hash === "#desk";
    window.location.hash = "wiki";
    if (entry && fromDesk) history.replaceState({ ...history.state, jivaDeskItem: true, jivaCanGoBack: true }, "");
  }
  const [wikiRevision, setWikiRevision] = useState(0), [openRequest, setOpenRequest] = useState(null);
  const refreshWiki = useCallback(() => setWikiRevision((n) => n + 1), []);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await request("/api/spaces");
        if (cancelled) return;
        setSpaces(result.spaces || []);
        const stored = readStoredSpaceId();
        const next = result.spaces?.find((space) => space.id === stored) || result.spaces?.[0] || null;
        if (next) {
          setCurrentSpaceId(next.id);
          writeStoredSpaceId(next.id);
          setActiveSpaceId(next.id);
          applySpaceAccent(next.color);
        }
      } catch { /* Space list loads with the shell; content requests fall back to the default space. */ }
      finally { if (!cancelled) setSpacesLoaded(true); }
    })();
    return () => { cancelled = true; };
  }, [wikiRevision]);
  useEffect(() => {
    if (!currentSpace) return;
    setActiveSpaceId(currentSpace.id);
    writeStoredSpaceId(currentSpace.id);
    applySpaceAccent(currentSpace.color);
  }, [currentSpace?.id, currentSpace?.color]);
  function selectSpace(space, { restoreFocus = false } = {}) {
    if (!space || space.id === currentSpaceId) return;
    restoreSpaceFocus.current = restoreFocus && section === "wiki";
    setOpenRequest(null);
    setSourcePreview(null);
    setWikiTabRequest(null);
    workspaceScroll.current.wiki = 0;
    deskOpener.current = null;
    workspaceScroll.current.desk = 0;
    if (section === "desk" || section === 'wiki') window.scrollTo(0, 0);
    setSpaceSwitching(true);
    setCurrentSpaceId(space.id);
    writeStoredSpaceId(space.id);
    setActiveSpaceId(space.id);
    applySpaceAccent(space.color);
    refreshWiki();
    clearTimeout(spaceSwitchTimer.current);
    spaceSwitchTimer.current = setTimeout(() => setSpaceSwitching(false), 150);
  }
  useLayoutEffect(() => {
    if (!restoreSpaceFocus.current) return;
    restoreSpaceFocus.current = false;
    // Changing spaces remounts the Wiki sidebar along with the content view.
    const trigger = [...document.querySelectorAll(".space-switcher-trigger")].find((button) => button.getClientRects().length);
    trigger?.focus({ preventScroll: true });
  }, [currentSpaceId]);
  async function createSpace(payload) {
    setSpaceBusy(true);
    try {
      const space = await request("/api/spaces", { method: "POST", body: JSON.stringify(payload) });
      setSpaces((current) => [...current, space]);
      setCreateSpaceOpen(false);
      selectSpace(space);
      return space;
    } finally { setSpaceBusy(false); }
  }
  const spaceProps = {
    spaces, currentSpace, spaceSwitching,
    onSelectSpace: selectSpace,
    onCreateSpace: lanGuest ? undefined : () => setCreateSpaceOpen(true),
  };

  const [sourcePreview, setSourcePreview] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState("general");
  const [usageOpen, setUsageOpen] = useState(false);
  const [organizationOpen, setOrganizationOpen] = useState(false), [organizationBusy, setOrganizationBusy] = useState(false);
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || "auto");
  useEffect(() => {
    const close = (event) => {
      // A modal returns focus to its opener when it closes.
      if (event.target.closest?.('dialog[open]')) return;
      for (const menu of document.querySelectorAll("details.library-menu[open], details.workspace-tools-more[open]")) {
        if (!menu.contains(event.target)) menu.open = false;
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("focusin", close); };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    // Cookies preserve preferences across the desktop backend's changing ports.
    try { document.cookie = `selfWikiTheme=${theme}; Path=/; Max-Age=31536000; SameSite=Strict`; }
    catch { /* Theme switching still works when preferences cannot be saved. */ }
  }, [theme]);
  const [atmosphere, setAtmosphere] = useState(() => {
    try { return document.cookie.split(";").some((entry) => entry.trim() === "selfWikiAtmosphere=soft") ? "soft" : "full"; }
    catch { return "full"; }
  });
  useEffect(() => {
    document.documentElement.dataset.atmosphere = atmosphere;
    try { document.cookie = `selfWikiAtmosphere=${atmosphere}; Path=/; Max-Age=31536000; SameSite=Strict`; }
    catch { /* ignore */ }
  }, [atmosphere]);
  const [liquidGlass, setLiquidGlass] = useState(() => {
    try { return !document.cookie.split(";").some((entry) => entry.trim() === "selfWikiLiquidGlass=off"); }
    catch { return true; }
  });
  useEffect(() => {
    try { document.cookie = `selfWikiLiquidGlass=${liquidGlass ? "on" : "off"}; Path=/; Max-Age=31536000; SameSite=Strict`; }
    catch { /* ignore */ }
  }, [liquidGlass]);
  const [cardTagDisplay, setCardTagDisplay] = useState(() => {
    try { return document.cookie.split(";").some((entry) => entry.trim() === "selfWikiCardTagDisplay=hover") ? "hover" : "always"; }
    catch { return "always"; }
  });
  useEffect(() => {
    document.documentElement.dataset.cardTagDisplay = cardTagDisplay;
    // The desktop backend changes ports on launch; cookies keep this preference across ports.
    try { document.cookie = `selfWikiCardTagDisplay=${cardTagDisplay}; Path=/; Max-Age=31536000; SameSite=Strict`; }
    catch { /* Browsing still works when preferences cannot be saved. */ }
    return () => { delete document.documentElement.dataset.cardTagDisplay; };
  }, [cardTagDisplay]);
  useEffect(() => {
    const change = () => {
      if (uploading) { window.location.hash = section; return; }
      const next = currentSection();
      if (next !== section) workspaceScroll.current[section] = window.scrollY;
      setSection(next); setSourcePreview(null);
      setVisited((current) => current.has(next) ? current : new Set([...current, next]));
      if (next !== "wiki") setOpenRequest(null);
    };
    const restoreTab = (event) => {
      if (uploading || currentSection() !== "wiki" || !wikiSections.some(tab => tab.key === event.state?.wikiTab)) return;
      setWikiTabRequest({ key: event.state.wikiTab, scroll: section === "wiki" ? window.scrollY : workspaceScroll.current.wiki || 0 });
    };
    window.addEventListener("popstate", restoreTab);
    window.addEventListener("hashchange", change);
    return () => { window.removeEventListener("popstate", restoreTab); window.removeEventListener("hashchange", change); };
  }, [uploading, section]);
  useLayoutEffect(() => {
    // A requested category change restores its own position in WikiApp. The
    // previous workspace position may belong to a much longer category.
    if (previousSection.current === section) return;
    previousSection.current = section;
    if (section === "wiki" && wikiTabRequest && (wikiTabRequest.filter || wikiTabRequest.key !== wikiCurrentTab.current)) return;
    const frame = requestAnimationFrame(() => {
      window.scrollTo(0, workspaceScroll.current[section] || 0);
      if (section === "desk") {
        const opener = deskOpener.current;
        deskOpener.current = null;
        if (opener?.isConnected && opener.matches("button, a")) opener.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [section]);
  const [shortcutsOpen, setShortcutsOpen] = useState(false), [searchRequest, setSearchRequest] = useState(null);
  const shortcutState = useRef({});
  shortcutState.current = { section, uploading };
  useEffect(() => installBackGesture(() => shortcutState.current.uploading), []);
  useEffect(() => {
    function keydown(event) {
      if (event.defaultPrevented || event.isComposing || event.altKey) return;
      const { section: current, uploading: busy } = shortcutState.current;
      const typing = isEditableTarget(event.target);
      const searchKey = (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "k";
      if (searchKey || (event.key === "/" && !typing && !event.ctrlKey && !event.metaKey)) {
        if (overlayOpen() || busy) return;
        event.preventDefault();
        if (current === "desk") {
          const input = document.querySelector(".desk-search input");
          if (input) { input.focus(); input.select(); return; }
        }
        if (current !== "wiki") window.location.hash = "wiki";
        setSearchRequest({});
        return;
      }
      if (event.key === "?" && !typing && !event.ctrlKey && !event.metaKey && !overlayOpen()) { event.preventDefault(); setShortcutsOpen(true); return; }

    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, []);
  const referenceTray = useReferenceTray(!lanGuest, wikiRevision);
  const { references, setReferences, collapsed: referencesCollapsed, setCollapsed: setReferencesCollapsed } = referenceTray;
  const [referenceError, setReferenceError] = useState(""), [referenceBusy, setReferenceBusy] = useState(false);
  const referenceStarting = useRef(false);
  const referenceRequest = useRef(null);
  function addReference(element) {
    if (referenceStarting.current) return;
    if (!['image', 'text'].includes(element.kind)) return;
    setReferencesCollapsed(false); setReferenceError(""); referenceRequest.current = null;
    setReferences(current => {
      if (current.some(entry => entry.id === element.id)) return current;
      if (current.length >= 12) { setReferenceError("最多加入 12 份资料，请先移除部分内容。"); return current; }
      if (element.kind === 'image') {
        const images = current.filter(item => item.kind === 'image').length;
        if (images >= 8) { setReferenceError("资料篮最多携带 8 张图片，可继续添加文字。"); return current; }
        if (images + current.filter(item => !item.kind).length >= 8) { setReferenceError("请先读取已选资料，再添加图片。"); return current; }
      }
      return [...current, element];
    });
  }
  async function startReferenceChat(single = null) {
    if (referenceStarting.current || uploading || (!single && (referenceTray.unresolved || !references.length))) return;
    referenceStarting.current = true; setReferenceBusy(true); setReferenceError("");
    const elements = single ? [single] : await referenceTray.validate();
    if (!elements?.length) { referenceStarting.current = false; setReferenceBusy(false); return; }
    try {
      const sourceIds = elements.map(element => element.id), signature = JSON.stringify(sourceIds);
      if (referenceRequest.current?.signature !== signature) referenceRequest.current = { signature, key: crypto.randomUUID() };
      const session = await request('/api/agent/wiki-template', { method: 'POST', body: JSON.stringify({ requestKey: referenceRequest.current.key, sourceIds }) });
      const ids = new Set(elements.map(element => element.id));
      if (!single) setReferences(current => current.filter(element => !ids.has(element.id)));
      referenceRequest.current = null;
      setSourcePreview(null); window.location.hash = 'workbench?session=' + session.id;
    } catch (error) { if (single) throw error; setReferenceError(error.message); }
    finally { referenceStarting.current = false; setReferenceBusy(false); }
  }
  function selectForAgent(element) { addReference(element); }
  function askAgent(element) { if (element?.id) return startReferenceChat(element); window.location.hash = 'workbench'; }
  function startImageDraft(element) {
    const query = new URLSearchParams({ referenceImage: element.id, spaceId: element.spaceId || currentSpaceId });
    setSourcePreview(null);
    window.location.hash = 'workbench?' + query;
  }
  function openSource(id) {
    if (section === 'wiki') setOpenRequest({ id });
    else setSourcePreview(id);
  }
  function browseSource(id, contextId, spaceId) {
    const destination = spaces.find(space => space.id === spaceId);
    if (destination && destination.id !== currentSpaceId) selectSpace(destination);
    setOpenRequest({ id, contextId }); setSourcePreview(null); workspaceScroll.current.wiki = 0; window.location.hash = "wiki"; }
  useEffect(() => {
    const open = (event) => {
      setSettingsSection(event.detail?.section || "general");
      setSettingsOpen(true);
    };
    const close = () => setSettingsOpen(false);
    window.addEventListener("jiva-close-settings", close);
    window.addEventListener("jiva-open-settings", open);
    return () => { window.removeEventListener("jiva-open-settings", open); window.removeEventListener("jiva-close-settings", close); };
  }, []);
  const workspaceNavigation = <>
      {!lanGuest && <button type="button" className="nav-item workspace-notifications" disabled={uploading} onClick={() => setNotificationsOpen(true)}
        aria-label={pendingCount ? `通知，${pendingCount} 项待你处理，${unread.size} 个未读会话` : unread.size ? `通知，${unread.size} 个未读会话` : '通知'}><Bell size={18} /><span>通知</span>
        {pendingCount + unread.size > 0 && <b className="notification-count">{pendingCount + unread.size}</b>}
      </button>}
      <div className="workspace-footer">
        {!lanGuest && <div className="workspace-settings-row">
          <button className="nav-item workspace-settings" onClick={() => { setSettingsSection("general"); setSettingsOpen(true); }}><Settings size={18} />设置</button>
          {quotaPreferences.enabled && quotaPreferences.position === 'sidebar' && section !== 'aionui' && !settingsOpen && <QuotaRing quota={quota}/>}
        </div>}
        <div className="workspace-footer-links">

          {!lanGuest && <button type="button" className="text-button button-sm" title="键盘快捷键 (?)" onClick={() => setShortcutsOpen(true)}><Keyboard size={14} />快捷键</button>}
          {!lanGuest && <details className="workspace-tools-more" onKeyDown={(event) => {
            if (event.key === "Escape" && event.currentTarget.open) {
              event.preventDefault(); event.stopPropagation();
              event.currentTarget.open = false; event.currentTarget.querySelector("summary").focus();
            }
          }}>
            <summary>用量与整理</summary>
            <div className="workspace-tools-more-body">
              <button className="text-button button-sm" disabled={uploading} onClick={() => setOrganizationOpen(true)}><History size={14} />整理历史</button>
              <button className="text-button button-sm" onClick={() => setUsageOpen(true)}>Token 用量</button>
            </div>
          </details>}
        </div>
        {lanGuest && <span className="workspace-local"><i />{readOnly ? "局域网 · 只读浏览" : "局域网 · 可编辑"}</span>}
      </div>
    </>;
  // The library owns the whole layout (including paste and drop), unlike
  // workspaces with a separately mounted sidebar. Reveal its shell in one commit.
  const loadingSpace = section === "wiki" && !spacesLoaded;
  const pendingSpace = <p role="status">正在载入内容空间…</p>;
  if (loadingSpace && visited.size === 1) return pendingSpace;
  return <Suspense fallback={<p role="status">正在打开内容库…</p>}>
    <a className="skip-link" href="#main-content" onClick={(event) => {
      event.preventDefault();
      const main = [...document.querySelectorAll(".app-workspace main")].find((node) => node.getClientRects().length);
      if (!main) return;
      // Focusable only while targeted, so clicks inside the page never move focus to <main>.
      main.setAttribute("tabindex", "-1"); main.focus();
      main.addEventListener("blur", () => main.removeAttribute("tabindex"), { once: true });
    }}>跳到主要内容</a>
    <div className="app-layout">
    <div className={`app-workspace ${spaceSwitching ? "is-space-switching" : ""}`} data-space-switching={spaceSwitching || undefined}>
    {loadingSpace && pendingSpace}
    {visited.has("desk") && !lanGuest && <Activity mode={section === "desk" ? "visible" : "hidden"}><div className="wiki-shell desk-shell">
      <WikiSidebar activeTab="desk" busy={uploading} onChooseTab={chooseWikiTab} {...spaceProps}>{workspaceNavigation}</WikiSidebar>
      <PageErrorBoundary label="书桌"><Suspense fallback={<p role="status">正在打开书桌…</p>}>
        {!spacesLoaded ? pendingSpace : currentSpace
          ? <Desk key={currentSpace.id} space={currentSpace} revision={wikiRevision} drafts={deskDrafts.current}
            onBrowse={browseDesk} onCreate={input => chooseWikiTab("all", input || {})}
            onChanged={refreshWiki} onBusyChange={setUploading} />
          : <main className="wiki-main"><p role="alert">无法读取内容空间。<button onClick={refreshWiki}>重新读取</button></p></main>}
      </Suspense></PageErrorBoundary>
    </div></Activity>}
    {visited.has("wiki") && spacesLoaded && <Activity mode={section === "wiki" ? "visible" : "hidden"}>
      <PageErrorBoundary label="内容库" sidebar={<WikiSidebar activeTab={wikiCurrentTab.current} onChooseTab={chooseWikiTab} readOnly={readOnly} {...spaceProps}>{workspaceNavigation}</WikiSidebar>}>
        <WikiApp key={currentSpaceId || 'default'} initialTab={wikiCurrentTab.current} readOnly={readOnly} local={!lanGuest} tabRequest={wikiTabRequest} onTabHandled={setWikiTabRequest} onTabChange={wikiTabChanged} onBusyChange={setUploading} workspaceNavigation={workspaceNavigation} searchRequest={searchRequest}
          onAddReference={lanGuest ? undefined : addReference} onAskAgent={lanGuest ? undefined : askAgent} onStartImage={lanGuest ? undefined : startImageDraft} externalRevision={wikiRevision} onChanged={refreshWiki} openRequest={openRequest} spaceProps={spaceProps} spaceSwitching={spaceSwitching} />
      </PageErrorBoundary>
    </Activity>}
    {section === 'code-projects' && !lanGuest && <div className="wiki-shell code-project-shell"><WikiSidebar activeTab="code-projects" onChooseTab={chooseWikiTab} {...spaceProps}>{workspaceNavigation}</WikiSidebar><PageErrorBoundary label="代码项目"><Suspense fallback={<p role="status">正在打开代码项目…</p>}><CodeProjects /></Suspense></PageErrorBoundary></div>}
    {section === "shares" && <div className="wiki-shell"><WikiSidebar activeTab="shares" readOnly={lanGuest} onChooseTab={chooseWikiTab} {...spaceProps}>{workspaceNavigation}</WikiSidebar><PageErrorBoundary label="临时分享"><Suspense fallback={<p role="status">正在打开临时分享…</p>}><TemporaryShares local={!lanGuest} /></Suspense></PageErrorBoundary></div>}
    {section === 'imports' && !lanGuest && <div className="wiki-shell"><WikiSidebar activeTab="imports" onChooseTab={chooseWikiTab} {...spaceProps}>{workspaceNavigation}</WikiSidebar><PageErrorBoundary label="磁力导入"><Suspense fallback={<p role="status">正在打开导入任务…</p>}><MagnetImports spaces={spaces} currentSpaceId={currentSpaceId} onOpen={browseSource} onChanged={refreshWiki} /></Suspense></PageErrorBoundary></div>}
    {visited.has('workflow') && !lanGuest && <Activity mode={section === 'workflow' ? 'visible' : 'hidden'}><div className="wiki-shell"><WikiSidebar activeTab="workflow" onChooseTab={chooseWikiTab} {...spaceProps}>{workspaceNavigation}</WikiSidebar><PageErrorBoundary label="工作流"><Suspense fallback={<p role="status">正在打开工作流…</p>}><WorkflowApp /></Suspense></PageErrorBoundary></div></Activity>}
    {visited.has('workbench') && !lanGuest && <Activity mode={section === 'workbench' ? 'visible' : 'hidden'}><div className="wiki-shell workbench-shell"><WikiSidebar activeTab="workbench" onChooseTab={chooseWikiTab} {...spaceProps}>{workspaceNavigation}</WikiSidebar><PageErrorBoundary label="工作台"><Suspense fallback={<p role="status">正在打开工作台…</p>}><AgentWorkbench currentSpace={currentSpace} onCreateContent={input => chooseWikiTab('all', input)} spaces={spaces} onSaved={refreshWiki} onOpen={browseSource} sessionStream={sessionStream} unread={unread} /></Suspense></PageErrorBoundary></div></Activity>}
    {visited.has('aionui') && !lanGuest && <Activity mode={section === 'aionui' ? 'visible' : 'hidden'}><div className="wiki-shell aionui-experiment-shell"><WikiSidebar activeTab="aionui" onChooseTab={chooseWikiTab} {...spaceProps}>{workspaceNavigation}</WikiSidebar><PageErrorBoundary label="实验入口"><Suspense fallback={<p role="status">正在打开实验入口…</p>}><AionuiExperiment active={section === 'aionui'} occluded={settingsOpen || shortcutsOpen || usageOpen || organizationOpen || notificationsOpen || sourcePreview !== null} /></Suspense></PageErrorBoundary></div></Activity>}
    </div>
    </div>
    {!lanGuest && section !== "workbench" && section !== 'aionui' && (references.length > 0 || referenceTray.error) && <ReferenceTray elements={references} collapsed={referencesCollapsed} onCollapse={setReferencesCollapsed} busy={referenceBusy || uploading} loading={referenceTray.loading} error={referenceTray.error || referenceError} onRetry={referenceTray.error ? referenceTray.retry : undefined} startDisabled={referenceTray.loading || referenceTray.unresolved || !references.length || references.filter(item => item.kind === 'image').length > 8}
      onRemove={(id) => { setReferences((current) => current.filter((element) => element.id !== id)); setReferenceError(""); referenceRequest.current = null; }} onClear={() => { setReferences([]); setReferenceError(""); referenceRequest.current = null; }}
      onOpen={openSource} onStart={() => startReferenceChat()} />}
    {sourcePreview !== null && <DeferredDialog label="资料预览" onClose={() => setSourcePreview(null)}>
      <AgentSourcePreview onStartImage={startImageDraft} key={sourcePreview} id={sourcePreview} onClose={() => setSourcePreview(null)} onBrowse={browseSource} onReference={(element) => { selectForAgent(element); setSourcePreview(null); }} onAddReference={(element) => { addReference(element); setSourcePreview(null); }} />
    </DeferredDialog>}
    <LiquidGlassController enabled={liquidGlass} atmosphere={atmosphere} />
    {notificationsOpen && <SessionNotificationList pending={pending} onNavigate={openNotificationPage} unread={unread} onClose={() => setNotificationsOpen(false)} onOpen={openResult} />}
    {recent && !notificationsOpen && (section !== 'workbench' || Number(new URLSearchParams(location.hash.split('?')[1]).get('session')) !== recent.sessionId) &&
      <div className="toast-region"><Toast icon={Bell} action={<button type="button" className="text-button" disabled={uploading} onClick={() => openResult(recent)}>查看结果</button>}>
        {resultLabel(recent)} · {recent.title}
      </Toast></div>}
    {!readOnly && <AlbumImportStatus onChanged={refreshWiki} />}
    {!lanGuest && <MagnetImportStatus hidden={section === 'imports' || settingsOpen} onChanged={refreshWiki} />}
    {!lanGuest && quotaPreferences.enabled && quotaPreferences.position !== 'sidebar' && <QuotaFloat quota={quota} position={quotaPreferences.position} hidden={section==='aionui' || settingsOpen} />}
    {settingsOpen && !lanGuest && <DeferredDialog label="设置" onClose={() => setSettingsOpen(false)}>
      <SettingsDialog key={settingsSection} initialSection={settingsSection} theme={theme} onThemeChange={setTheme} atmosphere={atmosphere} onAtmosphereChange={setAtmosphere} liquidGlass={liquidGlass} onLiquidGlassChange={setLiquidGlass} cardTagDisplay={cardTagDisplay} onCardTagDisplayChange={setCardTagDisplay} onChanged={refreshWiki} onClose={() => setSettingsOpen(false)} />
    </DeferredDialog>}
    {shortcutsOpen && <KeyboardShortcuts onClose={() => setShortcutsOpen(false)} />}
    {usageOpen && !lanGuest && <DeferredDialog label="用量统计" onClose={() => setUsageOpen(false)}>
      <TokenUsagePanel onClose={() => setUsageOpen(false)} />
    </DeferredDialog>}
    {organizationOpen && !lanGuest && <DialogFrame bare label="整理历史" className="wiki-dialog organization-dialog organization-library-dialog" onClose={() => !organizationBusy && setOrganizationOpen(false)} title="整理历史" description="查看 AI 为哪些内容补充了标签和关联。" closeLabel="关闭整理历史" busy={organizationBusy}>
      <Suspense fallback={<p role="status">正在读取整理历史…</p>}>
      <OrganizationPanel mode="history" onBusyChange={setOrganizationBusy} onChanged={refreshWiki} onOpen={(id) => { setOrganizationOpen(false); browseSource(id); }} />
      </Suspense>
    </DialogFrame>}
    {createSpaceOpen && !lanGuest && <CreateSpaceDialog busy={spaceBusy} onClose={() => !spaceBusy && setCreateSpaceOpen(false)} onCreate={createSpace} />}
  </Suspense>;
}
