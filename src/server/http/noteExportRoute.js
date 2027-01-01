import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { httpError, json, readJson } from "./http.js";
import { requiredRequestSpaceId } from "./spaceRoutes.js";

export async function handleNoteExport(wiki, req, res, url, access) {
  if (access !== "local" || req.localPrincipal || !wiki.noteExport) throw httpError(403, "导出笔记仅限本机使用");
  const spaceId = requiredRequestSpaceId(wiki, req, url);
  if (req.method === "GET") return json(res, 200, { ids: wiki.noteExport.ids(spaceId) });
  if (req.method !== "POST") throw httpError(405, "不支持的导出操作");
  const input = await readJson(req);
  if (res.destroyed) return;
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once("close", abort);
  try {
    const archive = wiki.noteExport.archive(spaceId, input, controller.signal);
    res.writeHead(200, {
      "content-type": "application/zip",
      "content-length": archive.size,
      "content-disposition": `attachment; filename="jiva-notes-${spaceId}.zip"`,
      "x-content-type-options": "nosniff",
    });
    await pipeline(Readable.from(archive.content), res, { signal: controller.signal });
  } finally {
    res.off("close", abort);
  }
}
