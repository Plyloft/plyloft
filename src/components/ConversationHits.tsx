import type { ShellEnvInfo } from "../ipc";
import { shownAccountName, tileAccountWords } from "../lib/claudeAccountNames";
import type { FoundChat } from "../lib/foundChat";
import { KIND_WORD, ago } from "../lib/terminalConversations";
import { useClaudeAccountRows } from "../store/claudeAccountsStore";
import { chatToOpen, openConversationHit } from "../store/openConversationHit";
import { Icon } from "./ux";

/**
 * 1.188.0: the past chats a ⌘⇧H search found, the most recently used first:
 * the chat's name, which AI (and account, when there is more than one), the
 * project and when it was said, and under it who said it and the words
 * around the match, with what looks like a secret hidden.
 */
export function ConversationHits({
  hits,
  projectName,
  env,
  onClose,
}: {
  hits: readonly FoundChat[];
  /** The project's name, when results are of more than one. */
  projectName: (workspaceId: string) => string | null;
  env: ShellEnvInfo | null | undefined;
  onClose: () => void;
}) {
  const accounts = useClaudeAccountRows();
  const now = Date.now();
  return (
    <li className="palette-group">
      <div className="palette-section">Chats</div>
      <ul className="palette-group-list">
        {hits.map((hit) => {
          const account = hit.kind === "claude" ? shownAccountName(accounts, hit.account) : null;
          const where = [
            account ? tileAccountWords(account) : KIND_WORD[hit.kind],
            projectName(hit.workspaceId),
            ago(hit.saidAt ?? hit.updatedAt, now),
          ]
            .filter(Boolean)
            .join(" · ");
          const who = hit.who === "you" ? "You" : KIND_WORD[hit.kind];
          return (
            <li key={`${hit.kind}:${hit.cliSessionId}`}>
              <button
                type="button"
                className="palette-item palette-item--button palette-item--chat"
                title={hit.livePtyId ? "Open session" : "Resume this chat"}
                onClick={() => {
                  const chat = chatToOpen(hit);
                  onClose();
                  setTimeout(() => void openConversationHit(chat, env), 0);
                }}
              >
                <span className="palette-item-main">
                  <span className="palette-item-icon">
                    <Icon name="terminals" />
                  </span>
                  <span className="palette-item-label">{hit.name}</span>
                  <span className="palette-item-hint">{where}</span>
                </span>
                <span className="palette-item-said">
                  {who}: “{hit.said}”
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </li>
  );
}
