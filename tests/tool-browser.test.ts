// The expense report tool in a real headless Chrome against dist/: keyboard operation, live totals, the CSV a click
// produces, the print view and the layout at the four widths. Needs Chrome (CI has it; set CHROME_PATH elsewhere).
import { mkdirSync } from 'node:fs';
import type { Server } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, findChrome, serveDirectory, type Tab } from './helpers/browser';

const ROOT = join(import.meta.dirname, '..');
const chrome = findChrome();
if (!chrome && process.env.CI) throw new Error('tool-browser.test.ts needs Chrome in CI; none found');

const PATH = '/tools/expense-report-template/';
const SHOTS = process.env.TOOL_SHOTS_DIR;

let browser: Browser;
let server: Server;
let origin = '';

beforeAll(async () => {
  if (!chrome) return;
  ({ url: origin, server } = await serveDirectory(join(ROOT, 'dist')));
  browser = await Browser.launch(chrome);
}, 30_000);

afterAll(() => {
  browser?.close();
  server?.close();
});

async function openTool(options: { width?: number; height?: number; scheme?: string } = {}): Promise<Tab> {
  const tab = await browser.newTab();
  await tab.open(`${origin}${PATH}`, options);
  await tab.waitFor('!document.getElementById("editor").hidden');
  return tab;
}

const focusedId = (tab: Tab) => tab.eval<string>('document.activeElement.id');
const focus = (tab: Tab, id: string) => tab.eval(`document.getElementById(${JSON.stringify(id)}).focus()`);
const fill = async (tab: Tab, id: string, text: string) => {
  await focus(tab, id);
  await tab.type(text);
};
const lineCount = (tab: Tab) => tab.eval<number>('document.querySelectorAll("#lines > li").length');
const sheetText = (tab: Tab, key: string) => tab.eval<string>(`document.querySelector('[data-sheet="${key}"]').textContent`);

describe.skipIf(!chrome)('the expense report tool, in a browser', () => {
  it('turns the blank page into a working form with three lines and no console errors', async () => {
    const tab = await openTool();
    expect(await lineCount(tab)).toBe(3);
    expect(await tab.eval('document.getElementById("sheet-note").textContent')).toMatch(/as it will print/);
    expect(await tab.eval('document.querySelectorAll("[data-sheet=lines] tr").length')).toBe(12);
    expect(tab.consoleErrors).toEqual([]);
  });

  it('moves Enter down the same column, and adds a line from the last one, keeping the column', async () => {
    const tab = await openTool();
    await focus(tab, 'line-1-merchant');
    await tab.key('Enter');
    expect(await focusedId(tab)).toBe('line-2-merchant');
    await focus(tab, 'line-3-amount');
    await tab.key('Enter');
    expect(await lineCount(tab)).toBe(4);
    expect(await focusedId(tab)).toBe('line-4-amount');
  });

  it('keeps Enter out of the category list and the buttons, which have their own keys', async () => {
    const tab = await openTool();
    await focus(tab, 'line-1-category');
    await tab.key('Enter');
    expect(await lineCount(tab)).toBe(3);
    expect(await focusedId(tab)).toBe('line-1-category');
  });

  it('adds up the worked report from the guide as you type: 772.65 expenses, 200.00 advance, 572.65 due', async () => {
    const tab = await openTool();
    const rows = [
      ['Airline', 'Airfare', '286.40'],
      ['Taxi', 'Ground transport', '42.00'],
      ['Hotel', 'Lodging', '318.00'],
      ['Restaurant', 'Meals', '38.75'],
      ['Taxi', 'Ground transport', '39.50'],
      ['Airport parking', 'Parking', '48.00'],
    ];
    await fill(tab, 'f-advance', '200');
    for (const [index, [merchant, category, amount]] of rows.entries()) {
      const n = index + 1;
      if (n > (await lineCount(tab))) await tab.eval('document.getElementById("new-line").click()');
      await fill(tab, `line-${n}-merchant`, merchant);
      await tab.eval(`(() => { const s = document.getElementById("line-${n}-category"); s.value = ${JSON.stringify(category)}; s.dispatchEvent(new Event("input", { bubbles: true })); })()`);
      await fill(tab, `line-${n}-amount`, amount);
    }
    expect(await sheetText(tab, 'total')).toBe('772.65');
    expect(await sheetText(tab, 'advance')).toBe('200.00');
    expect(await sheetText(tab, 'balance-label')).toBe('Due to you');
    expect(await sheetText(tab, 'balance')).toBe('572.65');
    expect(await tab.eval('document.querySelectorAll("[data-sheet=lines] tr").length')).toBe(6);
    expect(await tab.eval('document.querySelector("[data-sheet=subtotals] tr:nth-child(4)").textContent')).toBe('Ground transport81.50');
    await tab.waitFor('document.getElementById("glance").textContent.includes("Total expenses 772.65")');
    expect(await tab.eval('document.getElementById("glance").textContent')).toContain('Total expenses 772.65');
  });

  it('flags an amount it cannot read, inline and in the summary, and fixes the flag when it is corrected', async () => {
    const tab = await openTool();
    await fill(tab, 'line-1-merchant', 'Cafe');
    await fill(tab, 'line-1-amount', 'ten');
    await tab.eval('document.getElementById("line-1-amount").dispatchEvent(new Event("change", { bubbles: true }))');
    expect(await tab.eval('document.getElementById("line-1-amount").getAttribute("aria-invalid")')).toBe('true');
    expect(await tab.eval('document.getElementById("line-1-amount-error").hidden')).toBe(false);
    expect(await tab.eval('document.getElementById("line-1-amount").getAttribute("aria-describedby")')).toBe('line-1-amount-error');
    await tab.waitFor('!document.getElementById("issues").hidden');
    expect(await tab.eval('document.getElementById("issues").textContent')).toMatch(/Line 1: the amount can’t be read/);
    await focus(tab, 'line-1-amount');
    await tab.eval('document.getElementById("line-1-amount").select()');
    await tab.type('10.5');
    expect(await tab.eval('document.getElementById("line-1-amount").getAttribute("aria-invalid")')).toBe(null);
    await tab.waitFor('document.getElementById("issues").hidden');
  });

  it('removes a line from the keyboard and puts focus where the line was', async () => {
    const tab = await openTool();
    await fill(tab, 'line-2-merchant', 'Second');
    await focus(tab, 'line-2-title');
    await tab.eval('document.querySelector("[data-remove=\\"1\\"]").focus()');
    await tab.key(' ');
    expect(await lineCount(tab)).toBe(2);
    expect(await focusedId(tab)).toBe('line-2-date');
    expect(await tab.eval('document.getElementById("line-2-merchant").value')).toBe('');
  });

  it('hands the CSV to a download: a UTF-8 BOM first, the logic module’s text, a dated file name', async () => {
    const tab = await openTool();
    await fill(tab, 'f-name', 'A. Employee');
    await tab.eval('(() => { const i = document.getElementById("f-period-from"); i.value = "2026-03-09"; i.dispatchEvent(new Event("input", { bubbles: true })); })()');
    await fill(tab, 'line-1-merchant', 'Hotel, downtown');
    await fill(tab, 'line-1-amount', '318');
    const download = await tab.eval<{ name: string; text: string; bom: number[] }>(`new Promise((resolve) => {
      const original = URL.createObjectURL;
      URL.createObjectURL = (blob) => { blob.arrayBuffer().then((buffer) => { window.__bom = [...new Uint8Array(buffer.slice(0, 3))]; window.__csv = new TextDecoder().decode(buffer.slice(3)); }); return original.call(URL, blob); };
      document.addEventListener('click', (event) => { const a = event.target.closest && event.target.closest('a[download]'); if (a) { event.preventDefault(); window.__csvName = a.download; } }, true);
      document.getElementById('download-csv').click();
      const wait = () => (window.__csv && window.__csvName ? resolve({ name: window.__csvName, text: window.__csv, bom: window.__bom }) : setTimeout(wait, 10));
      wait();
    })`);
    expect(download.name).toBe('expense-report-2026-03-09.csv');
    expect(download.bom).toEqual([0xef, 0xbb, 0xbf]);
    expect(download.text).toContain('Name,A. Employee\r\n');
    expect(download.text).toContain(',"Hotel, downtown",,,318.00\r\n');
    expect(download.text).toContain(',,,Total expenses,318.00\r\n');
    expect(await tab.eval('document.getElementById("action-message").textContent')).toBe('Saved expense-report-2026-03-09.csv to your downloads.');
  });

  it('marks an unreadable amount "(not counted)" on the sheet, and asks before printing or downloading while one exists', async () => {
    const tab = await openTool();
    await fill(tab, 'line-1-merchant', 'A');
    await fill(tab, 'line-1-amount', '1.234');
    await fill(tab, 'line-2-merchant', 'B');
    await fill(tab, 'line-2-amount', '20');
    expect(await tab.eval('document.querySelector("[data-sheet=lines] tr:nth-child(1) td:last-child").textContent')).toBe('1.234 (not counted)');
    expect(await sheetText(tab, 'total')).toBe('20.00');
    await tab.eval('window.__printed = 0; window.print = () => { window.__printed += 1; }');

    await tab.eval('document.getElementById("print-report").click()');
    expect(await tab.eval('document.getElementById("confirm-export").hidden')).toBe(false);
    expect(await tab.eval('window.__printed')).toBe(0);
    expect(await focusedId(tab)).toBe('confirm-export-no');
    expect(await tab.eval('document.getElementById("confirm-export-yes").textContent')).toBe('Print anyway');
    expect(await tab.eval('document.getElementById("confirm-export-text").textContent')).toMatch(/1 amount needs checking.*“not counted”/);

    await tab.eval('document.getElementById("confirm-export-no").click()');
    expect(await focusedId(tab)).toBe('line-1-amount');
    expect(await tab.eval('window.__printed')).toBe(0);

    await tab.eval('document.getElementById("print-report").click()');
    await tab.eval('document.getElementById("confirm-export-yes").click()');
    expect(await tab.eval('window.__printed')).toBe(1);
    expect(await focusedId(tab)).toBe('print-report');

    await tab.eval('document.getElementById("download-csv").click()');
    expect(await tab.eval('document.getElementById("confirm-export-yes").textContent')).toBe('Download anyway');
    await tab.key('Escape');
    expect(await tab.eval('document.getElementById("confirm-export").hidden')).toBe(true);
    expect(await focusedId(tab)).toBe('download-csv');

    await tab.eval('document.getElementById("line-1-amount").value = "1.50"; document.getElementById("line-1-amount").dispatchEvent(new Event("input", { bubbles: true }))');
    await tab.eval('document.getElementById("print-report").click()');
    expect(await tab.eval('document.getElementById("confirm-export").hidden')).toBe(true);
    expect(await tab.eval('window.__printed')).toBe(2);
  });

  it('treats a negative advance as its own mistake: flagged inline, named in the list, and the way back lands on the flagged field', async () => {
    const tab = await openTool();
    await fill(tab, 'line-1-merchant', 'A');
    await fill(tab, 'line-1-amount', '40');
    await fill(tab, 'f-advance', '-50');
    await tab.eval('document.getElementById("f-advance").dispatchEvent(new Event("change", { bubbles: true }))');
    expect(await tab.eval('document.getElementById("f-advance").getAttribute("aria-invalid")')).toBe('true');
    expect(await tab.eval('document.getElementById("f-advance-error").textContent')).toMatch(/can’t be negative/);
    await tab.waitFor('!document.getElementById("issues").hidden');
    expect(await tab.eval('document.getElementById("issues").textContent')).toMatch(/Advance received can’t be negative/);
    expect(await tab.eval('document.getElementById("issues").textContent')).not.toMatch(/can’t be read/);
    expect(await sheetText(tab, 'advance')).toBe('-50 (not counted)');
    await tab.eval('document.getElementById("print-report").click()');
    await tab.eval('document.getElementById("confirm-export-no").click()');
    expect(await focusedId(tab)).toBe('f-advance');
    await tab.eval('document.getElementById("f-advance").select()');
    await tab.type('50');
    expect(await tab.eval('document.getElementById("f-advance").getAttribute("aria-invalid")')).toBe(null);
    await tab.waitFor('document.getElementById("issues").hidden');
  });

  it('puts what was left out into the status text a screen reader hears', async () => {
    const tab = await openTool();
    await fill(tab, 'line-1-merchant', 'A');
    await fill(tab, 'line-1-amount', '1.234');
    await fill(tab, 'line-2-merchant', 'B');
    await fill(tab, 'line-2-amount', '20');
    await tab.waitFor('document.getElementById("glance").textContent.includes("Total expenses 20.00")');
    expect(await tab.eval('document.getElementById("glance").textContent')).toBe('2 lines. Total expenses 20.00. Due to you 20.00. 1 amount left out.');
    expect(await tab.eval('document.getElementById("glance").getAttribute("role")')).toBe('status');
  });

  it('explains the ambiguous "1.234" instead of only repeating "two decimals"', async () => {
    const tab = await openTool();
    await fill(tab, 'line-1-amount', '1.234');
    await tab.eval('document.getElementById("line-1-amount").dispatchEvent(new Event("change", { bubbles: true }))');
    expect(await tab.eval('document.getElementById("line-1-amount-error").textContent')).toMatch(/1\.234.*could mean 1\.23 or 1,234/);
  });

  it('keeps the flag on a line that is still unreadable after a line is added or removed', async () => {
    const tab = await openTool();
    await fill(tab, 'line-1-merchant', 'A');
    await fill(tab, 'line-1-amount', 'ten');
    await tab.eval('document.getElementById("line-1-amount").dispatchEvent(new Event("change", { bubbles: true }))');
    await tab.eval('document.getElementById("new-line").click()');
    expect(await tab.eval('document.getElementById("line-1-amount").getAttribute("aria-invalid")')).toBe('true');
    expect(await tab.eval('document.getElementById("line-1-amount-error").hidden')).toBe(false);
    await tab.eval('document.querySelector("[data-remove=\\"2\\"]").click()');
    expect(await tab.eval('document.getElementById("line-1-amount").getAttribute("aria-invalid")')).toBe('true');
    expect(await tab.eval('document.getElementById("line-2-amount").getAttribute("aria-invalid")')).toBe(null);
  });

  it('leaves the download URL alive for 30 seconds, not for the length of the click', async () => {
    const tab = await openTool();
    const revoked = await tab.eval<number>(`new Promise((resolve) => {
      window.__revoked = 0;
      URL.revokeObjectURL = () => { window.__revoked += 1; };
      document.addEventListener('click', (event) => { if (event.target.closest && event.target.closest('a[download]')) event.preventDefault(); }, true);
      document.getElementById('download-csv').click();
      setTimeout(() => resolve(window.__revoked), 300);
    })`);
    expect(revoked).toBe(0);
  });

  it('says "at most 100 lines" only when Enter would have added the 101st, not on Enter mid-list', async () => {
    const tab = await openTool();
    await tab.eval('for (let i = 0; i < 97; i++) document.getElementById("new-line").click()');
    expect(await lineCount(tab)).toBe(100);
    await tab.eval('document.getElementById("action-message").textContent = ""');
    await focus(tab, 'line-50-merchant');
    await tab.key('Enter');
    expect(await focusedId(tab)).toBe('line-51-merchant');
    expect(await tab.eval('document.getElementById("action-message").textContent')).toBe('');
    await focus(tab, 'line-100-merchant');
    await tab.key('Enter');
    expect(await lineCount(tab)).toBe(100);
    expect(await tab.eval('document.getElementById("action-message").textContent')).toMatch(/at most 100 lines/);
  });

  it('asks before clearing, defaults to keeping the report, and closes on Escape', async () => {
    const tab = await openTool();
    await fill(tab, 'f-name', 'Keep me');
    await tab.eval('document.getElementById("start-over").click()');
    expect(await tab.eval('document.getElementById("confirm-clear").hidden')).toBe(false);
    expect(await focusedId(tab)).toBe('confirm-clear-no');
    await tab.key('Escape');
    expect(await tab.eval('document.getElementById("confirm-clear").hidden')).toBe(true);
    expect(await focusedId(tab)).toBe('start-over');
    expect(await tab.eval('document.getElementById("f-name").value')).toBe('Keep me');
    await tab.eval('document.getElementById("start-over").click()');
    await tab.eval('document.getElementById("confirm-clear-yes").click()');
    expect(await tab.eval('document.getElementById("f-name").value')).toBe('');
    expect(await sheetText(tab, 'name')).toBe('');
    expect(await focusedId(tab)).toBe('f-name');
  });

  it('warns the browser before leaving only when something has been entered', async () => {
    const tab = await openTool();
    const prevented = (setup: string) =>
      tab.eval<boolean>(`(() => { ${setup}; const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()`);
    expect(await prevented('')).toBe(false);
    await fill(tab, 'f-name', 'x');
    expect(await prevented('')).toBe(true);
  });

  it('shows a focus ring on every control and never traps Tab: Shift+Tab walks back to where it started', async () => {
    const tab = await openTool();
    await focus(tab, 'f-name');
    for (let step = 0; step < 6; step++) await tab.key('Tab');
    const forward = await focusedId(tab);
    for (let step = 0; step < 6; step++) await tab.key('Tab', { shift: true });
    expect(await focusedId(tab)).toBe('f-name');
    expect(forward).not.toBe('f-name');
    const ring = await tab.eval<string>('getComputedStyle(document.activeElement).outlineStyle + " " + getComputedStyle(document.activeElement).outlineWidth');
    expect(ring).toBe('solid 2px');
  });

  it('keeps every control at least 48px tall', async () => {
    const tab = await openTool({ width: 375, height: 812 });
    const small = await tab.eval<string[]>(`[...document.querySelectorAll('#editor input, #editor select, #editor button')]
      .filter((el) => el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < 47.5)
      .map((el) => el.id || el.outerHTML.slice(0, 60))`);
    expect(small).toEqual([]);
  });

  it.each([1440, 1024, 768, 375])('has no horizontal page scroll at %ipx', async (width) => {
    const tab = await openTool({ width, height: 900 });
    for (let index = 0; index < 3; index++) await tab.eval('document.getElementById("new-line").click()');
    await fill(tab, 'line-1-merchant', 'A merchant with a rather long name to test wrapping behaviour');
    expect(await tab.eval('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await tab.screenshot(join(SHOTS, `tool-${width}.png`));
    }
  });

  it('prints the report sheet alone, with the header, footer, intro and editor hidden, in either scheme', async () => {
    for (const scheme of ['light', 'dark']) {
      const tab = await openTool({ scheme });
      await fill(tab, 'line-1-merchant', 'Taxi');
      await tab.send('Emulation.setEmulatedMedia', { media: 'print', features: [{ name: 'prefers-color-scheme', value: scheme }] });
      const shown = await tab.eval<Record<string, string>>(`Object.fromEntries(['header', 'footer', '.tool-intro', '.tool-editor', '.report-sheet'].map((s) => [s, getComputedStyle(document.querySelector(s)).display]))`);
      expect(shown).toMatchObject({ header: 'none', footer: 'none', '.tool-intro': 'none', '.tool-editor': 'none' });
      expect(shown['.report-sheet']).not.toBe('none');
      expect(await tab.eval('getComputedStyle(document.querySelector(".report-sheet")).color')).toBe('rgb(0, 0, 0)');
      expect(await tab.eval('getComputedStyle(document.querySelector(".report-sheet")).backgroundColor')).toBe('rgb(255, 255, 255)');
      expect(await sheetText(tab, 'lines')).toContain('Taxi');
    }
  });
});
