// `?api=` lets the Vite dev server talk to a separately started backend. Production builds
// always use their own origin, and only loopback backends are accepted at all.
function devApiBase() {
  if (!import.meta.env?.DEV) return "";
  const requested = new URLSearchParams(window.location.search).get("api");
  if (!requested) return "";
  try {
    const url = new URL(requested);
    if (!["http:", "https:"].includes(url.protocol) || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return "";
    return url.origin;
  } catch { return ""; }
}
const apiBase = devApiBase();

let activeSpaceId = null;
export function setActiveSpaceId(spaceId) { activeSpaceId = spaceId || null; }
export function getActiveSpaceId() { return activeSpaceId; }

const spaceScoped = /\/api\/(elements|tags|canvas|images|videos|relations|vocabulary|trash|tag-relations|visual-search)(\b|\/|\?)/;

function withSpace(path) {
  if (!activeSpaceId || !spaceScoped.test(path) || /[?&]spaceId=/.test(path)) return path;
  return `${path}${path.includes("?") ? "&" : "?"}spaceId=${encodeURIComponent(activeSpaceId)}`;
}

export function apiUrl(path) {
  return `${apiBase}${path.startsWith("/") ? path : `/${path}`}`;
}

export async function request(path, { blobType, ...options } = {}) {
  const headers = { "content-type": "application/json", ...options.headers };
  if (activeSpaceId && spaceScoped.test(path) && !headers["x-jiva-space-id"]) {
    headers["x-jiva-space-id"] = String(activeSpaceId);
  }
  const response = await fetch(apiUrl(withSpace(path)), {
    ...options,
    headers,
  });
  const contentType = response.headers.get("content-type") || "";
  if (response.ok && blobType) {
    if (contentType.split(";")[0] !== blobType) throw new Error("未收到预期的文件，请重新下载");
    const file = await response.blob();
    if (!file.size || file.size !== Number(response.headers.get("content-length"))) {
      throw new Error("文件没有完整下载，请重试");
    }
    return file;
  }
  const payload = contentType.includes("application/json")
    ? await response.json()
    : await response.text();
  if (!response.ok || payload?.ok === false) {
    throw Object.assign(new Error(payload?.error || payload?.message || `HTTP ${response.status}`), { code: payload?.code, status: response.status });
  }
  return payload;
}
