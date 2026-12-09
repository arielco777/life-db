// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes, useLocation } from 'react-router-dom';
import { AnalyticsPage } from './AnalyticsPage';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';
import { addDays, eachDay } from '@/domain/services/dates';

type Repos = Awaited<ReturnType<typeof setup>>['repos'];

const TODAY = '2026-08-31';
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 31, 12, 0) }));
afterEach(() => vi.useRealTimers());

function Where() {
  const l = useLocation();
  return <output aria-label="url">{l.pathname + l.search}</output>;
}
const url = () => new URLSearchParams(screen.getByLabelText('url').textContent!.split('?')[1] ?? '');

/** The last 90 days (the tab's default period): June 3 – August 31, 2026. */
const DAYS = eachDay({ from: addDays(TODAY, -89), to: TODAY });
let ids: { exercise: string; mood: string; reading: string; stressed: string };

/**
 * Exercise on every other day, and Mood 8 on those days, 6 on the others: one strong pair.
 * Reading every third day is unrelated to both; a Vacation covers the first 20 days (no
 * difference); five journal days are tagged #stressed (not enough data).
 */
async function seed(repos: Repos) {
  await repos.settings.set('date_format', 'yyyy-MM-dd');
  const exercise = await repos.habits.create({ name: 'Exercise', type: 'boolean', startDate: '2026-01-01' });
  const mood = await repos.habits.create({
    name: 'Mood',
    type: 'rating',
    ratingScale: { min: 1, max: 10 },
    startDate: '2026-01-01',
  });
  const reading = await repos.habits.create({ name: 'Reading', type: 'boolean', startDate: '2026-01-01' });
  for (const [i, d] of DAYS.entries()) {
    if (i % 2 === 0) await repos.entries.set(exercise.id, d, 1);
    await repos.entries.set(mood.id, d, i % 2 === 0 ? 8 : 6);
    if (i % 3 === 0) await repos.entries.set(reading.id, d, 1);
  }
  await repos.events.create({ name: 'Vacation', startDate: DAYS[0]!, endDate: DAYS[19]! });
  const stressed = await repos.tags.getOrCreate('stressed');
  for (const d of DAYS.slice(0, 5))
    await repos.journal.create({ entryDate: d, body: 'busy', tagIds: [stressed.id] });
  ids = { exercise: exercise.id, mood: mood.id, reading: reading.id, stressed: stressed.id };
}

async function open(route: string) {
  return renderWithApp(
    async ({ repos }) => {
      await seed(repos);
      return (
        <main>
          <Routes>
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="/habits/:id" element={<p>Habit page</p>} />
          </Routes>
          <Where />
        </main>
      );
    },
    { route },
  );
}

const compareSection = () => screen.getByRole('region', { name: 'Compare' });

describe('Connections tab (tasks 37.1–37.5, CORR-6..9)', () => {
  it('sits after Overview, defaults to the last 90 days without writing it, and says it is not a cause', async () => {
    const { user } = await open('/analytics');
    await waitFor(() =>
      expect(screen.getAllByRole('tab').map((t) => t.textContent)).toContain('Connections'),
    );
    expect(
      screen
        .getAllByRole('tab')
        .map((t) => t.textContent)
        .slice(0, 2),
    ).toEqual(['Overview', 'Connections']);
    await user.click(screen.getByRole('tab', { name: 'Connections' }));
    expect(document.querySelector('.period-label')).toHaveTextContent('06-03 – 2026-08-31');
    expect(url().has('period')).toBe(false);
    expect(
      screen.getByText(
        'A connection means two things tend to happen together. It doesn’t prove one causes the other.',
      ),
    ).toBeInTheDocument();
    // Other tabs keep their own default: the month.
    await user.click(screen.getByRole('tab', { name: 'Habits' }));
    expect(document.querySelector('.period-label')).toHaveTextContent('August 2026');
  });

  it('lists the strongest connections in plain sentences, with habit links and Compare →', async () => {
    const { user } = await open('/analytics?tab=connections');
    const items = await within(
      await screen.findByRole('region', { name: 'Strongest connections' }),
    ).findAllByRole('listitem');
    // One per pair: Mood ↔ Exercise once, at its strongest (Mood as the factor, same day).
    expect(items.map((li) => li.textContent)).toEqual([
      'On days Mood was above 7, you did Exercise on 100% of scheduled days, compared with 0% on other days (45 vs 45 days). Compare →',
    ]);
    expect(within(items[0]!).getByRole('link', { name: 'Mood' })).toHaveAttribute(
      'href',
      `/habits/${ids.mood}`,
    );
    expect(within(items[0]!).getByRole('link', { name: 'Exercise' })).toHaveAttribute(
      'href',
      `/habits/${ids.exercise}`,
    );

    await user.click(within(items[0]!).getByRole('link', { name: 'Compare Mood and Exercise' }));
    expect(url().get('when')).toBe(`habit:${ids.mood}`);
    expect(url().get('look')).toBe(ids.exercise);
    expect(url().get('lag')).toBe('0');
    const section = compareSection();
    expect(within(section).getByLabelText('When')).toHaveValue(`habit:${ids.mood}`);
    expect(within(section).getByLabelText('Look at')).toHaveValue(ids.exercise);
    expect(within(section).getByText(/^On days/).textContent).toBe(
      'On days Mood was above 7, you did Exercise on 100% of scheduled days, compared with 0% on other days (45 vs 45 days).',
    );
    // The bars carry their numbers as text (NFR-29).
    const bars = within(section)
      .getAllByRole('definition')
      .map((d) => d.textContent);
    expect(bars).toEqual(['100% · 45 days', '0% · 45 days']);
    expect(
      within(section)
        .getByText(/^Connection$/)
        .closest('p'),
    ).toHaveTextContent('Connection · a difference of 100 points');
  });

  it('Compare: grouped choices, the self-pair excluded, the three verdicts, choices in the URL', async () => {
    const { user } = await open('/analytics?tab=connections');
    const section = compareSection();
    const when = within(section).getByLabelText('When');
    await waitFor(() => expect(when).toBeEnabled());
    expect(within(section).getByText('Pick what to compare.')).toBeInTheDocument();
    expect([...when.querySelectorAll('optgroup')].map((g) => g.label)).toEqual([
      'Habits',
      'Events',
      'Journal tags',
    ]);
    expect(within(when).getByRole('option', { name: 'Vacation' })).toBeInTheDocument();
    expect(within(when).getByRole('option', { name: '#stressed' })).toBeInTheDocument();

    await user.selectOptions(when, `habit:${ids.reading}`);
    const look = within(section).getByLabelText('Look at');
    expect(within(look).queryByRole('option', { name: 'Reading' })).toBeNull();
    await user.selectOptions(look, ids.mood);
    expect(
      within(section)
        .getByText(/No clear connection/)
        .closest('p'),
    ).toHaveTextContent('No clear connection · a difference of 0% of the scale');
    expect(url().get('when')).toBe(`habit:${ids.reading}`);
    expect(url().get('look')).toBe(ids.mood);

    // Next day: Exercise on even days, so the next day's Mood is 6, against 8.
    await user.selectOptions(when, `habit:${ids.exercise}`);
    await user.selectOptions(within(section).getByLabelText('Timing'), 'Next day');
    expect(url().get('lag')).toBe('1');
    expect(within(section).getByText(/^The day after/).textContent).toMatch(
      /^The day after you did Exercise, Mood averaged 6, compared with 8 on other days/,
    );

    await user.selectOptions(when, `tag:${ids.stressed}`);
    await user.selectOptions(within(section).getByLabelText('Timing'), 'Same day');
    expect(
      within(section)
        .getByText(/Not enough data/)
        .closest('p'),
    ).toHaveTextContent('Not enough data · 5 and 0 days, 14 needed on each side');

    // Picking the Look at habit as When clears Look at.
    await user.selectOptions(when, `habit:${ids.mood}`);
    expect(within(section).getByLabelText('Look at')).toHaveValue('');
  });

  it('asks for at least 4 weeks on a shorter period', async () => {
    await open('/analytics?tab=connections&period=week&from=2026-08-24');
    expect(
      await screen.findByText('Pick a period of at least 4 weeks to look for connections.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Strongest connections' })).toBeNull();
  });

  it('says so when nothing qualifies', async () => {
    // Early 2026: the habits exist but nothing is logged yet, so nothing can be compared.
    await open('/analytics?tab=connections&period=custom&from=2026-01-01&to=2026-03-31');
    const list = await screen.findByRole('region', { name: 'Strongest connections' });
    expect(await within(list).findByText('No clear connections in this period.')).toBeInTheDocument();
  });

  it('a stale or unknown choice in the URL falls back to the empty state', async () => {
    await open('/analytics?tab=connections&when=habit:gone&look=nope&lag=9');
    const section = compareSection();
    await waitFor(() => expect(within(section).getByLabelText('When')).toBeEnabled());
    expect(within(section).getByText('Pick what to compare.')).toBeInTheDocument();
    expect(within(section).getByLabelText('Timing')).toHaveValue('0');
  });

  it('passes axe with a comparison shown', async () => {
    const { user } = await open('/analytics?tab=connections');
    await within(await screen.findByRole('region', { name: 'Strongest connections' })).findAllByRole(
      'listitem',
    );
    const section = compareSection();
    await user.selectOptions(within(section).getByLabelText('When'), 'event:vacation');
    await user.selectOptions(within(section).getByLabelText('Look at'), ids.mood);
    expect(within(section).getAllByRole('definition')).toHaveLength(2);
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual(
      [],
    );
  });
});
