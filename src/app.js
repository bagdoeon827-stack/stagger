// Stagger — the interface. All state lives in `state`; every change goes
// through `commit`, which re-analyses the board and redraws the page.
// User text is only ever written with textContent, never as HTML.

import { SAMPLES } from './samples.js';
import { EVIDENCE } from './evidence.js';
import {
  buildCalendar, analyse, plan as solvePlan, applyPlan, rankDays,
  sanitiseBoard, emptyBoard, encodeBoard, decodeBoard, newId,
  parseRows, addRows, makeCode, toICS, requestText, shiftWords, plural,
  fmtDay, weekday, addDays, isISO, LIMITS,
} from './model.js';

const STORE_KEY = 'stagger.board.v1';
const TAB_COLOURS = ['#3b5bdb', '#c2255c', '#2b8a3e', '#e8590c', '#7048e8', '#0c8599', '#a8710a', '#5c677d',
  '#d6336c', '#1971c2', '#5f8f00', '#9c36b5'];
const WD_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const WD_LETTER = ['M', 'T', 'W', 'T', 'F'];
const DRAW_STAGGER = 140; // ms between one arrow starting to draw and the next
const DRAW_MS = 520; // how long one arrow takes to draw (matches styles.css)
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const $ = (id) => document.getElementById(id);

/** Tiny element builder: h('button', {class:'btn', 'data-act':'solve'}, 'Text', child…) */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === false || v === null || v === undefined) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const SVG_NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  return el;
}
const pinIcon = () => {
  const s = svg('svg', { viewBox: '0 0 10 10', class: 'pin', 'aria-hidden': 'true' });
  s.append(svg('path', { d: 'M2 4.4V3a3 3 0 0 1 6 0v1.4h.6c.2 0 .4.2.4.4v4.4c0 .2-.2.4-.4.4H1.400c-.2 0-.4-.2-.4-.4V4.800c0-.2.2-.4.4-.4H2Zm1.300 0h3.400V3a1.700 1.700 0 0 0-3.400 0v1.400Z' }));
  return s;
};
const tickIcon = () => {
  const s = svg('svg', { viewBox: '0 0 13 12', 'aria-hidden': 'true' });
  s.append(svg('path', { d: 'M1.500 6.500 5 10 11.500 1.500' }));
  return s;
};
const arrowIcon = () => {
  const s = svg('svg', { viewBox: '0 0 22 10', 'aria-hidden': 'true' });
  s.append(svg('path', { d: 'M1 5.400C6 4.200 13 4.300 20 5M15.500 1.500 20.200 5l-4.700 3.600' }));
  return s;
};

// ------------------------------------------------------------------ state

const state = {
  board: null,
  cal: null,
  now: null,
  plan: null,
  undo: null, // board before the last "apply"
  mode: 'sample', // 'sample' | 'link' | 'mine'
  sampleKey: '',
  hot: '', // id of the move being pointed at
  animStart: 0, // when the arrows last began to draw themselves
  check: { subject: 0, from: '', to: '', title: '' },
  notice: '',
};

function readSaved() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? sanitiseBoard(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}
function persist() {
  try {
    if (state.mode === 'mine') localStorage.setItem(STORE_KEY, JSON.stringify(state.board));
    else if (state.mode === 'link') history.replaceState(null, '', '#b=' + encodeBoard(state.board));
  } catch { /* storage may be unavailable; the board still works for this visit */ }
}

function setBoard(board, { keepPlan = false } = {}) {
  state.board = board;
  state.cal = buildCalendar(board);
  state.now = analyse(board, state.cal);
  state.plan = keepPlan && state.now.over > 0 ? solvePlan(board, state.cal) : null;
  if (state.check.subject >= board.subjects.length) state.check.subject = 0;
  if (!isISO(state.check.from) || state.check.from < board.start || state.check.from > board.end) defaultCheckRange();
}

/** Every edit comes through here. */
function commit(mutate, { keepPlan = true, keepUndo = false } = {}) {
  const next = structuredClone(state.board);
  mutate(next);
  let clean;
  try {
    clean = sanitiseBoard(next);
  } catch (err) {
    toast(err.message);
    render();
    return false;
  }
  if (!keepUndo) state.undo = null;
  setBoard(clean, { keepPlan: keepPlan && !!state.plan });
  persist();
  render();
  return true;
}

function openSample(key) {
  const s = SAMPLES.find((x) => x.key === key) || SAMPLES[0];
  state.notice = '';
  state.mode = 'sample';
  state.sampleKey = s.key;
  state.undo = null;
  state.plan = null;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  setBoard(sanitiseBoard(s.make()));
  defaultCheckRange();
  render();
}
function openMine() {
  state.notice = '';
  state.mode = 'mine';
  state.sampleKey = '';
  state.undo = null;
  state.plan = null;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  setBoard(readSaved() || emptyBoard());
  defaultCheckRange();
  persist();
  render();
}

function defaultCheckRange() {
  const { board, cal, now } = state;
  if (!board || !cal.open.length) return;
  // Start at the busiest week: that is where a new date needs the most care.
  let busiest = cal.dayWeek[0];
  let max = -1;
  for (const [w, load] of now.weekLoad) if (load > max || (load === max && w < busiest)) { max = load; busiest = w; }
  const monday = cal.weeks[busiest] ? cal.weeks[busiest].monday : board.start;
  state.check.from = monday < board.start ? board.start : monday;
  const to = addDays(monday, 11);
  state.check.to = to > board.end ? board.end : to;
}

// ------------------------------------------------------------------ small helpers

let toastTimer = 0;
function toast(message) {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea', { class: 'sr', 'aria-hidden': 'true' });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}
const boardLink = () => location.origin + location.pathname + '#b=' + encodeBoard(state.board);
const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
const subjectOf = (it) => state.board.subjects[it.s];
const tab = (s) => TAB_COLOURS[s % TAB_COLOURS.length];
const limitScope = () => (state.board.capWeek > 0 ? 'every day and week is within the limit' : 'no day is over the limit');

function scrollToEl(el, block = 'center', onlyIfHidden = false) {
  if (!el) return;
  if (onlyIfHidden) {
    const r = el.getBoundingClientRect();
    if (r.top >= 0 && r.bottom <= window.innerHeight) return;
  }
  el.scrollIntoView({ block, behavior: reduceMotion() ? 'auto' : 'smooth' });
}

// ------------------------------------------------------------------ verdict

function renderVerdict() {
  const { board, cal, now, plan } = state;
  let head;
  let sub;
  const actions = [];
  if (!board.items.length) {
    head = 'An empty board, ready for your class.';
    sub = 'Add the assessments your class already knows about, or open a sample to see how a crowded term gets untangled.';
    actions.push(h('a', { class: 'btn primary', href: '#assessments' }, 'Add assessments'));
  } else if (plan) {
    const k = plan.moves.length;
    if (plan.solved) {
      head = `Move ${plural(k, 'date')} and ${limitScope()}.`;
      sub = `No smaller set of changes works. Each move is drawn on the calendar and listed with the day it goes to, so the class can ask for exactly this and nothing more.`;
    } else if (k === 0) {
      head = 'Nothing on this board can move far enough.';
      sub = `${plural(plan.after.over, 'assessment')} would stay over the limit whatever is done: the dates involved are fixed or have no free day inside their window. Widening the window in the rules, or unfixing a date, opens more options.`;
    } else {
      head = `No schedule fits the limit. The closest one moves ${plural(k, 'date')}.`;
      sub = `${plural(plan.after.over, 'assessment')} would still be over: the dates on those days are fixed or have nowhere to go. The moves below fix everything that can be fixed.`;
    }
  } else if (now.over > 0) {
    if (now.daysOver.length) {
      let worst = now.daysOver[0];
      for (const d of now.daysOver) if (now.dayLoad.get(d) > now.dayLoad.get(worst)) worst = d;
      head = `${fmtDay(cal.open[worst], 'long')} has ${now.dayLoad.get(worst)} assessments. The limit is ${board.capDay}.`;
    } else {
      let worst = now.weeksOver[0];
      for (const w of now.weeksOver) if (now.weekLoad.get(w) > now.weekLoad.get(worst)) worst = w;
      head = `The week of ${fmtDay(cal.weeks[worst].monday, 'date')} has ${now.weekLoad.get(worst)} assessments. The limit is ${board.capWeek}.`;
    }
    const parts = [];
    if (now.daysOver.length) parts.push(plural(now.daysOver.length, 'day'));
    if (now.weeksOver.length) parts.push(plural(now.weeksOver.length, 'week'));
    const count = now.daysOver.length + now.weeksOver.length;
    sub = `${parts.join(' and ')} on this board ${count === 1 ? 'is' : 'are'} over the limit. Stagger finds the smallest set of date changes that fixes all of it, and proves that nothing smaller works.`;
    actions.push(h('button', { type: 'button', class: 'btn primary', 'data-act': 'solve' }, 'Find the fewest moves'));
  } else {
    head = board.capWeek > 0 ? 'Every day and week is within the limit.' : 'Every day is within the limit.';
    sub = state.undo
      ? 'The moves are on the board. Send the link to the teachers involved, or put the new dates in your own calendar.'
      : 'Nothing to ask for. Before the next date is set, check it against the board below.';
    if (state.undo) actions.push(h('button', { type: 'button', class: 'btn', 'data-act': 'undo' }, 'Undo the moves'));
    actions.push(h('a', { class: 'btn', href: '#teachers' }, 'Check a new date'));
  }
  $('headline').textContent = head;
  $('subline').textContent = sub;
  $('verdict-actions').replaceChildren(...actions);
}

function miniMap(loads) {
  const { cal, board } = state;
  const grid = h('div', { class: 'mini' });
  for (const week of cal.weeks) {
    for (const day of week.days) {
      let cls = 'out';
      if (day.inTerm && !day.open) cls = 'off';
      else if (day.open) {
        const load = loads.get(cal.openIndex.get(day.iso)) || 0;
        cls = load === 0 ? '' : load > board.capDay ? 'over' : load * 2 <= board.capDay ? 'l1' : 'l2';
      }
      grid.append(h('i', { class: cls }));
    }
  }
  return grid;
}
function renderGlance() {
  const { now, plan, board } = state;
  const rows = [];
  if (board.items.length) {
    rows.push(h('div', { class: 'glance-row' }, h('span', null, plan ? 'The term as it stands' : 'The term at a glance, one column per week'), miniMap(now.dayLoad)));
    if (plan) rows.push(h('div', { class: 'glance-row' }, h('span', null, 'With the plan'), miniMap(plan.after.dayLoad)));
  }
  $('glance').replaceChildren(...rows);
}

function renderNotice() {
  const el = $('notice');
  const kids = [];
  if (state.notice) kids.push(h('span', null, state.notice));
  else if (state.mode === 'sample') {
    kids.push(h('span', null, 'This is a sample board with invented data. Nothing you change here is saved.'));
    kids.push(h('button', { type: 'button', class: 'linkish', 'data-act': 'mine' }, 'Start my own board'));
  } else if (state.mode === 'link') {
    kids.push(h('span', null, 'This board came from a link. Changes update the link in the address bar, not this device.'));
    kids.push(h('button', { type: 'button', class: 'linkish', 'data-act': 'save-here' }, 'Save it on this device'));
  }
  el.hidden = kids.length === 0;
  el.replaceChildren(...kids);
}

// ------------------------------------------------------------------ calendar

function renderCalendar() {
  const { board, cal, now, plan } = state;
  const view = plan ? plan.after : now;
  const moveById = new Map((plan ? plan.moves : []).map((m, i) => [m.id, { ...m, n: i + 1 }]));
  const byDay = new Map(); // iso -> [{item, kind}]
  const put = (iso, entry) => { if (!byDay.has(iso)) byDay.set(iso, []); byDay.get(iso).push(entry); };
  for (const it of board.items) {
    const m = moveById.get(it.id);
    if (m) {
      put(m.from, { it, kind: 'ghost', n: m.n });
      put(m.to, { it, kind: 'new', n: m.n });
    } else put(it.date, { it, kind: '' });
  }

  const table = $('cal');
  const head = h('thead', null, h('tr', null, h('th', { class: 'wk', scope: 'col' }, 'Week'), WD_SHORT.map((d) => h('th', { scope: 'col' }, d))));
  const body = h('tbody');
  let lastMonth = '';
  for (const week of cal.weeks) {
    const label = h('th', { class: 'wk', scope: 'row' }, h('b', null, fmtDay(week.monday, 'date')), h('small', null, `week ${week.index + 1}`));
    const weekLoad = view.weekLoad.get(week.index) || 0;
    if (board.capWeek > 0 && weekLoad > board.capWeek) label.append(h('span', { class: 'wk-over' }, `${weekLoad} this week`));
    const row = h('tr', { 'data-week': week.index }, label);
    for (const day of week.days) {
      const cls = day.open ? 'day' : day.inTerm ? 'day off' : 'day out';
      const cell = h('td', { class: cls, 'data-iso': day.iso });
      if (day.inTerm) {
        const month = fmtDay(day.iso, 'date').split(' ')[1];
        const num = h('span', { class: 'day-num' }, month !== lastMonth ? fmtDay(day.iso, 'date') : String(Number(day.iso.slice(8))));
        lastMonth = month;
        const top = h('div', { class: 'day-top' }, num);
        if (day.open) {
          const d = cal.openIndex.get(day.iso);
          const load = view.dayLoad.get(d) || 0;
          const was = now.dayLoad.get(d) || 0;
          if (load > board.capDay) top.append(h('span', { class: 'day-note' }, `${load} here`));
          else if (plan && was > board.capDay) top.append(h('span', { class: 'day-note ok' }, `now ${load}`, tickIcon()));
        }
        cell.append(top);
        if (!day.open) cell.append(h('span', { class: 'off-label' }, day.label));
      }
      const entries = byDay.get(day.iso) || [];
      if (entries.length) {
        const list = h('div', { class: 'chips' });
        for (const { it, kind, n } of entries) {
          const s = subjectOf(it);
          const words = `${s.name}: ${it.title}, ${fmtDay(kind === 'new' ? moveById.get(it.id).to : it.date)}` +
            (kind === 'ghost' ? ' (proposed to move)' : kind === 'new' ? ' (proposed new date)' : it.fixed ? " (can't move)" : '');
          const chip = h('button', {
            type: 'button',
            class: 'chip' + (kind ? ' ' + kind : '') + (state.hot === it.id ? ' hot' : ''),
            style: `--tab:${tab(it.s)}`,
            'data-id': it.id,
            'data-kind': kind || 'plain',
            title: words,
            'aria-label': words,
          }, h('span', { class: 'code' }, s.code), h('span', { class: 'ttl' }, it.title));
          if (kind === 'new') chip.append(h('span', { class: 'num' }, n));
          else if (it.fixed && !kind) chip.append(pinIcon());
          list.append(chip);
        }
        cell.append(list);
      }
      row.append(cell);
    }
    body.append(row);
  }
  table.replaceChildren(h('caption', { class: 'sr' }, `${board.name}: assessments by week and day`), head, body);

  $('calendar-title').textContent = board.name;
  const strays = now.problem.strays.length;
  $('sheet-note').textContent = `${plural(board.items.length, 'assessment')}, at most ${board.capDay} a day` +
    (board.capWeek > 0 ? ` and ${board.capWeek} a week` : '') +
    (strays ? `; ${plural(strays, 'date')} not on a school day (see the list below)` : '');

  const legend = [
    h('li', null, h('span', { class: 'sw ring' }), 'over the limit'),
    plan ? h('li', null, h('span', { class: 'sw new' }), 'proposed new date') : null,
    plan ? h('li', null, h('span', { class: 'sw ghost' }), 'where it is now') : null,
    h('li', null, pinWrap(), "can't move"),
    h('li', null, h('span', { class: 'sw off' }), 'takes no assessments'),
  ];
  $('legend').replaceChildren(...legend.filter(Boolean));
}
function pinWrap() {
  const s = pinIcon();
  s.setAttribute('class', 'sw pin');
  return s;
}

// Hand-drawn marks. Geometry is measured from the table after layout.
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function smooth(points) {
  // Catmull-Rom spline through the points, written as cubic Béziers.
  let d = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}
function ringPath(x, y, w, hgt, seed) {
  // A slightly overshot, slightly wobbly rounded loop around a cell.
  const rand = seeded(seed);
  const cx = x + w / 2;
  const cy = y + hgt / 2;
  const rx = w / 2 + 1;
  const ry = hgt / 2 + 1;
  const start = -2.5 + rand() * 0.4;
  const sweep = Math.PI * 2 + 0.5;
  const steps = 22;
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = start + (sweep * i) / steps;
    const grow = 1 + (rand() - 0.5) * 0.035 + (i / steps) * 0.045;
    const c = Math.cos(a);
    const s = Math.sin(a);
    // Superellipse: hugs the corners of the cell instead of cutting them off.
    pts.push([cx + Math.sign(c) * Math.pow(Math.abs(c), 0.42) * rx * grow, cy + Math.sign(s) * Math.pow(Math.abs(s), 0.42) * ry * grow]);
  }
  return smooth(pts);
}
function edgePoint(rect, towards, pad) {
  // Where the line from the rect's centre to `towards` leaves the (padded) rect.
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const dx = towards[0] - cx;
  const dy = towards[1] - cy;
  const hw = rect.w / 2 + pad;
  const hh = rect.h / 2 + pad;
  const t = Math.min(dx === 0 ? Infinity : hw / Math.abs(dx), dy === 0 ? Infinity : hh / Math.abs(dy));
  return [cx + dx * t, cy + dy * t];
}

function renderMarks() {
  const { cal, now, plan, board } = state;
  const wrap = $('cal-wrap');
  const marks = $('marks');
  const base = wrap.getBoundingClientRect();
  const W = wrap.clientWidth;
  const H = wrap.clientHeight;
  marks.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const kids = [];
  const rel = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height };
  };
  const view = plan ? plan.after : now;
  const cellOf = (d) => wrap.querySelector(`td[data-iso="${cal.open[d]}"]`);

  for (const d of view.daysOver) {
    const cell = cellOf(d);
    if (!cell) continue;
    const r = rel(cell);
    kids.push(svg('path', { class: 'ring', d: ringPath(r.x, r.y, r.w, r.h, d * 7 + 3) }));
  }
  if (plan) {
    const elapsed = performance.now() - state.animStart;
    const drawing = state.animStart > 0 && !reduceMotion() && elapsed < plan.moves.length * DRAW_STAGGER + DRAW_MS + 180;
    plan.moves.forEach((m, i) => {
      const from = wrap.querySelector(`.chip.ghost[data-id="${m.id}"]`);
      const to = wrap.querySelector(`.chip.new[data-id="${m.id}"]`);
      if (!from || !to) return;
      const a = rel(from);
      const b = rel(to);
      const ac = [a.x + a.w / 2, a.y + a.h / 2];
      const bc = [b.x + b.w / 2, b.y + b.h / 2];
      let p1;
      let p2;
      let mid;
      const sameWeek = from.closest('tr') === to.closest('tr');
      const dir = bc[0] >= ac[0] ? 1 : -1;
      const gap = dir > 0 ? b.x - (a.x + a.w) : a.x - (b.x + b.w);
      if (sameWeek && gap < a.w * 0.5) {
        // Next-door days: a short stroke from the struck-out slip into the new one.
        p1 = [ac[0] + dir * a.w * 0.2, ac[1] + 1];
        p2 = [dir > 0 ? b.x - 3 : b.x + b.w + 3, bc[1]];
        mid = [(p1[0] + p2[0]) / 2, Math.min(p1[1], p2[1]) - 7];
      } else if (sameWeek) {
        // Same week, further apart: hop over the top of the days in between.
        p1 = [ac[0] + dir * a.w * 0.14, a.y - 1];
        p2 = [bc[0] - dir * b.w * 0.14, b.y - 4];
        const span = Math.abs(p2[0] - p1[0]);
        mid = [(p1[0] + p2[0]) / 2, Math.min(p1[1], p2[1]) - Math.min(30, Math.max(15, span * 0.2))];
      } else {
        p1 = edgePoint(a, bc, 1);
        p2 = edgePoint(b, ac, 4);
        const dx = p2[0] - p1[0];
        const dy = p2[1] - p1[1];
        const len = Math.hypot(dx, dy) || 1;
        // Bow the line a little, always the same way for the same move.
        const bow = Math.min(26, Math.max(7, len * 0.14)) * (i % 2 ? 1 : -1);
        mid = [(p1[0] + p2[0]) / 2 - (dy / len) * bow, (p1[1] + p2[1]) / 2 + (dx / len) * bow];
      }
      const len = Math.hypot(mid[0] - p1[0], mid[1] - p1[1]) + Math.hypot(p2[0] - mid[0], p2[1] - mid[1]);
      // Arrowhead along the direction of arrival.
      const ax = p2[0] - mid[0];
      const ay = p2[1] - mid[1];
      const al = Math.hypot(ax, ay) || 1;
      const ux = ax / al;
      const uy = ay / al;
      const head = 8;
      const left = [p2[0] - ux * head - uy * head * 0.55, p2[1] - uy * head + ux * head * 0.55];
      const right = [p2[0] - ux * head + uy * head * 0.55, p2[1] - uy * head - ux * head * 0.55];
      const line = `M${p1[0].toFixed(1)} ${p1[1].toFixed(1)}Q${mid[0].toFixed(1)} ${mid[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
      const tip = `M${left[0].toFixed(1)} ${left[1].toFixed(1)}L${p2[0].toFixed(1)} ${p2[1].toFixed(1)}L${right[0].toFixed(1)} ${right[1].toFixed(1)}`;
      const hot = state.hot === m.id ? ' hot' : '';
      const path = svg('path', { class: 'arrow' + hot, d: line, 'data-id': m.id });
      const headPath = svg('path', { class: 'arrowhead' + hot, d: tip, 'data-id': m.id });
      if (drawing) {
        // A negative delay resumes a stroke that was already under way when
        // the calendar was measured again (the table grows as slips arrive).
        const delay = Math.round(i * DRAW_STAGGER - elapsed);
        path.classList.add('draw');
        path.style.setProperty('--len', String(Math.ceil(len)));
        path.style.setProperty('--delay', `${delay}ms`);
        headPath.classList.add('pop'); // the tip appears as the stroke arrives
        headPath.style.setProperty('--delay', `${delay + DRAW_MS - 90}ms`);
      }
      kids.push(path, headPath);
    });
  }
  marks.replaceChildren(...kids);
}

// ------------------------------------------------------------------ plan panel

function renderPlan() {
  const { board, cal, now, plan } = state;
  const el = $('plan');
  const kids = [];
  if (plan) {
    const k = plan.moves.length;
    kids.push(h('h2', { id: 'plan-title', tabindex: '-1' }, plan.solved ? `The plan: ${plural(k, 'move')}` : k ? `The closest plan: ${plural(k, 'move')}` : 'No move helps'));
    const ms = plan.stats.ms < 1 ? 'under a millisecond' : `${Math.round(plan.stats.ms)} ms`;
    if (plan.solved) {
      kids.push(h('p', { class: 'proof' }, h('b', null, 'Proved smallest. '),
        `Inside the windows on this board, any schedule that meets the limit changes at least ${plural(k, 'date')}. Solved in ${ms} on this device.`));
    } else {
      const left = plan.after.daysOver.map((d) => fmtDay(cal.open[d])).concat(plan.after.weeksOver.map((w) => `the week of ${fmtDay(cal.weeks[w].monday, 'date')}`));
      kids.push(h('p', { class: 'proof' }, h('b', null, 'No full fix exists. '),
        `Every possible schedule leaves at least ${plural(plan.after.over, 'assessment')} over the limit (${left.join(', ')}). Unfix a date or widen the window to open more options.`));
    }
    if (k) {
      kids.push(h('div', { class: 'plan-actions' },
        h('button', { type: 'button', class: 'btn primary', 'data-act': 'apply' }, k === 1 ? 'Apply this move' : 'Apply these moves'),
        h('div', { class: 'two' },
          h('button', { type: 'button', class: 'btn', 'data-act': 'copy-request' }, 'Copy the request'),
          h('button', { type: 'button', class: 'btn', 'data-act': 'print' }, 'Print it'))));
    }
    const list = h('ol', { class: 'moves' });
    plan.moves.forEach((m, i) => {
      const s = board.subjects[m.s];
      const fromIdx = cal.openIndex.get(m.from);
      const afterLoad = plan.after.dayLoad.get(fromIdx) || 0;
      let why;
      if (m.fromLoad > board.capDay) {
        why = `${shiftWords(m.shift)}. ${fmtDay(m.from)} goes from ${m.fromLoad} to ${afterLoad}.`;
      } else {
        const incoming = plan.moves.find((x) => x.to === m.from);
        const weekBefore = plan.before.weekLoad.get(cal.dayWeek[fromIdx]) || 0;
        if (incoming) why = `${shiftWords(m.shift)}. This day was fine, but the move makes room for ${board.subjects[incoming.s].name}: without it, no fix exists.`;
        else if (board.capWeek > 0 && weekBefore > board.capWeek) why = `${shiftWords(m.shift)}. Takes one assessment out of a week that had ${weekBefore}.`;
        else why = `${shiftWords(m.shift)}.`;
      }
      if (m.also.length) why += ` ${m.also.slice(0, 2).map((d) => fmtDay(d)).join(' or ')} would work too.`;
      list.append(h('li', { class: 'move' + (state.hot === m.id ? ' hot' : ''), 'data-id': m.id },
        h('span', { class: 'move-num', 'aria-hidden': 'true' }, i + 1),
        h('h3', null, s.name + ' ', h('span', null, m.title)),
        h('p', { class: 'dates' }, h('s', null, fmtDay(m.from)), arrowIcon(), h('span', { class: 'sr' }, 'to'), h('mark', null, fmtDay(m.to))),
        h('p', { class: 'why' }, why),
        h('div', { class: 'move-actions' },
          h('button', { type: 'button', class: 'linkish', 'data-act': 'lock', 'data-id': m.id, 'data-key': 'lock-' + m.id, title: 'Keep this date where it is and look for the next smallest plan' }, "The teacher says it can't move"))));
    });
    if (k) kids.push(list);
    if (k) {
      kids.push(h('details', { class: 'request' }, h('summary', null, 'Read the request to teachers'),
        h('pre', { id: 'request-text' }, requestText(board, plan, boardLink()))));
    }
    kids.push(h('p', { class: 'plan-foot' }, h('button', { type: 'button', class: 'linkish', 'data-act': 'hide' }, 'Hide the plan')));
  } else if (now.over > 0) {
    kids.push(h('h2', { id: 'plan-title', tabindex: '-1' }, 'Over the limit'));
    kids.push(h('p', null, `Each of these breaks the class limit of ${board.capDay} a day` + (board.capWeek > 0 ? ` or ${board.capWeek} a week.` : '.')));
    const list = h('ul', { class: 'over-list' });
    for (const d of now.daysOver) {
      list.append(h('li', null,
        h('button', { type: 'button', class: 'linkish', 'data-act': 'goto', 'data-iso': cal.open[d], 'data-key': 'goto-' + cal.open[d] }, fmtDay(cal.open[d], 'long')),
        h('span', { class: 'count' }, `${now.dayLoad.get(d)} that day`)));
    }
    for (const w of now.weeksOver) {
      list.append(h('li', null,
        h('button', { type: 'button', class: 'linkish', 'data-act': 'goto', 'data-iso': cal.weeks[w].monday, 'data-key': 'goto-w' + w }, `Week of ${fmtDay(cal.weeks[w].monday, 'date')}`),
        h('span', { class: 'count' }, `${now.weekLoad.get(w)} that week`)));
    }
    kids.push(list);
    kids.push(h('div', { class: 'plan-actions' }, h('button', { type: 'button', class: 'btn primary', 'data-act': 'solve' }, 'Find the fewest moves')));
  } else {
    kids.push(h('h2', { id: 'plan-title', tabindex: '-1' }, board.items.length ? 'Within the limit' : 'Nothing on the board yet'));
    const moved = board.items.filter((it) => it.movedFrom);
    if (!board.items.length) {
      kids.push(h('p', null, 'Add assessments below, paste them from a spreadsheet, or open a sample board from the menu at the top.'));
    } else if (moved.length) {
      kids.push(h('p', null, `${plural(moved.length, 'date')} changed from what was first set:`));
      const list = h('ul', { class: 'over-list' });
      for (const it of moved.sort((a, b) => (a.date < b.date ? -1 : 1))) {
        list.append(h('li', null, h('span', null, `${subjectOf(it).name}, ${it.title}`), h('span', null, `${fmtDay(it.movedFrom)} to ${fmtDay(it.date)}`)));
      }
      kids.push(list);
    } else {
      kids.push(h('p', null, `No day holds more than ${board.capDay}` + (board.capWeek > 0 ? ` and no week more than ${board.capWeek}.` : '.')));
    }
    if (board.items.length) {
      const actions = h('div', { class: 'plan-actions' });
      if (state.undo) actions.append(h('button', { type: 'button', class: 'btn', 'data-act': 'undo' }, 'Undo the moves'));
      actions.append(h('button', { type: 'button', class: 'btn', 'data-act': 'ics' }, 'Download the dates for a calendar app'));
      actions.append(h('button', { type: 'button', class: 'btn', 'data-act': 'share' }, 'Copy link to this board'));
      kids.push(actions);
    }
  }
  el.replaceChildren(...kids);
}

// ------------------------------------------------------------------ teacher check

function renderTeacher() {
  const { board, cal, check } = state;
  const select = $('check-subject');
  select.replaceChildren(...board.subjects.map((s, i) => h('option', { value: i, selected: i === check.subject }, s.name)));
  $('check-from').value = check.from;
  $('check-to').value = check.to;
  for (const id of ['check-from', 'check-to']) { $(id).min = board.start; $(id).max = board.end; }
  if ($('check-title').value !== check.title) $('check-title').value = check.title;
  const out = $('ranked');
  if (!board.subjects.length) {
    out.replaceChildren(h('li', { class: 'empty' }, h('span', null, 'Add a subject in the rules below first.')));
    return;
  }
  if (!isISO(check.from) || !isISO(check.to) || check.to < check.from) {
    out.replaceChildren(h('li', { class: 'empty' }, h('span', null, 'Pick a first and a last day to compare.')));
    return;
  }
  const ranked = rankDays(board, cal, check.subject, check.from, check.to).slice(0, 12);
  if (!ranked.length) {
    out.replaceChildren(h('li', { class: 'empty' }, h('span', null, `${board.subjects[check.subject].name} does not meet on any school day in that range.`)));
    return;
  }
  out.replaceChildren(...ranked.map((r) => {
    let line;
    if (r.ok) {
      line = `Would be the ${ordinal(r.day)} that day and the ${ordinal(r.week)} that week.`;
    } else if (r.overDay) {
      line = `Already ${r.day - 1} that day; this would make ${r.day}, over the limit of ${board.capDay}.`;
    } else {
      line = `Already ${r.week - 1} that week; this would make ${r.week}, over the limit of ${board.capWeek}.`;
    }
    return h('li', { class: r.ok ? '' : 'bad' }, h('b', null, fmtDay(r.iso, 'long')), h('span', null, line),
      r.ok ? h('button', { type: 'button', class: 'btn small', 'data-act': 'add-here', 'data-iso': r.iso, 'data-key': 'add-' + r.iso }, 'Put it here') : null);
  }));
}

// ------------------------------------------------------------------ editor

function renderEditor() {
  const { board, cal } = state;
  const subjectOptions = (selected) => board.subjects.map((s, i) => h('option', { value: i, selected: i === selected }, s.name));
  const addSubject = $('add-subject');
  const keep = addSubject.value;
  addSubject.replaceChildren(...subjectOptions(Number(keep) || 0));
  for (const id of ['add-date', 'blocked-from', 'blocked-to']) { $(id).min = board.start; $(id).max = board.end; }

  const table = $('items');
  if (!board.items.length) {
    table.replaceChildren(h('tbody', null, h('tr', null, h('td', null, board.subjects.length
      ? 'No assessments yet. Add the first one above.'
      : 'No assessments yet. Add a subject in the rules below, then the first assessment above.'))));
  } else {
    const head = h('thead', null, h('tr', null,
      h('th', { scope: 'col' }, 'Date'), h('th', { scope: 'col' }, 'Subject'), h('th', { scope: 'col' }, 'What it is'),
      h('th', { scope: 'col', class: 'c' }, "Can't move"), h('th', { scope: 'col' }, h('span', { class: 'sr' }, 'Remove'))));
    const body = h('tbody');
    const sorted = [...board.items].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.s - b.s));
    for (const it of sorted) {
      const stray = !cal.openIndex.has(it.date);
      const name = `${subjectOf(it).name}, ${it.title}`;
      body.append(h('tr', { 'data-id': it.id, class: stray ? 'stray' : '' },
        h('td', null, h('input', { type: 'date', value: it.date, 'data-field': 'date', 'data-key': `date-${it.id}`, 'aria-label': `Date of ${name}` }),
          stray ? h('span', { class: 'tag' }, 'not a school day') : it.movedFrom ? h('span', { class: 'tag' }, `was ${fmtDay(it.movedFrom)}`) : null),
        h('td', null, h('span', { class: 'swatch', style: `--tab:${tab(it.s)}` }),
          h('select', { 'data-field': 's', 'data-key': `s-${it.id}`, 'aria-label': `Subject of ${name}`, style: 'width:auto' }, subjectOptions(it.s))),
        h('td', null, h('input', { type: 'text', value: it.title, maxlength: LIMITS.text, 'data-field': 'title', 'data-key': `title-${it.id}`, 'aria-label': `Name of ${name}` })),
        h('td', { class: 'c' }, h('input', { type: 'checkbox', checked: it.fixed, 'data-field': 'fixed', 'data-key': `fixed-${it.id}`, 'aria-label': `${name} can't move` })),
        h('td', { class: 'c' }, h('button', { type: 'button', class: 'btn small danger', 'data-act': 'remove-item', 'data-id': it.id, 'data-key': `rm-${it.id}`, 'aria-label': `Remove ${name}` }, 'Remove'))));
    }
    table.replaceChildren(head, body);
  }
}

function renderRules() {
  const { board } = state;
  const set = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v; };
  set('r-name', board.name);
  set('r-start', board.start);
  set('r-end', board.end);
  set('r-capday', board.capDay);
  set('r-capweek', board.capWeek);
  set('r-flex', board.flex);
  set('r-back', board.back);

  const used = new Map();
  for (const it of board.items) used.set(it.s, (used.get(it.s) || 0) + 1);
  const st = $('subjects');
  if (!board.subjects.length) {
    st.replaceChildren(h('tbody', null, h('tr', null, h('td', null, 'No subjects yet. Add the first one below.'))));
  } else {
    const head = h('thead', null, h('tr', null,
      h('th', { scope: 'col' }, 'Code'), h('th', { scope: 'col' }, 'Subject'), h('th', { scope: 'col' }, 'Teacher'),
      h('th', { scope: 'col' }, 'Class meets on'), h('th', { scope: 'col' }, h('span', { class: 'sr' }, 'Remove'))));
    const body = h('tbody');
    board.subjects.forEach((s, i) => {
      const days = h('div', { class: 'days-met', role: 'group', 'aria-label': `Days ${s.name} meets` });
      WD_LETTER.forEach((letter, d) => {
        days.append(h('label', { title: WD_SHORT[d] }, h('input', { type: 'checkbox', checked: s.meets.includes(d), 'data-field': 'meets', 'data-day': d, 'data-key': `meets-${i}-${d}`, 'aria-label': WD_SHORT[d] }), letter));
      });
      const n = used.get(i) || 0;
      body.append(h('tr', { 'data-subject': i },
        h('td', null, h('span', { class: 'swatch', style: `--tab:${tab(i)}` }),
          h('input', { type: 'text', value: s.code, maxlength: 5, 'data-field': 'code', 'data-key': `code-${i}`, 'aria-label': `Short code for ${s.name}`, style: 'width:72px' })),
        h('td', null, h('input', { type: 'text', value: s.name, maxlength: 30, 'data-field': 'name', 'data-key': `name-${i}`, 'aria-label': 'Subject name' })),
        h('td', null, h('input', { type: 'text', value: s.teacher, maxlength: 30, placeholder: 'optional', 'data-field': 'teacher', 'data-key': `teacher-${i}`, 'aria-label': `Teacher of ${s.name}` })),
        h('td', null, days),
        h('td', null, n ? h('span', { class: 'tag' }, plural(n, 'assessment'))
          : h('button', { type: 'button', class: 'btn small danger', 'data-act': 'remove-subject', 'data-subject': i, 'data-key': `rms-${i}` }, 'Remove'))));
    });
    st.replaceChildren(head, body);
  }

  const bl = $('blocked');
  if (!board.blocked.length) bl.replaceChildren(h('li', { class: 'none' }, 'None. Add exam weeks and holidays so nothing gets moved onto them.'));
  else {
    bl.replaceChildren(...board.blocked.map((b, i) => h('li', null,
      h('span', null, (b.from === b.to ? fmtDay(b.from) : `${fmtDay(b.from)} to ${fmtDay(b.to)}`) + (b.label ? `, ${b.label}` : '')),
      h('button', { type: 'button', class: 'btn small danger', 'data-act': 'remove-blocked', 'data-index': i, 'data-key': `rmb-${i}` }, 'Remove'))));
  }
}

function renderFacts() {
  const e = EVIDENCE;
  const items = [];
  const one = (x) => (Math.round(x * 10) / 10).toString();
  if (e && e.crossCheck) {
    items.push(['Exact. ', `On ${e.crossCheck.boards.toLocaleString('en')} random small boards the solver's answer equalled exhaustive search every time (${e.crossCheck.mismatches} mismatches over ${e.crossCheck.schedulesTried.toLocaleString('en')} schedules).`]);
  }
  if (e && e.synthetic) {
    const s = e.synthetic;
    items.push(['Small asks. ', `In ${s.terms.toLocaleString('en')} simulated terms, ${one(s.pctWithPileUp)}% had a day over a two-a-day limit. Where a full fix existed it took ${s.medianMoves} date ${s.medianMoves === 1 ? 'change' : 'changes'} at the median and ${s.p90Moves} or fewer in nine terms out of ten.`]);
    items.push(['Honest about limits. ', `In ${one(100 - s.pctFullFix)}% of those crowded terms no full fix existed when dates could only move later. Stagger says so and makes the moves that still help.`]);
    items.push(['Compared with a simpler rule. ', `Making the best single move at a time matched the exact plan in ${one(100 - s.pctGreedyWorse)}% of crowded terms and left a day over the limit in the other ${one(s.pctGreedyWorse)}%. Only the exact solver can say that nothing smaller works.`]);
    items.push(['Fast. ', `A term solved in ${s.msMedian} ms at the median and ${s.msMax} ms at worst on a two-core machine.`]);
    items.push(['', 'The simulated terms come from a generator whose settings were chosen by hand, not from school records. The README has the details.']);
  }
  if (!items.length) items.push(['', 'Run npm test and npm run evaluate to produce these numbers.']);
  $('facts').replaceChildren(...items.map(([b, t]) => h('li', null, b ? h('b', null, b) : null, t)));
}

function renderPicker() {
  const select = $('pick-board');
  const current = state.mode === 'sample' ? 'sample:' + state.sampleKey : state.mode;
  const opts = SAMPLES.map((s) => h('option', { value: 'sample:' + s.key, selected: current === 'sample:' + s.key }, `Sample: ${s.label}`));
  if (state.mode === 'link') opts.push(h('option', { value: 'link', selected: true }, 'Board from a link'));
  opts.push(h('option', { value: 'mine', selected: current === 'mine' }, 'My own board'));
  select.replaceChildren(...opts);
}

// ------------------------------------------------------------------ render

function render() {
  const active = document.activeElement;
  const key = active && active !== document.body ? (active.getAttribute('data-key') || active.id) : '';
  const selection = active && typeof active.selectionStart === 'number' && active.type === 'text' ? [active.selectionStart, active.selectionEnd] : null;
  renderPicker();
  renderVerdict();
  renderGlance();
  renderNotice();
  renderCalendar();
  renderPlan();
  renderTeacher();
  renderEditor();
  renderRules();
  renderMarks();
  if (key) {
    const again = document.querySelector(`[data-key="${CSS.escape(key)}"]`) || document.getElementById(key);
    if (again && again !== document.activeElement) {
      again.focus({ preventScroll: true });
      if (selection && again.setSelectionRange) { try { again.setSelectionRange(...selection); } catch { /* not a text field */ } }
    }
  }
}

function setHot(id) {
  if (state.hot === id) return;
  state.hot = id;
  for (const el of document.querySelectorAll('.chip.hot, .move.hot, .arrow.hot, .arrowhead.hot')) el.classList.remove('hot');
  if (!id) return;
  const sel = CSS.escape(id);
  for (const el of document.querySelectorAll(`.chip[data-id="${sel}"], .move[data-id="${sel}"], .arrow[data-id="${sel}"], .arrowhead[data-id="${sel}"]`)) el.classList.add('hot');
}

// ------------------------------------------------------------------ actions

const actions = {
  solve() {
    state.plan = solvePlan(state.board, state.cal);
    state.animStart = performance.now();
    render();
    const title = $('plan-title');
    if (title) title.focus({ preventScroll: true });
    const first = state.plan.moves[0];
    if (first) scrollToEl(document.querySelector(`.chip.ghost[data-id="${CSS.escape(first.id)}"]`), 'center', true);
  },
  hide() {
    state.plan = null;
    render();
  },
  apply() {
    if (!state.plan) return;
    const before = state.board;
    const n = state.plan.moves.length;
    const next = applyPlan(state.board, state.plan);
    state.plan = null;
    setBoard(sanitiseBoard(next));
    state.undo = before;
    persist();
    render();
    toast(`${plural(n, 'date')} moved. Each one is now marked “can't move”.`);
    $('plan-title').focus({ preventScroll: true });
  },
  undo() {
    if (!state.undo) return;
    const back = state.undo;
    state.undo = null;
    setBoard(back);
    persist();
    render();
    toast('The dates are back where they were.');
  },
  lock(btn) {
    const id = btn.getAttribute('data-id');
    const it = state.board.items.find((x) => x.id === id);
    if (!it) return;
    const name = `${subjectOf(it).name} ${it.title}`;
    state.animStart = performance.now();
    commit((b) => { b.items.find((x) => x.id === id).fixed = true; });
    toast(state.plan && state.plan.solved
      ? `${name} stays where it is. Here is the next smallest plan.`
      : `${name} stays where it is. Without it, no full fix exists.`);
    $('plan-title').focus({ preventScroll: true });
  },
  goto(btn) {
    const cell = document.querySelector(`td[data-iso="${btn.getAttribute('data-iso')}"]`);
    scrollToEl(cell);
  },
  async 'copy-request'() {
    const ok = await copyText(requestText(state.board, state.plan, boardLink()));
    toast(ok ? 'Request copied. Paste it into a message to your teachers.' : 'Could not copy. Open “Read the request” and select the text.');
  },
  print() {
    const details = document.querySelector('.request');
    if (details) details.open = true;
    window.print();
  },
  async share() {
    const ok = await copyText(boardLink());
    toast(ok ? 'Link copied. The whole board is inside the link; nothing was uploaded.' : 'Could not copy the link from this browser.');
  },
  ics() {
    const blob = new Blob([toICS(state.board)], { type: 'text/calendar' });
    const url = URL.createObjectURL(blob);
    const slug = state.board.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'board';
    const a = h('a', { href: url, download: `${slug}.ics` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Calendar file downloaded.');
  },
  mine() { openMine(); },
  'save-here'() {
    state.mode = 'mine';
    history.replaceState(null, '', location.pathname + location.search);
    persist();
    render();
    toast('Saved on this device.');
  },
  'remove-item'(btn) {
    const id = btn.getAttribute('data-id');
    commit((b) => { b.items = b.items.filter((x) => x.id !== id); });
  },
  'remove-subject'(btn) {
    const i = Number(btn.getAttribute('data-subject'));
    commit((b) => {
      if (b.items.some((it) => it.s === i)) return;
      b.subjects.splice(i, 1);
      for (const it of b.items) if (it.s > i) it.s -= 1;
    });
  },
  'remove-blocked'(btn) {
    const i = Number(btn.getAttribute('data-index'));
    commit((b) => { b.blocked.splice(i, 1); });
  },
  'add-here'(btn) {
    const iso = btn.getAttribute('data-iso');
    const title = $('check-title').value.trim() || 'New assessment';
    const s = state.check.subject;
    const id = newId();
    state.check.title = '';
    $('check-title').value = '';
    commit((b) => { b.items.push({ id, s, title, date: iso, fixed: false }); });
    toast(`${state.board.subjects[s].name} ${title} added on ${fmtDay(iso)}.`);
    flashItem(id);
  },
};

function flashItem(id) {
  const sel = CSS.escape(id);
  for (const el of document.querySelectorAll(`.chip[data-id="${sel}"], #items tr[data-id="${sel}"]`)) {
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 2400);
  }
}

// ------------------------------------------------------------------ events

document.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-act]');
  if (btn && actions[btn.getAttribute('data-act')]) {
    ev.preventDefault();
    actions[btn.getAttribute('data-act')](btn);
    return;
  }
  const chip = ev.target.closest('.chip');
  if (chip) {
    const id = chip.getAttribute('data-id');
    const moveRow = document.querySelector(`.move[data-id="${CSS.escape(id)}"]`);
    if (moveRow) {
      setHot(id);
      scrollToEl(moveRow, 'nearest');
    } else {
      const row = document.querySelector(`#items tr[data-id="${CSS.escape(id)}"]`);
      if (row) {
        scrollToEl(row);
        flashItem(id);
        const input = row.querySelector('input[type="date"]');
        if (input) input.focus({ preventScroll: true });
      }
    }
  }
});

for (const type of ['mouseover', 'focusin']) {
  document.addEventListener(type, (ev) => {
    const el = ev.target.closest && ev.target.closest('.move[data-id], .chip.ghost, .chip.new');
    if (el) setHot(el.getAttribute('data-id'));
  });
}
$('plan').addEventListener('mouseleave', () => setHot(''));
$('cal-wrap').addEventListener('mouseleave', () => setHot(''));

$('pick-board').addEventListener('change', (ev) => {
  const v = ev.target.value;
  if (v.startsWith('sample:')) openSample(v.slice(7));
  else if (v === 'mine') openMine();
});
$('share').addEventListener('click', () => actions.share());

$('items').addEventListener('change', (ev) => {
  const field = ev.target.getAttribute('data-field');
  const row = ev.target.closest('tr[data-id]');
  if (!field || !row) return;
  const id = row.getAttribute('data-id');
  const value = field === 'fixed' ? ev.target.checked : field === 's' ? Number(ev.target.value) : ev.target.value;
  if (field === 'date' && !isISO(value)) { render(); return; }
  commit((b) => {
    const it = b.items.find((x) => x.id === id);
    if (!it) return;
    it[field] = value;
    if (field === 'date') delete it.movedFrom;
  });
});

$('add-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const date = $('add-date').value;
  const s = Number($('add-subject').value);
  const title = $('add-title').value.trim();
  if (!isISO(date) || !state.board.subjects[s] || !title) { toast('Pick a date and a subject, and say what it is.'); return; }
  if (state.board.items.length >= LIMITS.items) { toast(`A board holds at most ${LIMITS.items} assessments.`); return; }
  const id = newId();
  commit((b) => { b.items.push({ id, s, title, date, fixed: false }); });
  $('add-title').value = '';
  flashItem(id);
  toast(`Added on ${fmtDay(date)}.`);
});

$('paste-add').addEventListener('click', () => {
  const note = $('paste-note');
  const { rows, errors } = parseRows($('paste-text').value, state.board.start);
  if (!rows.length && !errors.length) { note.className = 'form-note bad'; note.textContent = 'Nothing to add yet: paste at least one row.'; return; }
  let added = 0;
  if (rows.length) {
    const result = addRows(state.board, rows);
    added = result.added;
    commit((b) => { b.subjects = result.board.subjects; b.items = result.board.items; });
  }
  const parts = [];
  if (added) parts.push(`Added ${plural(added, 'assessment')}.`);
  if (errors.length) parts.push(`Skipped ${plural(errors.length, 'line')}: ` + errors.slice(0, 3).map((e) => `line ${e.line} (${e.reason})`).join('; ') + (errors.length > 3 ? '; …' : '') + '.');
  note.className = 'form-note' + (errors.length ? ' bad' : '');
  note.textContent = parts.join(' ');
  if (added && !errors.length) $('paste-text').value = '';
});

$('rules-form').addEventListener('submit', (ev) => ev.preventDefault());
$('rules-form').addEventListener('change', () => {
  const note = $('rules-note');
  const start = $('r-start').value;
  const end = $('r-end').value;
  if (!isISO(start) || !isISO(end) || end < start) {
    note.className = 'form-note bad';
    note.textContent = 'The term has to end after it starts.';
    return;
  }
  note.textContent = '';
  const num = (id, fallback) => { const n = Number($(id).value); return Number.isFinite(n) ? Math.round(n) : fallback; };
  const ok = commit((b) => {
    b.name = $('r-name').value;
    b.start = start;
    b.end = end;
    b.capDay = num('r-capday', b.capDay);
    b.capWeek = num('r-capweek', b.capWeek);
    b.flex = num('r-flex', b.flex);
    b.back = num('r-back', b.back);
  });
  if (!ok) { note.className = 'form-note bad'; note.textContent = `A board covers at most ${LIMITS.weeks} weeks.`; }
});

$('subjects').addEventListener('change', (ev) => {
  const field = ev.target.getAttribute('data-field');
  const row = ev.target.closest('tr[data-subject]');
  if (!field || !row) return;
  const i = Number(row.getAttribute('data-subject'));
  commit((b) => {
    const s = b.subjects[i];
    if (!s) return;
    if (field === 'meets') {
      const d = Number(ev.target.getAttribute('data-day'));
      const set = new Set(s.meets);
      if (ev.target.checked) set.add(d); else set.delete(d);
      s.meets = set.size ? [...set].sort() : [d]; // a class meets at least once a week
    } else {
      s[field] = ev.target.value;
    }
  });
});
$('subject-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const name = $('subject-name').value.trim();
  if (!name) return;
  if (state.board.subjects.length >= LIMITS.subjects) { toast(`A board holds at most ${LIMITS.subjects} subjects.`); return; }
  commit((b) => { b.subjects.push({ code: makeCode(name, b.subjects), name, teacher: '', meets: [0, 1, 2, 3, 4] }); });
  $('subject-name').value = '';
});
$('blocked-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const from = $('blocked-from').value;
  const to = $('blocked-to').value || from;
  if (!isISO(from) || !isISO(to) || to < from) { toast('The last day has to be on or after the first.'); return; }
  commit((b) => { b.blocked.push({ from, to, label: $('blocked-label').value }); });
  $('blocked-from').value = '';
  $('blocked-to').value = '';
  $('blocked-label').value = '';
});

$('check-form').addEventListener('submit', (ev) => ev.preventDefault());
$('check-form').addEventListener('input', () => {
  state.check.subject = Number($('check-subject').value) || 0;
  state.check.from = $('check-from').value;
  state.check.to = $('check-to').value;
  state.check.title = $('check-title').value;
  renderTeacher();
});

let resizeTimer = 0;
const redrawMarks = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderMarks, 60); };
if ('ResizeObserver' in window) new ResizeObserver(redrawMarks).observe($('cal-wrap'));
else window.addEventListener('resize', redrawMarks);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(renderMarks);

window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#b=')) start();
});

// ------------------------------------------------------------------ start

function start() {
  state.notice = '';
  const hash = location.hash;
  if (hash.startsWith('#b=')) {
    try {
      state.mode = 'link';
      state.sampleKey = '';
      state.plan = null;
      state.undo = null;
      setBoard(decodeBoard(hash.slice(3)));
      defaultCheckRange();
      render();
      return;
    } catch (err) {
      history.replaceState(null, '', location.pathname + location.search);
      state.notice = `${err.message} Showing ${readSaved() ? 'your own board' : 'a sample'} instead.`;
    }
  }
  const saved = readSaved();
  if (saved && saved.items.length) {
    state.mode = 'mine';
    setBoard(saved);
    defaultCheckRange();
    render();
  } else {
    const note = state.notice;
    openSample(SAMPLES[0].key);
    if (note) { state.notice = note; renderNotice(); }
  }
}

renderFacts();
start();
