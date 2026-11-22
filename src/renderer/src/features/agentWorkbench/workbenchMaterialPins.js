const cookieName = spaceId => `jivaMaterialPins_${spaceId}`;

export function readMaterialPins(spaceId) {
  try {
    const prefix = cookieName(spaceId) + '=';
    const saved = document.cookie.split(';').map(entry => entry.trim()).find(entry => entry.startsWith(prefix));
    return saved ? [...new Set(saved.slice(prefix.length).split('.').map(Number).filter(id => Number.isSafeInteger(id) && id > 0))] : [];
  } catch { return []; }
}

export function setMaterialPinned(spaceId, id, pinned) {
  const ids = readMaterialPins(spaceId).filter(existing => existing !== id);
  if (pinned) ids.unshift(id);
  // Desktop backends change ports on restart. Store only IDs and load live content from the current space.
  const value = ids.join('.');
  document.cookie = `${cookieName(spaceId)}=${value}; Path=/; Max-Age=${ids.length ? 31536000 : 0}; SameSite=Strict`;
  if (readMaterialPins(spaceId).join('.') !== value) throw new Error('未能保存固定素材，请检查本机 Cookie 存储后重试。');
  return ids;
}
