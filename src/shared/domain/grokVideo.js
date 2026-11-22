export const grokVideoDurations = [6, 10];
export const grokVideoResolutions = ['480p', '720p'];
export const maxGeneratedVideoBytes = 64 * 1024 * 1024;

export function validGrokVideoOptions({ prompt, duration, resolution }) {
  return typeof prompt === 'string' && prompt.length <= 12000
    && grokVideoDurations.includes(duration) && grokVideoResolutions.includes(resolution);
}
