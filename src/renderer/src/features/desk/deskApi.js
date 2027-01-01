import { request } from "../../api.js";

export function deskPath(spaceId, path = "") {
  return `/api/desk${path}?spaceId=${spaceId}`;
}

// Bind every request to the space that opened the editor, including writes after unmount.
export function deskRequest(spaceId, path, method = "GET", data, options) {
  return request(deskPath(spaceId, path), { ...options, method, body: data && JSON.stringify(data) });
}
