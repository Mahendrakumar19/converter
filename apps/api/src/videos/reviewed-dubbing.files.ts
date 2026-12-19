export const REVIEWED_DUB_FILES = {
  video: 'dub.mp4',
  audio: 'audio.wav',
  natural: 'natural.wav',
  srt: 'subtitles.srt',
} as const;

export function reviewedDubPrefix(organizationId: string, videoId: string, versionId: string) {
  return `organizations/${organizationId}/reviewed-dubs/${videoId}/${versionId}`;
}
