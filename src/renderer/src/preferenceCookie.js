// Desktop Jiva listens on a different loopback port after a restart.
// Only store small, non-content UI preferences in these host-wide cookies.
export function readPreference(name) {
  try {
    const entry = document.cookie.split(";").map(value => value.trim()).find(value => value.startsWith(name + "="));
    return entry ? decodeURIComponent(entry.slice(name.length + 1)) : null;
  } catch { return null; }
}

export function writePreference(name, value) {
  try {
    document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Strict`;
  } catch { /* Storage can be disabled. The current window still works. */ }
}
