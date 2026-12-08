// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { App } from './App';
import type { setup } from '../../tests/helpers';
import { renderWithApp } from '../../tests/render';

vi.mock('@/app/startup', () => ({ afterInteractive: () => {}, markInteractive: () => {} }));

/** A window that is narrow or wide, and can be resized (V1.7 design §2.1). */
function windowWidth(narrow: boolean) {
  let matches = narrow;
  const listeners = new Set<() => void>();
  window.matchMedia = ((media: string) => ({
    get matches() {
      return matches;
    },
    media,
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  })) as unknown as typeof window.matchMedia;
  return {
    resize(toNarrow: boolean) {
      matches = toNarrow;
      act(() => listeners.forEach((l) => l()));
    },
  };
}

const original = window.matchMedia;
afterEach(() => {
  window.matchMedia = original;
  vi.useRealTimers();
});

async function open(route = '/journal', seed?: (ctx: Awaited<ReturnType<typeof setup>>) => Promise<unknown>) {
  const app = await renderWithApp(
    async (ctx) => {
      await ctx.repos.settings.set('onboarding.completed', true);
      await seed?.(ctx);
      return <App />;
    },
    { route },
  );
  await screen.findByRole('heading', { level: 1 });
  return app;
}

const menu = () => screen.getByRole('button', { name: /^Menu/ });
const drawer = () => screen.getByRole('navigation', { name: 'Main' });

describe('navigation drawer on narrow windows (task 25.5)', () => {
  it('replaces the bottom bar with a top bar naming the section; the drawer starts closed (NAV-1..3)', async () => {
    windowWidth(true);
    await open('/journal');
    expect(document.querySelector('.topbar-title')).toHaveTextContent('Journal');
    expect(menu()).toHaveAttribute('aria-expanded', 'false');
    // Closed: hidden from assistive technology, so no navigation landmark is exposed.
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
    expect(screen.getByRole('main')).not.toHaveAttribute('inert');
  });

  it('opens with focus on the current section, keeps Tab inside, and makes the page inert (NAV-4, NAV-6, NAV-8)', async () => {
    windowWidth(true);
    const { user } = await open('/journal');
    await user.click(menu());
    expect(menu()).toHaveAttribute('aria-expanded', 'true');
    const current = within(drawer()).getByRole('link', { name: 'Journal' });
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(current).toHaveFocus();
    expect(document.querySelector('main')).toHaveAttribute('inert');
    // Everything the sidebar holds: the app name and every section.
    expect(within(drawer()).getByText('Life DB')).toBeInTheDocument();
    expect(
      within(drawer())
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual(expect.arrayContaining(['◉Today', '☑Duties', '⚙Settings']));
    // Tab from the last control wraps to the first (✕).
    within(drawer()).getAllByRole('link').at(-1)!.focus();
    await user.tab();
    expect(within(drawer()).getByRole('button', { name: 'Close menu' })).toHaveFocus();
  });

  it('closes on Escape, ✕ and the dimmed page, returning focus to the menu button (NAV-5, NAV-8)', async () => {
    windowWidth(true);
    const { user } = await open('/journal');
    const closes: (() => Promise<void> | void)[] = [
      () => user.keyboard('{Escape}'),
      () => user.click(within(drawer()).getByRole('button', { name: 'Close menu' })),
      () => {
        fireEvent.mouseDown(document.querySelector('.drawer-backdrop')!);
      },
    ];
    for (const close of closes) {
      await user.click(menu());
      await close();
      expect(menu()).toHaveAttribute('aria-expanded', 'false');
      expect(menu()).toHaveFocus();
      expect(document.querySelector('main')).not.toHaveAttribute('inert');
    }
  });

  it('choosing a link opens that page and closes the drawer (NAV-5)', async () => {
    windowWidth(true);
    const { user } = await open('/journal');
    await user.click(menu());
    await user.click(within(drawer()).getByRole('link', { name: 'Goals' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Goals' })).toBeInTheDocument();
    expect(document.querySelector('.topbar-title')).toHaveTextContent('Goals');
    expect(menu()).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows the duties left on the menu button (NAV-7)', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 12, 10, 0) }); // a Saturday
    windowWidth(true);
    await open('/journal', ({ repos }) => repos.duties.saveDay('sat', [{ title: 'Mop' }], '2026-11-01'));
    await waitFor(() => expect(menu()).toHaveAccessibleName('Menu, 1 duty left'));
  });

  it('Ctrl/Cmd+K opens the drawer on its search box, or focuses it when open (NAV-8, SRCH-6)', async () => {
    windowWidth(true);
    const { user } = await open('/journal');
    await user.keyboard('{Control>}k{/Control}');
    expect(menu()).toHaveAttribute('aria-expanded', 'true');
    expect(within(drawer()).getByRole('combobox', { name: 'Search' })).toHaveFocus();
    within(drawer()).getByRole('link', { name: 'Goals' }).focus();
    await user.keyboard('{Control>}k{/Control}');
    expect(menu()).toHaveAttribute('aria-expanded', 'true');
    expect(within(drawer()).getByRole('combobox', { name: 'Search' })).toHaveFocus();
  });

  it('growing the window past 767 px swaps the drawer for the sidebar, closed (NAV-5)', async () => {
    const width = windowWidth(true);
    const { user } = await open('/journal');
    await user.click(menu());
    width.resize(false);
    expect(screen.queryByRole('button', { name: /^Menu/ })).toBeNull();
    expect(document.querySelector('.drawer')).toBeNull();
    expect(drawer()).toHaveClass('nav');
    expect(screen.getByRole('main')).not.toHaveAttribute('inert');
    width.resize(true);
    expect(menu()).toHaveAttribute('aria-expanded', 'false');
  });

  it('wide windows keep the sidebar, with no top bar', async () => {
    windowWidth(false);
    await open('/journal');
    expect(drawer()).toBeInTheDocument();
    expect(document.querySelector('.topbar')).toBeNull();
  });

  it('passes axe with the drawer open', async () => {
    windowWidth(true);
    const { user } = await open('/journal');
    await user.click(menu());
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual(
      [],
    );
  });
});
