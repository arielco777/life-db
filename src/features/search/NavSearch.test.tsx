// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { useLocation } from 'react-router-dom';
import { renderWithApp } from '../../../tests/render';
import type { setup } from '../../../tests/helpers';
import { App } from '@/app/App';
import { DEFAULT_CATEGORY_IDS } from '@/domain/ids';

vi.mock('@/app/startup', () => ({ afterInteractive: () => {}, markInteractive: () => {} }));

type Ctx = Awaited<ReturnType<typeof setup>>;

function windowWidth(narrow: boolean) {
  window.matchMedia = ((media: string) => ({
    matches: narrow,
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}
const original = window.matchMedia;
afterEach(() => {
  window.matchMedia = original;
});

function Where() {
  const l = useLocation();
  return <output aria-label="url">{l.pathname}</output>;
}

/** Health: a habit, a goal and an entry. Learning: an entry about French. Untagged: a trip. */
async function seed({ repos }: Ctx) {
  const { health, learning } = DEFAULT_CATEGORY_IDS;
  await repos.habits.create({ name: 'Swim', type: 'boolean', startDate: '2026-01-01', categoryId: health });
  await repos.goals.create({ title: 'Run a 10k', categoryId: health });
  await repos.journal.create({
    entryDate: '2026-08-10',
    body: 'Swam in the sea\nIt was cold',
    categoryId: health,
  });
  await repos.journal.create({ entryDate: '2026-08-12', body: 'French class', categoryId: learning });
  await repos.events.create({ name: 'Trip to the sea', startDate: '2026-07-01' });
}

async function open(route = '/journal', more?: (ctx: Ctx) => Promise<unknown>) {
  const app = await renderWithApp(
    async (ctx) => {
      await ctx.repos.settings.set('onboarding.completed', true);
      await ctx.repos.settings.set('date_format', 'yyyy-MM-dd');
      await seed(ctx);
      await more?.(ctx);
      return (
        <>
          <App />
          <Where />
        </>
      );
    },
    { route },
  );
  await screen.findByRole('heading', { level: 1 });
  return app;
}

const box = () => screen.getByRole('combobox', { name: 'Search' });
const results = () => screen.getByRole('listbox', { name: 'Search results' });
const groupNames = () =>
  within(results())
    .queryAllByRole('group')
    .map((g) => g.firstElementChild!.textContent);
const optionTitles = (group: string) =>
  within(within(results()).getByRole('group', { name: new RegExp(`^${group}`) }))
    .getAllByRole('option')
    .map((o) => o.firstElementChild?.textContent ?? o.textContent);

describe('grouped navigation (task 33.1, NAV-9, NAV-10)', () => {
  it('groups the links under Days, Plan, Write, Money and Review, Settings at the foot, no Search link', async () => {
    windowWidth(false);
    await open();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    const groups = within(nav).getAllByRole('group');
    expect(
      groups.map((g) => [
        g.getAttribute('aria-labelledby') &&
          document.getElementById(g.getAttribute('aria-labelledby')!)!.textContent,
        ...within(g)
          .getAllByRole('link')
          .map((l) => l.querySelector('.nav-label')!.textContent),
      ]),
    ).toEqual([
      ['Days', 'Today', 'Month', 'Duties'],
      ['Plan', 'Habits', 'Goals'],
      ['Write', 'Journal', 'Events'],
      ['Money', 'Money'],
      ['Review', 'Analytics', 'Timeline', 'Ask'],
    ]);
    expect(nav.querySelector('.nav-bottom')).toHaveTextContent('Settings');
    expect(within(nav).queryByRole('link', { name: /Search/ })).toBeNull();
    // The search box sits under the app's name, above the groups.
    expect(box().compareDocumentPosition(groups[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the drawer shows the same groups (NAV-10)', async () => {
    windowWidth(true);
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: /^Menu/ }));
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(
      within(nav)
        .getAllByRole('group')
        .map((g) => g.querySelector('.nav-group-title')!.textContent),
    ).toEqual(['Days', 'Plan', 'Write', 'Money', 'Review']);
    const review = within(nav).getAllByRole('group').at(-1)!;
    expect(
      within(review)
        .getAllByRole('link')
        .map((l) => l.querySelector('.nav-label')!.textContent),
    ).toEqual(['Analytics', 'Timeline', 'Ask']);
  });
});

describe('search in the navigation (tasks 33.3–33.5, SRCH-6..11)', () => {
  it('typing opens results beside the navigation, grouped, with counts and highlights (SRCH-7)', async () => {
    windowWidth(false);
    const { user } = await open();
    expect(box()).toHaveAttribute('aria-expanded', 'false');
    await user.type(box(), 'sea');
    await waitFor(() => expect(groupNames()).toEqual(['Journal · 1', 'Events · 1']));
    expect(box()).toHaveAttribute('aria-expanded', 'true');
    expect(within(results()).getAllByText('sea', { selector: 'mark' })).toHaveLength(2);
    expect(optionTitles('Events')).toEqual(['Trip to the sea']);
  });

  it('↓ moves into the results and Enter opens one, closing the results (SRCH-7)', async () => {
    windowWidth(false);
    const { user } = await open();
    await user.type(box(), 'sea');
    await waitFor(() => expect(groupNames()).toHaveLength(2));
    await user.keyboard('{ArrowDown}{ArrowDown}');
    const active = document.getElementById(box().getAttribute('aria-activedescendant')!)!;
    expect(active).toHaveAttribute('aria-selected', 'true');
    expect(active).toHaveTextContent('Trip to the sea');
    await user.keyboard('{Enter}');
    expect(screen.getByLabelText('url')).toHaveTextContent(/^\/events\/[\w-]+$/);
    expect(box()).toHaveAttribute('aria-expanded', 'false');
    // The search stays (SRCH-11): focusing the box shows the same list again.
    expect(box()).toHaveValue('sea');
    await user.click(box());
    expect(box()).toHaveAttribute('aria-expanded', 'true');
    expect(groupNames()).toEqual(['Journal · 1', 'Events · 1']);
  });

  it('Escape closes the results first, then clears the text; a click outside closes them', async () => {
    windowWidth(false);
    const { user } = await open();
    await user.type(box(), 'sea');
    await waitFor(() => expect(box()).toHaveAttribute('aria-expanded', 'true'));
    await user.keyboard('{Escape}');
    expect(box()).toHaveAttribute('aria-expanded', 'false');
    expect(box()).toHaveValue('sea');
    await user.keyboard('{Escape}');
    expect(box()).toHaveValue('');

    await user.type(box(), 'sea');
    await waitFor(() => expect(box()).toHaveAttribute('aria-expanded', 'true'));
    fireEvent.mouseDown(screen.getByRole('main'));
    expect(box()).toHaveAttribute('aria-expanded', 'false');
  });

  it('a filter alone lists its records, newest first; typing narrows them (SRCH-8..10)', async () => {
    windowWidth(false);
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    const filters = screen.getByRole('group', { name: 'Search filters' });
    await user.selectOptions(within(filters).getByLabelText('Category'), 'Health');
    expect(screen.getByRole('button', { name: 'Filters, 1 active' })).toBeInTheDocument();
    await waitFor(() => expect(groupNames()).toEqual(['Journal · 1', 'Habits · 1', 'Goals · 1']));
    expect(optionTitles('Journal')).toEqual(['2026-08-10']);
    // A browsed record shows its first line, not a highlighted snippet.
    expect(within(results()).getByText('Swam in the sea')).toBeInTheDocument();
    // Closing the filters keeps them.
    await user.click(screen.getByRole('button', { name: 'Filters, 1 active' }));
    expect(screen.queryByRole('group', { name: 'Search filters' })).toBeNull();
    await user.type(box(), 'swim');
    await waitFor(() => expect(groupNames()).toEqual(['Habits · 1']));
    // Clear filters, then the text: nothing left, the results close.
    await user.click(screen.getByRole('button', { name: 'Filters, 1 active' }));
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument();
    await user.clear(box());
    expect(box()).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows 20 per group, then Show more (SRCH-9)', async () => {
    windowWidth(false);
    const { user } = await open('/journal', async ({ repos }) => {
      for (let d = 1; d <= 25; d++)
        await repos.journal.create({
          entryDate: `2026-05-${String(d).padStart(2, '0')}`,
          body: `Day ${d}`,
          categoryId: DEFAULT_CATEGORY_IDS.work,
        });
    });
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    await user.selectOptions(screen.getByLabelText('Category'), 'Work');
    await waitFor(() => expect(groupNames()).toEqual(['Journal · 25']));
    expect(optionTitles('Journal')).toHaveLength(21); // 20 and "Show more"
    await user.click(within(results()).getByRole('option', { name: 'Show more journal entries' }));
    await waitFor(() => expect(optionTitles('Journal')).toHaveLength(25));
    expect(optionTitles('Journal').at(-1)).toBe('2026-05-01');
  });

  it('Ctrl/Cmd+K focuses the box (SRCH-6)', async () => {
    windowWidth(false);
    const { user } = await open('/journal');
    await user.keyboard('{Control>}k{/Control}');
    expect(box()).toHaveFocus();
  });

  it('old /search links open Today with the box focused', async () => {
    windowWidth(false);
    await open('/search');
    expect(screen.getByLabelText('url')).toHaveTextContent('/day');
    await waitFor(() => expect(box()).toHaveFocus());
  });

  it('on narrow windows the results replace the drawer’s links, with Back to menu (SRCH-7)', async () => {
    windowWidth(true);
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: /^Menu/ }));
    const nav = screen.getByRole('navigation', { name: 'Main' });
    await user.type(within(nav).getByRole('combobox', { name: 'Search' }), 'sea');
    await waitFor(() => expect(groupNames()).toHaveLength(2));
    expect(within(nav).queryByRole('link', { name: /Today/ })).toBeNull();
    await user.click(within(nav).getByRole('button', { name: /Back to menu/ }));
    expect(within(nav).getByRole('link', { name: /Today/ })).toBeInTheDocument();
    expect(within(nav).getByRole('combobox', { name: 'Search' })).toHaveValue('sea');
    // Choosing a result opens it and closes the drawer.
    await user.click(within(nav).getByRole('combobox', { name: 'Search' }));
    await user.click(within(results()).getByRole('option', { name: /Trip to the sea/ }));
    expect(screen.getByLabelText('url')).toHaveTextContent(/^\/events\//);
    expect(screen.getByRole('button', { name: /^Menu/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('passes axe with the filters and results open', async () => {
    windowWidth(false);
    const { user } = await open();
    await user.type(box(), 'sea');
    await waitFor(() => expect(groupNames()).toHaveLength(2));
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual(
      [],
    );
  });
});
