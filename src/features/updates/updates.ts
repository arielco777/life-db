import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';
import { afterInteractive } from '@/app/startup';
import { describeError } from '@/app/diagnostics';
import { useSetSetting, useSettingsState } from '@/features/settings/hooks';
import { usePlatform } from '@/platform/PlatformProvider';
import { useIsTestCopy } from '@/platform/useIsTestCopy';
import type { AvailableUpdate } from '@/platform/PlatformService';

/** At most one automatic check a day (DIST-2). */
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;

export const updateKeys = {
  available: ['update', 'available'] as const,
  check: ['update', 'check'] as const,
};

/** Whether an automatic check is due: never checked, a day has passed, or the clock went back. */
export function isCheckDue(lastChecked: string, now: Date): boolean {
  const last = Date.parse(lastChecked);
  if (Number.isNaN(last)) return true;
  const age = now.getTime() - last;
  return age >= CHECK_EVERY_MS || age < 0;
}

/** The update found by the last check, if any (shared by the notice and About). */
export function useAvailableUpdate(): AvailableUpdate | null {
  const { data } = useQuery<AvailableUpdate | null>({
    queryKey: updateKeys.available,
    queryFn: () => null,
    enabled: false,
  });
  return data ?? null;
}

/** Checks the update server now and remembers when. Resolves to the update or null. */
export function useCheckForUpdates() {
  const platform = usePlatform();
  const qc = useQueryClient();
  const setSetting = useSetSetting();
  return useMutation({
    mutationKey: updateKeys.check,
    mutationFn: () => platform.checkForUpdate(),
    onSuccess: (update) => {
      qc.setQueryData(updateKeys.available, update);
      setSetting.mutate({ key: 'updates.last_checked', value: new Date().toISOString() });
    },
    // Offline or GitHub unreachable: not worth interrupting anyone over.
    onError: (e) => platform.log('warn', `Update check failed: ${describeError(e)}`),
  });
}

/** The automatic check: once the app is up, if turned on and a day has passed (DIST-2). */
export function useDailyUpdateCheck() {
  const { settings, loaded } = useSettingsState();
  const testCopy = useIsTestCopy();
  const check = useCheckForUpdates();
  const due =
    testCopy === false &&
    loaded &&
    settings['updates.enabled'] &&
    isCheckDue(settings['updates.last_checked'], new Date());
  const { mutate } = check;
  useEffect(() => {
    if (due) afterInteractive(() => mutate());
  }, [due, mutate]);
}

/**
 * UPD-4: when the connection comes back and an automatic check is still due, check once.
 * Silent on failure like the daily check, and `last_checked` is saved only on success.
 */
export function useReconnectUpdateCheck() {
  const { settings, loaded } = useSettingsState();
  const testCopy = useIsTestCopy();
  const check = useCheckForUpdates();
  // Any check in flight counts: the daily one, Check now, or an earlier reconnect.
  const checking = useIsMutating({ mutationKey: updateKeys.check }) > 0;
  const onOnline = useEffectEvent(() => {
    if (testCopy !== false || !loaded || checking || !settings['updates.enabled']) return;
    if (!isCheckDue(settings['updates.last_checked'], new Date())) return;
    check.mutate();
  });
  useEffect(() => {
    const handler = () => onOnline();
    window.addEventListener('online', handler);
    return () => window.removeEventListener('online', handler);
  }, []);
}
