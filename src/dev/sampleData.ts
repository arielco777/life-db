import { DEFAULT_CATEGORY_IDS, DEFAULT_MONEY_CATEGORY_IDS } from '@/domain/ids';
import type { NewHabit, NewTransaction, Repositories } from '@/domain/repositories';
import { addDays, addMonths, diffDays, monthOf, weekdayOf } from '@/domain/services/dates';
import type { ISODate, UUID } from '@/domain/types';
import type { PlatformService } from '@/platform/PlatformService';

/**
 * A made-up history for the test copy (DIST-7). It's written through the repositories, so it
 * follows today's rules, and is the same every time for the same day. Only ever loaded with a
 * dynamic import from the test copy's Settings → About.
 */

const DAYS = 365;

/** Nothing the user could have added is there (default categories don't count). */
export async function isNotebookEmpty(repos: Repositories): Promise<boolean> {
  const found = await Promise.all([
    repos.habits.list({ includeArchived: true }),
    repos.goals.list(),
    repos.events.list(),
    repos.duties.list(),
    repos.accounts.list({ includeArchived: true }),
    repos.tags.list(),
    repos.aiChats.list(),
    repos.journal.list({}, { limit: 1 }).then((page) => page.entries),
  ]);
  return found.every((rows) => rows.length === 0);
}

/** Numbers from 0 to 1, the same sequence every time (mulberry32). */
function seededRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Oldest first: title, text and tag. Several describe a feeling without naming it (too much to
 * do, being worn out, missing someone), to try search by meaning with (SEM-5).
 */
export const JOURNAL: readonly [title: string, body: string, tag?: string][] = [
  ['A fresh notebook', 'Starting to write things down again. Small and regular beats long and rare.'],
  [
    'First run in months',
    'Ten slow minutes along the canal. My legs complained, but I came home smiling.',
    'running',
  ],
  [
    'Too many tabs open',
    'Everything at work landed at once. I kept thinking there was too much to do and no order to do it in.',
    'work',
  ],
  ['Soup weather', 'Made leek and potato soup with Mum’s recipe and froze half of it.', 'cooking'],
  [
    'Call with Dana',
    'We talked for two hours and it felt like ten minutes. I should ring more often.',
    'friends',
  ],
  [
    'Up at three again',
    'Lay there listening to the radiator tick. Got up, read a bit, and dozed off around five.',
    'sleep',
  ],
  ['The shelf is up', 'Only one extra hole in the wall. It’s even level, more or less.', 'home'],
  [
    'Presentation done',
    'My hands shook for the first slide and then it was fine. People asked good questions.',
    'work',
  ],
  ['Quiet Sunday', 'Nothing planned and nothing done. It was exactly what I needed.'],
  ['Rain all week', 'Walked in it anyway. The park was empty except for one very happy dog.', 'outdoors'],
  [
    'Deadline moved up',
    'Two weeks became one. I skipped lunch and still didn’t get to the end of the list.',
    'work',
  ],
  ['Pottery class', 'My bowl looks like a hat. Signed up for four more weeks.', 'creative'],
  ['New running shoes', 'Three kilometres without stopping for the first time.', 'running'],
  [
    'Grandpa’s watch',
    'Found it in the drawer and wound it up. The kitchen was very still for a while.',
    'family',
  ],
  ['Budget evening', 'Went through every subscription and cancelled two I’d forgotten about.', 'money'],
  [
    'Can’t switch off',
    'Closed the laptop at nine, but my head carried on with the meeting until midnight.',
    'work',
  ],
  ['Market morning', 'Bought far too many tomatoes. Sauce for the whole month.', 'cooking'],
  [
    'Sam’s birthday',
    'Twelve of us around a table for six. We laughed until the neighbours knocked.',
    'friends',
  ],
  ['A slow day', 'Heavy arms, heavy eyes. I sat down after breakfast and didn’t want to get up.', 'health'],
  [
    'Phone in the hall',
    'Left it outside the bedroom. Slept right through for the first time this month.',
    'sleep',
  ],
  ['The long loop', 'Five kilometres. I stopped to look at the herons, and that’s allowed.', 'running'],
  ['Said no', 'Turned down the extra project. I expected an argument and got a nod.', 'work'],
  ['Bread, attempt four', 'Finally a proper crust. The secret was simply waiting longer.', 'cooking'],
  [
    'Weekend by the sea',
    'Cold water, hot chips, sand in everything. I didn’t think about work once.',
    'travel',
  ],
  ['Back to it', 'Two hundred emails. I answered ten, and closed the lid.', 'work'],
  ['Argument with Alex', 'We both said more than we meant. The flat is very quiet tonight.', 'family'],
  ['Made up', 'Alex brought coffee and we talked it through. Lighter now.', 'family'],
  ['Library card', 'Came home with three novels and no idea when I’ll read them.', 'reading'],
  ['Dentist', 'No holes. Unreasonably proud.', 'health'],
  [
    'Everything needs me',
    'The boiler, the invoice, Mum’s forms and the release. I stood in the kitchen and couldn’t pick one.',
    'home',
  ],
  ['Wrote a list', 'Got it all onto paper. Half of it could wait, and the rest looked possible.'],
  ['Garden day', 'Planted beans and got sunburnt. Worth it.', 'outdoors'],
  ['Finished the novel', 'Stayed up for the last hundred pages. I miss the characters already.', 'reading'],
  ['Team lunch', 'Learned that Priya used to be a trapeze artist. Nobody tells you these things.', 'work'],
  ['Skipped the run', 'It was raining, then it wasn’t, and I still didn’t go.', 'running'],
  ['Mum’s visit', 'She rearranged the cupboards. They’re better now, which is annoying.', 'family'],
  ['A good hour', 'Phone off, door shut, one problem. I looked up and it was dark.', 'work'],
  ['Knee is sore', 'Walking instead of running this week. Trying to be patient about it.', 'health'],
  [
    'Old photos',
    'Found the ones from the lake house. I’d give a lot for one more of those evenings.',
    'family',
  ],
  ['Concert', 'Front row by accident. My ears are still ringing and I don’t mind.', 'friends'],
  ['Paid off the card', 'Watched the number go to zero and refreshed the page twice.', 'money'],
  [
    'Nothing left by Friday',
    'Said yes to everything all week and now I can hardly hold a conversation.',
    'work',
  ],
  ['Slept in', 'Ten hours. The world is a kinder place.', 'sleep'],
  ['Kayaking', 'Went in circles for a while, then found the rhythm. Arms like jelly.', 'outdoors'],
  [
    'Talked to my manager',
    'Told her the workload isn’t sustainable. She listened, and we moved two things to next month.',
    'work',
  ],
  ['Pasta with friends', 'Flour on every surface. Sam’s ravioli burst, and we ate them anyway.', 'cooking'],
  ['Running again', 'The knee held. Two kilometres, very gentle.', 'running'],
  ['Heat wave', 'Too hot to think. Lay on the floor with a fan and a podcast.', 'home'],
  ['Night train', 'Woke up in another country. The mountains were pink.', 'travel'],
  ['Hut to hut', 'Six hours uphill. I was afraid on the ridge and glad about it afterwards.', 'travel'],
  ['Home with laundry', 'The holiday is a pile on the bathroom floor now. A nice pile.', 'travel'],
  ['First day back', 'Everyone asked how it was, and I showed the same three photos.', 'work'],
  ['Learning chords', 'Three chords and very sore fingertips. The neighbours have been polite.', 'creative'],
  ['Dana moved away', 'Helped load the van. Walked home past her window without meaning to.', 'friends'],
  ['Mornings are mine', 'Coffee, notebook, no phone. Twenty minutes, and the day starts softer.'],
  ['Eight kilometres', 'Longest yet. I sang the last bit out loud.', 'running'],
  ['Release week', 'Messages from all sides and a build that wouldn’t pass. I forgot to eat twice.', 'work'],
  ['It shipped', 'Cake at four. I went home early and nobody minded.', 'work'],
  ['Letter to Grandpa', 'He won’t read it, but I wanted to tell him about the mountains.', 'family'],
  ['Looking back', 'Read this notebook from the start. More good days than I remembered.'],
];

/** Fills an empty test copy. Refuses in the real app, and when there's already anything. */
export async function fillWithSampleData(
  repos: Repositories,
  platform: Pick<PlatformService, 'isTestCopy'>,
  today: ISODate,
): Promise<void> {
  if (!(await platform.isTestCopy())) throw new Error('Made-up data is only for the test copy.');
  if (!(await isNotebookEmpty(repos))) throw new Error('This test copy already has data.');
  const first = addDays(today, -(DAYS - 1));
  const habits = await addHabits(repos, first, today);
  await addJournal(repos, first, today);
  const savings = await addMoney(repos, today);
  await addGoals(repos, today, habits, savings);
}

async function addHabits(repos: Repositories, first: ISODate, today: ISODate) {
  const category = DEFAULT_CATEGORY_IDS;
  const create = (habit: NewHabit) => repos.habits.create({ startDate: first, ...habit });
  const sleep = await create({
    name: 'Sleep',
    type: 'duration',
    target: { value: 450, op: 'at_least', period: 'day' },
    categoryId: category.health,
  });
  const mood = await create({
    name: 'Mood',
    type: 'rating',
    ratingScale: { min: 1, max: 10 },
    categoryId: category.personal,
  });
  const run = await create({
    name: 'Run',
    type: 'duration',
    target: { value: 90, op: 'at_least', period: 'week' },
    frequency: { type: 'times_per_week', count: 3 },
    categoryId: category.health,
  });
  const read = await create({
    name: 'Read',
    type: 'boolean',
    frequency: { type: 'daily' },
    categoryId: category.learning,
  });
  const water = await create({
    name: 'Water',
    type: 'number',
    unit: 'glasses',
    target: { value: 6, op: 'at_least', period: 'day' },
    categoryId: category.health,
  });
  const coffee = await create({
    name: 'Coffee',
    type: 'number',
    unit: 'cups',
    target: { value: 2, op: 'at_most', period: 'day' },
    categoryId: category.health,
  });

  const random = seededRandom(1);
  const set = (habitId: UUID, date: ISODate, value: number) => repos.entries.set(habitId, date, value);
  for (let i = 0; i < DAYS; i++) {
    const date = addDays(first, i);
    const day = weekdayOf(date);
    const weekend = day === 'sat' || day === 'sun';
    const ran = (day === 'tue' || day === 'thu' || day === 'sun') && random() < 0.75;
    const cups = 1 + Math.floor(random() * 3);
    // Longer sleep at weekends and in the second half of the year, shorter after more coffee.
    const slept = Math.round(
      405 + (weekend ? 50 : 0) + (i > DAYS / 2 ? 25 : 0) - (cups - 1) * 15 + (random() - 0.5) * 90,
    );
    // A better mood after sleep and a run, so Connections has something to find.
    const felt = 5.5 + (slept - 430) / 45 + (ran ? 1.2 : 0) + (random() - 0.5) * 2;
    // Some days aren't logged, and today only has its morning so far.
    if (random() < 0.93) await set(sleep.id, date, slept);
    if (date === today) continue;
    if (random() < 0.9) await set(mood.id, date, Math.min(10, Math.max(1, Math.round(felt))));
    if (ran) await set(run.id, date, 20 + Math.round((i / DAYS) * 20 + random() * 10));
    if (random() < 0.6) await set(read.id, date, 1);
    if (random() < 0.85) await set(water.id, date, 4 + Math.floor(random() * 5));
    if (random() < 0.85) await set(coffee.id, date, cups);
  }
  return { run: run.id, read: read.id };
}

async function addJournal(repos: Repositories, first: ISODate, today: ISODate) {
  const span = diffDays(first, today);
  for (const [i, [title, body, tag]] of JOURNAL.entries()) {
    const entryDate = addDays(first, Math.round((i * span) / (JOURNAL.length - 1)));
    const tagIds = tag ? [(await repos.tags.getOrCreate(tag)).id] : [];
    await repos.journal.create({ entryDate, title, body, tagIds });
  }
}

/** Two accounts with this month so far and the five before it. */
async function addMoney(repos: Repositories, today: ISODate): Promise<UUID> {
  const category = DEFAULT_MONEY_CATEGORY_IDS;
  const thisMonth = monthOf(today);
  const start = `${addMonths(thisMonth, -5)}-01`;
  const checking = await repos.accounts.create({
    name: 'Checking',
    kind: 'checking',
    openingBalanceCents: 240_000,
    openingDate: start,
  });
  const savings = await repos.accounts.create({
    name: 'Savings',
    kind: 'savings',
    openingBalanceCents: 500_000,
    openingDate: start,
  });

  const random = seededRandom(2);
  const between = (from: number, to: number) => Math.round(from + random() * (to - from));
  const add = async (month: string, day: number, input: Omit<NewTransaction, 'date' | 'accountId'>) => {
    const date = `${month}-${String(day).padStart(2, '0')}`;
    if (date <= today) await repos.transactions.create({ ...input, date, accountId: checking.id });
  };
  for (let back = 5; back >= 0; back--) {
    const month = addMonths(thisMonth, -back);
    const expense = (day: number, categoryId: UUID, description: string, amountCents: number) =>
      add(month, day, { type: 'expense', categoryId, description, amountCents });
    await add(month, 1, {
      type: 'income',
      categoryId: category.salary,
      description: 'Salary',
      amountCents: 320_000,
    });
    await expense(2, category.housing, 'Rent', 120_000);
    await add(month, 3, {
      type: 'transfer',
      toAccountId: savings.id,
      description: 'To savings',
      amountCents: 40_000,
    });
    await expense(5, category.utilities, 'Electricity', between(6_000, 9_500));
    for (const day of [4, 11, 18, 25])
      await expense(day, category.groceries, 'Groceries', between(7_000, 12_000));
    for (const day of [7, 15, 23])
      await expense(day, category.diningOut, 'Dinner out', between(2_500, 6_500));
    await expense(9, category.transport, 'Train pass', 6_500);
    await expense(20, category.shopping, 'Clothes', between(3_000, 11_000));
  }
  await repos.budgets.set(category.groceries, monthOf(start), 40_000, false);
  await repos.budgets.set(category.diningOut, monthOf(start), 12_000, false);
  return savings.id;
}

async function addGoals(
  repos: Repositories,
  today: ISODate,
  habits: { run: UUID; read: UUID },
  savingsAccount: UUID,
) {
  const race = await repos.goals.create({
    title: 'Run a 10 km race',
    description: 'Slow is fine, as long as I finish.',
    categoryId: DEFAULT_CATEGORY_IDS.health,
    startDate: addDays(today, -200),
    targetDate: addDays(today, 60),
    habitIds: [habits.run],
  });
  for (const [title, done] of [
    ['Run 3 km without stopping', true],
    ['Run 5 km', true],
    ['Run 8 km', true],
    ['Sign up for a race', false],
    ['Run the race', false],
  ] as const) {
    const milestone = await repos.goals.addMilestone(race.id, { title });
    if (done) await repos.goals.setMilestoneDone(milestone.id, true);
  }
  await repos.goals.create({
    title: 'Read 20 books',
    categoryId: DEFAULT_CATEGORY_IDS.learning,
    progressMode: 'numeric',
    progressCurrent: 13,
    progressTarget: 20,
    progressUnit: 'books',
    startDate: addDays(today, -250),
    targetDate: addDays(today, 115),
    habitIds: [habits.read],
  });
  await repos.goals.create({
    title: 'Save for a long trip',
    categoryId: DEFAULT_CATEGORY_IDS.money,
    progressMode: 'account',
    progressTarget: 10_000,
    accountIds: [savingsAccount],
    startDate: `${addMonths(monthOf(today), -5)}-01`,
    targetDate: addDays(today, 240),
  });
}
