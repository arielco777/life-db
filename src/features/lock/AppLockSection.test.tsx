// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { Route, Routes } from 'react-router-dom';
import { fakePlatform, type FakePlatform } from '../../../tests/fakePlatform';
import { renderWithApp } from '../../../tests/render';
import { LOCK_NOT_SAVED } from './AppLockSection';
import { App } from '@/app/App';
import { onAppClose } from '@/app/closeGuard';
import { SettingsPage } from '@/features/settings/SettingsPage';

vi.mock('@/app/startup', () => ({ afterInteractive: () => {}, markInteractive: () => {} }));

const open = (platform: FakePlatform = fakePlatform()) =>
  renderWithApp(
    <main>
      <Routes>
        <Route path="/settings/*" element={<SettingsPage />} />
      </Routes>
    </main>,
    { route: '/settings/security', platform },
  );

const locked = () => {
  const p = fakePlatform();
  p.lock = { kind: 'pin', secret: '482913', recoveryKey: '7KQ2-M9XD-4TPA-WC81-HN3E-ZR6V' };
  return p;
};

describe('Settings → Security → App lock (task 18.8)', () => {
  it('turns on with a PIN and a saved recovery key (LOCK-1, LOCK-4)', async () => {
    const platform = fakePlatform();
    platform.nextSavePath = '/home/me/key.txt';
    const { user } = await open(platform);
    await user.click(await screen.findByRole('button', { name: 'Turn on app lock…' }));
    const dialog = screen.getByRole('dialog', { name: 'Turn on app lock' });

    await user.type(within(dialog).getByLabelText('New PIN'), '482913');
    await user.type(within(dialog).getByLabelText('Repeat the PIN'), '482914');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByText('The PINs don’t match.')).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText('Repeat the PIN'));
    await user.type(within(dialog).getByLabelText('Repeat the PIN'), '482913');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));

    const keyDialog = await screen.findByRole('dialog', { name: 'Save your recovery key' });
    expect(await within(keyDialog).findByText('7KQ2-M9XD-4TPA-WC81-HN3E-ZR6V')).toBeInTheDocument();
    expect(within(keyDialog).getByText(/can’t be recovered/)).toBeInTheDocument();
    const turnOn = within(keyDialog).getByRole('button', { name: 'Turn on app lock' });
    expect(turnOn).toBeDisabled();
    await user.click(within(keyDialog).getByRole('button', { name: 'Save to file…' }));
    await waitFor(() =>
      expect(platform.exports.get('/home/me/key.txt')?.text).toContain('7KQ2-M9XD-4TPA-WC81-HN3E-ZR6V'),
    );
    await user.click(within(keyDialog).getByRole('checkbox', { name: 'I’ve saved my recovery key' }));
    await user.click(turnOn);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(platform.enableLock).toHaveBeenCalledWith('pin', '482913');
    expect(await screen.findByText(/asks for your PIN when it opens/)).toBeInTheDocument();
  });

  it('a password needs 8 characters; a PIN can’t be a sequence', async () => {
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: 'Turn on app lock…' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('New PIN'), '123456');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByText(/too easy to guess/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: 'Password' }));
    await user.type(within(dialog).getByLabelText('New password'), 'short');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByText('A password must be at least 8 characters.')).toBeInTheDocument();
  });

  it('changes the PIN to a password after the current PIN (LOCK-6)', async () => {
    const platform = locked();
    const { user } = await open(platform);
    await user.click(await screen.findByRole('button', { name: 'Change PIN…' }));
    const dialog = screen.getByRole('dialog', { name: 'Change PIN' });
    await user.click(within(dialog).getByRole('radio', { name: 'Password' }));
    await user.type(within(dialog).getByLabelText('New password'), 'a long password');
    await user.type(within(dialog).getByLabelText('Repeat the password'), 'a long password');
    await user.type(within(dialog).getByLabelText('Current PIN'), '111111');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('That current PIN isn’t right.');
    await user.clear(within(dialog).getByLabelText('Current PIN'));
    await user.type(within(dialog).getByLabelText('Current PIN'), '482913');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(platform.lock).toMatchObject({ kind: 'password', secret: 'a long password' });
    expect(await screen.findByText(/asks for your password when it opens/)).toBeInTheDocument();
  });

  it('replaces the recovery key (LOCK-4)', async () => {
    const platform = locked();
    const { user } = await open(platform);
    await user.click(await screen.findByRole('button', { name: 'New recovery key…' }));
    const dialog = screen.getByRole('dialog', { name: 'New recovery key' });
    expect(await within(dialog).findByText('B3NW-8XTQ-2RJC-5MZE-9VKH-0PGD')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: 'I’ve saved my recovery key' }));
    await user.type(within(dialog).getByLabelText('Current PIN'), '482913');
    await user.click(within(dialog).getByRole('button', { name: 'Use this key' }));
    await waitFor(() => expect(platform.lock?.recoveryKey).toBe('B3NW-8XTQ-2RJC-5MZE-9VKH-0PGD'));
  });

  it('turns off after the current PIN, and locks now', async () => {
    const platform = locked();
    const { user } = await open(platform);
    await user.click(await screen.findByRole('button', { name: 'Lock now' }));
    await waitFor(() => expect(platform.reloadApp).toHaveBeenCalled());
    expect(platform.lockNow).toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Turn off…' }));
    const dialog = screen.getByRole('dialog', { name: 'Turn off app lock?' });
    await user.type(within(dialog).getByLabelText('Current PIN'), '482913');
    await user.click(within(dialog).getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByRole('button', { name: 'Turn on app lock…' })).toBeInTheDocument();
    expect(platform.lock).toBeNull();
  });

  it('passes axe, with the lock on and in the turn-on dialog', async () => {
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: 'Turn on app lock…' }));
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual(
      [],
    );
  });
});

describe('Lock in the menu (task 18.9, LOCK-7)', () => {
  async function app(platform: FakePlatform) {
    const a = await renderWithApp(
      async ({ repos }) => {
        await repos.settings.set('onboarding.completed', true);
        return <App />;
      },
      { route: '/journal', platform },
    );
    await screen.findByRole('heading', { name: 'Journal' });
    return a;
  }

  it('shows Lock only while the lock is on; the button and Ctrl/Cmd+Shift+L lock', async () => {
    const off = fakePlatform();
    const a = await app(off);
    await waitFor(() => expect(off.lockInfo).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Lock' })).toBeNull();
    a.unmount();

    const on = locked();
    const { user } = await app(on);
    await user.click(await screen.findByRole('button', { name: 'Lock' }));
    await waitFor(() => expect(on.reloadApp).toHaveBeenCalledTimes(1));
    await user.keyboard('{Control>}{Shift>}L{/Shift}{/Control}');
    await waitFor(() => expect(on.lockNow).toHaveBeenCalledTimes(2));
    await user.keyboard('{Meta>}{Shift>}l{/Shift}{/Meta}');
    await waitFor(() => expect(on.lockNow).toHaveBeenCalledTimes(3));
  });

  it('saves first: shows Locking…, ignores a second press, and locks once (SAVE-1)', async () => {
    const on = locked();
    const { user } = await app(on);
    let finish!: (saved: boolean) => void;
    const off = onAppClose(() => new Promise<boolean>((r) => (finish = r)));
    try {
      await user.click(await screen.findByRole('button', { name: 'Lock' }));
      const waiting = await screen.findByRole('button', { name: 'Locking…' });
      expect(waiting).toBeDisabled();
      await user.keyboard('{Control>}{Shift>}L{/Shift}{/Control}');
      expect(on.lockNow).not.toHaveBeenCalled();

      act(() => finish(true));
      await waitFor(() => expect(on.reloadApp).toHaveBeenCalledTimes(1));
      expect(on.lockNow).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });

  it('stays unlocked and says why when something can’t be saved (SAVE-1)', async () => {
    const on = locked();
    const { user } = await app(on);
    const off = onAppClose(async () => false);
    try {
      await user.click(await screen.findByRole('button', { name: 'Lock' }));
      expect(await screen.findByText(LOCK_NOT_SAVED)).toBeInTheDocument();
      expect(on.lockNow).not.toHaveBeenCalled();
      expect(on.reloadApp).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Lock' })).toBeEnabled();
    } finally {
      off();
    }
  });
});
