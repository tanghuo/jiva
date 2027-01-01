import { httpError, json, readJson } from "./http.js";
import { requiredRequestSpaceId } from "./spaceRoutes.js";

export async function handleDeskRoute(wiki, req, res, url, access) {
  const path = url.pathname.slice("/api/desk".length);
  if (access !== "local" || !wiki.desk) throw httpError(403, "书桌仅限本机使用");
  const id = requiredRequestSpaceId(wiki, req, url);
  const { desk } = wiki;
  const method = req.method;
  const pin = path.match(/^\/pins\/([1-9]\d*)$/);
  const filter = path.match(/^\/filters\/([1-9]\d*)$/);
  if (!path && method === "GET") return json(res, 200, desk.overview(id));
  if (path === "/shortcuts" && method === "GET") return json(res, 200, desk.shortcuts(id));
  if (path === "/draft" && method === "GET") return json(res, 200, desk.readDraft(id));
  if (path === "/draft" && method === "PUT") return json(res, 200, desk.writeDraft(id, await readJson(req)));
  if (path === "/notes" && method === "POST") return json(res, 200, desk.commitDraft(id, await readJson(req)));
  if (pin && (method === "PUT" || method === "DELETE")) return json(res, 200, desk.pin(id, pin[1], method === "PUT"));
  if (path === "/filters" && method === "POST") return json(res, 201, desk.saveFilter(id, await readJson(req)));
  if (filter && method === "PUT") return json(res, 200, desk.saveFilter(id, await readJson(req), filter[1]));
  if (filter && method === "DELETE") return json(res, 200, desk.removeFilter(id, filter[1], await readJson(req)));
  throw httpError(405, "不支持的书桌操作");
}
