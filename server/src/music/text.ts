// Helpers to turn catalogue metadata into fair quiz answers.

const VERSION_WORDS =
  /\b(remaster(ed)?|live|version|edit|mix|remix|mono|stereo|acoustic|demo|instrumental|deluxe|bonus|single|radio|extended|original|explicit|clean|from|feat\.?|ft\.?|featuring|with|anniversary|re-?recorded|taylor'?s)\b/i;

/**
 * Strip version suffixes such as "- Remastered 2011", "(Live at Wembley)" or
 * "[feat. X]" so options read like the song people know.
 */
export function cleanTitle(raw: string): string {
  let t = raw.trim();
  // Trailing " - Something" where something looks like a version note.
  t = t.replace(/\s+[-–—]\s+([^-–—]+)$/u, (m, tail: string) => (VERSION_WORDS.test(tail) || /\d{4}/.test(tail) ? '' : m));
  // Bracketed notes that look like version info.
  for (let i = 0; i < 3; i++) {
    t = t.replace(/\s*[([]([^()[\]]*)[)\]]\s*$/u, (m, inner: string) =>
      VERSION_WORDS.test(inner) || /\d{4}/.test(inner) ? '' : m,
    );
  }
  t = t.replace(/\s*[([](feat\.?|ft\.?|featuring|with)\s[^)\]]*[)\]]/giu, '');
  t = t.trim();
  return t.length > 0 ? t : raw.trim();
}

/** Key used to tell whether two answers are effectively the same. */
export function answerKey(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}
