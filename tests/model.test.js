// Board model tests: dates, calendar, plans, links, paste import, exports.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isISO, addDays, diffDays, weekday, mondayOf, fmtDay,
  emptyBoard, buildCalendar, toProblem, analyse, plan, applyPlan, rankDays,
  sanitiseBoard, encodeBoard, decodeBoard,
  parseDate, parseRows, addRows, makeCode, toICS, requestText, shiftWords, LIMITS,
} from '../src/model.js';
import { greedy } from '../src/solver.js';
import { SAMPLES } from '../src/samples.js';

const sample = (key) => sanitiseBoard(SAMPLES.find((s) => s.key === key).make());

test('dates: weekdays, month ends and leap days', () => {
  assert.equal(weekday('2027-03-01'), 0, '1 March 2027 is a Monday');
  assert.equal(weekday('2027-06-10'), 3, '10 June 2027 is a Thursday');
  assert.equal(addDays('2027-02-28', 1), '2027-03-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(diffDays('2027-03-01', '2027-07-02'), 123);
  assert.equal(mondayOf('2027-06-10'), '2027-06-07');
  assert.equal(fmtDay('2027-06-10'), 'Thu 10 Jun');
  assert.equal(fmtDay('2027-06-10', 'long'), 'Thursday 10 June');
  assert.ok(isISO('2028-02-29'));
  assert.ok(!isISO('2027-02-29'));
  assert.ok(!isISO('2027-6-1'));
  assert.ok(!isISO('10 June'));
});

test('calendar: weeks, open days and days that take no assessments', () => {
  const b = sample('june');
  const cal = buildCalendar(b);
  assert.equal(cal.weeks.length, 13);
  assert.equal(cal.open.length, 13 * 5 - 5 - 1 - 5, '65 weekdays minus midterms, one day off, finals');
  const midterm = cal.weeks[3].days[0];
  assert.equal(midterm.iso, '2027-04-26');
  assert.equal(midterm.open, false);
  assert.equal(midterm.label, 'Midterm exams');
  assert.equal(cal.openIndex.has('2027-05-05'), false);
  assert.equal(cal.dayWeek[cal.openIndex.get('2027-06-10')], 9);
});

test('calendar: a term that starts midweek only opens days inside the term', () => {
  const b = { ...emptyBoard(), start: '2027-03-03', end: '2027-03-12' };
  const cal = buildCalendar(b);
  assert.equal(cal.weeks.length, 2);
  assert.deepEqual(cal.open, ['2027-03-03', '2027-03-04', '2027-03-05', '2027-03-08', '2027-03-09', '2027-03-10', '2027-03-11', '2027-03-12']);
});

test('windows: later only by default, class meeting days, fixed items, strays', () => {
  const b = sample('june');
  const cal = buildCalendar(b);
  const p = toProblem(b, cal);
  const find = (title) => p.items.find((x) => x.id === b.items.find((it) => it.title === title).id);
  const days = (item) => item.cands.map((d) => cal.open[d]);

  // Chemistry meets Tue/Thu/Fri; its Thursday test may go 1-3 school days later.
  assert.deepEqual(days(find('Unit 4 test')), ['2027-06-10', '2027-06-11', '2027-06-15']);
  // Fixed items stay put.
  assert.deepEqual(days(find('Class debate')), ['2027-06-10']);
  // A window never reaches into the midterm week: only two school days remain after 22 April.
  assert.deepEqual(days(find('Cell cycle test')), ['2027-04-22']);

  b.back = 2;
  const p2 = toProblem(b, cal);
  const chem = p2.items.find((x) => x.id === b.items.find((it) => it.title === 'Unit 4 test').id);
  assert.deepEqual(chem.cands.map((d) => cal.open[d]).sort(), ['2027-06-08', '2027-06-10', '2027-06-11', '2027-06-15']);

  b.items.push({ id: 'zz', s: 0, title: 'Stray', date: '2027-04-27', fixed: false }); // midterm week
  const p3 = toProblem(b, cal);
  assert.deepEqual(p3.strays, ['zz']);
  assert.equal(p3.items.length, b.items.length - 1);
});

test('sample "A crowded term": three days over, five moves, baseline falls short', () => {
  const b = sample('june');
  const cal = buildCalendar(b);
  const now = analyse(b, cal);
  assert.deepEqual(now.daysOver.map((d) => cal.open[d]), ['2027-04-15', '2027-05-28', '2027-06-10']);
  assert.equal(now.peak, 4);
  const p = plan(b, cal);
  assert.equal(p.solved, true);
  assert.equal(p.moves.length, 5);
  assert.equal(p.after.over, 0);
  assert.ok(p.moves.every((m) => m.shift > 0), 'no date is asked to move earlier');
  // The Chemistry test can only fit if a Friday item moves on: a chain.
  const room = p.moves.filter((m) => m.fromLoad <= b.capDay);
  assert.equal(room.length, 1);
  assert.equal(room[0].from, '2027-06-11');
  assert.equal(greedy(p.problem).over, 1, 'one-step-at-a-time leaves a day over the limit');
});

test('sample "A heavy week": weekly limit cleared with three moves', () => {
  const b = sample('week');
  const cal = buildCalendar(b);
  const p = plan(b, cal);
  assert.equal(p.before.overDay, 0);
  assert.equal(p.before.overWeek, 3);
  assert.equal(p.solved, true);
  assert.equal(p.moves.length, 3);
});

test('sample "Cannot be fully fixed": says so, and still does what helps', () => {
  const b = sample('stuck');
  const cal = buildCalendar(b);
  const p = plan(b, cal);
  assert.equal(p.solved, false);
  assert.equal(p.after.over, 1);
  assert.equal(p.moves.length, 1);
  assert.deepEqual(p.after.daysOver.map((d) => cal.open[d]), ['2027-06-09']);
  assert.match(requestText(b, p, ''), /would still be over the limit/);
});

test('applying a plan clears the board, fixes the moved dates and remembers the old ones', () => {
  const b = sample('june');
  const cal = buildCalendar(b);
  const p = plan(b, cal);
  const next = applyPlan(b, p);
  assert.equal(analyse(next, buildCalendar(next)).over, 0);
  const moved = next.items.filter((it) => it.movedFrom);
  assert.equal(moved.length, 5);
  assert.ok(moved.every((it) => it.fixed));
  assert.equal(b.items.filter((it) => it.movedFrom).length, 0, 'the original board is untouched');
  assert.equal(plan(next, buildCalendar(next)).moves.length, 0, 'nothing left to ask for');
});

test('"the teacher said no": fixing a proposed item gives the next smallest plan', () => {
  const b = sample('june');
  const cal = buildCalendar(b);
  const first = plan(b, cal);
  const refused = first.moves.find((m) => m.title === 'Statistics project');
  b.items.find((it) => it.id === refused.id).fixed = true;
  const second = plan(b, cal);
  assert.ok(!second.moves.some((m) => m.id === refused.id));
  assert.equal(second.solved, true, 'another assessment on that day moves instead');
  assert.equal(second.moves.length, 5);
});

test('rankDays: best days first, only days the class meets, over-limit days flagged', () => {
  const b = sample('june');
  const cal = buildCalendar(b);
  const chem = b.subjects.findIndex((s) => s.code === 'CHEM');
  const ranked = rankDays(b, cal, chem, '2027-06-07', '2027-06-18');
  assert.ok(ranked.every((r) => [1, 3, 4].includes(weekday(r.iso))));
  assert.equal(ranked[0].ok, true);
  const thu = ranked.find((r) => r.iso === '2027-06-10');
  assert.equal(thu.day, 4);
  assert.equal(thu.ok, false);
  assert.ok(ranked.indexOf(thu) > ranked.findIndex((r) => r.ok), 'a day that breaks the limit ranks below one that does not');
  for (let i = 1; i < ranked.length; i++) {
    if (ranked[i - 1].ok === ranked[i].ok) assert.ok(ranked[i - 1].day <= ranked[i].day);
  }
});

test('links: every sample survives encode and decode', () => {
  for (const s of SAMPLES) {
    const b = sanitiseBoard(s.make());
    const text = encodeBoard(b);
    assert.match(text, /^[A-Za-z0-9_-]+$/);
    assert.ok(text.length < 4000, `${s.key} link is ${text.length} characters`);
    const back = decodeBoard(text);
    const strip = (x) => ({ ...x, items: x.items.map(({ id, ...rest }) => rest) });
    assert.deepEqual(strip(back), strip(b));
  }
});

test('links: non-Latin text and applied moves survive too', () => {
  const b = sample('june');
  b.name = '2학년 3반 — spring';
  b.subjects[0].teacher = '한 선생님';
  const moved = applyPlan(b, plan(b, buildCalendar(b)));
  const back = decodeBoard(encodeBoard(moved));
  assert.equal(back.name, '2학년 3반 — spring');
  assert.equal(back.subjects[0].teacher, '한 선생님');
  assert.equal(back.items.filter((it) => it.movedFrom).length, 5);
});

test('links: damaged or hostile input is rejected or made safe', () => {
  assert.throws(() => decodeBoard(''), /not a Stagger board/);
  assert.throws(() => decodeBoard('!!!'), /not a Stagger board/);
  assert.throws(() => decodeBoard('aGVsbG8'), /damaged/);
  assert.throws(() => decodeBoard(Buffer.from('{"a":1}').toString('base64url')), /not a Stagger board/);
  assert.throws(() => decodeBoard('A'.repeat(70000)), /not a Stagger board/);

  const hostile = sanitiseBoard({
    name: '<img src=x onerror=alert(1)>'.repeat(10),
    start: '2027-03-01', end: '2027-03-12',
    capDay: 9999, capWeek: -3, flex: 'lots', back: 99,
    blocked: [{ from: '2027-03-02', to: '2027-03-01' }, 'nonsense'],
    subjects: [{ code: 'toolongcode', name: 'A\u0000B', teacher: 7, meets: [0, 9, 'x', 2, 2] }, null],
    items: [
      { id: '../../etc', s: 0, title: 'ok', date: '2027-03-02' },
      { id: 'dup', s: 0, title: '', date: '2027-03-03' },
      { id: 'dup', s: 0, title: 'second', date: '2027-03-03' },
      { s: 5, title: 'no such subject', date: '2027-03-03' },
      { s: 0, title: 'bad date', date: '03/03/2027' },
    ],
  });
  assert.ok(hostile.name.length <= LIMITS.text);
  assert.equal(hostile.capDay, 2);
  assert.equal(hostile.capWeek, 0);
  assert.equal(hostile.flex, 3);
  assert.equal(hostile.back, 0);
  assert.equal(hostile.blocked.length, 0);
  assert.equal(hostile.subjects.length, 1);
  assert.equal(hostile.subjects[0].code, 'TOOLO');
  assert.equal(hostile.subjects[0].name, 'A B');
  assert.deepEqual(hostile.subjects[0].meets, [0, 2]);
  assert.equal(hostile.items.length, 3);
  assert.equal(new Set(hostile.items.map((it) => it.id)).size, 3, 'ids are unique');
  assert.ok(hostile.items.every((it) => /^[a-z0-9]+$/i.test(it.id)));
  assert.equal(hostile.items[1].title, 'Assessment');

  assert.throws(() => sanitiseBoard({ start: '2027-03-01', end: '2029-03-01' }), /at most/);
  assert.throws(() => sanitiseBoard({ start: '2027-03-01', end: '2027-02-01' }), /not valid/);
  const many = sanitiseBoard({
    start: '2027-03-01', end: '2027-03-12', subjects: [{ name: 'Maths' }],
    items: Array.from({ length: 500 }, () => ({ s: 0, date: '2027-03-02' })),
  });
  assert.equal(many.items.length, LIMITS.items);
});

test('parseDate reads the ways people type dates', () => {
  const start = '2027-03-01';
  const cases = {
    '2027-06-10': '2027-06-10',
    '2027/6/10': '2027-06-10',
    '6/10': '2027-06-10',
    '6/10/27': '2027-06-10',
    '06/10/2027': '2027-06-10',
    '13/6': '2027-06-13',
    '10 Jun': '2027-06-10',
    '10 June 2027': '2027-06-10',
    'June 10': '2027-06-10',
    'Jun 10, 2027': '2027-06-10',
    'Thu 10 Jun': '2027-06-10',
    'Thursday, June 10th': '2027-06-10',
    '10th June': '2027-06-10',
  };
  for (const [text, want] of Object.entries(cases)) assert.equal(parseDate(text, start), want, text);
  for (const bad of ['', 'soon', '31/2', '2027-02-30', '10 Juno', '99/99']) assert.equal(parseDate(bad, start), null, bad);
  // A term that crosses New Year: January belongs to the following year.
  assert.equal(parseDate('15 Jan', '2026-09-01'), '2027-01-15');
  assert.equal(parseDate('15 Oct', '2026-09-01'), '2026-10-15');
});

test('parseRows and addRows: spreadsheet paste becomes assessments', () => {
  const text = [
    'Date\tSubject\tWhat',
    '2027-06-10\tChemistry\tUnit 4 test',
    '6/11, Maths, Calculus task, part 2',
    'Thu, 17 Jun, Biology, Field report',
    'Jun 18, 2027; History; Essay',
    '',
    'someday, Art, Sketch',
    '6/21',
  ].join('\n');
  const { rows, errors } = parseRows(text, '2027-03-01');
  assert.deepEqual(rows, [
    { date: '2027-06-10', subject: 'Chemistry', title: 'Unit 4 test' },
    { date: '2027-06-11', subject: 'Maths', title: 'Calculus task, part 2' },
    { date: '2027-06-17', subject: 'Biology', title: 'Field report' },
    { date: '2027-06-18', subject: 'History', title: 'Essay' },
  ]);
  assert.deepEqual(errors.map((e) => e.line), [7, 8]);

  const b = { ...emptyBoard(), subjects: [{ code: 'CHEM', name: 'Chemistry', teacher: '', meets: [1, 3, 4] }] };
  const { board, added } = addRows(b, rows);
  assert.equal(added, 4);
  assert.deepEqual(board.subjects.map((s) => s.code), ['CHEM', 'MATH', 'BIOL', 'HIST']);
  assert.equal(board.items[0].s, 0, 'an existing subject is reused');
  assert.equal(b.items.length, 0, 'the original board is untouched');
});

test('makeCode gives short unique subject codes', () => {
  assert.equal(makeCode('Chemistry', []), 'CHEM');
  assert.equal(makeCode('World History', []), 'WH');
  assert.equal(makeCode('Chemistry', [{ code: 'CHEM' }]), 'CHE2');
  assert.equal(makeCode('수학', []), 'SUBJ');
});

test('calendar export is a valid iCalendar file with one all-day event per assessment', () => {
  const b = sample('stuck');
  b.items[0].title = 'Listening; part 1, part 2';
  const ics = toICS(b);
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.equal(ics.split('BEGIN:VEVENT').length - 1, b.items.length);
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20270608\r\nDTEND;VALUE=DATE:20270609'));
  assert.ok(ics.includes('SUMMARY:English: Listening\\; part 1\\, part 2'));
  assert.ok(!/[^\r]\n/.test(ics), 'every line ends with CRLF');
});

test('the request text names every move, the teacher, and the alternatives', () => {
  const b = sample('june');
  const p = plan(b, buildCalendar(b));
  const text = requestText(b, p, 'https://example.test/#b=abc');
  assert.match(text, /3 days with more than 2 assessments/);
  assert.match(text, /Changing 5 dates would clear all of them/);
  for (const m of p.moves) {
    assert.ok(text.includes(`${m.title}: ${fmtDay(m.from)} to ${fmtDay(m.to)}`), m.title);
  }
  assert.match(text, /Chemistry \(Mr\. Baek\)/);
  assert.match(text, /would work just as well/);
  assert.ok(text.endsWith('https://example.test/#b=abc'));
  assert.equal(shiftWords(1), '1 school day later');
  assert.equal(shiftWords(-2), '2 school days earlier');
});
