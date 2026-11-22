import { elementId } from '../../shared/domain/elements.js';
import { httpError, json, readJson } from './http.js';

export async function handleReferenceImportRoute(service, req, res, url, access) {
  if (!/^\/api\/reference-imports(?:\/|$)/.test(url.pathname)) return false;
  if (access !== 'local' || req.localPrincipal) throw httpError(403, '参考导入仅限本机管理');
  if (url.pathname === '/api/reference-imports') {
    if (req.method !== 'GET') throw httpError(405, 'Method not allowed');
    json(res, 200, { imports: service.list(elementId(url.searchParams.get('spaceId'))) });
  } else if (url.pathname === '/api/reference-imports/preview') {
    if (req.method !== 'POST') throw httpError(405, 'Method not allowed');
    json(res, 201, await service.preview(await readJson(req)));
  } else {
    const match = url.pathname.match(/^\/api\/reference-imports\/([1-9]\d*)(\/continue)?$/);
    if (!match) throw httpError(404, 'Not found');
    const id = elementId(match[1]);
    if (match[2]) {
      if (req.method !== 'POST') throw httpError(405, 'Method not allowed');
      const input = await readJson(req);
      if (Object.keys(input).some(key => key !== 'limit')) throw httpError(400, '无效的继续导入参数');
      json(res, 200, await service.continue(id, input));
    } else {
      if (req.method !== 'GET') throw httpError(405, 'Method not allowed');
      json(res, 200, service.get(id));
    }
  }
  return true;
}
