import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { aiKeys } from './keys';
import { useRepositories } from '@/app/RepositoryProvider';
import type { UUID } from '@/domain/types';
import { useToast } from '@/ui/Toast';

/** Saved chats, most recently used first (AI-8). */
export function useChats() {
  const { aiChats } = useRepositories();
  return useQuery({ queryKey: [...aiKeys.chats, 'list'], queryFn: () => aiChats.list() });
}

/** One chat with its messages, or null when it doesn't exist or was deleted. */
export function useChat(id: UUID | undefined) {
  const { aiChats } = useRepositories();
  return useQuery({
    queryKey: [...aiKeys.chats, 'detail', id ?? ''],
    queryFn: () => aiChats.get(id!),
    enabled: !!id,
  });
}

export function useChatActions() {
  const { aiChats } = useRepositories();
  const qc = useQueryClient();
  const toast = useToast();
  const options = {
    onError: (e: unknown) => toast.error(e),
    onSuccess: () => qc.invalidateQueries({ queryKey: aiKeys.chats }),
  };
  return {
    rename: useMutation({
      mutationFn: ({ id, title }: { id: UUID; title: string }) => aiChats.rename(id, title),
      ...options,
    }),
    remove: useMutation({ mutationFn: (id: UUID) => aiChats.remove(id), ...options }),
  };
}
