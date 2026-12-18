// Sitemap <lastmod> and the on-page "Last updated" date come from git, never from build time:
// Google uses lastmod only when it is "consistently and verifiably accurate", so a date that moves on
// every deploy would teach it to ignore ours.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

export function assertFullHistory(cwd = process.cwd()) {
  if (git(cwd, ['rev-parse', '--is-shallow-repository']) === 'true') {
    throw new Error(
      'lastmod: shallow clone — every page would carry the clone commit date. Check out with fetch-depth: 0.',
    );
  }
}

// --first-parent: a page goes live when its change reaches main, so a merge commit dates it, not the branch
// commit inside it (plain `git log -- file` simplifies the merge away and reports the branch date).
// A file with uncommitted edits is dated today (UTC midnight, so the build and the tests agree), never earlier
// than its last commit: it is being edited, and CI builds a clean tree.
export function lastEdited(file, cwd = process.cwd()) {
  if (!existsSync(join(cwd, file))) throw new Error(`lastmod: no such source file ${file}`);
  const iso = git(cwd, ['log', '-1', '--first-parent', '--format=%cI', '--', file]);
  if (git(cwd, ['status', '--porcelain', '--', file]) !== '') {
    const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    return iso && new Date(iso) > today ? new Date(iso) : today;
  }
  if (!iso) throw new Error(`lastmod: ${file} has no commit`);
  return new Date(iso);
}

// The month a guide counts against the new-URL cap is the month its file first reached the first-parent line.
export function firstPublished(file, cwd = process.cwd()) {
  const added = git(cwd, ['log', '--first-parent', '--diff-filter=A', '--format=%cI', '--', file]).split('\n').filter(Boolean).pop();
  return added ? new Date(added) : new Date();
}

export const GUIDE_URL_CAP_PER_MONTH = 8;

// Months (YYYY-MM) in which more than `cap` guide files first reached the first-parent line.
export function guideCapViolations(cwd = process.cwd(), cap = GUIDE_URL_CAP_PER_MONTH) {
  const perMonth = new Map();
  for (const file of guideFiles(cwd)) {
    const month = firstPublished(file, cwd).toISOString().slice(0, 7);
    perMonth.set(month, (perMonth.get(month) ?? 0) + 1);
  }
  return [...perMonth].filter(([, n]) => n > cap).map(([month, n]) => `${month}: ${n} new guides (cap ${cap})`);
}

export const GUIDES_DIR = 'src/content/guides';

export const guideFiles = (cwd = process.cwd()) => {
  const dir = join(cwd, GUIDES_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => `${GUIDES_DIR}/${f}`);
};

// A tool page behaves according to its script and its logic module, so an edit to either dates the page too.
export const TOOL_SOURCES = {
  'tools/expense-report-template': ['src/scripts/expense-report.ts', 'src/lib/expense-report.mjs'],
};

// The landing page lists every guide, so adding, editing or deleting a guide changes the landing page too:
// it is dated by the guides directory as a whole, which a deletion also moves.
export function sourcesForPath(pathname, cwd = process.cwd()) {
  const path = pathname.replace(/^\/|\/$/g, '');
  if (path === '') return ['src/pages/index.astro', GUIDES_DIR];
  const guide = path.match(/^guides\/([^/]+)$/);
  if (guide) return [`${GUIDES_DIR}/${guide[1]}.md`];
  return [`src/pages/${path}.astro`, ...(TOOL_SOURCES[path] ?? [])];
}

export function lastmodForPath(pathname, cwd = process.cwd()) {
  const dates = sourcesForPath(pathname, cwd).map((f) => lastEdited(f, cwd));
  return new Date(Math.max(...dates.map((d) => d.getTime())));
}
