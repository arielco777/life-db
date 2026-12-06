// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { LockScreen } from './LockScreen';
import { fakePlatform } from '../../../tests/fakePlatform';
import { PlatformProvider } from '@/platform/PlatformProvider';

function open(kind: 'pin' | 'password' = 'pin') {
  const platform = fakePlatform();
  platform.lock = {
    kind,
    secret: kind === 'pin' ? '482913' : 'a long password',
    recoveryKey: '7KQ2-M9XD-4TPA-WC81-HN3E-ZR6V',
  };
  const onUnlocked = vi.fn();
  render(
    <PlatformProvider platform={platform}>
      <main>
        <LockScreen kind={kind} onUnlocked={onUnlocked} />
      </main>
    </PlatformProvider>,
  );
  return { platform, onUnlocked, user: userEvent.setup() };
}

describe('Lock screen (task 18.7, LOCK-3, LOCK-5)', () => {
  it('unlocks with the right PIN, and says when it’s wrong', async () => {
    const { user, onUnlocked, platform } = open();
    expect(screen.getByRole('heading', { name: 'Life DB is locked' })).toBeInTheDocument();
    const field = screen.getByLabelText('PIN');
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('inputmode', 'numeric');
    await user.type(field, '000001{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('That PIN isn’t right.');
    expect(onUnlocked).not.toHaveBeenCalled();
    await user.clear(field);
    await user.type(field, '482913{Enter}');
    await waitFor(() => expect(onUnlocked).toHaveBeenCalled());
    expect(platform.unlock).toHaveBeenLastCalledWith({ secret: '482913' });
  });

  it('after five wrong tries, waits before the next one', async () => {
    const { user } = open('password');
    const field = screen.getByLabelText('Password');
    for (let i = 0; i < 5; i++) {
      await user.clear(field);
      await user.type(field, `wrong ${i}{Enter}`);
      await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    }
    expect(screen.getByRole('alert')).toHaveTextContent(/^Too many attempts\. Try again in 0:(30|29)\.$/);
    expect(field).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeDisabled();
  });

  it('a forgotten PIN: the recovery key unlocks, then a new PIN must be chosen (LOCK-5)', async () => {
    const { user, platform, onUnlocked } = open();
    await user.click(screen.getByRole('button', { name: 'Forgot your PIN?' }));
    await user.type(screen.getByLabelText('Recovery key'), '7kq2 m9xd 4tpa wc81 hn3e zr6v{Enter}');
    expect(await screen.findByRole('heading', { name: 'Choose a new PIN or password' })).toBeInTheDocument();
    expect(onUnlocked).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('New PIN'), '123456');
    await user.click(screen.getByRole('button', { name: 'Save and open Life DB' }));
    expect(screen.getByText(/too easy to guess/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText('New PIN'));
    await user.type(screen.getByLabelText('New PIN'), '730215');
    await user.type(screen.getByLabelText('Repeat the PIN'), '730215');
    await user.click(screen.getByRole('button', { name: 'Save and open Life DB' }));
    await waitFor(() => expect(onUnlocked).toHaveBeenCalled());
    expect(platform.changeLock).toHaveBeenCalledWith(
      { recoveryKey: '7kq2 m9xd 4tpa wc81 hn3e zr6v' },
      'pin',
      '730215',
    );
    expect(platform.lock?.secret).toBe('730215');
  });

  it('passes axe', async () => {
    open();
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual(
      [],
    );
  });
});
