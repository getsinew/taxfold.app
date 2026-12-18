// /tools/expense-report-template/ against dist/ (npm test builds first): indexable without JavaScript, no launch CTA,
// no network, labelled controls. The page's behaviour lives in tests/expense-report.test.ts (logic) and
// tests/tool-browser.test.ts (keyboard and DOM in a real browser).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATEGORIES } from '../src/lib/expense-report.mjs';
import { guideFiles, GUIDES_DIR } from '../src/lib/lastmod.mjs';
import { launchView } from '../src/lib/launch-state.mjs';

const ROOT = join(import.meta.dirname, '..');
const DIST = join(ROOT, 'dist');
const PATH = '/tools/expense-report-template/';
const GUIDE = '/guides/how-to-make-an-expense-report/';
const page = () => readFileSync(join(DIST, PATH, 'index.html'), 'utf8');
const main = () => page().match(/<main[\s\S]*<\/main>/)![0];
const visibleText = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

const NETWORK_AND_STORAGE =
  /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|document\.cookie|\bimport\s*\(|https?:\/\//;
const forbiddenIn = (source: string) => source.match(new RegExp(NETWORK_AND_STORAGE, 'g')) ?? [];

const toolSources = () =>
  ['src/scripts/expense-report.ts', 'src/lib/expense-report.mjs'].map((file) => ({ file, source: readFileSync(join(ROOT, file), 'utf8') }));

describe('the tool page builds and is indexable', () => {
  it('exists at its own URL, outside /guides/ and outside the guide content collection', () => {
    expect(existsSync(join(DIST, PATH, 'index.html'))).toBe(true);
    expect(PATH.startsWith('/guides/')).toBe(false);
    expect(guideFiles(ROOT).some((file) => file.includes('expense-report-template'))).toBe(false);
    expect(existsSync(join(ROOT, GUIDES_DIR, 'expense-report-template.md'))).toBe(false);
  });

  it('has a title of at most 70 characters, a description of 50 to 160, and a canonical', () => {
    const html = page();
    const title = html.match(/<title>([^<]*)<\/title>/)![1];
    const description = html.match(/<meta name="description" content="([^"]*)"/)![1];
    expect(title.length).toBeGreaterThan(10);
    expect(title.length).toBeLessThanOrEqual(70);
    expect(description.length).toBeGreaterThanOrEqual(50);
    expect(description.length).toBeLessThanOrEqual(160);
    expect(html).toContain(`<link rel="canonical" href="https://taxfold.app${PATH}"`);
    expect(html).not.toContain('noindex');
  });

  it('carries real content without JavaScript: the intro, the guide link and a blank printable report', () => {
    const text = visibleText(main());
    expect(text).toContain('What an expense report needs');
    expect(text).toContain('Who and when');
    expect(text).toContain('Business purpose');
    expect(main().match(new RegExp(`href="${GUIDE}"`, 'g'))).toHaveLength(1);

    const sheet = main().match(/<section class="report-sheet"[\s\S]*?<\/section>/)![0];
    for (const heading of ['Date', 'Merchant or description', 'Category', 'Business purpose', 'Amount']) {
      expect(sheet).toMatch(new RegExp(`<th scope="col"[^>]*>${heading}</th>`));
    }
    const blankRows = sheet.match(/<tr class="blank">/g) ?? [];
    expect(blankRows.length).toBeGreaterThanOrEqual(12 + CATEGORIES.length + 2);
    for (const category of CATEGORIES) expect(sheet).toContain(`<th scope="row">${category}</th>`);
    for (const label of ['Total expenses', 'Less advance received']) expect(sheet).toContain(`<th scope="row">${label}</th>`);
    for (const label of ['Name', 'Employer or client', 'Approver', 'Report period', 'Purpose or trip', 'Currency']) {
      expect(sheet).toContain(`<dt>${label}</dt>`);
    }
  });

  it('words the fact-checked claims exactly: deadlines named, small receipts left to the employer, Enter scoped to the fields it works in', () => {
    const text = visibleText(main());
    expect(text).toContain('Which small expenses can go without one is your employer’s policy.');
    expect(text).toContain('The US federal time limits for submitting a report and returning an advance (the accountable-plan rules) are in');
    expect(text).not.toMatch(/behind the deadlines/);
    expect(text).toContain('Press Enter in a date, text or amount field to move to the same field on the next line');
    expect(text).not.toMatch(/Press Enter in a field/);
  });

  it('stops the browser storing what is typed: every text field opts out of autofill', () => {
    const fields = [...main().matchAll(/<input\b[^>]*>/g)].map(([tag]) => tag);
    expect(fields.length).toBeGreaterThanOrEqual(8);
    for (const tag of fields) expect(tag, tag).toContain('autocomplete="off"');
  });

  it('hides the interactive editor until the script runs, so nobody sees a dead form', () => {
    expect(main()).toMatch(/<form class="tool-editor screen-only"[^>]*\shidden>/);
  });

  it('says plainly that nothing is sent, saved or kept', () => {
    expect(visibleText(main())).toMatch(/Nothing you type is sent, saved or kept/);
  });

  it('keeps the sitemap and apostrophes tidy: curly quotes, no straight apostrophe in visible text', () => {
    expect(visibleText(page().split('<body')[1]).match(/[A-Za-z]'[a-z]/g) ?? []).toEqual([]);
  });
});

describe('the guide that links the tool', () => {
  it('says the template covers the parts except receipts, which the reader attaches', () => {
    const guide = readFileSync(join(ROOT, GUIDES_DIR, 'how-to-make-an-expense-report.md'), 'utf8');
    expect(guide).toContain('[expense report template](/tools/expense-report-template/) has these parts except the receipts, which you attach yourself, and adds up the totals in your browser.');
  });
});

describe('the tool page promotes nothing', () => {
  const states = ['pre-beta', 'beta', 'released'].map((state) => launchView(state, { TESTFLIGHT_URL: 'https://t', APP_STORE_ID: '1', APP_STORE_PT: 'p' }));
  const launchStrings = states
    .flatMap((view) => [view.pill, view.makerStatus, view.priceLine, view.helper, view.primary?.label, view.secondary?.label, view.makerCta?.label])
    .filter(Boolean) as string[];

  it('renders no launch CTA, badge, store link, status pill, maker note or Smart App Banner, in any launch state', () => {
    const html = page();
    const body = html.split('<body')[1];
    expect(html).not.toMatch(/apple-itunes-app|apps\.apple\.com|store-badge|app-store-badge|class="pill"|maker-note|Download Taxfold/);
    expect(body).not.toMatch(/<a\b[^>]*class="btn-primary"/);
    for (const text of launchStrings) expect(visibleText(body), text).not.toContain(text);
    expect(visibleText(main())).not.toMatch(/TestFlight|App Store|iPhone app|Taxfold is/);
  });

  it('cannot read the launch state: no tool source imports it, so no state can reach the page', () => {
    const markup = readFileSync(join(ROOT, 'src/pages/tools/expense-report-template.astro'), 'utf8');
    for (const source of [markup, ...toolSources().map(({ source }) => source)]) {
      expect(source).not.toMatch(/launch-state|launchView|effectiveLaunch|LAUNCH_STATE/);
    }
    expect(markup).toMatch(/<Base\b[^>]*\sappBanner=\{false\}/);
  });

  it('links to one guide and to no other page from the main content', () => {
    const links = [...main().matchAll(/<a\b[^>]*href="([^"]+)"/g)].map(([, href]) => href);
    expect(links).toEqual([GUIDE]);
  });
});

describe('the tool page keeps the site’s promises: no network, no storage', () => {
  it('has no fetch, XHR, beacon, socket, storage, cookie or external URL in its script, its logic or its markup', () => {
    for (const { file, source } of toolSources()) expect(forbiddenIn(source), file).toEqual([]);
    const markup = readFileSync(join(ROOT, 'src/pages/tools/expense-report-template.astro'), 'utf8');
    expect(forbiddenIn(markup)).toEqual([]);
  });

  it('would catch each forbidden call (anti-vacuity)', () => {
    for (const bad of ['fetch("/x")', 'new XMLHttpRequest()', 'navigator.sendBeacon(u)', 'localStorage.setItem(a, b)', 'document.cookie = a', 'import("x")', 'https://example.com']) {
      expect(forbiddenIn(bad), bad).toHaveLength(1);
    }
    expect(forbiddenIn('const total = sum(lines)')).toEqual([]);
  });

  it('ships the built page with no external script, stylesheet or form action, and one local module script', () => {
    const html = page();
    expect(html).not.toMatch(/<(script|img|iframe)\b[^>]*src="https?:|<link\b[^>]*rel="(stylesheet|modulepreload|preload|prefetch)"[^>]*href="https?:/);
    expect(html).not.toMatch(/<form\b[^>]*\b(action|method)=/);
    expect(html.match(/<script\b[^>]*type="module"/g)).toHaveLength(1);
    const bundled = [...html.matchAll(/<script\b[^>]*type="module"[^>]*src="([^"]+)"/g)].map(([, src]) => src);
    for (const src of bundled) expect(forbiddenIn(readFileSync(join(DIST, src), 'utf8')), src).toEqual([]);
  });
});

describe('the tool page is operable by keyboard and labelled', () => {
  const controls = () => [...main().matchAll(/<(input|select|textarea)\b[^>]*>/g)].map(([tag]) => tag);

  it('gives every static control an id with a matching visible label', () => {
    expect(controls().length).toBeGreaterThanOrEqual(8);
    for (const tag of controls()) {
      const id = tag.match(/\sid="([^"]+)"/)?.[1];
      expect(id, tag).toBeDefined();
      expect(main(), tag).toMatch(new RegExp(`<label class="field-label" for="${id}">[^<]+</label>`));
    }
  });

  it('makes every button a real button of type "button", never a submit, and no tabindex above 0', () => {
    for (const [tag] of main().matchAll(/<button\b[^>]*>/g)) expect(tag).toContain('type="button"');
    expect(page()).not.toMatch(/tabindex="[1-9]/);
  });

  it('keeps the summary and the action message in separate, flat live regions', () => {
    const regions = [...main().matchAll(/<(\w+)\b[^>]*role="status"[^>]*>/g)].map(([tag]) => tag);
    expect(regions).toHaveLength(2);
    expect(regions.join('')).toMatch(/id="glance"[\s\S]*id="action-message"|id="action-message"[\s\S]*id="glance"/);
    expect(main()).not.toMatch(/role="status"[^>]*>(?:(?!<\/p>)[\s\S])*role="status"/);
  });

  it('asks before printing or downloading while an amount is left out, and offers the way back', () => {
    expect(main()).toMatch(/id="confirm-export" role="group" aria-labelledby="confirm-export-text" hidden/);
    expect(main()).toContain('id="confirm-export-yes"');
    expect(main()).toContain('Go back and fix');
  });

  it('makes the sheet table a focusable, named scroll region', () => {
    expect(main()).toMatch(/<div class="sheet-scroll" role="region" tabindex="0" aria-label="Expense lines \(table\)">/);
  });

  it('wires Enter, Remove and Escape in the script, and builds each line field with a label', () => {
    const script = readFileSync(join(ROOT, 'src/scripts/expense-report.ts'), 'utf8');
    expect(script).toMatch(/event\.key === 'Enter'/);
    expect(script).toMatch(/event\.key === 'Escape'/);
    expect(script).toMatch(/enterTarget\(/);
    expect(script).toMatch(/element\('label', \{ class: 'field-label', for: control\.id \}/);
    expect(script).toMatch(/'aria-label': `Remove line \$\{number\}`/);
  });
});

describe('the print stylesheet', () => {
  const css = readFileSync(join(ROOT, 'src/styles/global.css'), 'utf8');
  const print = css.slice(css.lastIndexOf('@media print'));

  it('prints the sheet alone, black on white in either colour scheme', () => {
    expect(print).toMatch(/\.tool-intro, \.tool-editor, \.screen-only, noscript \{ display: none !important; \}/);
    expect(print).toMatch(/body:has\(\.tool\) footer \{ display: none; \}/);
    expect(print).toMatch(/\.report-sheet, \.report-sheet \* \{ color: black; border-color: black; background: white; \}/);
    expect(print).toMatch(/\.sheet-table tr \{ break-inside: avoid; \}/);
  });

  it('sets the page margin for the tool’s sheet only, never site-wide', () => {
    expect(css).not.toMatch(/@page\s*\{/);
    expect(css).toMatch(/@page expense-report \{ margin: 16mm; \}/);
    expect(print).toMatch(/\.report-sheet \{ page: expense-report; \}/);
  });

  it('keeps every control at 48px tall and gives inputs a ring-safe radius', () => {
    for (const rule of ['.field-input', '.btn-secondary']) {
      const body = css.match(new RegExp(`${rule.replace('.', '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
      expect(body, rule).toMatch(/min-height: calc\(var\(--spacing\) \* 12\)/);
    }
    expect(css).toMatch(/\.field-input:focus-visible \{ border-radius: var\(--radius-md\); \}/);
  });

  it('puts the screen-only note and the editor out of the sheet, which still holds the figures', () => {
    const html = page();
    const sheetStart = html.indexOf('<section class="report-sheet"');
    expect(html.indexOf('class="tool-editor')).toBeLessThan(sheetStart);
    expect(html.slice(sheetStart)).toContain('class="tool-note screen-only" id="sheet-note"');
  });
});
