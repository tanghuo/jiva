import { useRef } from "react";
import { randomUUID } from "./browserCrypto.js";
import { request } from "./api.js";

// Retrying after a dropped response must not create a second copy. A modified
// submission is a separate operation, even when the source stays the same.
export default function useLinkedNote() {
  const attempt = useRef(null);
  return function save(payload) {
    const signature = JSON.stringify(payload);
    if (attempt.current?.signature !== signature) attempt.current = { signature, requestKey: randomUUID() };
    return request("/api/relations", {
      method: "POST", body: JSON.stringify({ ...payload, requestKey: attempt.current.requestKey }),
    });
  };
}
