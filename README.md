# Stagger

**A class board that spots test pile-ups and finds the fewest date changes that clear them.**

Live: https://bagdoeon827-stack.github.io/stagger/
Code: https://github.com/bagdoeon827-stack/stagger

Stagger is a single web page. A class enters its assessment dates once, sees
which days hold more than the class limit, and presses one button. Stagger
answers with the smallest set of date changes that brings every day back
under the limit, draws them on the calendar, and writes the request to send
to the teachers involved. It also proves that no smaller set of changes
works, so the class asks for exactly what is needed and nothing more.

Made for Cosmo Hacks 2026 (theme: Tech for Student & Community Life) by
Bugeon Park, a high-school student in Busan, South Korea.

## The problem

Each teacher sets assessment dates for one subject. Nobody sets them for the
class as a whole, so they collide: three or four tests, essays and
presentations land on one day while the days around it are empty.

Schools know this and write rules about it.

- Central High School in Philadelphia assigns each department its own
  testing days and allows no more than two major tests on any given day. [1]
- Mounds Park Academy's handbook aims for no more than two tests or
  projects due on one day, and tells students who end up with more to talk
  to the teachers involved. [2]
- Korea's Ministry of Education acknowledged on 2 July 2025 that schools
  were raising concerns about performance assessments being too many or
  bunched into particular periods, and said education offices would review
  every school's assessment plan before each semester. [3]

Writing the rule is the easy part; applying it is manual. At Thomas S.
Wootton High School in Maryland, a student with more than two assessments on
one day may move the third. The student paper reported that there were no
formal guidelines, that a shared teacher calendar meant to prevent clashes
was being used less than before, that a teacher said finding time to move
tests can be very difficult, and that one student's request was refused
without much discussion. [4]

It matters because the usual answer to three tests tomorrow is to stay up.
In a 14-day diary study of 535 high-school students, on days when students
gave up sleep to study more than usual they had more trouble understanding
class and did worse on tests, quizzes and homework the next day. [5] In the
American Psychological Association's 2013 survey of 1,018 teenagers, teens
rated their stress during the school year at 5.8 out of 10, above the 5.1
adults reported. [6]

So the people Stagger is for are specific: **one class and its subject
teachers**, at the moment someone says "we have four things due on Friday".

## What it does

Everything below works in the live version.

- **Shows the pile-ups.** A term calendar (weeks down, Monday to Friday
  across) with every assessment as a slip. Days over the limit are circled
  in red; the headline names the worst one.
- **Finds the fewest moves.** One button runs an exact solver. Each proposed
  move is drawn as an arrow from the old day to the new one and listed with
  the reason, and with other days that would work just as well.
- **Says when a full fix is impossible.** If fixed dates make the limit
  unreachable, Stagger reports how many assessments must stay over and still
  makes every move that helps.
- **Handles "no".** Each move has a button for "the teacher says it can't
  move". Stagger fixes that date and finds the next smallest plan.
- **Writes the request.** A plain-text message grouped by teacher, ready to
  copy or print, with the board's link at the end.
- **Checks a date before it is set.** A teacher picks a subject and a range
  of days and sees what the class already has on each, best days first.
- **Shares without a server.** The whole board travels inside the link,
  after the `#`. Browsers never send that part to a server, so nothing is
  uploaded and there are no accounts.
- **Fits a real timetable.** Each subject has the weekdays its class meets;
  exam weeks and holidays take no assessments; dates can be marked "can't
  move"; limits can be per day and per week.
- **Gets data in and out.** Paste rows from a spreadsheet (dates like
  `10 Jun`, `6/10` or `2027-06-10`), download the dates as an `.ics` file
  for any calendar app.

### Try it in 30 seconds

1. Open the live link. A sample board loads (invented data, labelled as such).
2. Press **Find the fewest moves**. Five arrows appear; the plan says
   "Proved smallest".
3. In the plan, press **The teacher says it can't move** on any move and
   watch the plan change.
4. Open the menu at the top and try **Sample: Cannot be fully fixed**.

## How it works

Stagger is plain HTML, CSS and JavaScript modules. There is no build step,
no backend, no account, no analytics and no request to any other site.

### The model

- The term is a list of *open* school days: Monday to Friday inside the
  term, minus days marked as taking no assessments.
- Each assessment has a *window*: by default up to 3 weekdays later than its
  current date, only on weekdays its class meets. Windows are counted in
  weekdays, so a holiday or an exam week uses the window up; a test set just
  before midterms cannot hop over them. An assessment marked "can't move"
  has a window of one day.
- The class sets a limit per day (default 2) and optionally per week.

### The solver

Finding the fewest moves is a **minimum-cost flow** problem
(`src/solver.js`, about 290 lines, no dependencies):

```
source ──1──▶ assessment ──▶ day ──(daily limit)──▶ week ──(weekly limit)──▶ sink
              cost 0 for its own day,          plus an "over the limit" edge
              1 move + distance otherwise      with a very large cost
```

One unit of flow per assessment. Keeping the original day costs nothing; any
other day costs one *move* plus a small term for distance. Each day passes at
most the daily limit to its week for free, and each week at most the weekly
limit to the sink. Everything beyond a limit must use an overflow edge whose
cost is larger than any possible number of moves.

The cheapest flow therefore minimises, in this order:

1. how many assessments are still over a limit (zero whenever a full fix exists),
2. how many dates change,
3. how far they move in total,
4. and, between equal plans, it prefers later to earlier.

Day limits nest inside week limits, so the network has integer optimal flows
and the cheapest flow *is* the best schedule. That is where "no smaller set
of changes works" comes from. The implementation is successive shortest
paths with a queue-based Bellman-Ford search; a term-sized board solves in
well under a millisecond.

Why not just move things by eye? Sometimes the only fix is a chain: day A is
over the limit, its one movable test can only go to day B, and B is full
until something there moves on to day C. A person (or a greedy rule) looking
for one helpful move at a time sees none and gives up. The sample board
contains exactly this case, built on purpose: Chemistry can only move to
Friday 11 June if Korean moves from that Friday to Monday.

### The rest

- `src/model.js` holds dates (all arithmetic in UTC), the calendar, the link
  codec, paste import, `.ics` export and the request text. Boards arriving
  from links or storage are treated as untrusted and sanitised; text is only
  ever written to the page as text.
- `src/app.js` renders the page. The red circles and blue arrows are SVG
  paths computed from the table's layout, with a seeded wobble so they look
  drawn by hand but are identical on every visit.
- Fonts (Archivo and Kalam) are self-hosted files under the SIL Open Font
  License.

## Evidence

### Tests

`npm test` runs 29 tests with Node's built-in runner and no dependencies.

- **Exactness.** On 2,000 random small boards the solver's cost equals the
  optimum found by exhaustive search over every combination of dates
  (69,965 schedules in total): **0 mismatches**. The random boards include
  939 that need moves, 777 with no full fix and 171 where the one-step rule
  falls short.
- Hand-written cases: no moves when none are needed, nearest day first,
  fewest moves over shortest distance, the chain, the impossible board, a
  weekly limit forcing a move into the next week.
- 200 term-sized random boards: every plan valid, never worse than the
  baseline, identical on a second run; the largest board allowed (300
  assessments, 30 weeks) solves within the time limit.
- Model: calendar and windows, each sample's expected plan, applying a plan,
  "the teacher says no", links (round trip, non-Latin text, damaged and
  hostile input), 13 date formats, spreadsheet paste, `.ics` output, request
  text.

`tests/browser-check.mjs` (optional; needs Playwright and Chrome) drives the
real page: 17 checks covering solving by keyboard, the arrow animation, locking, applying and
undoing, all three samples, the teacher check, building a board from
scratch, link sharing, a damaged link, HTML injection through a link, a
390-pixel phone screen with no sideways scrolling, reduced motion, and
accessible names on every control. It fails on any console error or any
request to another host. All 17 passed before release.

### Evaluation on simulated terms

`npm run evaluate` generates 2,000 terms per scenario and solves each one.

**These terms are synthetic.** They come from a generator whose settings I
chose by hand: 16 weeks with two exam weeks, eight subjects meeting on one
to four weekdays, three to five assessments per subject (about 32 per term),
45% of them landing in the fortnight before an exam week, 15% of dates
fixed. They show how the solver behaves on boards of realistic size. They
are **not** measurements of real schools and say nothing about how often
real classes have pile-ups.

| Scenario | Terms with something over the limit | Fully fixable | Date changes in a full fix (median / 90th pct / max) | One-step rule worse than exact |
| --- | --- | --- | --- | --- |
| Two a day, up to 3 weekdays later | 69.9% | 82.9% | 1 / 3 / 7 | 3.3% |
| Two a day, up to 3 weekdays later or earlier | 71.3% | 97.1% | 1 / 3 / 6 | 0.8% |
| Two a day and five a week, up to 3 weekdays later | 85.3% | 32.4% | 1 / 3 / 7 | 2.9% |

What this shows:

- **The ask is small.** Where a full fix existed, it needed one date change
  at the median and three or fewer in nine terms out of ten.
- **A full fix does not always exist.** With later-only windows, 17.1% of
  crowded terms could not be fully fixed, mostly because the crunch sits
  against an exam week. Allowing earlier dates lifts that to 97.1% fixable.
  A weekly limit of five on these crowded terms is mostly unreachable.
  Stagger reports this instead of hiding it.
- **A simple rule is nearly as good, most of the time.** "Make the single
  best move, repeat" matched the exact plan in 96.7% of crowded terms. In
  the other 3.3% it left a day over the limit that the exact solver cleared.
  The exact solver's real advantage is the guarantee: it can say "nothing
  smaller works" and "no full fix exists", and a rule of thumb cannot.
- **It is fast.** About 0.2 ms per term at the median and under 3 ms at
  worst on a shared two-core machine.

The exact figures from the last run are in `src/evidence.js`, which the
script writes and the page reads.

## Limitations

- **No class has used it yet.** There is no pilot and no user feedback. The
  evidence above is about the software, not about classrooms.
- **It counts, it does not weigh.** A final essay and a short quiz both
  count as one. Enter only assessments that need real preparation.
- **One class at a time.** A teacher who gives the same test to several
  classes has to keep those dates together; Stagger does not model that, so
  a move it proposes may be awkward for the teacher's other classes.
- **Windows are guesses until a teacher confirms them.** That is what the
  "can't move" button is for.
- **Limits are per day and per calendar week.** A rolling rule such as "no
  more than four in any five school days" is not supported; it would break
  the structure that makes the exact answer fast.
- **The link is the board.** Anyone with the link can read it and make their
  own edited copy; there is no shared live version and no history.
- **English interface only.**

## Roadmap

1. Try it with one real class and its teachers for a term, and record how
   many requested moves were accepted.
2. Linked classes: let a teacher tie the same test across several classes so
   they move together.
3. Weights for big and small assessments, with a mixed-integer fallback when
   the flow structure no longer applies.
4. Korean interface and import from the assessment plans schools publish.
5. A read-only "teacher view" link that opens straight at the date check.

## Run it locally

No install step.

```
git clone https://github.com/bagdoeon827-stack/stagger
cd stagger
python3 -m http.server 8771     # or any static file server
# open http://localhost:8771/
```

```
npm test            # 29 tests, Node 20 or newer, no dependencies
npm run evaluate    # cross-check and simulated terms; rewrites src/evidence.js
```

## Project layout

```
index.html            the page
src/solver.js         minimum-cost flow, scoring, brute force and baseline
src/model.js          dates, calendar, windows, link codec, import, export
src/app.js            rendering and events
src/samples.js        three invented sample boards
src/evidence.js       numbers written by the evaluation script
src/styles.css        styles
assets/               fonts, their licences, icon
tests/                unit tests, evaluation, optional browser check
```

## Sources

1. Central High School, School District of Philadelphia, "Department Testing Days" (2026-2027). https://centralhs.philasd.org/department-testing-days/
2. Mounds Park Academy, family handbook, "Tests and Projects" (updated 26 August 2019). https://www.moundsparkacademy.org/current-families/handbook/policy/5d6487deca6b5b0b98302ae8
3. Ministry of Education, Republic of Korea, policy briefing of 2 July 2025 on performance assessments (in Korean). https://m.korea.kr/news/policyNewsView.do?newsId=148945319
4. E. Mehler, "New rule allows students to move assessments when there are more than two a day; teachers manage logistics", *Common Sense* (Thomas S. Wootton High School), 23 November 2021. https://woottoncommonsense.com/11569/news/new-rule-allows-students-to-move-assessments-when-there-are-more-than-two-a-day-teachers-manage-logistics/
5. C. Gillen-O'Neel, V. W. Huynh and A. J. Fuligni, "To study or to sleep? The academic costs of extra studying at the expense of sleep", *Child Development*, 2012. Summary by UCLA Health: https://www.uclahealth.org/news/release/cramming-for-a-test-dont-do-it-say-ucla-researchers
6. American Psychological Association, press release on the survey "Stress in America: Are Teens Adopting Adults' Stress Habits?", February 2014 (survey conducted August 2013). https://www.apa.org/news/press/releases/2014/02/teen-stress

All six pages were opened and read while this project was being built. The
sample boards, class names and teacher names in the app are invented.

## How it was built

Built with an AI coding agent: the code, tests, design and writing were produced by the agent. The work was verified by the 29 automated
tests, the exhaustive cross-check of the solver, the evaluation script and
the 17-step browser check described above, all run before release.

Everything in this repository was made during the Cosmo Hacks 2026 build
window (19 December 2026 to 18 January 2027). It does not build on any
earlier project.

## Credits and licence

- Archivo by Omnibus-Type and Kalam by Indian Type Foundry, both under the
  SIL Open Font License 1.1 (`assets/archivo-LICENSE.txt`,
  `assets/kalam-LICENSE.txt`), packaged by Fontsource.
- Code: MIT License, Copyright (c) 2026 Bugeon Park. See `LICENSE`.
