import { api } from "./api";
import { runAction, type ToastAction } from "./feedback";
import { undoSteps, type FilingAction } from "./undo";

const listeners = new Set<() => void>();

/** Called when mail came back into a list from outside that list's own screen. */
export function onMailRestored(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The Undo button for a filing action, or null when it cannot be taken back. */
export function undoFiling(
  action: FilingAction,
  messages: ReadonlyArray<{ id: string; folderId: string }>,
  { forever, onUndone }: { forever?: boolean; onUndone?: () => void } = {},
): ToastAction | null {
  const steps = undoSteps(action, messages, { forever });
  if (steps.length === 0) return null;
  const restored = () => {
    onUndone?.();
    listeners.forEach((listener) => listener());
  };
  return {
    label: "Undo",
    onPress: () =>
      void runAction({
        label: "Undo",
        success: "Undone",
        run: () => Promise.all(steps.map((s) => api.messages.batch(s.messageIds, s.action, s.folderId))),
        onRetrySuccess: restored,
      }).then((done) => done && restored()),
  };
}
