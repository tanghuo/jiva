import { readPreference, writePreference } from "./preferenceCookie.js";

const pageCookie = "jivaLastPage";
const startupCookie = "jivaStartup";
const savedPagePattern = /^#(?:desk|wiki|workbench(?:\?session=\d+(?:&turn=\d+)?)?|workflow(?:\?run=\d+(?:&step=[^&]*&review=\d+(?:&index=\d+)?)?)?|imports(?:\?task=\d+)?|shares|code-projects|aionui)$/;
const fixedPages = ["desk", "wiki", "workbench"];

export function readStartupPage() {
  const saved = readPreference(startupCookie);
  return fixedPages.includes(saved) ? saved : "last";
}

export function setStartupPage(value) {
  writePreference(startupCookie, value);
  return readStartupPage() === value;
}

export function rememberPage() {
  const hash = location.hash || "#desk";
  if (!savedPagePattern.test(hash)) return;
  const tab = hash === "#wiki" ? history.state?.wikiTab : undefined;
  writePreference(pageCookie, JSON.stringify({ hash, tab }));
}

export function openStartupPage() {
  if (location.hash) return;
  const startup = readStartupPage();
  let destination = { hash: startup === "last" ? "#desk" : "#" + startup };
  if (startup === "last") {
    try {
      const last = JSON.parse(readPreference(pageCookie) || "null");
      if (typeof last?.hash === "string" && savedPagePattern.test(last.hash)) destination = last;
    } catch { /* Ignore malformed preferences. */ }
  }
  history.replaceState({ ...history.state, wikiTab: destination.tab }, "", destination.hash);
}

export function currentSection(lanGuest) {
  const hash = window.location.hash || "";
  if (hash.startsWith("#shares")) return "shares";
  if (lanGuest) return "wiki";
  if (hash.startsWith("#agent")) return "workbench";
  if (!hash) return "desk";
  return ["desk", "code-projects", "imports", "aionui", "workflow", "workbench"]
    .find(key => hash === "#" + key || hash.startsWith("#" + key + "?")) || "wiki";
}
