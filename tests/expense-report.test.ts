// Pure logic behind /tools/expense-report-template/: amounts in integer cents, the totals, the CSV, and the
// keyboard moves. The DOM script only wires these to elements, so everything it decides is pinned here.
import { describe, expect, it } from 'vitest';
import {
  CATEGORIES,
  MAX_LINES,
  addLine,
  advanceCellText,
  advanceStatus,
  exportWarningText,
  glanceText,
  issueText,
  balanceFor,
  blankLine,
  blankReport,
  csvFileName,
  enterTarget,
  formatCents,
  isBlankLine,
  lineAmountText,
  parseAmount,
  periodIssue,
  removeLine,
  summarize,
  toCsv,
} from '../src/lib/expense-report.mjs';

const line = (over: Record<string, string> = {}) => ({ ...blankLine(), ...over });
const report = (over: Record<string, unknown> = {}) => ({ ...blankReport(), ...over });

// The worked report from /guides/how-to-make-an-expense-report/ : six lines, $772.65 of expenses, $200 advance.
const DENVER = report({
  name: 'A. Employee',
  employer: 'Acme Co.',
  periodFrom: '2026-03-09',
  periodTo: '2026-03-11',
  purpose: 'Client workshop, Denver',
  currency: 'USD',
  advance: '200.00',
  lines: [
    line({ date: '2026-02-24', merchant: 'Airline', category: 'Airfare', purpose: 'Round trip to Denver', amount: '286.40' }),
    line({ date: '2026-03-09', merchant: 'Taxi', category: 'Ground transport', purpose: 'Airport to hotel', amount: '42.00' }),
    line({ date: '2026-03-11', merchant: 'Hotel', category: 'Lodging', purpose: '2 nights, workshop venue', amount: '318.00' }),
    line({ date: '2026-03-10', merchant: 'Restaurant', category: 'Meals', purpose: 'Dinner, traveling alone', amount: '38.75' }),
    line({ date: '2026-03-11', merchant: 'Taxi', category: 'Ground transport', purpose: 'Hotel to airport', amount: '39.50' }),
    line({ date: '2026-03-11', merchant: 'Airport parking', category: 'Parking', purpose: 'Home airport, 3 days', amount: '48.00' }),
  ],
});

describe('parseAmount', () => {
  it.each([
    ['42', 4200],
    ['42.5', 4250],
    ['42.50', 4250],
    ['0.07', 7],
    ['.5', 50],
    ['1234.56', 123456],
    ['1,234.56', 123456],
    ['1.234,56', 123456],
    ['1 234,56', 123456],
    ['42,5', 4250],
    ['42,50', 4250],
    ['1,234', 123400],
    ['1.234.567', 123456700],
    ['-12.30', -1230],
    ['+5', 500],
    ['  7.00  ', 700],
    ['-0', 0],
    ['5.', 500],
    ['1,234.', 123400],
    ['0,5', 50],
    ['0.5', 50],
    ['9999999999.99', 999999999999],
  ])('reads %j as %i cents', (text, cents) => {
    expect(parseAmount(text)).toEqual({ status: 'ok', cents });
  });

  it('calls blank text empty, not zero', () => {
    expect(parseAmount('')).toEqual({ status: 'empty', cents: 0 });
    expect(parseAmount('   ')).toEqual({ status: 'empty', cents: 0 });
    expect(parseAmount(undefined)).toEqual({ status: 'empty', cents: 0 });
  });

  it.each(['abc', '12abc', '$12', '1.234', '12.345', '1,2,3', '1.2.3', '--5', '5-', '1,23,456', '.', ',', '1e3', '10000000000', '9999999999999', '0,123', '01,234', '..', '5.,'])(
    'refuses %j instead of guessing',
    (text) => {
      expect(parseAmount(text).status).toBe('invalid');
    },
  );

  it('keeps a hundred maximum-size lines inside the range where integers are exact', () => {
    const lines = Array.from({ length: MAX_LINES }, () => line({ category: 'Meals', amount: '9999999999.99' }));
    const result = summarize(report({ lines, advance: '9999999999.99' }));
    expect(result.totalCents).toBe(MAX_LINES * 999999999999);
    expect(Number.isSafeInteger(result.totalCents)).toBe(true);
    expect(Number.isSafeInteger(result.balanceCents)).toBe(true);
  });

  it('keeps cents exact where floating point would not (0.1 + 0.2)', () => {
    const sum = parseAmount('0.1').cents + parseAmount('0.2').cents;
    expect(sum).toBe(30);
  });
});

describe('formatCents', () => {
  it('groups thousands and always shows two decimals', () => {
    expect(formatCents(0)).toBe('0.00');
    expect(formatCents(7)).toBe('0.07');
    expect(formatCents(123456)).toBe('1,234.56');
    expect(formatCents(-20000)).toBe('-200.00');
    expect(formatCents(100000000)).toBe('1,000,000.00');
  });

  it('can leave grouping out, for the CSV', () => {
    expect(formatCents(123456, { grouping: false })).toBe('1234.56');
  });
});

describe('summarize', () => {
  const summary = summarize(DENVER);

  it('matches the guide: $772.65 of expenses, $200 advance, $572.65 due', () => {
    expect(summary.totalCents).toBe(77265);
    expect(summary.advanceCents).toBe(20000);
    expect(summary.balanceCents).toBe(57265);
  });

  it('subtotals by category, in the template order, only for categories that have lines', () => {
    expect(summary.subtotals).toEqual([
      { category: 'Airfare', cents: 28640, count: 1 },
      { category: 'Lodging', cents: 31800, count: 1 },
      { category: 'Meals', cents: 3875, count: 1 },
      { category: 'Ground transport', cents: 8150, count: 2 },
      { category: 'Parking', cents: 4800, count: 1 },
    ]);
    expect(summary.subtotals.reduce((sum, s) => sum + s.cents, 0)).toBe(summary.totalCents);
  });

  it('puts a line with no category under "Uncategorized", after the known ones', () => {
    const result = summarize(report({ lines: [line({ amount: '5' }), line({ category: 'Meals', amount: '1' })] }));
    expect(result.subtotals.map((s) => s.category)).toEqual(['Meals', 'Uncategorized']);
  });

  it('drops wholly blank lines and keeps a line that has any text', () => {
    const result = summarize(report({ lines: [line(), line({ merchant: 'Cafe' }), line({ amount: '3' })] }));
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0].merchant).toBe('Cafe');
  });

  it('counts a refund (negative line) against the total', () => {
    const result = summarize(report({ lines: [line({ category: 'Meals', amount: '30' }), line({ category: 'Meals', amount: '-5.50' })] }));
    expect(result.totalCents).toBe(2450);
  });

  it('flags an unreadable amount, leaves it out of the total, and does not stop the rest', () => {
    const result = summarize(report({ advance: 'lots', lines: [line({ merchant: 'A', amount: '10' }), line({ merchant: 'B', amount: 'ten' }), line({ merchant: 'C' })] }));
    expect(result.totalCents).toBe(1000);
    expect(result.advanceCents).toBe(0);
    expect(result.issues).toEqual([
      { kind: 'invalid', field: 'amount', line: 2 },
      { kind: 'missing', field: 'amount', line: 3 },
      { kind: 'invalid', field: 'advance' },
    ]);
  });

  it('refuses a negative advance instead of letting it raise the amount due', () => {
    const result = summarize(report({ advance: '-100', lines: [line({ category: 'Meals', amount: '40' })] }));
    expect(result.advanceCents).toBe(0);
    expect(result.balanceCents).toBe(4000);
    expect(result.advanceStatus).toBe('negative');
    expect(result.issues).toEqual([{ kind: 'negative', field: 'advance' }]);
  });

  it('numbers issues by position in the editor, blank lines counted', () => {
    const result = summarize(report({ lines: [line(), line({ merchant: 'B', amount: 'x' })] }));
    expect(result.issues).toEqual([{ kind: 'invalid', field: 'amount', line: 2 }]);
  });

  it('is zero everywhere for an empty report', () => {
    const result = summarize(blankReport());
    expect(result).toMatchObject({ totalCents: 0, advanceCents: 0, balanceCents: 0, subtotals: [], issues: [] });
    expect(result.lines).toEqual([]);
  });
});

describe('advanceStatus', () => {
  it('names the four cases the inline check and the summary must agree on', () => {
    expect(advanceStatus('200')).toBe('ok');
    expect(advanceStatus('0')).toBe('ok');
    expect(advanceStatus('')).toBe('empty');
    expect(advanceStatus('  ')).toBe('empty');
    expect(advanceStatus('lots')).toBe('unreadable');
    expect(advanceStatus('1.234')).toBe('unreadable');
    expect(advanceStatus('-50')).toBe('negative');
    expect(advanceStatus('-0')).toBe('ok');
  });

  it('is the status summarize reports, so the two cannot drift', () => {
    for (const text of ['200', '', 'lots', '-50']) expect(summarize(report({ advance: text })).advanceStatus).toBe(advanceStatus(text));
  });
});

describe('issueText', () => {
  it('says what is wrong, and a negative advance is not called unreadable', () => {
    expect(issueText({ kind: 'invalid', field: 'amount', line: 2 })).toBe('Line 2: the amount can’t be read, so it is left out of the total.');
    expect(issueText({ kind: 'missing', field: 'amount', line: 3 })).toBe('Line 3 has no amount, so it counts as zero.');
    expect(issueText({ kind: 'invalid', field: 'advance' })).toBe('Advance received can’t be read, so it is left out of the balance.');
    const negative = issueText({ kind: 'negative', field: 'advance' });
    expect(negative).toMatch(/negative/);
    expect(negative).not.toMatch(/can’t be read/);
  });
});

describe('glanceText', () => {
  const glance = (over: Record<string, unknown>, currency = '') => glanceText(summarize(report(over)), currency);

  it('gives the lines, the total and the balance', () => {
    expect(glance({ advance: '200', lines: DENVER.lines })).toBe('6 lines. Total expenses 772.65. Due to you 572.65.');
    expect(glance({ lines: [line({ category: 'Meals', amount: '1' })] }, 'USD')).toBe('1 line. Total expenses 1.00 USD. Due to you 1.00 USD.');
    expect(glance({})).toBe('No expense lines yet.');
  });

  it('says how many amounts were left out, so a screen reader hears it with the total', () => {
    expect(glance({ lines: [line({ merchant: 'A', amount: '1.234' }), line({ merchant: 'B', amount: '20' })] })).toBe(
      '2 lines. Total expenses 20.00. Due to you 20.00. 1 amount left out.',
    );
    expect(glance({ lines: [line({ merchant: 'A', amount: 'x' }), line({ merchant: 'B', amount: 'y' })] })).toContain('2 amounts left out.');
    expect(glance({ advance: '-50' })).toBe('No expense lines yet. 1 amount left out.');
  });

  it('says how many lines have no amount, separately', () => {
    expect(glance({ lines: [line({ merchant: 'A' }), line({ merchant: 'B', amount: '5', category: 'Meals' })] })).toBe(
      '2 lines. Total expenses 5.00. Due to you 5.00. 1 line has no amount.',
    );
  });
});

describe('exportWarningText', () => {
  const warn = (over: Record<string, unknown>, verb = 'Print') => exportWarningText(summarize(report(over)).issues, verb);

  it('promises the marking only for amounts that are left out', () => {
    const text = warn({ lines: [line({ merchant: 'A', amount: 'x' })] });
    expect(text).toContain('1 amount needs checking');
    expect(text).toContain('“not counted”');
    expect(text).toContain('printed report');
    expect(text).not.toMatch(/no amount/);
  });

  it('says an empty amount stays an empty cell, and does not claim it is marked', () => {
    const text = warn({ lines: [line({ merchant: 'A' })] }, 'Download');
    expect(text).toContain('1 amount needs checking');
    expect(text).toMatch(/no amount counts as zero.*empty/);
    expect(text).not.toContain('“not counted”');
  });

  it('says both when both happen, naming the CSV for a download', () => {
    const text = warn({ lines: [line({ merchant: 'A' }), line({ merchant: 'B', amount: 'x' })] }, 'Download');
    expect(text).toContain('2 amounts need checking');
    expect(text).toContain('“not counted”');
    expect(text).toContain('CSV');
    expect(text).toMatch(/empty/);
  });
});

describe('balanceFor', () => {
  it('says who owes whom', () => {
    expect(balanceFor(57265)).toEqual({ label: 'Due to you', cents: 57265 });
    expect(balanceFor(-1500)).toEqual({ label: 'You owe back', cents: 1500 });
    expect(balanceFor(0)).toEqual({ label: 'Nothing due', cents: 0 });
  });

  it('shows an advance larger than the expenses as money to return', () => {
    const result = summarize(report({ advance: '100', lines: [line({ category: 'Meals', amount: '40' })] }));
    expect(balanceFor(result.balanceCents)).toEqual({ label: 'You owe back', cents: 6000 });
  });
});

describe('periodIssue', () => {
  it('flags an end date before the start date, and only that', () => {
    expect(periodIssue('2026-03-11', '2026-03-09')).toMatch(/before/);
    expect(periodIssue('2026-03-09', '2026-03-11')).toBe('');
    expect(periodIssue('2026-03-09', '2026-03-09')).toBe('');
    expect(periodIssue('', '2026-03-09')).toBe('');
    expect(periodIssue('2026-03-09', '')).toBe('');
  });
});

describe('toCsv', () => {
  const rows = (csv: string) => csv.split('\r\n');

  it('writes the details, the lines, the subtotals and the balance, CRLF-separated', () => {
    const csv = toCsv(DENVER);
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(rows(csv)).toEqual([
      'Name,A. Employee',
      'Employer or client,Acme Co.',
      'Approver,',
      'Report period,2026-03-09 to 2026-03-11',
      'Purpose or trip,"Client workshop, Denver"',
      'Currency,USD',
      '',
      'Date,Merchant or description,Category,Business purpose,Amount',
      '2026-02-24,Airline,Airfare,Round trip to Denver,286.40',
      '2026-03-09,Taxi,Ground transport,Airport to hotel,42.00',
      '2026-03-11,Hotel,Lodging,"2 nights, workshop venue",318.00',
      '2026-03-10,Restaurant,Meals,"Dinner, traveling alone",38.75',
      '2026-03-11,Taxi,Ground transport,Hotel to airport,39.50',
      '2026-03-11,Airport parking,Parking,"Home airport, 3 days",48.00',
      '',
      ',,,Subtotal Airfare,286.40',
      ',,,Subtotal Lodging,318.00',
      ',,,Subtotal Meals,38.75',
      ',,,Subtotal Ground transport,81.50',
      ',,,Subtotal Parking,48.00',
      ',,,Total expenses,772.65',
      ',,,Less advance received,200.00',
      ',,,Due to you,572.65',
      '',
    ]);
  });

  it('quotes commas, quotes and line breaks (RFC 4180)', () => {
    const csv = toCsv(report({ lines: [line({ merchant: 'Joe "Big" Diner, Inc.', purpose: 'a\nb', amount: '1' })] }));
    expect(csv).toContain('"Joe ""Big"" Diner, Inc."');
    expect(csv).toContain('"a\nb"');
  });

  it('defuses a formula that hides behind leading whitespace', () => {
    expect(toCsv(report({ name: ' =HYPERLINK("x")' }))).toContain("Name,\"' =HYPERLINK(\"\"x\"\")\"");
    expect(toCsv(report({ name: '\t+1' }))).toContain("Name,'\t+1");
    expect(toCsv(report({ name: ' plain ' }))).toContain('Name, plain ');
  });

  it('defuses spreadsheet formulas typed into a text field', () => {
    const csv = toCsv(report({ name: '=HYPERLINK("x")', lines: [line({ merchant: '+1', purpose: '@cmd', category: 'Meals', amount: '2' })] }));
    expect(csv).toContain("Name,\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csv).toContain("'+1");
    expect(csv).toContain("'@cmd");
  });

  it('writes a refund as a plain negative number, never as a formula', () => {
    expect(toCsv(report({ lines: [line({ category: 'Meals', amount: '-5.5' })] }))).toContain(',Meals,,-5.50');
  });

  it('writes the amount you owe back as a positive number under its own label', () => {
    const csv = toCsv(report({ advance: '100', lines: [line({ category: 'Meals', amount: '40' })] }));
    expect(csv).toContain(',,,You owe back,60.00');
  });

  it('marks an amount it did not count as text, so a spreadsheet cannot read it as a number', () => {
    expect(toCsv(report({ lines: [line({ merchant: 'A', amount: 'ten' })] }))).toContain('A,,,ten (not counted)');
  });

  it.each(['1.234', '12.345'])('never writes the unreadable amount %j as a bare number next to a total that leaves it out', (bad) => {
    const csv = toCsv(report({ lines: [line({ category: 'Meals', merchant: 'A', amount: bad }), line({ category: 'Meals', merchant: 'B', amount: '20' })] }));
    const amounts = rows(csv)
      .filter((row) => /^[^,]*,[AB],/.test(row))
      .map((row) => row.split(',').pop()!);
    expect(amounts).toEqual([`${bad} (not counted)`, '20.00']);
    expect(csv).toContain(',,,Subtotal Meals,20.00');
    expect(csv).toContain(',,,Total expenses,20.00');
  });

  it('marks an advance it did not count, in the same way', () => {
    expect(toCsv(report({ advance: 'lots' }))).toContain(',,,Less advance received,lots (not counted)');
    expect(toCsv(report({ advance: '-100' }))).toContain(",,,Less advance received,'-100 (not counted)");
  });

  it('applies the formula guard to every text cell, dates, periods and categories included', () => {
    const csv = toCsv(report({ periodFrom: '=1+1', periodTo: '@x', lines: [line({ date: '+5', category: '-1', amount: '1' })] }));
    expect(csv).toContain("Report period,'=1+1 to @x");
    expect(csv).toContain("'+5,,'-1,,1.00");
    expect(toCsv(report({ periodFrom: '@x' }))).toContain("Report period,'@x");
  });

  it('keeps the text of a line that has no amount empty, not marked: nothing was written there to mislead', () => {
    expect(toCsv(report({ lines: [line({ merchant: 'A', category: 'Meals' })] }))).toContain(',A,Meals,,\r\n');
  });

  it('gives an empty report a header and zero totals, not an error', () => {
    const csv = toCsv(blankReport());
    expect(csv).toContain('Date,Merchant or description,Category,Business purpose,Amount');
    expect(csv).toContain(',,,Total expenses,0.00');
    expect(csv).toContain(',,,Nothing due,0.00');
  });
});

describe('lineAmountText and advanceCellText', () => {
  const summaryOf = (over: Record<string, unknown>) => summarize(report(over));

  it('shows a counted amount as a number, grouped on screen and plain in the CSV', () => {
    const [first] = summaryOf({ lines: [line({ amount: '1234.5' })] }).lines;
    expect(lineAmountText(first)).toBe('1,234.50');
    expect(lineAmountText(first, { grouping: false })).toBe('1234.50');
  });

  it('says "(not counted)" next to an unreadable amount, so the printed sheet carries the warning', () => {
    const [first] = summaryOf({ lines: [line({ merchant: 'A', amount: ' 1.234 ' })] }).lines;
    expect(lineAmountText(first)).toBe('1.234 (not counted)');
  });

  it('leaves a missing amount empty', () => {
    const [first] = summaryOf({ lines: [line({ merchant: 'A' })] }).lines;
    expect(lineAmountText(first)).toBe('');
  });

  it('writes the advance as a number when counted and as marked text when not', () => {
    expect(advanceCellText(summaryOf({ advance: '200' }))).toBe('200.00');
    expect(advanceCellText(summaryOf({ advance: 'lots' }))).toBe('lots (not counted)');
    expect(advanceCellText(summaryOf({ advance: '-5' }))).toBe('-5 (not counted)');
  });
});

describe('csvFileName', () => {
  it('uses the period start when there is one, and a plain name otherwise', () => {
    expect(csvFileName(DENVER)).toBe('expense-report-2026-03-09.csv');
    expect(csvFileName(blankReport())).toBe('expense-report.csv');
    expect(csvFileName(report({ periodFrom: 'not a date' }))).toBe('expense-report.csv');
  });
});

describe('lines and keyboard moves', () => {
  it('knows a blank line from a filled one', () => {
    expect(isBlankLine(blankLine())).toBe(true);
    expect(isBlankLine(line({ purpose: ' ' }))).toBe(true);
    expect(isBlankLine(line({ amount: '0' }))).toBe(false);
  });

  it('starts with a few blank lines so the form is never empty', () => {
    expect(blankReport().lines.length).toBeGreaterThanOrEqual(3);
  });

  it('adds a line at the end, up to the limit', () => {
    expect(addLine([blankLine()])).toHaveLength(2);
    const full = Array.from({ length: MAX_LINES }, blankLine);
    expect(addLine(full)).toBe(full);
  });

  it('removes a line and says where focus goes: the line that took its place, else the one before, else Add', () => {
    const three = [line({ merchant: 'a' }), line({ merchant: 'b' }), line({ merchant: 'c' })];
    expect(removeLine(three, 1)).toEqual({ lines: [three[0], three[2]], focus: { line: 1 } });
    expect(removeLine(three, 2)).toEqual({ lines: [three[0], three[1]], focus: { line: 1 } });
    expect(removeLine([three[0]], 0)).toEqual({ lines: [], focus: { add: true } });
  });

  it('refuses to remove a line that is not there', () => {
    const two = [blankLine(), blankLine()];
    expect(removeLine(two, 5)).toEqual({ lines: two, focus: { add: true } });
  });

  it('moves Enter down the same column, and adds a line from the last one', () => {
    expect(enterTarget({ line: 0, lineCount: 3, field: 'merchant' })).toEqual({ line: 1, field: 'merchant', add: false, atLimit: false });
    expect(enterTarget({ line: 2, lineCount: 3, field: 'amount' })).toEqual({ line: 3, field: 'amount', add: true, atLimit: false });
  });

  it('stays put at the line limit instead of adding, and says so only when Enter would have added', () => {
    expect(enterTarget({ line: MAX_LINES - 1, lineCount: MAX_LINES, field: 'date' })).toEqual({ line: MAX_LINES - 1, field: 'date', add: false, atLimit: true });
    expect(enterTarget({ line: 10, lineCount: MAX_LINES, field: 'date' })).toEqual({ line: 11, field: 'date', add: false, atLimit: false });
  });
});

describe('categories', () => {
  it('are the same list the page offers and the subtotals sort by', () => {
    expect(CATEGORIES).toEqual(['Airfare', 'Lodging', 'Meals', 'Ground transport', 'Parking', 'Supplies', 'Other']);
  });
});
