import { useQuery } from '@tanstack/react-query';
import { usePlatform } from './PlatformProvider';

/**
 * Whether this is the developers' test copy (DIST-7); undefined until known. If the app can't
 * say, it's treated as the real one, so a user's update checks never stop because of it.
 */
export function useIsTestCopy(): boolean | undefined {
  const platform = usePlatform();
  const { data, isError } = useQuery({
    queryKey: ['platform', 'is-test-copy'],
    queryFn: () => platform.isTestCopy(),
  });
  return isError ? false : data;
}
