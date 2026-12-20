// Sample boards. All of this is invented for demonstration: the class, the
// teachers and every date. They exist so that anyone can try Stagger in a few
// seconds without typing a term's worth of assessments first.

const MF = [0, 1, 2, 3, 4];

function board(name, opts, subjects, rows) {
  const codes = subjects.map((s) => s[0]);
  return {
    name,
    start: '2027-03-01',
    end: '2027-07-02',
    capDay: 2,
    capWeek: 0,
    flex: 3,
    back: 0,
    blocked: [
      { from: '2027-04-26', to: '2027-04-30', label: 'Midterm exams' },
      { from: '2027-05-05', to: '2027-05-05', label: 'No school' },
      { from: '2027-06-28', to: '2027-07-02', label: 'Final exams' },
    ],
    ...opts,
    subjects: subjects.map(([code, name, teacher, meets]) => ({ code, name, teacher, meets: meets || MF })),
    items: rows.map(([date, code, title, fixed], i) => ({
      id: 's' + i.toString(36),
      s: codes.indexOf(code),
      title,
      date: '2027-' + date,
      fixed: !!fixed,
    })),
  };
}

const SUBJECTS = [
  ['KOR', 'Korean', 'Ms. Han', [0, 1, 3, 4]],
  ['MATH', 'Mathematics', 'Mr. Seo', [0, 1, 2, 4]],
  ['ENG', 'English', 'Ms. Yoon', [0, 2, 3, 4]],
  ['CHEM', 'Chemistry', 'Mr. Baek', [1, 3, 4]],
  ['BIO', 'Biology', 'Ms. Moon', [0, 2, 3]],
  ['HIST', 'History', 'Mr. Jang', [1, 2, 4]],
  ['ART', 'Art', 'Ms. Ryu', [2]],
  ['PE', 'PE', 'Mr. Kwon', [1, 4]],
];

export const SAMPLES = [
  {
    key: 'june',
    label: 'A crowded term',
    note: 'Eight subjects, 29 assessments, each date set by a different teacher.',
    make: () => board('Class 2-3, April to June', { start: '2027-04-05' }, SUBJECTS, [
      ['04-06', 'PE', 'Fitness test', true],
      ['04-08', 'CHEM', 'Titration lab report'],
      ['04-13', 'MATH', 'Functions task'],
      ['04-15', 'KOR', 'Argument essay'],
      ['04-15', 'CHEM', 'Unit 2 test'],
      ['04-15', 'ENG', 'Speaking test'],
      ['04-20', 'HIST', 'Group presentation'],
      ['04-21', 'ART', 'Portfolio review', true],
      ['04-22', 'BIO', 'Cell cycle test'],
      ['05-12', 'ENG', 'Reading journal 2'],
      ['05-18', 'PE', 'Badminton skills test'],
      ['05-20', 'KOR', 'Novel discussion'],
      ['05-27', 'CHEM', 'Unit 3 test'],
      ['05-28', 'ENG', 'Persuasive essay'],
      ['05-28', 'MATH', 'Statistics project'],
      ['05-28', 'HIST', 'Research essay'],
      ['05-28', 'KOR', 'Media presentation'],
      ['05-31', 'BIO', 'Genetics practical'],
      ['06-08', 'ENG', 'Listening test'],
      ['06-08', 'PE', 'Swimming assessment', true],
      ['06-10', 'CHEM', 'Unit 4 test'],
      ['06-10', 'HIST', 'Museum visit report', true],
      ['06-10', 'KOR', 'Class debate', true],
      ['06-11', 'MATH', 'Calculus task'],
      ['06-11', 'KOR', 'Grammar test'],
      ['06-15', 'HIST', 'Timeline project'],
      ['06-15', 'PE', 'Dance performance', true],
      ['06-16', 'ART', 'Final piece', true],
      ['06-17', 'BIO', 'Ecology field report'],
    ]),
  },
  {
    key: 'week',
    label: 'A heavy week',
    note: 'No single day is over the limit, but one week holds seven assessments.',
    make: () => board('Class 2-3, weekly limit', { start: '2027-05-17', end: '2027-06-25', capWeek: 4, blocked: [] }, SUBJECTS, [
      ['05-18', 'PE', 'Badminton skills test'],
      ['05-20', 'KOR', 'Novel discussion'],
      ['05-25', 'MATH', 'Statistics project'],
      ['05-27', 'CHEM', 'Unit 3 test'],
      ['05-28', 'HIST', 'Research essay'],
      ['06-02', 'BIO', 'Genetics practical'],
      ['06-04', 'ENG', 'Reading journal 2'],
      ['06-07', 'KOR', 'Grammar test'],
      ['06-08', 'ENG', 'Listening test'],
      ['06-08', 'PE', 'Swimming assessment', true],
      ['06-09', 'ART', 'Final piece', true],
      ['06-10', 'CHEM', 'Unit 4 test'],
      ['06-10', 'HIST', 'Timeline project'],
      ['06-11', 'MATH', 'Calculus task'],
      ['06-16', 'ENG', 'Persuasive essay'],
      ['06-22', 'KOR', 'Media presentation'],
      ['06-24', 'BIO', 'Ecology field report'],
    ]),
  },
  {
    key: 'stuck',
    label: 'Cannot be fully fixed',
    note: 'Three fixed assessments share one day; Stagger says so and does what is left.',
    make: () => board('Class 1-5, a hard fortnight', { start: '2027-05-31', end: '2027-06-25', blocked: [] }, SUBJECTS, [
      ['06-08', 'ENG', 'Listening test'],
      ['06-09', 'ART', 'Final piece', true],
      ['06-09', 'MATH', 'National sample test', true],
      ['06-09', 'KOR', 'Guest-author session', true],
      ['06-10', 'CHEM', 'Unit 4 test'],
      ['06-10', 'BIO', 'Ecology field report'],
      ['06-10', 'ENG', 'Speaking test'],
      ['06-11', 'HIST', 'Timeline project'],
      ['06-11', 'MATH', 'Calculus task'],
      ['06-15', 'PE', 'Dance performance', true],
    ]),
  },
];
