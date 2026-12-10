import { api, type SendResult } from "./api";
import { runAction, toast, newClientSendId } from "./feedback";
import { holdSend } from "./heldSend";

type SendPayload = Parameters<typeof api.messages.send>[0];

/**
 * Sends (or schedules) with one idempotency key for the life of the message:
 * automatic retries and the toast's Retry reuse it, so a retry after a lost
 * response can never send twice. The toast says whether the copy reached the
 * mail server's Sent folder.
 */
export async function sendWithFeedback(
  payload: SendPayload,
  opts: {
    clientSendId?: string;
    scheduled?: boolean;
    onRetrySuccess?: (r: SendResult) => void;
    /** Undo was pressed; the message is back as this draft. */
    onUndone?: (draftId: string) => void;
  } = {},
): Promise<SendResult | undefined> {
  const clientSendId = opts.clientSendId ?? newClientSendId();
  const subject = payload.subject || "(no subject)";
  const result = await runAction<SendResult>({
    label: opts.scheduled ? "Schedule message" : "Send message",
    loading: opts.scheduled ? "Scheduling…" : `Sending "${truncate(subject)}"…`,
    accountId: payload.accountId,
    correlationId: clientSendId,
    onRetrySuccess: opts.onRetrySuccess,
    run: () => api.messages.send({ ...payload, clientSendId }),
    success: (res) => {
      // The held-send toast below takes over.
      if (res.undoable) return null;
      if (res.scheduled) {
        return res.scheduledAt ? `Scheduled for ${new Date(res.scheduledAt).toLocaleString()}` : "Message scheduled";
      }
      const copy = res.sentCopy;
      if (copy && (!copy.stored || copy.serverCopy === "local-only")) {
        toast.warning("Message sent", {
          description: copy.stored
            ? `It is in OmniMail's Sent folder, but the mail server did not take a copy (${copy.error || "unknown error"}). Details: Settings → Activity log.`
            : `The recipients got it, but saving it to Sent failed (${copy.error || "unknown error"}). Details: Settings → Activity log.`,
        });
        return null;
      }
      return res.duplicate ? "Message was already sent" : "Message sent";
    },
    successDescription: (res) =>
      res.scheduled ? undefined : res.sentCopy?.serverCopy === "appended" ? "Saved to Sent on your mail server" : "Saved to Sent",
  });
  if (result?.undoable && result.scheduledId) {
    const id = result.scheduledId;
    holdSend({
      id,
      seconds: result.undoSeconds ?? 5,
      subject,
      undo: () => api.messages.scheduled.undo(id),
      status: async () => {
        const { message } = await api.messages.scheduled.get(id);
        return message as unknown as { status: string; error?: string | null };
      },
      onUndone: opts.onUndone,
    });
  }
  return result;
}

function truncate(s: string, n = 36) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
