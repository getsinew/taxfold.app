// Progressive enhancement for /tools/expense-report-template/: without this script the page is a printable blank
// report. It reads and writes nothing outside the page; every decision lives in src/lib/expense-report.mjs.
import {
  CATEGORIES,
  addLine,
  advanceCellText,
  balanceFor,
  blankReport,
  csvFileName,
  enterTarget,
  formatCents,
  isBlankLine,
  lineAmountText,
  parseAmount,
  periodIssue,
  periodText,
  removeLine,
  summarize,
  toCsv,
  MAX_LINES,
} from '../lib/expense-report.mjs';

type Report = ReturnType<typeof blankReport>;
type Line = Report['lines'][number];
type Summary = ReturnType<typeof summarize>;

const GLANCE_DELAY_MS = 500;
// Safari can still be reading the blob when a download click returns, so the URL outlives the click.
const REVOKE_DELAY_MS = 30_000;
const BLANK_SHEET_ROWS = 12;
const AMOUNT_HINT = 'Enter an amount like 42.50, with at most two decimals.';
const DETAIL_FIELDS = ['name', 'employer', 'approver', 'currency', 'periodFrom', 'periodTo', 'purpose', 'advance'] as const;
const SHEET_DETAILS = ['name', 'employer', 'approver', 'purpose', 'currency'] as const;

const root = document.querySelector<HTMLElement>('[data-expense-report]');
const editor = document.querySelector<HTMLFormElement>('#editor');
if (root && editor) enhance(root, editor);

function must<T extends Element>(selector: string, scope: ParentNode = document): T {
  const found = scope.querySelector<T>(selector);
  if (!found) throw new Error(`expense report: missing ${selector}`);
  return found;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) created.setAttribute(name, value);
  created.append(...children);
  return created;
}

function enhance(page: HTMLElement, form: HTMLFormElement) {
  let report: Report = blankReport();
  let glanceTimer: ReturnType<typeof setTimeout> | undefined;

  const linesList = must<HTMLOListElement>('#lines', form);
  const glance = must<HTMLElement>('#glance', form);
  const issuesList = must<HTMLUListElement>('#issues', form);
  const message = must<HTMLElement>('#action-message', form);
  const confirmBox = must<HTMLElement>('#confirm-clear', form);

  const detailInput = (key: string) => must<HTMLInputElement>(`[data-field="${key}"]`, form);
  const lineInput = (line: number, field: string) => document.getElementById(`line-${line + 1}-${field}`);
  const say = (text: string) => {
    message.textContent = text;
  };

  function showError(input: HTMLInputElement, errorId: string, text: string) {
    const error = must<HTMLElement>(`#${errorId}`, page);
    error.textContent = text;
    error.hidden = text === '';
    if (text) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function checkAmount(input: HTMLInputElement, errorId: string) {
    showError(input, errorId, parseAmount(input.value).status === 'invalid' ? AMOUNT_HINT : '');
  }

  function checkPeriod() {
    showError(detailInput('periodTo'), 'f-period-to-error', periodIssue(report.periodFrom, report.periodTo));
  }

  function lineField(index: number, field: string, label: string, control: HTMLElement, extra: Node[] = []) {
    control.id = `line-${index + 1}-${field}`;
    control.dataset.line = String(index);
    control.dataset.field = field;
    control.classList.add('field-input');
    return element('div', { class: `field line-${field}` }, [element('label', { class: 'field-label', for: control.id }, [label]), control, ...extra]);
  }

  function buildLine(line: Line, index: number) {
    const number = index + 1;
    const date = element('input', { type: 'date', autocomplete: 'off' });
    const merchant = element('input', { type: 'text', autocomplete: 'off' });
    const category = element('select', {}, [
      element('option', { value: '' }, ['Choose a category']),
      ...CATEGORIES.map((name: string) => element('option', { value: name }, [name])),
    ]);
    const purpose = element('input', { type: 'text', autocomplete: 'off' });
    const amount = element('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-describedby': `line-${number}-amount-error` });
    const error = element('p', { class: 'field-error line-error', id: `line-${number}-amount-error`, hidden: '' });
    date.value = line.date;
    merchant.value = line.merchant;
    category.value = line.category;
    purpose.value = line.purpose;
    amount.value = line.amount;

    const head = element('div', { class: 'line-head' }, [
      element('span', { class: 'line-title', id: `line-${number}-title` }, [`Line ${number}`]),
      element('button', { type: 'button', class: 'btn-secondary', 'data-remove': String(index), 'aria-label': `Remove line ${number}` }, ['Remove']),
    ]);
    const fields = element('div', { class: 'line-fields' }, [
      lineField(index, 'date', 'Date', date),
      lineField(index, 'merchant', 'Merchant or description', merchant),
      lineField(index, 'category', 'Category', category),
      lineField(index, 'purpose', 'Business purpose', purpose),
      lineField(index, 'amount', 'Amount', amount),
      error,
    ]);
    const group = element('div', { role: 'group', 'aria-labelledby': `line-${number}-title` }, [head, fields]);
    return element('li', { class: 'line' }, [group]);
  }

  function renderLines() {
    linesList.replaceChildren(...report.lines.map(buildLine));
    report.lines.forEach((line, index) => {
      if (parseAmount(line.amount).status === 'invalid') checkAmount(lineInput(index, 'amount') as HTMLInputElement, `line-${index + 1}-amount-error`);
    });
  }

  function focusAfterRender(target: { line?: number; add?: boolean }, field = 'date') {
    if (target.add || target.line === undefined) must<HTMLElement>('#new-line', form).focus();
    else lineInput(target.line, field)?.focus();
  }

  function sheetCell(text: string, numeric = false) {
    return element('td', numeric ? { class: 'num' } : {}, [text]);
  }

  function sheetLineRow(line: Summary['lines'][number]) {
    return element('tr', {}, [sheetCell(line.date), sheetCell(line.merchant), sheetCell(line.category), sheetCell(line.purpose), sheetCell(lineAmountText(line), true)]);
  }

  function blankSheetRow() {
    return element('tr', { class: 'blank' }, [sheetCell(''), sheetCell(''), sheetCell(''), sheetCell(''), sheetCell('', true)]);
  }

  function subtotalRow(label: string, amount: string) {
    return element('tr', amount === '' ? { class: 'blank' } : {}, [element('th', { scope: 'row' }, [label]), sheetCell(amount, true)]);
  }

  const sheet = (key: string) => must<HTMLElement>(`[data-sheet="${key}"]`, page);

  function refreshSheet() {
    const summary = summarize(report);
    const hasFigures = summary.lines.length > 0 || report.advance.trim() !== '';
    for (const key of SHEET_DETAILS) sheet(key).textContent = report[key];
    sheet('period').textContent = periodText(report);

    const rows = summary.lines.length > 0 ? summary.lines.map(sheetLineRow) : Array.from({ length: BLANK_SHEET_ROWS }, blankSheetRow);
    sheet('lines').replaceChildren(...rows);

    const subtotals = summary.subtotals.length > 0 ? summary.subtotals.map((s) => subtotalRow(s.category, formatCents(s.cents))) : CATEGORIES.map((name: string) => subtotalRow(name, ''));
    sheet('subtotals').replaceChildren(...subtotals);

    const balance = balanceFor(summary.balanceCents);
    sheet('total').textContent = hasFigures ? formatCents(summary.totalCents) : '';
    sheet('advance').textContent = hasFigures ? advanceCellText(summary) : '';
    sheet('balance-label').textContent = hasFigures ? balance.label : 'Due to you, or owed back';
    sheet('balance').textContent = hasFigures ? formatCents(balance.cents) : '';
  }

  function issueText(issue: Summary['issues'][number]) {
    if (issue.field === 'advance') return 'Advance received can’t be read, so it is left out of the balance.';
    if (issue.kind === 'invalid') return `Line ${issue.line}: the amount can’t be read, so it is left out of the total.`;
    return `Line ${issue.line} has no amount, so it counts as zero.`;
  }

  function refreshGlance() {
    const summary = summarize(report);
    const count = summary.lines.length;
    const currency = report.currency.trim();
    if (count === 0) {
      glance.textContent = 'No expense lines yet.';
    } else {
      const balance = balanceFor(summary.balanceCents);
      const unit = currency ? ` ${currency}` : '';
      glance.textContent = `${count} ${count === 1 ? 'line' : 'lines'}. Total expenses ${formatCents(summary.totalCents)}${unit}. ${balance.label} ${formatCents(balance.cents)}${unit}.`;
    }
    issuesList.replaceChildren(...summary.issues.map((issue) => element('li', {}, [issueText(issue)])));
    issuesList.hidden = summary.issues.length === 0;
  }

  function scheduleGlance() {
    say('');
    clearTimeout(glanceTimer);
    glanceTimer = setTimeout(refreshGlance, GLANCE_DELAY_MS);
  }

  function refreshAll() {
    clearTimeout(glanceTimer);
    refreshSheet();
    refreshGlance();
  }

  function hasEntries() {
    const details = DETAIL_FIELDS.some((key) => report[key].trim() !== '');
    return details || report.lines.some((line) => !isBlankLine(line));
  }

  function loadDetails() {
    for (const key of DETAIL_FIELDS) detailInput(key).value = report[key];
  }

  function changeLines(lines: Line[], focus: { line?: number; add?: boolean }, field = 'date') {
    report.lines = lines;
    renderLines();
    refreshAll();
    focusAfterRender(focus, field);
  }

  function onLineInput(target: HTMLInputElement | HTMLSelectElement) {
    const index = Number(target.dataset.line);
    const field = target.dataset.field as keyof Line;
    report.lines[index][field] = target.value;
    if (field === 'amount' && target.getAttribute('aria-invalid') && parseAmount(target.value).status !== 'invalid') {
      checkAmount(target as HTMLInputElement, `line-${index + 1}-amount-error`);
    }
    refreshSheet();
    scheduleGlance();
  }

  function onLineEnter(event: KeyboardEvent, target: HTMLInputElement) {
    event.preventDefault();
    const line = Number(target.dataset.line);
    const field = target.dataset.field as string;
    const next = enterTarget({ line, lineCount: report.lines.length, field });
    if (next.add) {
      changeLines(addLine(report.lines), { line: next.line }, field);
    } else {
      lineInput(next.line, field)?.focus();
    }
    if (next.atLimit) say(`A report holds at most ${MAX_LINES} lines. Start a second report for the rest.`);
  }

  linesList.addEventListener('input', (event) => {
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    if (target.dataset.line !== undefined) onLineInput(target);
  });

  linesList.addEventListener('change', (event) => {
    const target = event.target as HTMLInputElement;
    if (target.dataset.field === 'amount') checkAmount(target, `line-${Number(target.dataset.line) + 1}-amount-error`);
    refreshGlance();
  });

  linesList.addEventListener('keydown', (event) => {
    const target = event.target as HTMLInputElement;
    const plainEnter = event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && !event.isComposing;
    if (plainEnter && target.tagName === 'INPUT' && target.dataset.line !== undefined) onLineEnter(event, target);
  });

  linesList.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-remove]');
    if (!button) return;
    const removed = removeLine(report.lines, Number(button.dataset.remove));
    changeLines(removed.lines, removed.focus, 'date');
    say('Line removed.');
  });

  must<HTMLButtonElement>('#new-line', form).addEventListener('click', () => {
    const before = report.lines.length;
    const lines = addLine(report.lines);
    if (lines.length === before) {
      say(`A report holds at most ${MAX_LINES} lines. Start a second report for the rest.`);
      return;
    }
    changeLines(lines, { line: lines.length - 1 });
  });

  for (const key of DETAIL_FIELDS) {
    const input = detailInput(key);
    input.addEventListener('input', () => {
      report[key] = input.value;
      if (key === 'advance' && input.getAttribute('aria-invalid') && parseAmount(input.value).status !== 'invalid') checkAmount(input, 'f-advance-error');
      refreshSheet();
      scheduleGlance();
    });
    input.addEventListener('change', () => {
      if (key === 'advance') checkAmount(input, 'f-advance-error');
      if (key === 'periodFrom' || key === 'periodTo') checkPeriod();
      refreshGlance();
    });
  }

  form.addEventListener('submit', (event) => event.preventDefault());

  const exportBox = must<HTMLElement>('#confirm-export', form);
  const exportText = must<HTMLElement>('#confirm-export-text', form);
  const exportYes = must<HTMLButtonElement>('#confirm-export-yes', form);
  const exportNo = must<HTMLButtonElement>('#confirm-export-no', form);
  let pendingExport: { run: () => void; trigger: HTMLButtonElement } | null = null;

  function closeExportConfirm(returnFocusTo: HTMLElement | null) {
    exportBox.hidden = true;
    pendingExport = null;
    returnFocusTo?.focus();
  }

  function firstIssueInput(): HTMLElement | null {
    const [first] = summarize(report).issues;
    if (!first) return null;
    return first.field === 'advance' ? detailInput('advance') : lineInput(first.line! - 1, 'amount');
  }

  // Output that leaves an amount out of its total says so in the output itself; this asks before it is made.
  function exportWithCheck(trigger: HTMLButtonElement, verb: string, run: () => void) {
    const { issues } = summarize(report);
    if (issues.length === 0) {
      run();
      return;
    }
    const count = issues.length === 1 ? '1 amount needs' : `${issues.length} amounts need`;
    exportText.textContent = `${count} checking (see the list above). Anything marked “not counted” is left out of the total, and the ${verb === 'Print' ? 'printed report' : 'CSV'} says so.`;
    exportYes.textContent = `${verb} anyway`;
    pendingExport = { run, trigger };
    confirmBox.hidden = true;
    exportBox.hidden = false;
    exportNo.focus();
  }

  exportYes.addEventListener('click', () => {
    const pending = pendingExport;
    closeExportConfirm(pending?.trigger ?? null);
    pending?.run();
  });
  exportNo.addEventListener('click', () => closeExportConfirm(firstIssueInput()));
  exportBox.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeExportConfirm(pendingExport?.trigger ?? null);
  });

  const printButton = must<HTMLButtonElement>('#print-report', form);
  printButton.addEventListener('click', () => exportWithCheck(printButton, 'Print', () => window.print()));

  const csvButton = must<HTMLButtonElement>('#download-csv', form);
  csvButton.addEventListener('click', () => exportWithCheck(csvButton, 'Download', downloadCsv));

  function downloadCsv() {
    const name = csvFileName(report);
    const file = new Blob(['\uFEFF', toCsv(report)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(file);
    const link = element('a', { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
    say(`Saved ${name} to your downloads.`);
  }

  const startOver = must<HTMLButtonElement>('#start-over', form);
  const keepReport = must<HTMLButtonElement>('#confirm-clear-no', form);

  function closeConfirm() {
    confirmBox.hidden = true;
    startOver.focus();
  }

  startOver.addEventListener('click', () => {
    exportBox.hidden = true;
    pendingExport = null;
    confirmBox.hidden = false;
    keepReport.focus();
  });
  keepReport.addEventListener('click', closeConfirm);
  confirmBox.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeConfirm();
  });
  must<HTMLButtonElement>('#confirm-clear-yes', form).addEventListener('click', () => {
    report = blankReport();
    confirmBox.hidden = true;
    loadDetails();
    for (const input of form.querySelectorAll<HTMLInputElement>('[aria-invalid]')) showError(input, `${input.id}-error`, '');
    renderLines();
    refreshAll();
    say('Report cleared.');
    detailInput('name').focus();
  });

  const savedTitle = document.title;
  window.addEventListener('beforeprint', () => {
    refreshSheet();
    document.title = report.periodFrom ? `Expense report ${report.periodFrom}` : 'Expense report';
  });
  window.addEventListener('afterprint', () => {
    document.title = savedTitle;
  });

  window.addEventListener('beforeunload', (event) => {
    if (!hasEntries()) return;
    event.preventDefault();
    event.returnValue = '';
  });

  must<HTMLElement>('#sheet-note', page).textContent = 'This is your report as it will print. The CSV holds the same lines.';
  loadDetails();
  renderLines();
  refreshAll();
  form.hidden = false;
}
