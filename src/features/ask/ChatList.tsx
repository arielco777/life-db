import { useEffect, useId, useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useChatActions } from './hooks';
import type { AiChat, UUID } from '@/domain/types';
import { ConfirmDialog } from '@/ui/ConfirmDialog';
import { Field } from '@/ui/Field';
import { Modal } from '@/ui/Modal';

/** As long as a chat's name may be (the repository checks it too). */
const MAX_TITLE = 120;

/** Saved chats, newest first, each with a ⋯ menu (AI-5, AI-8). */
export function ChatList({
  chats,
  busyChat,
  onDeleted,
}: {
  chats: AiChat[];
  /** The chat an answer is being written in: it can't be deleted until that ends. */
  busyChat: UUID | undefined;
  onDeleted: (id: UUID) => void;
}) {
  if (!chats.length) return <p className="small muted">No chats yet.</p>;
  return (
    <ul className="plain ask-chat-list">
      {chats.map((c) => (
        <li key={c.id}>
          <NavLink to={`/ask/${c.id}`} className="ask-chat-link" title={c.title}>
            {c.title}
          </NavLink>
          <ChatMenu chat={c} busy={c.id === busyChat} onDeleted={() => onDeleted(c.id)} />
        </li>
      ))}
    </ul>
  );
}

function ChatMenu({ chat, busy, onDeleted }: { chat: AiChat; busy: boolean; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const { remove } = useChatActions();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const choose = (d: 'rename' | 'delete') => {
    // The dialog gives focus back to the menu button, not to an item that's gone.
    buttonRef.current?.focus();
    setOpen(false);
    setDialog(d);
  };

  return (
    <div className="entry-menu" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="icon"
        aria-label={`${chat.title}: more actions`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
      >
        ⋯
      </button>
      {open && (
        <div
          id={panelId}
          role="group"
          aria-label={`${chat.title} actions`}
          className="popover duty-popover"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setOpen(false);
              buttonRef.current?.focus();
            }
          }}
        >
          <button type="button" className="ghost" onClick={() => choose('rename')}>
            Rename
          </button>
          <button
            type="button"
            className="ghost danger-text"
            disabled={busy}
            title={busy ? 'An answer is being written in this chat' : undefined}
            onClick={() => choose('delete')}
          >
            Delete
          </button>
        </div>
      )}
      {dialog === 'rename' && <RenameDialog chat={chat} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && (
        <ConfirmDialog
          title="Delete this chat?"
          confirmLabel="Delete chat"
          danger
          busy={remove.isPending || busy}
          onCancel={() => setDialog(null)}
          onConfirm={() =>
            remove.mutate(chat.id, {
              onSuccess: () => {
                setDialog(null);
                onDeleted();
              },
            })
          }
        >
          <p>Its questions and answers are erased. This can’t be undone.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function RenameDialog({ chat, onClose }: { chat: AiChat; onClose: () => void }) {
  const id = useId();
  const { rename } = useChatActions();
  const [title, setTitle] = useState(chat.title);
  return (
    <Modal title="Rename chat" stepKey="rename" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim()) rename.mutate({ id: chat.id, title }, { onSuccess: onClose });
        }}
      >
        <Field label="Name" id={id}>
          <input
            id={id}
            value={title}
            maxLength={MAX_TITLE}
            autoFocus
            data-autofocus
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={!title.trim() || rename.isPending}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
