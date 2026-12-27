// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { BootScreen } from './BootScreen';
import { BootUpdate } from './BootUpdate';
import { RELEASES_URL } from './diagnostics';
import { fakePlatform } from '../../tests/fakePlatform';
import type { AvailableUpdate } from '@/platform/PlatformService';

const update = (install = vi.fn(async (p?: (f: number | null) => void) => p?.(1))): AvailableUpdate => ({
  version: '1.3.3',
  notes: '## New\n- **Update now** on this screen',
  install,
});

/** Rendered with no providers at all: no QueryClient, settings or repositories (NFR-48). */
function open(platform = fakePlatform()) {
  const user = userEvent.setup();
  render(<BootUpdate platform={platform} />);
  return { platform, user };
}

const status = () => screen.getByRole('status');

async function noAxeViolations() {
  const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  expect(r.violations.map((v) => v.id)).toEqual([]);
}

describe('Update now on the "Please update" screen (task 68.1, UPD-1)', () => {
  it('checks, shows the notes, installs with progress, then restarts', async () => {
    let report!: (f: number | null) => void;
    let finish!: () => void;
    const install = vi.fn(
      (p?: (f: number | null) => void) =>
        new Promise<void>((r) => {
          report = p!;
          finish = r;
        }),
    );
    const platform = fakePlatform();
    let found!: (u: AvailableUpdate | null) => void;
    platform.checkForUpdate.mockImplementationOnce(() => new Promise((r) => (found = r)));
    const { user } = open(platform);

    await user.click(screen.getByRole('button', { name: 'Update now' }));
    expect(status()).toHaveTextContent('Checking for updates…');
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();

    found(update(install));
    expect(await screen.findByText('Update now')).toBeInTheDocument(); // the notes, rendered from Markdown
    expect(status()).toHaveTextContent('Life DB 1.3.3 is available.');
    const installButton = screen.getByRole('button', { name: 'Install and restart' });
    await waitFor(() => expect(installButton).toHaveFocus());
    expect(install).not.toHaveBeenCalled();
    await noAxeViolations();

    await user.click(installButton);
    expect(status()).toHaveTextContent('Installing Life DB 1.3.3…');
    expect(screen.queryByRole('button', { name: 'Install and restart' })).not.toBeInTheDocument();
    expect(screen.getByText('Downloading…')).toBeInTheDocument();
    report(0.6);
    expect(await screen.findByText('Downloading… 60%')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '0.6');

    finish();
    await waitFor(() => expect(platform.restartApp).toHaveBeenCalledOnce());
    expect(install).toHaveBeenCalledOnce();
    expect(status()).toHaveTextContent('Restarting into Life DB 1.3.3…');
  });

  it('never flushes or touches anything but the platform', async () => {
    const platform = fakePlatform();
    platform.nextUpdate = update();
    const { user } = open(platform);
    await user.click(screen.getByRole('button', { name: 'Update now' }));
    await user.click(await screen.findByRole('button', { name: 'Install and restart' }));
    await waitFor(() => expect(platform.restartApp).toHaveBeenCalledOnce());
    expect(platform.backupTo).not.toHaveBeenCalled();
    expect(platform.safetyBackup).not.toHaveBeenCalled();
  });
});

describe('When updating from the "Please update" screen fails (task 68.1, UPD-2)', () => {
  it('check failed: says so, logs it, and Try again checks again', async () => {
    const platform = fakePlatform();
    platform.checkForUpdate.mockRejectedValueOnce(new Error('offline'));
    const { user } = open(platform);
    await user.click(screen.getByRole('button', { name: 'Update now' }));

    expect(await screen.findByText(/Couldn’t check for updates/)).toHaveFocus();
    expect(status()).toHaveTextContent(
      'Couldn’t check for updates. Check your internet connection and try again.',
    );
    expect(platform.log).toHaveBeenCalledWith(
      'warn',
      expect.stringMatching(/^Update check failed: .*offline/),
    );
    await noAxeViolations();

    platform.nextUpdate = update();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Install and restart' })).toBeInTheDocument();
    expect(platform.checkForUpdate).toHaveBeenCalledTimes(2);
  });

  it('nothing newer: explains the data came from an unreleased version', async () => {
    const { user } = open();
    await user.click(screen.getByRole('button', { name: 'Update now' }));
    expect(await screen.findByText(/No newer version is available yet/)).toHaveFocus();
    expect(status()).toHaveTextContent('saved by a version of Life DB that hasn’t been released');
  });

  it('install failed: Try again installs the same update without checking again', async () => {
    const platform = fakePlatform();
    const install = vi
      .fn(async (p?: (f: number | null) => void) => p?.(1))
      .mockRejectedValueOnce(new Error('signature mismatch'));
    platform.nextUpdate = update(install);
    const { user } = open(platform);
    await user.click(screen.getByRole('button', { name: 'Update now' }));
    await user.click(await screen.findByRole('button', { name: 'Install and restart' }));

    expect(await screen.findByText(/The update couldn’t be installed/)).toHaveFocus();
    expect(status()).toHaveTextContent(
      'Your data is unchanged. Try again, or download Life DB from its website.',
    );
    expect(platform.log).toHaveBeenCalledWith('error', expect.stringMatching(/signature mismatch/));
    expect(platform.restartApp).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(platform.restartApp).toHaveBeenCalledOnce());
    expect(install).toHaveBeenCalledTimes(2);
    expect(platform.checkForUpdate).toHaveBeenCalledOnce();
  });

  it('restart failed: says it was installed, and Try again only restarts', async () => {
    const platform = fakePlatform();
    const install = vi.fn(async () => {});
    platform.nextUpdate = update(install);
    platform.restartApp.mockRejectedValueOnce(new Error('no relaunch'));
    const { user } = open(platform);
    await user.click(screen.getByRole('button', { name: 'Update now' }));
    await user.click(await screen.findByRole('button', { name: 'Install and restart' }));

    expect(await screen.findByText(/was installed/)).toHaveFocus();
    expect(status()).toHaveTextContent('Life DB 1.3.3 was installed. Close and reopen Life DB to finish.');
    expect(platform.log).toHaveBeenCalledWith('error', expect.stringMatching(/no relaunch/));

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(platform.restartApp).toHaveBeenCalledTimes(2));
    expect(install).toHaveBeenCalledOnce();
  });

  it('Open download page opens the latest release', async () => {
    const platform = fakePlatform();
    platform.checkForUpdate.mockRejectedValueOnce(new Error('offline'));
    const { user } = open(platform);
    await user.click(screen.getByRole('button', { name: 'Update now' }));
    await user.click(await screen.findByRole('button', { name: 'Open download page' }));
    expect(platform.openInBrowser).toHaveBeenCalledWith(RELEASES_URL);
    expect(RELEASES_URL).toBe('https://github.com/arielco777/life-db/releases/latest');
  });
});

describe('The "Please update" screen (task 68.3)', () => {
  it('keeps its text and gains Update now, Report an issue and Open log file', async () => {
    const platform = fakePlatform();
    const user = userEvent.setup();
    render(<BootScreen result={{ kind: 'too-new', dbVersion: 8, appVersion: 5 }} platform={platform} />);

    expect(screen.getByRole('heading', { name: 'Please update Life DB' })).toBeInTheDocument();
    expect(screen.getByText(/data version 8; this app reads up to 5/)).toBeInTheDocument();
    expect(screen.getByText(/Your data has not been changed/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update now' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open (data|backups) folder/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Report an issue' }));
    expect(decodeURIComponent(platform.openInBrowser.mock.calls[0]![0])).toContain(
      'Startup: data version 8, app reads up to 5',
    );
    await user.click(screen.getByRole('button', { name: 'Open log file' }));
    expect(platform.revealInFolder).toHaveBeenCalledWith('/home/me/.local/share/life-db/logs/life-db.log');
    await noAxeViolations();
  });
});
