// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { SettingsPage } from './SettingsPage';
import axe from 'axe-core';
import { fakePlatform } from '../../../tests/fakePlatform';
import { renderWithApp } from '../../../tests/render';

describe('Settings → About (task 10.5)', () => {
  it('shows versions and privacy, reports an issue and opens the log (DIST-4…6)', async () => {
    const platform = fakePlatform();
    const { user } = await renderWithApp(
      <Routes>
        <Route path="/settings/*" element={<SettingsPage />} />
      </Routes>,
      { route: '/settings/about', platform },
    );
    expect(await screen.findByText('1.0.0')).toBeInTheDocument();
    expect(screen.getByText('Data version').nextElementSibling).toHaveTextContent('3');
    expect(screen.getByRole('heading', { name: 'Privacy' })).toBeInTheDocument();
    expect(screen.getByText(/no analytics, no tracking/)).toBeInTheDocument();
    // DIST-5, as V1.4.2 words it.
    expect(
      screen.getByText(
        'All data stays on this computer. The app makes no requests except the optional update check and, when you turn on the AI companion, requests to an AI program on this computer (Ollama by default). The companion only connects to that program on this computer. If you choose another program, what it does with your questions is up to it.',
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Report an issue' }));
    await waitFor(() => expect(platform.openInBrowser).toHaveBeenCalledOnce());
    const url = platform.openInBrowser.mock.calls[0]![0];
    expect(url).toMatch(/^https:\/\/github\.com\/arielco777\/life-db\/issues\/new\?body=/);
    expect(decodeURIComponent(url)).toContain('Life DB 1.0.0 · data version 3');

    await user.click(screen.getByRole('button', { name: 'Open log file' }));
    expect(platform.revealInFolder).toHaveBeenCalledWith('/home/me/.local/share/life-db/logs/life-db.log');
  });
});

describe('Settings → About in the test copy (DIST-7)', () => {
  // The same day as the test database's clock.
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 14, 12, 0) }));
  afterEach(() => void vi.useRealTimers());

  const open = async (testCopy: boolean) => {
    const platform = fakePlatform();
    platform.testCopy = testCopy;
    return renderWithApp(
      <main>
        <Routes>
          <Route path="/settings/*" element={<SettingsPage />} />
        </Routes>
      </main>,
      { route: '/settings/about', platform },
    );
  };
  const fill = () => screen.findByRole('button', { name: 'Fill with made-up data' });

  it('says updates are off, and fills an empty notebook once', async () => {
    const { user, repos } = await open(true);
    expect(await screen.findByText('Updates are off in the test copy.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check now' })).not.toBeInTheDocument();
    await waitFor(async () => expect(await fill()).toBeEnabled());
    const { violations } = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(violations).toEqual([]);

    await user.click(await fill());
    expect(await screen.findByText('Made-up data added.', {}, { timeout: 20_000 })).toBeInTheDocument();
    expect(await repos.habits.list()).toHaveLength(6);
    await waitFor(async () => expect(await fill()).toBeDisabled());
  }, 30_000);

  it('can’t fill a notebook with anything in it', async () => {
    const platform = fakePlatform();
    platform.testCopy = true;
    await renderWithApp(
      async ({ repos }) => {
        await repos.journal.create({ entryDate: '2026-08-14', body: 'Mine' });
        return (
          <Routes>
            <Route path="/settings/*" element={<SettingsPage />} />
          </Routes>
        );
      },
      { route: '/settings/about', platform },
    );
    expect(await screen.findByText('Only an empty test copy can be filled.')).toBeInTheDocument();
    expect(await fill()).toBeDisabled();
  });

  it('the real app has neither', async () => {
    const { platform } = await open(false);
    expect(await screen.findByRole('button', { name: 'Check now' })).toBeInTheDocument();
    await waitFor(() => expect(platform.isTestCopy).toHaveResolved());
    expect(screen.queryByRole('heading', { name: 'Made-up data' })).not.toBeInTheDocument();
    expect(screen.queryByText('Updates are off in the test copy.')).not.toBeInTheDocument();
  });
});
