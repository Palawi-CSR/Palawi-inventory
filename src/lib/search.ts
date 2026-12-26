// Search text matching for item lists and pickers. Pure (tested), shared by server pages and client forms.

/** Lower case, no punctuation (voice typing adds full stops), single spaces. Works for Marathi and English. */
export function normalizeSearch(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[.,;:!?।'"()\-_/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when every word typed (or spoken) is found in one of the names. Empty search matches everything. */
export function matchesSearch(q: string | null | undefined, names: (string | null | undefined)[]): boolean {
  const words = normalizeSearch(q).split(" ").filter(Boolean);
  if (!words.length) return true;
  const hay = names.map(normalizeSearch).join(" | ");
  return words.every((w) => hay.includes(w));
}
