import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ISSUES_URL, issueUrl } from '@/app/diagnostics';
import { useRepositories } from '@/app/RepositoryProvider';
import { useIsTestCopy } from '@/platform/useIsTestCopy';
import { usePlatform } from '@/platform/PlatformProvider';
import { toISODate } from '@/domain/services/clock';
import { useFormatDate, useSetSetting, useSettings, useToday } from './hooks';
import { useCheckForUpdates } from '@/features/updates/updates';
import { useToast } from '@/ui/Toast';

/** Settings → About (task 10.5): versions, privacy statement, support (DIST-4, DIST-5, DIST-6). */
export function AboutPage() {
  const platform = usePlatform();
  const toast = useToast();
  const testCopy = useIsTestCopy();
  const info = useQuery({ queryKey: ['platform', 'app-info'], queryFn: () => platform.appInfo() });

  const report = () => {
    if (info.data) void platform.openInBrowser(issueUrl(info.data)).catch((e: unknown) => toast.error(e));
  };
  const openLog = () => {
    if (info.data) void platform.revealInFolder(info.data.logFile).catch((e: unknown) => toast.error(e));
  };

  return (
    <section className="stack">
      <section className="card stack" aria-labelledby="about-app">
        <h2 id="about-app">Life DB</h2>
        <p>A notebook for your habits and your days.</p>
        {info.data && (
          <dl className="about-versions">
            <dt>Version</dt>
            <dd>{info.data.version}</dd>
            <dt>Data version</dt>
            <dd>{info.data.schemaVersion}</dd>
          </dl>
        )}
      </section>

      <section className="card stack" aria-labelledby="about-privacy">
        <h2 id="about-privacy">Privacy</h2>
        <p>
          All data stays on this computer. The app makes no requests except the optional update check and,
          when you turn on the AI companion, requests to an AI program on this computer (Ollama by default).
          The companion only connects to that program on this computer. If you choose another program, what it
          does with your questions is up to it.
        </p>
        <ul className="security-list">
          <li>
            Everything you enter stays on this device, in an encrypted file. There is no account and no cloud.
          </li>
          <li>
            Life DB sends nothing about you or how you use it: no analytics, no tracking, no crash reports.
          </li>
          <li>
            The only time it goes online is to check GitHub for a new version, at most once a day. The check
            sends nothing about you, though like any web request it reveals your IP address to GitHub. You can
            turn it off below.
          </li>
          <li>
            The <Link to="/settings/ai">AI companion</Link> is off until you turn it on. It reads your journal
            only if you allow it, and never the entries you keep from it.
          </li>
          <li>
            Exports are files you choose to create. Unless you protect an export with a password, anyone who
            has the file can read it.
          </li>
          <li>
            Errors are written to a log file on this device. It records what went wrong, never what you wrote.
            It's only shared if you attach it to a report yourself.
          </li>
        </ul>
        <p className="small muted">
          Backups, exports and where your data lives are in <Link to="/settings/data">Data</Link>; encryption
          is explained in <Link to="/settings/security">Security</Link>.
        </p>
      </section>

      {testCopy ? (
        <>
          <section className="card stack" aria-labelledby="about-updates">
            <h2 id="about-updates">Updates</h2>
            <p>Updates are off in the test copy.</p>
          </section>
          <SampleDataSection />
        </>
      ) : (
        <UpdatesSection />
      )}

      <section className="card stack" aria-labelledby="about-support">
        <h2 id="about-support">Problems and ideas</h2>
        <p>
          Found a bug, or have an idea? Open an issue on GitHub. The app and data versions are filled in for
          you, and you can review everything before sending.
        </p>
        <div className="row">
          <button type="button" onClick={report} disabled={!info.data}>
            Report an issue
          </button>
          <button type="button" className="secondary" onClick={openLog} disabled={!info.data}>
            Open log file
          </button>
        </div>
        <p className="small muted">
          Issues are public at <span className="data-path">{ISSUES_URL.replace(/^\w+:\/\//, '')}</span>. Look
          over the log before attaching it.
        </p>
      </section>
    </section>
  );
}

/** The test copy only (DIST-7): a made-up history, into an empty notebook. */
function SampleDataSection() {
  const repos = useRepositories();
  const platform = usePlatform();
  const today = useToday();
  const qc = useQueryClient();
  const empty = useQuery({
    queryKey: ['sample-data', 'empty'],
    queryFn: async () => (await import('@/dev/sampleData')).isNotebookEmpty(repos),
    // Anything may have been added since this page was last open.
    refetchOnMount: 'always',
  });
  const fill = useMutation({
    mutationFn: async () => (await import('@/dev/sampleData')).fillWithSampleData(repos, platform, today),
    onSettled: () => qc.invalidateQueries(),
  });

  return (
    <section className="card stack" aria-labelledby="about-sample">
      <h2 id="about-sample">Made-up data</h2>
      <p>Adds about a year of made-up habits, goals, journal entries and money, to try things with.</p>
      <div className="row">
        <button type="button" onClick={() => fill.mutate()} disabled={!empty.data || fill.isPending}>
          {fill.isPending ? 'Filling…' : 'Fill with made-up data'}
        </button>
      </div>
      <p className="small muted" role="status">
        {fill.isPending
          ? 'This can take a minute.'
          : fill.isSuccess
            ? 'Made-up data added.'
            : empty.data === false
              ? 'Only an empty test copy can be filled.'
              : ''}
      </p>
      {fill.isError && (
        <p className="error" role="alert">
          The made-up data couldn’t be added: {fill.error.message}
        </p>
      )}
    </section>
  );
}

/** Turning automatic checks off, and checking now (DIST-2). */
function UpdatesSection() {
  const settings = useSettings();
  const set = useSetSetting();
  const check = useCheckForUpdates();
  const formatDate = useFormatDate();
  const last = settings['updates.last_checked'];

  return (
    <section className="card stack" aria-labelledby="about-updates">
      <h2 id="about-updates">Updates</h2>
      <label className="row check-row">
        <input
          type="checkbox"
          checked={settings['updates.enabled']}
          onChange={(e) => set.mutate({ key: 'updates.enabled', value: e.target.checked })}
        />
        <span>Check for new versions once a day</span>
      </label>
      <div className="row">
        <button type="button" className="secondary" onClick={() => check.mutate()} disabled={check.isPending}>
          {check.isPending ? 'Checking…' : 'Check now'}
        </button>
      </div>
      <p className="small muted" role="status">
        {check.isError
          ? 'Couldn’t reach GitHub. Check your connection and try again.'
          : check.isSuccess && !check.data
            ? 'You have the latest version.'
            : check.data
              ? `Version ${check.data.version} is available. See the notice at the top of the page.`
              : last
                ? `Last checked ${formatDate(toISODate(new Date(last)))}.`
                : 'Not checked yet.'}
      </p>
      <p className="small muted">Updates install only when you choose to, after showing what's new.</p>
    </section>
  );
}
