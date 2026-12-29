export interface LyricsLine {
  timeSeconds: number | null;
  text: string;
}

const TIMESTAMP_RE = /\[(\d{1,2}):(\d{1,2}(?:\.\d{1,3})?)\]/g;
const INLINE_TIMESTAMP_RE = /<\d{1,2}:\d{1,2}(?:\.\d{1,3})?>/g;

function timestampSeconds(match: RegExpMatchArray): number {
  return Number(match[1]) * 60 + Number(match[2]);
}

function cleanLyricText(value: string): string {
  return value.replace(TIMESTAMP_RE, '').replace(INLINE_TIMESTAMP_RE, '').trim();
}

export function parseLyrics(raw: string): LyricsLine[] {
  const synchronized: LyricsLine[] = [];
  const plain: LyricsLine[] = [];

  for (const sourceLine of raw.split(/\r?\n/)) {
    const matches = [...sourceLine.matchAll(TIMESTAMP_RE)];
    if (matches.length === 0) {
      const text = cleanLyricText(sourceLine);
      if (text) plain.push({ timeSeconds: null, text });
      continue;
    }

    const lastMatch = matches[matches.length - 1];
    const lastEnd = (lastMatch.index ?? 0) + lastMatch[0].length;
    const trailing = cleanLyricText(sourceLine.slice(lastEnd));
    const timestampsAreAdjacent = matches.every((match, index) => {
      const start = match.index ?? 0;
      if (index === 0) return sourceLine.slice(0, start).trim() === '';
      const previous = matches[index - 1];
      const previousEnd = (previous.index ?? 0) + previous[0].length;
      return sourceLine.slice(previousEnd, start).trim() === '';
    });

    if (timestampsAreAdjacent && trailing) {
      for (const match of matches) {
        synchronized.push({ timeSeconds: timestampSeconds(match), text: trailing });
      }
      continue;
    }

    for (let index = 0; index < matches.length; index += 1) {
      const match = matches[index];
      const segmentStart = (match.index ?? 0) + match[0].length;
      const segmentEnd = index + 1 < matches.length ? (matches[index + 1].index ?? 0) : sourceLine.length;
      const text = cleanLyricText(sourceLine.slice(segmentStart, segmentEnd));
      if (text) synchronized.push({ timeSeconds: timestampSeconds(match), text });
    }
  }

  if (synchronized.length === 0) return plain;
  return synchronized.sort((left, right) => (left.timeSeconds ?? 0) - (right.timeSeconds ?? 0));
}

export function activeLyricIndex(lines: LyricsLine[], positionSeconds: number): number {
  let active = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const time = lines[index].timeSeconds;
    if (time === null || time > positionSeconds) break;
    active = index;
  }
  return active;
}
