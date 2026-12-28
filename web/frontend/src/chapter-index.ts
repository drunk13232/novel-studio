export type Volume = {id: string; number: number; title: string};

export type Chapter = {
  summary_pending?: string;
  kind?: string;
  number: number;
  display_number?: number;
  title: string;
  volume_id: string;
  status: string;
  path: string | null;
  final_path: string | null;
  versions: {path: string; label: string}[];
  han: number;
  characters: number;
  card_id?: string;
  chapter_id?: string;
  ambiguous?: boolean;
};

export function chapterKey(chapter: Chapter) {
  return chapter.chapter_id || chapter.card_id ||
    (chapter.kind === 'story' ? 'story' : String(chapter.number));
}

export function chapterNumber(chapter: Pick<Chapter, 'number' | 'display_number'>) {
  return chapter.display_number ?? chapter.number;
}

// The server supplies the order. Never sort by a volume-local display number.
export function groupChapters(chapters: Chapter[]) {
  const groups = new Map<string, Chapter[]>();
  for (const chapter of chapters) {
    const volume = chapter.volume_id || '';
    const group = groups.get(volume);
    if (group) group.push(chapter);
    else groups.set(volume, [chapter]);
  }
  return groups;
}

export function indexChapters(chapters: Chapter[] = []) {
  const byKey = new Map<string, Chapter>();
  const byPath = new Map<string, Chapter>();
  const written: Chapter[] = [];

  // Keep the original first-match behavior even for conflicting legacy paths.
  for (const chapter of chapters) {
    const key = chapterKey(chapter);
    if (!byKey.has(key)) byKey.set(key, chapter);
    if (chapter.path) {
      written.push(chapter);
      if (!byPath.has(chapter.path)) byPath.set(chapter.path, chapter);
    }
    for (const version of chapter.versions ?? []) {
      if (!byPath.has(version.path)) byPath.set(version.path, chapter);
    }
  }
  return {chapters, byKey, byPath, written, byVolume: groupChapters(chapters)};
}

export type ChapterIndex = ReturnType<typeof indexChapters>;
