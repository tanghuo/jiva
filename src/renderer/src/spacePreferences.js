import { readPreference, writePreference } from "./preferenceCookie.js";
import { DEFAULT_SPACE_COLOR } from "../../shared/domain/spaces.js";

const SPACE_COOKIE = "jivaSpaceId";

export function readStoredSpaceId() {
  const value = Number(readPreference(SPACE_COOKIE));
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function writeStoredSpaceId(spaceId) {
  writePreference(SPACE_COOKIE, String(spaceId));
}

export function applySpaceAccent(color = DEFAULT_SPACE_COLOR) {
  const accent = color || DEFAULT_SPACE_COLOR;
  document.documentElement.style.setProperty("--space-accent", accent);
}

export { DEFAULT_SPACE_COLOR, SPACE_COLOR_PRESETS } from "../../shared/domain/spaces.js";
