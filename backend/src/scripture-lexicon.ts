import type Database from 'better-sqlite3';

export interface ScriptureLexicon {
  /** Number of verse documents containing a term. Prefix counts sum matching
   * terms, so a verse containing two variants may contribute twice. */
  frequency(term: string, prefix?: boolean): number;
  /** Total indexed verse rows, cached until the database changes. */
  documentCount(): number;
}

const MAX_CACHED_TERMS = 4096;
const lexicons = new WeakMap<Database.Database, ScriptureLexicon>();

/** A virtual view of the existing FTS dictionary, not a copied Bible index.
 * The temp table and bounded cache belong to this database connection only.
 * Callers must supply FTS-normalized terms; do not infer that an accented or
 * otherwise unnormalised word is absent from a zero exact dictionary count.
 */
export function getScriptureLexicon(db: Database.Database): ScriptureLexicon {
  const existing = lexicons.get(db);
  if (existing) return existing;
  db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS temp.lumen_scripture_vocab USING fts5vocab(main, verses_fts, row)');
  const termQuery = db.prepare('SELECT doc AS frequency FROM temp.lumen_scripture_vocab WHERE term=?');
  const prefixQuery = db.prepare('SELECT coalesce(sum(doc),0) AS frequency FROM temp.lumen_scripture_vocab WHERE term>=? AND term<?');
  const changesQuery = db.prepare('SELECT total_changes() AS changes');
  const versionQuery = db.prepare('PRAGMA data_version');
  const countQuery = db.prepare('SELECT count(*) AS count FROM verses');
  const cache = new Map<string, number>();
  let changes = -1, version = -1, documentCount: number | undefined;
  const refresh = () => {
    const nextChanges = (changesQuery.get() as { changes: number }).changes;
    const nextVersion = (versionQuery.get() as { data_version: number }).data_version;
    if (nextChanges !== changes || nextVersion !== version) {
      cache.clear(); documentCount = undefined; changes = nextChanges; version = nextVersion;
    }
  };
  const lexicon: ScriptureLexicon = {
    documentCount() {
      refresh();
      return documentCount ??= (countQuery.get() as { count: number }).count;
    },
    frequency(term, prefix = false) {
      if (!term || term.length > 100) return 0;
      // total_changes catches imports on this connection; data_version catches
      // another connection replacing an edition. Even a retained lexicon object
      // observes updates. Workspace changes may clear this cheap cache too.
      refresh();
      const key = `${prefix ? 'prefix' : 'term'}:${term}`;
      const known = cache.get(key);
      if (known !== undefined) return known;
      const row = (prefix ? prefixQuery.get(term, term + '\u{10ffff}') : termQuery.get(term)) as { frequency: number } | undefined;
      const count = row?.frequency ?? 0;
      if (cache.size >= MAX_CACHED_TERMS) cache.delete(cache.keys().next().value!);
      cache.set(key, count);
      return count;
    },
  };
  lexicons.set(db, lexicon);
  return lexicon;
}
