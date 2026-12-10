import { runAction, toast } from "./feedback.ts";

interface HeldSend {
  id: string;
  seconds: number;
  subject: string;
  undo: () => Promise<{ draftId: string }>;
  status: () => Promise<{ status: string; error?: string | null }>;
  onUndone?: (draftId: string) => void;
  schedule?: (fn: () => void, ms: number) => unknown;
}

/**
 * A send the server is holding: offers Undo for the window, then says what
 * actually happened to the message.
 */
export function holdSend({ id, seconds, subject, undo, status, onUndone, schedule = setTimeout }: HeldSend): void {
  const toastId = `held-${id}`;
  let undone = false;
  const short = subject.length > 36 ? `${subject.slice(0, 35)}…` : subject;

  toast.info(`Sending "${short}"…`, {
    id: toastId,
    duration: seconds * 1000,
    action: {
      label: "Undo",
      onPress: () => {
        undone = true;
        void runAction({
          label: "Undo send",
          toastId,
          success: "Not sent. Saved as a draft.",
          retryDelaysMs: [],
          run: undo,
        }).then((result) => {
          if (result) onUndone?.(result.draftId);
        });
      },
    },
  });

  schedule(async () => {
    if (undone) return;
    const message = await status().catch(() => null);
    if (!message || undone) return;
    if (message.status === "sent") {
      toast.success("Message sent", { id: toastId, description: "Saved to Sent" });
    } else if (message.status === "failed") {
      toast.error("Message not sent", { id: toastId, description: message.error || "Open Scheduled to retry." });
    } else {
      toast.warning("Still sending", { id: toastId, description: "It stays in Scheduled until it goes out." });
    }
  }, seconds * 1000 + 8000);
}
