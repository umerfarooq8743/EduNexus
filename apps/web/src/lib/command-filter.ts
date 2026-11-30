/**
 * Deterministic ranking for the command palette. Fuzzy subsequence matching ranked
 * "Roles" above "Rooms" for the query "rooms"; users expect exact/prefix matches first.
 *
 * 1.0  title starts with the query
 * 0.8  a word in the title starts with the query
 * 0.6  title contains the query
 * 0.4  a keyword starts with / contains the query
 * 0    no match (hidden)
 */
export function rankCommand(
  title: string,
  search: string,
  keywords: readonly string[] = [],
): number {
  const q = search.trim().toLowerCase();
  if (!q) return 1;
  const t = title.toLowerCase();
  if (t.startsWith(q)) return 1;
  if (t.split(/[\s&/-]+/).some((w) => w.startsWith(q))) return 0.8;
  if (t.includes(q)) return 0.6;
  const kw = keywords.map((k) => k.toLowerCase());
  if (kw.some((k) => k.startsWith(q) || k.split(/\s+/).some((w) => w.startsWith(q)))) return 0.4;
  if (kw.some((k) => k.includes(q))) return 0.3;
  return 0;
}
