// Stagger — the board model: dates, the school calendar, the link codec,
// paste import, calendar export and the request text. No DOM in here, so
// everything is testable under Node.

import { solve, evaluate, alternatives } from './solver.js';

// ---------------------------------------------------------------- dates
// Dates are 'YYYY-MM-DD' strings. All arithmetic is done in UTC so a
// board reads the same in Busan and in Dallas.

const DAY_MS = 86400000;
const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WD_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MON_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

export function isISO(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s + 'T00:00:00Z');
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}
const ms = (iso) => Date.parse(iso + 'T00:00:00Z');
export const toISO = (t) => new Date(t).toISOString().slice(0, 10);
export const addDays = (iso, n) => toISO(ms(iso) + n * DAY_MS);
export const diffDays = (a, b) => Math.round((ms(b) - ms(a)) / DAY_MS);
/** 0 = Monday … 6 = Sunday */
export const weekday = (iso) => (new Date(ms(iso)).getUTCDay() + 6) % 7;
export const mondayOf = (iso) => addDays(iso, -weekday(iso));

export function fmtDay(iso, style = 'short') {
  const d = new Date(ms(iso));
  const wd = weekday(iso);
  const day = d.getUTCDate();
  const m = d.getUTCMonth();
  if (style === 'long') return `${WD_LONG[wd]} ${day} ${MON_LONG[m]}`;
  if (style === 'date') return `${day} ${MON[m]}`;
  return `${WD[wd]} ${day} ${MON[m]}`;
}

// ---------------------------------------------------------------- board

export const LIMITS = { items: 300, subjects: 24, blocked: 40, flex: 10, weeks: 30, text: 60 };

export function emptyBoard() {
  return {
    name: 'My class',
    start: '2027-03-01',
    end: '2027-07-02',
    capDay: 2,
    capWeek: 0, // 0 = no weekly limit
    flex: 3, // a date may move up to this many weekdays later
    back: 0, // …and up to this many earlier (0: never ask for an earlier date)
    blocked: [], // {from, to, label}: days that take no assessments
    subjects: [], // {code, name, teacher, meets:[0..4]} weekdays the class meets
    items: [], // {id, s, title, date, fixed}
  };
}

let idCounter = 0;
export function newId() {
  idCounter += 1;
  return 'a' + Date.now().toString(36) + idCounter.toString(36);
}

/**
 * The school calendar for a board: Monday-to-Friday weeks covering the
 * term, with the list of "open" days that can hold an assessment.
 */
export function buildCalendar(board) {
  const first = mondayOf(board.start);
  const last = addDays(mondayOf(board.end), 4);
  const blockedLabel = new Map();
  for (const b of board.blocked) {
    for (let d = b.from; d <= b.to; d = addDays(d, 1)) blockedLabel.set(d, b.label || 'No assessments');
  }
  const weeks = [];
  const open = [];
  const openIndex = new Map();
  const dayWeek = [];
  const grid = []; // position of each open day counted in weekdays from the first Monday
  for (let monday = first, w = 0; monday <= last; monday = addDays(monday, 7), w++) {
    const days = [];
    for (let i = 0; i < 5; i++) {
      const iso = addDays(monday, i);
      const inTerm = iso >= board.start && iso <= board.end;
      const label = blockedLabel.get(iso) || '';
      const isOpen = inTerm && !label;
      if (isOpen) {
        openIndex.set(iso, open.length);
        open.push(iso);
        dayWeek.push(w);
        grid.push(w * 5 + i);
      }
      days.push({ iso, wd: i, inTerm, label, open: isOpen });
    }
    weeks.push({ index: w, monday, days });
  }
  return { weeks, open, openIndex, dayWeek, grid };
}

/** Turn the board into the solver's problem. Strays (items not on an open day) are left out. */
export function toProblem(board, cal) {
  const items = [];
  const strays = [];
  const flex = Math.max(0, Math.min(LIMITS.flex, board.flex | 0));
  const back = Math.max(0, Math.min(LIMITS.flex, board.back | 0));
  for (const it of board.items) {
    const orig = cal.openIndex.get(it.date);
    if (orig === undefined) { strays.push(it.id); continue; }
    const cands = [orig];
    if (!it.fixed) {
      const meets = board.subjects[it.s] ? board.subjects[it.s].meets : null;
      // The window is counted in weekdays, so a holiday or an exam week uses
      // it up: a test set just before midterms cannot hop over them.
      for (let d = Math.max(0, orig - back); d <= Math.min(cal.open.length - 1, orig + flex); d++) {
        if (d === orig) continue;
        const gap = cal.grid[d] - cal.grid[orig];
        if (gap > flex || -gap > back) continue;
        if (meets && meets.length && !meets.includes(weekday(cal.open[d]))) continue;
        cands.push(d);
      }
    }
    items.push({ id: it.id, orig, cands });
  }
  return {
    items,
    strays,
    dayWeek: cal.dayWeek,
    capDay: Math.max(1, board.capDay | 0),
    capWeek: board.capWeek > 0 ? board.capWeek | 0 : Infinity,
  };
}

/** Where things stand today: loads, over-limit days and weeks. */
export function analyse(board, cal) {
  const problem = toProblem(board, cal);
  const now = evaluate(problem, new Map());
  return { problem, ...now };
}

/**
 * Solve the board. Returns the moves in calendar order together with the
 * numbers the interface and the request text need.
 */
export function plan(board, cal) {
  const problem = toProblem(board, cal);
  const before = evaluate(problem, new Map());
  const result = solve(problem);
  const byId = new Map(board.items.map((it) => [it.id, it]));
  const moves = [];
  for (const p of problem.items) {
    const d = result.assign.get(p.id);
    if (d === p.orig) continue;
    const it = byId.get(p.id);
    moves.push({
      id: p.id,
      s: it.s,
      title: it.title,
      from: cal.open[p.orig],
      to: cal.open[d],
      shift: d - p.orig,
      fromLoad: before.dayLoad.get(p.orig) || 0,
      also: alternatives(problem, result.assign, p.id).map((x) => cal.open[x]),
    });
  }
  moves.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1));
  return {
    problem,
    before,
    after: result,
    moves,
    solved: result.over === 0,
    stats: result.stats,
  };
}

/** Apply a plan: moved assessments take their new date and become fixed ("agreed"). */
export function applyPlan(board, thePlan) {
  const next = structuredClone(board);
  const byId = new Map(next.items.map((it) => [it.id, it]));
  for (const m of thePlan.moves) {
    const it = byId.get(m.id);
    if (!it) continue;
    it.movedFrom = it.movedFrom || it.date;
    it.date = m.to;
    it.fixed = true;
  }
  return next;
}

/**
 * For a teacher about to set a date: rank the open days in a range by what
 * the class would then have on that day and in that week.
 */
export function rankDays(board, cal, subjectIndex, from, to) {
  const state = analyse(board, cal);
  const capWeek = state.problem.capWeek;
  const meets = board.subjects[subjectIndex] ? board.subjects[subjectIndex].meets : null;
  const out = [];
  cal.open.forEach((iso, d) => {
    if (iso < from || iso > to) return;
    if (meets && meets.length && !meets.includes(weekday(iso))) return;
    const day = (state.dayLoad.get(d) || 0) + 1;
    const week = (state.weekLoad.get(cal.dayWeek[d]) || 0) + 1;
    const overDay = day > state.problem.capDay;
    const overWeek = week > capWeek;
    out.push({ iso, day, week, ok: !overDay && !overWeek, overDay, overWeek });
  });
  out.sort((a, b) => (a.ok === b.ok ? a.day - b.day || a.week - b.week || (a.iso < b.iso ? -1 : 1) : a.ok ? -1 : 1));
  return out;
}

// ---------------------------------------------------------------- validation

const clampInt = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : fallback;
};
const cleanText = (v, max = LIMITS.text) =>
  (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

/** Make any object safe to use as a board (links and storage are untrusted). Throws if hopeless. */
export function sanitiseBoard(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Not a board.');
  if (!isISO(raw.start) || !isISO(raw.end) || raw.end < raw.start) throw new Error('The term dates are not valid.');
  if (diffDays(raw.start, raw.end) > LIMITS.weeks * 7) throw new Error(`A board covers at most ${LIMITS.weeks} weeks.`);
  const board = emptyBoard();
  board.name = cleanText(raw.name) || 'My class';
  board.start = raw.start;
  board.end = raw.end;
  board.capDay = clampInt(raw.capDay, 1, 9, 2);
  board.capWeek = clampInt(raw.capWeek, 0, 45, 0);
  board.flex = clampInt(raw.flex, 0, LIMITS.flex, 3);
  board.back = clampInt(raw.back, 0, LIMITS.flex, 0);
  for (const b of Array.isArray(raw.blocked) ? raw.blocked.slice(0, LIMITS.blocked) : []) {
    if (b && isISO(b.from) && isISO(b.to) && b.to >= b.from && diffDays(b.from, b.to) < 60) {
      board.blocked.push({ from: b.from, to: b.to, label: cleanText(b.label, 30) });
    }
  }
  for (const s of Array.isArray(raw.subjects) ? raw.subjects.slice(0, LIMITS.subjects) : []) {
    if (!s || typeof s !== 'object') continue;
    const meets = [...new Set((Array.isArray(s.meets) ? s.meets : []).filter((x) => Number.isInteger(x) && x >= 0 && x <= 4))].sort();
    const name = cleanText(s.name, 30) || 'Subject';
    board.subjects.push({
      code: (cleanText(s.code, 5) || name.slice(0, 4)).toUpperCase(),
      name,
      teacher: cleanText(s.teacher, 30),
      meets: meets.length ? meets : [0, 1, 2, 3, 4],
    });
  }
  const seen = new Set();
  for (const it of Array.isArray(raw.items) ? raw.items.slice(0, LIMITS.items) : []) {
    if (!it || !isISO(it.date)) continue;
    const s = clampInt(it.s, 0, board.subjects.length - 1, -1);
    if (s < 0) continue;
    let id = typeof it.id === 'string' && /^[a-z0-9]{1,24}$/i.test(it.id) ? it.id : newId();
    if (seen.has(id)) id = newId();
    seen.add(id);
    const item = { id, s, title: cleanText(it.title) || 'Assessment', date: it.date, fixed: !!it.fixed };
    if (isISO(it.movedFrom)) item.movedFrom = it.movedFrom;
    board.items.push(item);
  }
  return board;
}

// ---------------------------------------------------------------- link codec
// The whole board travels in the part of the link after '#'. Browsers never
// send that part to a server, so sharing a board uploads nothing.

const b64url = {
  encode(bytes) {
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  decode(text) {
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  },
};

export function encodeBoard(board) {
  const off = (iso) => diffDays(board.start, iso);
  const compact = [
    1,
    board.name, board.start, board.end, board.capDay, board.capWeek, board.flex,
    board.blocked.map((b) => [off(b.from), off(b.to), b.label]),
    board.subjects.map((s) => [s.code, s.name, s.teacher, s.meets.reduce((m, d) => m | (1 << d), 0)]),
    board.items.map((it) => [it.s, off(it.date), it.title, it.fixed ? 1 : 0, it.movedFrom ? off(it.movedFrom) : null]),
    board.back,
  ];
  return b64url.encode(new TextEncoder().encode(JSON.stringify(compact)));
}

export function decodeBoard(text) {
  if (typeof text !== 'string' || text.length > 60000 || !/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('This link is not a Stagger board.');
  let c;
  try {
    c = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b64url.decode(text)));
  } catch {
    throw new Error('This link is damaged; ask for it to be copied again.');
  }
  if (!Array.isArray(c) || c[0] !== 1 || !isISO(c[2])) throw new Error('This link is not a Stagger board.');
  const start = c[2];
  const on = (n) => (Number.isInteger(n) && Math.abs(n) < 400 ? addDays(start, n) : '');
  const arr = (x) => (Array.isArray(x) ? x : []);
  return sanitiseBoard({
    name: c[1], start, end: c[3], capDay: c[4], capWeek: c[5], flex: c[6], back: c[10],
    blocked: arr(c[7]).map((b) => ({ from: on(arr(b)[0]), to: on(arr(b)[1]), label: arr(b)[2] })),
    subjects: arr(c[8]).map((s) => ({
      code: arr(s)[0], name: arr(s)[1], teacher: arr(s)[2],
      meets: [0, 1, 2, 3, 4].filter((d) => (arr(s)[3] >> d) & 1),
    })),
    items: arr(c[9]).map((it) => ({
      s: arr(it)[0], date: on(arr(it)[1]), title: arr(it)[2], fixed: !!arr(it)[3],
      movedFrom: arr(it)[4] === null || arr(it)[4] === undefined ? undefined : on(arr(it)[4]),
    })),
  });
}

// ---------------------------------------------------------------- paste import

const MONTH_LOOKUP = new Map();
MON.forEach((m, i) => MONTH_LOOKUP.set(m.toLowerCase(), i));
MON_LONG.forEach((m, i) => MONTH_LOOKUP.set(m.toLowerCase(), i));
MONTH_LOOKUP.set('sept', 8);

/**
 * Read one date the way people type them. `startISO` supplies the year when
 * it is left out. Numeric dates are month/day unless the first number is
 * above 12.
 */
export function parseDate(text, startISO) {
  const t = String(text).trim().replace(/(\d)(st|nd|rd|th)\b/gi, '$1').replace(/^(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*[,.]?\s+/i, '');
  const startYear = Number(startISO.slice(0, 4));
  const build = (y, m, d) => {
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return isISO(iso) ? iso : null;
  };
  const guessYear = (m, d) => {
    // Pick the year that puts the date on or after the term start (terms may cross New Year).
    const sameYear = build(startYear, m, d);
    if (sameYear && sameYear >= addDays(startISO, -31)) return sameYear;
    return build(startYear + 1, m, d) || sameYear;
  };
  let m;
  if ((m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) return build(+m[1], +m[2], +m[3]);
  if ((m = t.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/))) {
    let a = +m[1];
    let b = +m[2];
    if (a > 12 && b <= 12) [a, b] = [b, a]; // day first
    if (m[3]) return build(m[3].length === 2 ? 2000 + +m[3] : +m[3], a, b);
    return guessYear(a, b);
  }
  if ((m = t.match(/^(\d{1,2})\s+([a-z]+)\.?,?(?:\s+(\d{4}))?$/i)) && MONTH_LOOKUP.has(m[2].toLowerCase())) {
    const mo = MONTH_LOOKUP.get(m[2].toLowerCase()) + 1;
    return m[3] ? build(+m[3], mo, +m[1]) : guessYear(mo, +m[1]);
  }
  if ((m = t.match(/^([a-z]+)\.?\s+(\d{1,2}),?(?:\s+(\d{4}))?$/i)) && MONTH_LOOKUP.has(m[1].toLowerCase())) {
    const mo = MONTH_LOOKUP.get(m[1].toLowerCase()) + 1;
    return m[3] ? build(+m[3], mo, +m[2]) : guessYear(mo, +m[2]);
  }
  return null;
}

/**
 * Parse pasted rows: "date, subject, what" separated by tabs, commas,
 * semicolons or vertical bars — the shape a spreadsheet copies out.
 */
export function parseRows(text, startISO) {
  const rows = [];
  const errors = [];
  String(text).split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    // One separator per line: tab if present, else ';', else '|', else commas
    // (but not the comma inside "Jun 10, 2027").
    const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : line.includes('|') ? '|' : /,(?!\s*\d{4}\b)/;
    const parts = line.split(sep).map((p) => p.trim());
    if (i === 0 && /^date$/i.test(parts[0])) return; // header row
    let date = parseDate(parts[0], startISO);
    if (!date && parts.length > 2) {
      // "Thu, 10 Jun, Chemistry, Unit test": the weekday took the first field.
      date = parseDate(`${parts[0]} ${parts[1]}`, startISO);
      if (date) parts.splice(0, 1);
    }
    const subject = cleanText(parts[1] || '', 30);
    const title = cleanText(parts.slice(2).join(', ')) || 'Assessment';
    if (!date) errors.push({ line: i + 1, text: line.trim().slice(0, 60), reason: 'the date is not one I can read' });
    else if (!subject) errors.push({ line: i + 1, text: line.trim().slice(0, 60), reason: 'no subject after the date' });
    else rows.push({ date, subject, title });
  });
  return { rows, errors };
}

/** Add parsed rows to a board, creating subjects as needed. Returns the new board and a count. */
export function addRows(board, rows) {
  const next = structuredClone(board);
  let added = 0;
  for (const r of rows) {
    if (next.items.length >= LIMITS.items) break;
    const key = r.subject.toLowerCase();
    let s = next.subjects.findIndex((x) => x.name.toLowerCase() === key || x.code.toLowerCase() === key);
    if (s < 0) {
      if (next.subjects.length >= LIMITS.subjects) continue;
      next.subjects.push({ code: makeCode(r.subject, next.subjects), name: r.subject, teacher: '', meets: [0, 1, 2, 3, 4] });
      s = next.subjects.length - 1;
    }
    next.items.push({ id: newId(), s, title: r.title, date: r.date, fixed: false });
    added++;
  }
  return { board: next, added };
}

/** A short unique code for a subject name: "Chemistry" -> "CHEM". */
export function makeCode(name, subjects) {
  const words = name.replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
  let base = words.length > 1 ? words.map((w) => w[0]).join('').slice(0, 4) : (words[0] || 'SUBJ').slice(0, 4);
  base = base.toUpperCase();
  const taken = new Set(subjects.map((s) => s.code));
  if (!taken.has(base)) return base;
  for (let i = 2; i < 99; i++) {
    const c = base.slice(0, 3) + i;
    if (!taken.has(c)) return c;
  }
  return base;
}

// ---------------------------------------------------------------- exports

const icsEscape = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** The board as an iCalendar file (all-day events), for any calendar app. */
export function toICS(board) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Stagger//Class assessment board//EN', 'CALSCALE:GREGORIAN'];
  const items = [...board.items].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const it of items) {
    const subject = board.subjects[it.s];
    const day = it.date.replace(/-/g, '');
    const nextDay = addDays(it.date, 1).replace(/-/g, '');
    lines.push(
      'BEGIN:VEVENT',
      `UID:${it.id}@stagger`,
      `DTSTAMP:${board.start.replace(/-/g, '')}T000000Z`,
      `DTSTART;VALUE=DATE:${day}`,
      `DTEND;VALUE=DATE:${nextDay}`,
      `SUMMARY:${icsEscape(`${subject ? subject.name : 'Assessment'}: ${it.title}`)}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export { plural };

export function shiftWords(shift) {
  const n = Math.abs(shift);
  return `${plural(n, 'school day')} ${shift > 0 ? 'later' : 'earlier'}`;
}

/** The message a class sends to its teachers. Plain text, ready to paste anywhere. */
export function requestText(board, thePlan, link) {
  const { before, after, moves } = thePlan;
  const cap = board.capDay;
  const lines = [];
  lines.push(`${board.name}: a request about assessment dates`);
  lines.push('');
  const problems = [];
  if (before.daysOver.length) problems.push(`${plural(before.daysOver.length, 'day')} with more than ${cap} assessments`);
  if (before.weeksOver.length) problems.push(`${plural(before.weeksOver.length, 'week')} with more than ${board.capWeek}`);
  lines.push(`As the dates stand, our class has ${problems.join(' and ')}.`);
  if (thePlan.solved) {
    lines.push(`Changing ${plural(moves.length, 'date')} would clear all of them. We checked every alternative with an exact solver: no smaller set of changes works.`);
  } else {
    lines.push(`Changing ${plural(moves.length, 'date')} is the most that can be done within the days each class meets; ${plural(after.over, 'assessment')} would still be over the limit.`);
  }
  lines.push('');
  const bySubject = new Map();
  for (const m of moves) {
    if (!bySubject.has(m.s)) bySubject.set(m.s, []);
    bySubject.get(m.s).push(m);
  }
  for (const [s, list] of bySubject) {
    const subject = board.subjects[s];
    lines.push(subject.teacher ? `${subject.name} (${subject.teacher})` : subject.name);
    for (const m of list) {
      lines.push(`  ${m.title}: ${fmtDay(m.from)} to ${fmtDay(m.to)} (${shiftWords(m.shift)}).`);
      if (m.also.length) lines.push(`  ${m.also.slice(0, 3).map((d) => fmtDay(d)).join(' or ')} would work just as well.`);
    }
    lines.push('');
  }
  lines.push('If a date cannot move, tell us and we will look for the next smallest change.');
  if (link) {
    lines.push('');
    lines.push(`Our full board: ${link}`);
  }
  return lines.join('\n');
}
