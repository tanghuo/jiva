// Codex redraws have their own threads. A ComfyUI server keeps one execution slot.
export const externalResourceLimits = Object.freeze({ total: 10, perKey: 1, keys: Object.freeze({ grok: 10, 'codex-image-redraw': 2 }), loopInFlight: 10 });
export const externalKeyLimit = (key) => externalResourceLimits.keys[key] ?? externalResourceLimits.perKey;
