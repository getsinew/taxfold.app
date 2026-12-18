// Pure logic behind /tools/expense-report-template/. Money is integer cents: a typed amount is read once by
// parseAmount and never goes through a float.

export const CATEGORIES = ['Airfare', 'Lodging', 'Meals', 'Ground transport', 'Parking', 'Supplies', 'Other'];
export const UNCATEGORIZED = 'Uncategorized';
export const LINE_FIELDS = ['date', 'merchant', 'category', 'purpose', 'amount'];
export const MAX_LINES = 100;
export const STARTING_LINES = 3;

// 100 lines of the largest amount stay far below Number.MAX_SAFE_INTEGER cents.
const MAX_WHOLE_DIGITS = 10;

export const blankLine = () => ({ date: '', merchant: '', category: '', purpose: '', amount: '' });

export const blankReport = () => ({
  name: '',
  employer: '',
  approver: '',
  periodFrom: '',
  periodTo: '',
  purpose: '',
  currency: '',
  advance: '',
  lines: Array.from({ length: STARTING_LINES }, blankLine),
});

const isBlank = (text) => String(text ?? '').trim() === '';

export const isBlankLine = (line) => Object.values(line).every(isBlank);

const EMPTY = { status: 'empty', cents: 0 };
const INVALID = { status: 'invalid', cents: 0 };

const WITH_DECIMAL = (thousands, decimal) => new RegExp(`^(\\d{1,3}(?:\\${thousands}\\d{3})*|\\d*)(?:\\${decimal}(\\d{1,2}))?$`);
const GROUPED_ONLY = (thousands) => new RegExp(`^\\d{1,3}(?:\\${thousands}\\d{3})+$`);

function splitBothMarks(body) {
  const decimal = body.lastIndexOf('.') > body.lastIndexOf(',') ? '.' : ',';
  const thousands = decimal === '.' ? ',' : '.';
  const match = body.match(WITH_DECIMAL(thousands, decimal));
  return match && match[1] !== '' ? [match[1].replaceAll(thousands, ''), match[2] ?? ''] : null;
}

function splitOneMark(body, mark, count) {
  if (count > 1) return GROUPED_ONLY(mark).test(body) ? [body.replaceAll(mark, ''), ''] : null;
  const [whole, fraction] = body.split(mark);
  if (/^\d{1,2}$/.test(fraction)) return /^\d*$/.test(whole) ? [whole, fraction] : null;
  // "1,234" is a thousand in most places; "1.234" could be either, so it is refused instead of guessed.
  if (/^\d{3}$/.test(fraction) && /^[1-9]\d{0,2}$/.test(whole)) return mark === ',' ? [whole + fraction, ''] : null;
  return null;
}

function splitWholeAndFraction(body) {
  const dots = (body.match(/\./g) ?? []).length;
  const commas = (body.match(/,/g) ?? []).length;
  if (dots === 0 && commas === 0) return /^\d+$/.test(body) ? [body, ''] : null;
  if (dots > 0 && commas > 0) return splitBothMarks(body);
  return splitOneMark(body, dots > 0 ? '.' : ',', Math.max(dots, commas));
}

export function parseAmount(text) {
  const raw = String(text ?? '').replace(/[\s\u00a0]/g, '').replace(/(\d)\.$/, (_, digit) => digit);
  if (raw === '') return EMPTY;
  const signed = raw.match(/^([+-])?([\d.,]+)$/);
  if (!signed) return INVALID;
  const parts = splitWholeAndFraction(signed[2]);
  if (!parts) return INVALID;
  const [whole, fraction] = parts;
  if (whole.length > MAX_WHOLE_DIGITS || (whole === '' && fraction === '')) return INVALID;
  const cents = Number(whole || '0') * 100 + Number(fraction.padEnd(2, '0') || '0');
  return { status: 'ok', cents: signed[1] === '-' ? -cents || 0 : cents };
}

export function formatCents(cents, { grouping = true } = {}) {
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(cents);
  const whole = String(Math.trunc(absolute / 100));
  const fraction = String(absolute % 100).padStart(2, '0');
  const shown = grouping ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : whole;
  return `${sign}${shown}.${fraction}`;
}

const orderOf = (category) => {
  const index = CATEGORIES.indexOf(category);
  return index === -1 ? CATEGORIES.length : index;
};

const categoryOf = (line) => (CATEGORIES.includes(line.category) ? line.category : UNCATEGORIZED);

function subtotalsOf(lines) {
  const byCategory = new Map();
  for (const line of lines) {
    const category = categoryOf(line);
    const running = byCategory.get(category) ?? { category, cents: 0, count: 0 };
    byCategory.set(category, { category, cents: running.cents + line.cents, count: running.count + 1 });
  }
  return [...byCategory.values()].sort((a, b) => orderOf(a.category) - orderOf(b.category));
}

// An advance is money already paid to you, so a negative one would only inflate what you are owed.
// The inline check on the field and the summary both read this one function.
export function advanceStatus(text) {
  const advance = parseAmount(text);
  if (advance.status === 'invalid') return 'unreadable';
  return advance.status === 'ok' && advance.cents < 0 ? 'negative' : advance.status;
}

function parseAdvance(text) {
  const status = advanceStatus(text);
  return { status, cents: status === 'ok' ? parseAmount(text).cents : 0 };
}

// `issues` numbers a line by its place in the editor (1-based, blank lines counted), so "Line 3" is the third
// box on screen.
export function summarize(report) {
  const issues = [];
  const lines = [];
  report.lines.forEach((line, index) => {
    if (isBlankLine(line)) return;
    const amount = parseAmount(line.amount);
    if (amount.status === 'invalid') issues.push({ kind: 'invalid', field: 'amount', line: index + 1 });
    if (amount.status === 'empty') issues.push({ kind: 'missing', field: 'amount', line: index + 1 });
    lines.push({ ...line, cents: amount.cents, amountStatus: amount.status, number: index + 1 });
  });
  const advance = parseAdvance(report.advance);
  if (advance.status === 'unreadable') issues.push({ kind: 'invalid', field: 'advance' });
  if (advance.status === 'negative') issues.push({ kind: 'negative', field: 'advance' });
  const totalCents = lines.reduce((sum, line) => sum + line.cents, 0);
  return {
    lines,
    subtotals: subtotalsOf(lines),
    totalCents,
    advanceCents: advance.cents,
    advanceStatus: advance.status,
    advanceRaw: String(report.advance ?? '').trim(),
    balanceCents: totalCents - advance.cents,
    issues,
  };
}

export function balanceFor(balanceCents) {
  if (balanceCents > 0) return { label: 'Due to you', cents: balanceCents };
  if (balanceCents < 0) return { label: 'You owe back', cents: -balanceCents };
  return { label: 'Nothing due', cents: 0 };
}

export function periodIssue(from, to) {
  return from && to && to < from ? 'The end date is before the start date.' : '';
}

const FORMULA_START = /^[=+\-@\t\r]/;

// A spreadsheet runs a cell that starts with = + - or @, so the user's text gets a leading apostrophe.
// Amounts come from formatCents and never pass through here.
const textCell = (text) => {
  const value = String(text ?? '');
  return FORMULA_START.test(value) || FORMULA_START.test(value.trimStart()) ? `'${value}` : value;
};

const quoted = (value) => (/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

const csvRow = (cells) => cells.map(quoted).join(',');

export const periodText = ({ periodFrom, periodTo }) => {
  if (periodFrom && periodTo) return `${periodFrom} to ${periodTo}`;
  return periodFrom || periodTo || '';
};

const detailRows = (report) => [
  ['Name', textCell(report.name)],
  ['Employer or client', textCell(report.employer)],
  ['Approver', textCell(report.approver)],
  ['Report period', textCell(periodText(report))],
  ['Purpose or trip', textCell(report.purpose)],
  ['Currency', textCell(report.currency)],
];

const NOT_COUNTED = ' (not counted)';
const isLeftOut = (advanceState) => advanceState === 'unreadable' || advanceState === 'negative';

// An amount that was read is a number; one that was not is text marked as left out of the totals. A bare unreadable
// value such as "1.234" would be read as a number by a spreadsheet, whose column sum would then disagree with the total.
export function lineAmountText(line, { grouping = true } = {}) {
  if (line.amountStatus === 'ok') return formatCents(line.cents, { grouping });
  if (line.amountStatus === 'invalid') return `${line.amount.trim()}${NOT_COUNTED}`;
  return '';
}

export function advanceCellText(summary, { grouping = true } = {}) {
  return isLeftOut(summary.advanceStatus) ? `${summary.advanceRaw}${NOT_COUNTED}` : formatCents(summary.advanceCents, { grouping });
}

// A counted amount stays a plain number, a refund's minus sign included; only marked text takes the formula guard.
const amountCell = (line) => {
  const text = lineAmountText(line, { grouping: false });
  return line.amountStatus === 'ok' ? text : textCell(text);
};

const lineRow = (line) => [textCell(line.date), textCell(line.merchant), textCell(line.category), textCell(line.purpose), amountCell(line)];

const summaryRow = (label, amount) => ['', '', '', label, amount];
const moneyRow = (label, cents) => summaryRow(label, formatCents(cents, { grouping: false }));

export function toCsv(report) {
  const summary = summarize(report);
  const balance = balanceFor(summary.balanceCents);
  const rows = [
    ...detailRows(report),
    [],
    ['Date', 'Merchant or description', 'Category', 'Business purpose', 'Amount'],
    ...summary.lines.map(lineRow),
    [],
    ...summary.subtotals.map((subtotal) => moneyRow(`Subtotal ${subtotal.category}`, subtotal.cents)),
    moneyRow('Total expenses', summary.totalCents),
    summaryRow('Less advance received', isLeftOut(summary.advanceStatus) ? textCell(advanceCellText(summary)) : advanceCellText(summary, { grouping: false })),
    moneyRow(balance.label, balance.cents),
  ];
  return `${rows.map(csvRow).join('\r\n')}\r\n`;
}

export function csvFileName(report) {
  return /^\d{4}-\d{2}-\d{2}$/.test(report.periodFrom) ? `expense-report-${report.periodFrom}.csv` : 'expense-report.csv';
}

export const addLine = (lines) => (lines.length >= MAX_LINES ? lines : [...lines, blankLine()]);

// Focus goes to the line that took the removed one's place, else the one before it, else the Add button.
export function removeLine(lines, index) {
  if (index < 0 || index >= lines.length) return { lines, focus: { add: true } };
  const remaining = lines.filter((_, position) => position !== index);
  if (remaining.length === 0) return { lines: remaining, focus: { add: true } };
  return { lines: remaining, focus: { line: Math.min(index, remaining.length - 1) } };
}

// Enter moves down the same column and, from the last line, makes a new one.
export function enterTarget({ line, lineCount, field }) {
  const isLast = line === lineCount - 1;
  if (!isLast) return { line: line + 1, field, add: false, atLimit: false };
  if (lineCount >= MAX_LINES) return { line, field, add: false, atLimit: true };
  return { line: line + 1, field, add: true, atLimit: false };
}

export function issueText(issue) {
  if (issue.field === 'advance' && issue.kind === 'negative') return 'Advance received can’t be negative, so it is left out of the balance.';
  if (issue.field === 'advance') return 'Advance received can’t be read, so it is left out of the balance.';
  if (issue.kind === 'invalid') return `Line ${issue.line}: the amount can’t be read, so it is left out of the total.`;
  return `Line ${issue.line} has no amount, so it counts as zero.`;
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

// One sentence the status region speaks: the figures, then what was left out, so the omission is heard with the total.
export function glanceText(summary, currency = '') {
  const count = summary.lines.length;
  const unit = currency.trim() ? ` ${currency.trim()}` : '';
  const balance = balanceFor(summary.balanceCents);
  const figures =
    count === 0
      ? 'No expense lines yet.'
      : `${plural(count, 'line', 'lines')}. Total expenses ${formatCents(summary.totalCents)}${unit}. ${balance.label} ${formatCents(balance.cents)}${unit}.`;
  const leftOut = summary.issues.filter((issue) => issue.kind !== 'missing').length;
  const missing = summary.issues.filter((issue) => issue.kind === 'missing').length;
  const notes = [
    leftOut > 0 ? `${plural(leftOut, 'amount', 'amounts')} left out.` : '',
    missing > 0 ? `${plural(missing, 'line has', 'lines have')} no amount.` : '',
  ].filter(Boolean);
  return [figures, ...notes].join(' ');
}

// Says only what the output will do: an unreadable amount is marked, a missing one stays an empty cell.
export function exportWarningText(issues, verb) {
  const count = issues.length === 1 ? '1 amount needs' : `${issues.length} amounts need`;
  const output = verb === 'Print' ? 'printed report' : 'CSV';
  const parts = [`${count} checking (see the list above).`];
  if (issues.some((issue) => issue.kind !== 'missing')) parts.push(`Anything marked “not counted” is left out of the total, and the ${output} says so.`);
  if (issues.some((issue) => issue.kind === 'missing')) parts.push('A line with no amount counts as zero, and its amount cell stays empty.');
  return parts.join(' ');
}
