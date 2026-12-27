// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { App } from './App';
import { fakePlatform } from '../../tests/fakePlatform';
import { renderWithApp } from '../../tests/render';

const open = async (testCopy: boolean) => {
  const platform = fakePlatform();
  platform.testCopy = testCopy;
  await renderWithApp(
    async ({ repos }) => {
      await repos.settings.set('onboarding.completed', true);
      return <App />;
    },
    { route: '/habits', platform },
  );
  return { platform, nav: await screen.findByRole('navigation', { name: 'Main' }) };
};

describe('the test copy band (DIST-7)', () => {
  it('is at the top of the navigation in the test copy', async () => {
    const { nav } = await open(true);
    expect(await within(nav).findByText('Test copy: separate data.')).toBe(nav.firstElementChild);
    const { violations } = await axe.run(nav, { rules: { 'color-contrast': { enabled: false } } });
    expect(violations).toEqual([]);
  });

  it('is not in the real app', async () => {
    const { platform } = await open(false);
    await waitFor(() => expect(platform.isTestCopy).toHaveResolved());
    expect(screen.queryByText('Test copy: separate data.')).not.toBeInTheDocument();
  });
});
