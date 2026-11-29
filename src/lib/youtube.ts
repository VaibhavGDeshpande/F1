/** The 11-character video id from a YouTube watch / youtu.be / shorts / embed / live link, else null. */
export function youTubeId(url: string): string | null {
  const m = url.trim().match(
    /^(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/|v\/))([\w-]{11})(?![\w-])/i,
  );
  return m?.[1] ?? null;
}
