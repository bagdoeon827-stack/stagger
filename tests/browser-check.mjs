// Optional end-to-end check in a real browser. Not part of `npm test`
// because it needs Playwright and Chrome, which this project does not
// depend on. Run with:
//   PLAYWRIGHT=/path/to/playwright/index.mjs CHROME=/usr/bin/google-chrome node tests/browser-check.mjs
// It serves the project on a local port, drives the page like a person
// would, and fails on any console error, any request to another host, or
// any sideways scrolling on a phone-sized screen.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.PORT || 8771);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain', '.json': 'application/json' };
const server = http.createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(root, path));
    if (!file.startsWith(root)) throw new Error('outside root');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end('not found');
  }
});
await new Promise((ok) => server.listen(PORT, '127.0.0.1', ok));
const base = `http://127.0.0.1:${PORT}/`;

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
  args: ['--no-sandbox', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run'],
});
const problems = [];
let passed = 0;
async function open(width, height, extra = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, acceptDownloads: true, ...extra });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base.slice(0, -1) });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`console ${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('request', (r) => { if (!/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(r.url())) problems.push(`request to another host: ${r.url()}`); });
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${r.url()}`); });
  return page;
}
async function step(name, fn) {
  try { await fn(); passed++; console.log('ok   ' + name); } catch (err) { problems.push(`${name}: ${err.message.split('\n')[0]}`); console.log('FAIL ' + name + '\n     ' + err.message.split('\n')[0]); }
}
const text = (page, sel) => page.textContent(sel);
const count = (page, sel) => page.locator(sel).count();
const noSideScroll = async (page, label) => {
  const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  assert.equal(sw, cw, `${label}: page is ${sw}px wide in a ${cw}px window`);
};

const page = await open(1280, 800);
await page.goto(base);
await page.waitForSelector('.marks .ring');

await step('first visit shows the sample and its three over-limit days', async () => {
  assert.equal(await text(page, '#headline'), 'Friday 28 May has 4 assessments. The limit is 2.');
  assert.equal(await count(page, '.marks .ring'), 3);
  assert.equal(await count(page, '.over-list li'), 3);
  assert.match(await text(page, '#notice'), /sample board with invented data/);
  await noSideScroll(page, 'desktop');
});

await step('keyboard: Enter on the main button solves and moves focus to the plan', async () => {
  await page.focus('.verdict [data-act="solve"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.move');
  assert.equal(await text(page, '#headline'), 'Move 5 dates and no day is over the limit.');
  assert.equal(await count(page, '.move'), 5);
  assert.equal(await count(page, '.marks .arrow'), 5);
  assert.equal(await count(page, '.marks .ring'), 0);
  assert.equal(await count(page, '.chip.new'), 5);
  assert.equal(await count(page, '.chip.ghost'), 5);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'plan-title');
  assert.match(await text(page, '.proof'), /at least 5 dates/);
  assert.match(await text(page, '.moves'), /makes room for Chemistry/);
});

await step('"the teacher says it can\'t move" gives the next smallest plan', async () => {
  const third = page.locator('.move').nth(2);
  assert.match(await third.textContent(), /Statistics project/);
  await third.locator('[data-act="lock"]').click();
  await page.waitForFunction(() => !document.querySelector('.moves').textContent.includes('Statistics project'));
  assert.equal(await count(page, '.move'), 5);
  assert.match(await text(page, '#toast'), /next smallest plan/);
});

await step('the request text lists every move and can be copied', async () => {
  await page.click('[data-act="copy-request"]');
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(clip, /Changing 5 dates would clear all of them/);
  assert.match(clip, /Our full board: http:\/\/127\.0\.0\.1:\d+\/#b=/);
  assert.equal(clip, await text(page, '#request-text'));
});

await step('applying the plan clears the board; undo brings it back', async () => {
  await page.click('[data-act="apply"]');
  await page.waitForFunction(() => document.getElementById('headline').textContent.startsWith('Every day'));
  assert.equal(await count(page, '.marks .ring'), 0);
  assert.equal(await count(page, '.marks .arrow'), 0);
  assert.match(await text(page, '#plan'), /5 dates changed from what was first set/);
  await page.click('#plan [data-act="undo"]');
  await page.waitForSelector('.marks .ring');
  assert.equal(await count(page, '.marks .ring'), 3);
});

await step('calendar file downloads and is an iCalendar file', async () => {
  await page.click('.verdict [data-act="solve"]');
  await page.click('[data-act="apply"]');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="ics"]')]);
  assert.match(download.suggestedFilename(), /\.ics$/);
  const body = await readFile(await download.path(), 'utf8');
  assert.ok(body.startsWith('BEGIN:VCALENDAR'));
  assert.equal(body.split('BEGIN:VEVENT').length - 1, 29);
});

await step('sample with a weekly limit: seven in a week, three moves', async () => {
  await page.selectOption('#pick-board', 'sample:week');
  assert.equal(await text(page, '#headline'), 'The week of 7 Jun has 7 assessments. The limit is 4.');
  assert.match(await text(page, '.wk-over'), /7 this week/);
  await page.click('.verdict [data-act="solve"]');
  await page.waitForSelector('.move');
  assert.equal(await count(page, '.move'), 3);
  assert.equal(await text(page, '#headline'), 'Move 3 dates and every day and week is within the limit.');
});

await step('sample that cannot be fully fixed says so', async () => {
  await page.selectOption('#pick-board', 'sample:stuck');
  await page.click('.verdict [data-act="solve"]');
  await page.waitForSelector('.move');
  assert.equal(await text(page, '#headline'), 'No schedule fits the limit. The closest one moves 1 date.');
  assert.match(await text(page, '.proof'), /No full fix exists/);
  assert.equal(await count(page, '.marks .ring'), 1);
});

await step('teacher check ranks days and can place a new assessment', async () => {
  await page.selectOption('#pick-board', 'sample:june');
  const chem = await page.locator('#check-subject option', { hasText: 'Chemistry' }).getAttribute('value');
  await page.selectOption('#check-subject', chem);
  await page.fill('#check-from', '2027-06-07');
  await page.fill('#check-to', '2027-06-18');
  await page.fill('#check-title', 'Unit 5 test');
  assert.match(await page.locator('#ranked li').first().textContent(), /Would be the/);
  assert.match(await text(page, '#ranked'), /Thursday 10 June.*over the limit of 2/s);
  const before = await count(page, '#items tbody tr');
  await page.locator('#ranked [data-act="add-here"]').first().click();
  assert.equal(await count(page, '#items tbody tr'), before + 1);
  assert.equal(await page.locator('#items input[value="Unit 5 test"]').count(), 1);
});

await step('own board: subjects, adding, pasting, rules, and it survives a reload', async () => {
  await page.click('[data-act="mine"]');
  assert.equal(await text(page, '#headline'), 'An empty board, ready for your class.');
  await page.fill('#subject-name', 'Physics');
  await page.click('#subject-form button');
  await page.fill('#add-date', '2027-03-09');
  await page.fill('#add-title', 'Forces quiz');
  await page.click('#add-form button');
  assert.equal(await count(page, '#items tbody tr'), 1);
  await page.click('.paste summary');
  await page.fill('#paste-text', '9 Mar, Chemistry, Lab report\n3/9\tPhysics\tMotion test\nMarch 10, 2027; History; Essay\nwhenever, Art, Sketch');
  await page.click('#paste-add');
  assert.equal(await count(page, '#items tbody tr'), 4);
  assert.match(await text(page, '#paste-note'), /Added 3 assessments\. Skipped 1 line: line 4/);
  assert.equal(await text(page, '#headline'), 'Tuesday 9 March has 3 assessments. The limit is 2.');
  await page.fill('#r-capday', '3');
  await page.dispatchEvent('#r-capday', 'change');
  assert.equal(await text(page, '#headline'), 'Every day is within the limit.');
  await page.fill('#r-capday', '2');
  await page.dispatchEvent('#r-capday', 'change');
  await page.reload();
  await page.waitForSelector('.marks .ring');
  assert.equal(await count(page, '#items tbody tr'), 4);
  assert.equal(await page.inputValue('#pick-board'), 'mine');
});

let link = '';
await step('a board travels inside its link and opens on another device', async () => {
  await page.click('#share');
  link = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(link, /#b=[A-Za-z0-9_-]+$/);
  const other = await open(1280, 800);
  await other.goto(link);
  await other.waitForSelector('.marks .ring');
  assert.equal(await text(other, '#headline'), 'Tuesday 9 March has 3 assessments. The limit is 2.');
  assert.match(await text(other, '#notice'), /came from a link/);
  await other.locator('#items [data-act="remove-item"]').first().click();
  assert.equal(await count(other, '#items tbody tr'), 3);
  assert.notEqual(await other.evaluate(() => location.href), link, 'the link follows the edit');
  await other.click('[data-act="save-here"]');
  assert.equal(await other.evaluate(() => location.hash), '');
  await other.context().close();
});

await step('a damaged link is explained, not crashed on', async () => {
  const other = await open(1280, 800);
  await other.goto(base + '#b=bm90LWEtYm9hcmQ');
  await other.waitForSelector('#notice:not([hidden])');
  assert.match(await text(other, '#notice'), /damaged|not a Stagger board/);
  assert.equal(await count(other, '.cal tbody tr') > 0, true);
  await other.context().close();
});

await step('text from a link is shown as text, never run as HTML', async () => {
  const other = await open(1280, 800);
  await other.goto(base);
  const enc = await other.evaluate(async () => {
    const { encodeBoard, sanitiseBoard } = await import('./src/model.js');
    return encodeBoard(sanitiseBoard({
      name: '<img src=x onerror="window.pwned=1">', start: '2027-03-01', end: '2027-03-12',
      subjects: [{ code: '<b>', name: '<script>window.pwned=1</script>', teacher: '"><svg onload=window.pwned=1>', meets: [0, 1, 2, 3, 4] }],
      items: [0, 1, 2].map(() => ({ s: 0, title: '<img src=x onerror=window.pwned=1>', date: '2027-03-02' })),
    }));
  });
  await other.goto(base + '#b=' + enc);
  await other.reload();
  await other.waitForSelector('.marks .ring');
  await other.click('.verdict [data-act="solve"]');
  await other.waitForTimeout(300);
  assert.equal(await other.evaluate(() => window.pwned), undefined);
  assert.equal(await count(other, '#calendar img, #plan img, #calendar script, #plan svg[onload]'), 0);
  assert.match(await text(other, '#calendar-title'), /<img src=x/);
  await other.context().close();
});

await step('phone-sized screen: no sideways scrolling in any state', async () => {
  const phone = await open(390, 844, { deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await phone.goto(base);
  await phone.waitForSelector('.marks .ring');
  await noSideScroll(phone, 'phone, first view');
  await phone.tap('.verdict [data-act="solve"]');
  await phone.waitForSelector('.move');
  await noSideScroll(phone, 'phone, plan');
  await phone.tap('[data-act="apply"]');
  await noSideScroll(phone, 'phone, applied');
  for (const key of ['week', 'stuck']) {
    await phone.selectOption('#pick-board', 'sample:' + key);
    await noSideScroll(phone, 'phone, ' + key);
  }
  await phone.context().close();
});

await step('arrows keep drawing even after the calendar re-measures itself', async () => {
  const fresh = await open(1280, 800);
  await fresh.goto(base);
  await fresh.waitForSelector('.marks .ring');
  await fresh.click('.verdict [data-act="solve"]');
  await fresh.waitForTimeout(250); // long enough for the resize observer to redraw the marks
  assert.equal(await count(fresh, '.marks .arrow.draw'), 5, 'the strokes are still animating');
  await fresh.waitForTimeout(1800);
  const offsets = await fresh.evaluate(() => [...document.querySelectorAll('.marks .arrow')].map((p) => getComputedStyle(p).strokeDashoffset));
  assert.ok(offsets.every((o) => parseFloat(o) === 0), 'every arrow ends fully drawn: ' + offsets.join(','));
  const tips = await fresh.evaluate(() => [...document.querySelectorAll('.marks .arrowhead')].map((p) => getComputedStyle(p).opacity));
  assert.equal(tips.length, 5);
  assert.ok(tips.every((o) => o === '1'), 'every arrow tip is visible at the end: ' + tips.join(','));
  await fresh.context().close();
});

await step('reduced motion: marks appear without animation', async () => {
  const calm = await open(1280, 800, { reducedMotion: 'reduce' });
  await calm.goto(base);
  await calm.click('.verdict [data-act="solve"]');
  await calm.waitForSelector('.marks .arrow');
  assert.equal(await count(calm, '.marks .arrow.draw'), 0);
  assert.equal(await count(calm, '.marks .arrowhead'), 5);
  assert.ok((await calm.evaluate(() => [...document.querySelectorAll('.marks .arrowhead')].map((p) => getComputedStyle(p).opacity))).every((o) => o === '1'));
  await calm.context().close();
});

await step('every control has a visible focus ring and an accessible name', async () => {
  await page.selectOption('#pick-board', 'sample:june');
  const unnamed = await page.evaluate(() => [...document.querySelectorAll('button, a[href], input, select, textarea')]
    .filter((el) => el.offsetParent !== null)
    .filter((el) => !(el.getAttribute('aria-label') || el.textContent.trim() || (el.labels && el.labels.length) || el.title))
    .map((el) => el.outerHTML.slice(0, 80)));
  assert.deepEqual(unnamed, []);
  await page.focus('.verdict [data-act="solve"]');
  await page.keyboard.press('Tab');
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
  assert.notEqual(outline, 'none');
});

await browser.close();
server.close();
console.log(`\n${passed} checks passed, ${problems.length} problems`);
if (problems.length) { console.log(problems.map((p) => ' - ' + p).join('\n')); process.exit(1); }
