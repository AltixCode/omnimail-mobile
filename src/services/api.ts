import { createSessionWatch } from "./session";
import {
  getServerUrl,
  getAuthToken,
  setAuthToken,
  setUser,
  clearAllAuthData,
  clearAllUserData,
} from "./storage";
import {
  User,
  MailAccount,
  Folder,
  MessageListItem,
  MessageDetail,
  MessageListResponse,
  CalendarResponse,
  CalendarEvent,
  DeviceRecord,
  ContactEntry,
} from "../types";
import { isRetryableStatus } from "./feedback";
import type { Preferences } from "./preferences";
import type { Rule, RuleInput } from "./rules";

export class ApiError extends Error {
  status: number;
  data?: any;
  /** A retry can help: offline, timeout, "already in progress", rate limit, 5xx, or the server said so. */
  retryable: boolean;

  constructor(message: string, status: number = 500, data?: any) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
    this.retryable =
      data && typeof data === "object" && typeof data.retryable === "boolean"
        ? data.retryable
        : isRetryableStatus(status);
  }
}

export interface SentCopyInfo {
  stored: boolean;
  serverCopy: "appended" | "provider" | "local-only";
  folderId?: string;
  error?: string;
}

export interface SendResult {
  success: boolean;
  duplicate?: boolean;
  messageId?: string;
  correlationId?: string;
  scheduled?: boolean;
  scheduledId?: string;
  scheduledAt?: string;
  sentCopy?: SentCopyInfo | null;
  /** The send is being held so it can still be taken back. */
  undoable?: boolean;
  undoSeconds?: number;
}

export type OutgoingAttachment =
  | { filename: string; content: string; contentType: string; size?: number }
  /** Copied by the server from a message you already have (forwarding). */
  | { sourceAttachmentId: string; filename: string; contentType: string; size?: number };

export interface VacationReply {
  enabled: boolean;
  subject: string;
  message: string;
  start: string | null;
  end: string | null;
}

export interface ActivityItem {
  id: string;
  accountId: string | null;
  category: string;
  action: string;
  status: string;
  message: string;
  details: unknown;
  correlationId: string | null;
  createdAt: string;
}

const sessionListeners = new Set<() => void>();

/** Called when the server no longer accepts the stored sign-in. */
export function onSessionExpired(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => void sessionListeners.delete(listener);
}

const session = createSessionWatch({
  check: () => api.auth.me(),
  expire: async () => {
    await clearAllAuthData();
    sessionListeners.forEach((listener) => listener());
  },
});

async function request<T>(
  path: string,
  options: RequestInit & { serverUrlOverride?: string; timeoutMs?: number } = {},
): Promise<T> {
  const { serverUrlOverride, timeoutMs = 15000, ...fetchOptions } = options;
  const baseUrl = serverUrlOverride || (await getServerUrl());
  const token = await getAuthToken();

  const url = `${baseUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;

  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(fetchOptions.headers as Record<string, string>),
  };

  if (!(fetchOptions.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  // The timer stays armed until the body is read: a server that sends headers
  // and then stalls would otherwise leave the caller waiting for ever.
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  let data: any;
  try {
    response = await fetch(url, {
      ...fetchOptions,
      headers,
      signal: controller.signal,
    });
    const contentType = response.headers.get("content-type");
    if (contentType && contentType.includes("application/json")) {
      try {
        data = await response.json();
      } catch (err: any) {
        if (controller.signal.aborted) throw err;
        data = null;
      }
    } else {
      data = await response.text();
    }
  } catch (err: any) {
    if (err.name === "AbortError" || controller.signal.aborted) {
      throw new ApiError(
        "Connection timed out. Please check your network.",
        408,
      );
    }
    throw new ApiError(
      `Cannot connect to server at ${baseUrl}. Please check the server URL or your internet connection.`,
      0,
    );
  } finally {
    clearTimeout(timeoutId);
  }

  if (response.status === 401 && token && !path.startsWith("/api/auth/")) {
    void session.verify();
  }

  if (!response.ok) {
    const errorMessage =
      (typeof data === "object" &&
        data !== null &&
        (data.error || data.message)) ||
      `Request failed with status ${response.status}`;
    throw new ApiError(errorMessage, response.status, data);
  }

  return data as T;
}

export const api = {
  auth: {
    async login(
      email: string,
      password: string,
      serverUrlOverride?: string,
    ): Promise<{ user: User; token: string }> {
      const result = await request<{
        success: boolean;
        token?: string;
        user: User;
        error?: string;
      }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
        serverUrlOverride,
      });

      if (!result.token) {
        throw new ApiError(
          "Server did not return an authentication token",
          500,
        );
      }

      await setAuthToken(result.token);
      await setUser(result.user);

      return { user: result.user, token: result.token };
    },

    async register(
      data: { email: string; password: string; name?: string },
      serverUrlOverride?: string,
    ): Promise<{ user: User; token: string }> {
      const result = await request<{
        success: boolean;
        token?: string;
        user: User;
        error?: string;
      }>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify(data),
        serverUrlOverride,
      });

      if (!result.token) {
        throw new ApiError(
          "Server did not return an authentication token",
          500,
        );
      }

      await setAuthToken(result.token);
      await setUser(result.user);

      return { user: result.user, token: result.token };
    },

    async me(): Promise<{ user: User | null; authenticated?: boolean }> {
      return await request<{ user: User | null; authenticated?: boolean }>("/api/auth/me");
    },

    async logout(): Promise<void> {
      try {
        await request("/api/auth/logout", { method: "POST" });
      } catch {
        // Ignore network errors on logout
      } finally {
        await clearAllAuthData();
      }
    },

    async deleteAccount(): Promise<{ success: boolean }> {
      const result = await request<{ success: boolean }>("/api/auth/account", {
        method: "DELETE",
      });
      await clearAllUserData();
      return result;
    },
  },

  messages: {
    async list(params: {
      page?: number;
      limit?: number;
      view?: string;
      accountId?: string;
      folderId?: string;
      unreadOnly?: boolean;
      starredOnly?: boolean;
      hasAttachments?: boolean;
      query?: string;
    }): Promise<MessageListResponse> {
      const query = new URLSearchParams();
      if (params.page) query.set("page", params.page.toString());
      if (params.limit) query.set("limit", params.limit.toString());
      if (params.view) query.set("view", params.view);
      if (params.accountId) query.set("accountId", params.accountId);
      if (params.folderId) query.set("folderId", params.folderId);
      if (params.unreadOnly) query.set("unreadOnly", "true");
      if (params.starredOnly) query.set("starredOnly", "true");
      if (params.hasAttachments) query.set("hasAttachments", "true");
      if (params.query) query.set("query", params.query);

      const qs = query.toString();
      return await request<MessageListResponse>(
        `/api/messages${qs ? `?${qs}` : ""}`,
      );
    },

    async get(
      id: string,
    ): Promise<{ message: MessageDetail; thread?: MessageDetail[] }> {
      return await request<{
        message: MessageDetail;
        thread?: MessageDetail[];
      }>(`/api/messages/${id}`);
    },

    async update(
      id: string,
      updates: { isRead?: boolean; isStarred?: boolean; folderId?: string },
    ): Promise<{ success: boolean; message: MessageDetail }> {
      return await request<{ success: boolean; message: MessageDetail }>(
        `/api/messages/${id}`,
        {
          method: "PATCH",
          body: JSON.stringify(updates),
        },
      );
    },

    /** The mail exactly as it arrived, headers included. */
    source: (id: string) => request<string>(`/api/messages/${encodeURIComponent(id)}/source`, { timeoutMs: 60000 }),

    async delete(id: string): Promise<{ success: boolean }> {
      return await request<{ success: boolean }>(`/api/messages/${id}`, {
        method: "DELETE",
      });
    },

    async translate(
      id: string,
      targetLanguage: string = "English",
    ): Promise<{
      success: boolean;
      messageId: string;
      original: {
        subject: string | null;
        bodyHtml: string | null;
        bodyText: string | null;
      };
      translated: {
        subject: string;
        bodyHtml: string | null;
        bodyText: string | null;
        detectedLanguage: string;
        isAlreadyEnglish: boolean;
        model: string;
      };
    }> {
      return await request(`/api/messages/${encodeURIComponent(id)}/translate`, {
        method: "POST",
        body: JSON.stringify({ targetLanguage }),
      });
    },

    async batch(
      messageIds: string[],
      action:
        | "mark-read"
        | "mark-unread"
        | "star"
        | "unstar"
        | "trash"
        | "archive"
        | "inbox"
        | "spam"
        | "delete"
        | "move"
        | "snooze"
        | "unsnooze",
      folderId?: string,
      until?: string,
    ): Promise<{ success: boolean; affectedCount: number }> {
      return await request<{ success: boolean; affectedCount: number }>(
        "/api/messages/batch",
        {
          method: "POST",
          body: JSON.stringify({ messageIds, action, folderId, until }),
        },
      );
    },

    /** Applies to everything in a view, not only the loaded page. */
    async viewAction(
      action: "mark-read" | "delete",
      view: string,
      accountId?: string,
    ): Promise<{ success: boolean; affectedCount: number }> {
      return await request<{ success: boolean; affectedCount: number }>(
        "/api/messages/batch",
        { method: "POST", body: JSON.stringify({ action, view, accountId }), timeoutMs: 60000 },
      );
    },

    async send(data: {
      accountId: string;
      to: string[] | string;
      cc?: string[] | string;
      bcc?: string[] | string;
      subject: string;
      bodyText?: string;
      bodyHtml?: string;
      inReplyTo?: string;
      references?: string;
      threadId?: string;
      scheduledAt?: string;
      timezone?: string;
      draftId?: string;
      attachments?: OutgoingAttachment[];
      /** Hold the send this long so it can be undone. */
      delaySeconds?: number;
      /**
       * One id for the whole life of this message. Retries reuse it, so the
       * server never sends twice: a repeat of a delivered send answers
       * `duplicate: true`, one still running answers 409 (retryable).
       */
      clientSendId?: string;
    }): Promise<SendResult> {
      return await request<SendResult>("/api/messages/send", {
        method: "POST",
        headers: data.clientSendId ? { "Idempotency-Key": data.clientSendId } : undefined,
        body: JSON.stringify({ ...data, origin: "mobile" }),
        // SMTP plus saving to the server's Sent folder can take a while.
        timeoutMs: 60000,
      });
    },

    draft: {
      async save(data: {
        draftId?: string;
        accountId: string;
        to: string[] | string;
        cc?: string[] | string;
        bcc?: string[] | string;
        subject: string;
        bodyText?: string;
        bodyHtml?: string;
        inReplyTo?: string;
        threadId?: string;
        attachments?: OutgoingAttachment[];
      }): Promise<{ success: boolean; draft: any }> {
        return await request<{ success: boolean; draft: any }>(
          "/api/messages/draft",
          {
            method: "POST",
            body: JSON.stringify(data),
          },
        );
      },

      async delete(id: string): Promise<{ success: boolean }> {
        return await request<{ success: boolean }>(
          `/api/messages/draft?id=${encodeURIComponent(id)}`,
          {
            method: "DELETE",
          },
        );
      },
    },

    scheduled: {
      async list(accountId?: string): Promise<{ messages: MessageListItem[]; total: number }> {
        const qs = accountId ? `?accountId=${accountId}` : "";
        return await request<{ messages: MessageListItem[]; total: number }>(`/api/messages/scheduled${qs}`);
      },
      async get(id: string): Promise<{ message: MessageDetail; thread?: MessageDetail[] }> {
        return await request<{ message: MessageDetail; thread?: MessageDetail[] }>(`/api/messages/scheduled/${id}`);
      },
      async update(id: string, data: any): Promise<{ success: boolean; scheduledEmail: any }> {
        return await request<{ success: boolean; scheduledEmail: any }>(`/api/messages/scheduled/${id}`, {
          method: "PATCH",
          body: JSON.stringify(data),
        });
      },
      async sendNow(id: string): Promise<{ success: boolean }> {
        return await request<{ success: boolean }>(`/api/messages/scheduled/${id}/send-now`, {
          method: "POST",
        });
      },
      async delete(id: string): Promise<{ success: boolean }> {
        return await request<{ success: boolean }>(`/api/messages/scheduled/${id}`, {
          method: "DELETE",
        });
      },
      /** Takes back a held send; it becomes a draft. 409 once it is already going out. */
      async undo(id: string): Promise<{ success: boolean; draftId: string }> {
        return await request<{ success: boolean; draftId: string }>(
          `/api/messages/scheduled/${id}/undo`,
          { method: "POST" },
        );
      },
    },
  },

  accounts: {
    async list(): Promise<{ accounts: MailAccount[] }> {
      return await request<{ accounts: MailAccount[] }>("/api/accounts");
    },

    async exportJson(): Promise<any> {
      return await request<any>("/api/accounts/export");
    },

    async importJson(payload: any): Promise<{
      success: boolean;
      summary: {
        total: number;
        created: number;
        updated: number;
        skipped: number;
        duplicatesAvoided: number;
        errors: Array<{ email: string; error: string }>;
      };
    }> {
      return await request<any>("/api/accounts/import", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },

    async create(data: {
      label: string;
      emailAddress: string;
      imapHost: string;
      imapPort?: number;
      imapSecure?: boolean;
      imapUser: string;
      imapPassword: string;
      smtpHost: string;
      smtpPort?: number;
      smtpSecure?: boolean;
      smtpUser: string;
      smtpPassword: string;
      caldavUrl?: string;
      caldavUser?: string;
      caldavPassword?: string;
    }): Promise<{ success: boolean; account: MailAccount }> {
      return await request<{ success: boolean; account: MailAccount }>(
        "/api/accounts",
        {
          method: "POST",
          body: JSON.stringify(data),
        },
      );
    },

    async test(data: {
      imapHost: string;
      imapPort?: number;
      imapSecure?: boolean;
      imapUser: string;
      imapPassword: string;
      smtpHost: string;
      smtpPort?: number;
      smtpSecure?: boolean;
      smtpUser: string;
      smtpPassword: string;
    }): Promise<{
      success: boolean;
      imapSuccess: boolean;
      smtpSuccess: boolean;
      error?: string;
    }> {
      return await request<{
        success: boolean;
        imapSuccess: boolean;
        smtpSuccess: boolean;
        error?: string;
      }>("/api/accounts/test", {
        method: "POST",
        body: JSON.stringify(data),
      });
    },

    async update(
      id: string,
      data: {
        syncActive?: boolean;
        calendarSyncActive?: boolean;
        [key: string]: any;
      },
    ): Promise<{ success: boolean; account: MailAccount }> {
      return await request<{ success: boolean; account: MailAccount }>(
        `/api/accounts/${id}`,
        {
          method: "PATCH",
          body: JSON.stringify(data),
        },
      );
    },

    async delete(id: string): Promise<{ success: boolean }> {
      return await request<{ success: boolean }>(`/api/accounts/${id}`, {
        method: "DELETE",
      });
    },
  },

  preferences: {
    async get(): Promise<{ preferences: Preferences }> {
      return await request<{ preferences: Preferences }>("/api/settings/preferences");
    },
    async save(patch: Partial<Preferences>): Promise<{ preferences: Preferences }> {
      return await request<{ preferences: Preferences }>("/api/settings/preferences", {
        method: "PUT",
        body: JSON.stringify(patch),
      });
    },
  },

  folders: {
    async list(): Promise<{
      accounts: {
        id: string;
        label: string;
        emailAddress: string;
        folders: Folder[];
      }[];
      unifiedCounts: {
        inboxUnread: number;
        starred: number;
        spamUnread?: number;
        spamCount?: number;
      };
    }> {
      return await request<any>("/api/folders");
    },
    create: (accountId: string, name: string) =>
      request<{ folder: { id: string } }>("/api/folders", { method: "POST", body: JSON.stringify({ accountId, name }) }),
    rename: (id: string, name: string) =>
      request<unknown>(`/api/folders/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
    remove: (id: string) => request<unknown>(`/api/folders/${id}`, { method: "DELETE" }),
  },

  rules: {
    list: () => request<{ rules: Rule[] }>("/api/rules"),
    create: (rule: RuleInput) => request<unknown>("/api/rules", { method: "POST", body: JSON.stringify(rule) }),
    update: (id: string, patch: Partial<RuleInput & { enabled: boolean }>) =>
      request<unknown>(`/api/rules/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
    remove: (id: string) => request<unknown>(`/api/rules/${id}`, { method: "DELETE" }),
    /** Applies the rule to the mail that is in the inbox now. */
    run: (id: string) => request<{ matched: number }>(`/api/rules/${id}/run`, { method: "POST", timeoutMs: 60000 }),
  },

  blockedSenders: {
    list: () => request<{ senders: { email: string }[] }>("/api/blocked-senders"),
    /** An address, or "@example.com" for everyone there. */
    add: (email: string) =>
      request<unknown>("/api/blocked-senders", { method: "POST", body: JSON.stringify({ email }) }),
    remove: (email: string) =>
      request<unknown>("/api/blocked-senders", { method: "DELETE", body: JSON.stringify({ email }) }),
  },

  vacation: {
    get: (accountId: string) => request<VacationReply>(`/api/accounts/${accountId}/vacation`),
    save: (accountId: string, reply: VacationReply) =>
      request<VacationReply>(`/api/accounts/${accountId}/vacation`, { method: "PUT", body: JSON.stringify(reply) }),
  },

  sync: {
    /** The server answers after `waitMs` at the latest; `pending` means it is still syncing. */
    async trigger(
      params?:
        | { accountId?: string; calendarOnly?: boolean; waitMs?: number }
        | string,
    ): Promise<{ success: boolean; pending?: boolean }> {
      const body =
        typeof params === "string" ? { accountId: params } : params || {};
      return await request<{ success: boolean; pending?: boolean }>("/api/sync", {
        method: "POST",
        body: JSON.stringify(body),
        timeoutMs: 30000,
      });
    },

    async status(accountId?: string): Promise<{ syncing: boolean }> {
      const query = accountId ? `?accountId=${encodeURIComponent(accountId)}` : "";
      return await request<{ syncing: boolean }>(`/api/sync${query}`);
    },
  },

  calendar: {
    async get(
      params: {
        start?: string;
        end?: string;
        calendarId?: string;
        accountId?: string;
      } = {},
    ): Promise<CalendarResponse> {
      const query = new URLSearchParams();
      if (params.start) query.set("start", params.start);
      if (params.end) query.set("end", params.end);
      if (params.calendarId) query.set("calendarId", params.calendarId);
      if (params.accountId) query.set("accountId", params.accountId);

      const qs = query.toString();
      return await request<CalendarResponse>(
        `/api/calendar${qs ? `?${qs}` : ""}`,
      );
    },

    async createEvent(data: {
      calendarId?: string;
      accountId?: string;
      summary: string;
      description?: string;
      location?: string;
      startDate: string;
      endDate: string;
      isAllDay?: boolean;
      rrule?: string;
      guests?: string[];
      meetingLink?: string;
      sendInvites?: boolean;
    }): Promise<{ success: boolean; event: CalendarEvent }> {
      return await request<{ success: boolean; event: CalendarEvent }>(
        "/api/calendar",
        {
          method: "POST",
          body: JSON.stringify(data),
        },
      );
    },

    /** For a repeating event this changes every date of it. */
    updateEvent: (
      id: string,
      patch: {
        summary?: string;
        description?: string;
        location?: string;
        startDate?: string;
        endDate?: string;
        isAllDay?: boolean;
      },
    ) => request<unknown>(`/api/calendar/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) }),

    deleteEvent: (id: string, onlyThisDate = false) =>
      request<unknown>(`/api/calendar/${encodeURIComponent(id)}${onlyThisDate ? "?scope=occurrence" : ""}`, {
        method: "DELETE",
      }),

    /** The event itself; for one date of a series, the series with its first date. */
    getEvent: (id: string) => request<{ event: CalendarEvent }>(`/api/calendar/${encodeURIComponent(id)}`),

    async importIcs(data: {
      calendarId?: string;
      icsContent: string;
    }): Promise<{ success: boolean; count: number; events: CalendarEvent[] }> {
      return await request<{
        success: boolean;
        count: number;
        events: CalendarEvent[];
      }>("/api/calendar/import", {
        method: "POST",
        body: JSON.stringify(data),
      });
    },
  },

  devices: {
    async register(data: {
      token: string;
      platform: string;
      deviceId?: string;
      deviceModel?: string;
    }): Promise<{ success: boolean; device: DeviceRecord }> {
      return await request<{ success: boolean; device: DeviceRecord }>(
        "/api/devices",
        {
          method: "POST",
          body: JSON.stringify(data),
        },
      );
    },

    async unregister(token: string): Promise<{ success: boolean }> {
      return await request<{ success: boolean }>(
        `/api/devices?token=${encodeURIComponent(token)}`,
        {
          method: "DELETE",
        },
      );
    },

    async list(): Promise<{ success: boolean; devices: DeviceRecord[] }> {
      return await request<{ success: boolean; devices: DeviceRecord[] }>(
        "/api/devices",
      );
    },

    async testPush(
      title?: string,
      body?: string,
    ): Promise<{ success: boolean; result: any }> {
      return await request<{ success: boolean; result: any }>(
        "/api/devices/test-push",
        {
          method: "POST",
          body: JSON.stringify({ title, body }),
        },
      );
    },
  },

  settings: {
    trustedSenders: {
      async list(): Promise<{ senders: { id: string; email: string }[] }> {
        return await request<{ senders: { id: string; email: string }[] }>(
          "/api/settings/trusted-senders",
        );
      },

      async add(
        email: string,
      ): Promise<{ success: boolean; sender: { id: string; email: string } }> {
        return await request<{
          success: boolean;
          sender: { id: string; email: string };
        }>("/api/settings/trusted-senders", {
          method: "POST",
          body: JSON.stringify({ email }),
        });
      },

      async remove(email: string): Promise<{ success: boolean }> {
        return await request<{ success: boolean }>(
          `/api/settings/trusted-senders?email=${encodeURIComponent(email)}`,
          {
            method: "DELETE",
          },
        );
      },
    },

    timezone: {
      async get(): Promise<{ timezoneMode: string; timezone: string | null }> {
        return await request<{ timezoneMode: string; timezone: string | null }>("/api/settings/timezone");
      },
      async update(data: {
        timezoneMode: "automatic" | "manual";
        timezone?: string;
      }): Promise<{
        success: boolean;
        timezoneMode: string;
        timezone: string | null;
      }> {
        return await request<{
          success: boolean;
          timezoneMode: string;
          timezone: string | null;
        }>("/api/settings/timezone", {
          method: "PATCH",
          body: JSON.stringify(data),
        });
      },
    },
  },

  ai: {
    async assist(data: {
      action: "rephrase" | "draft";
      text?: string;
      instruction?: string;
      tone?: string;
      messageId?: string;
      threadId?: string;
      subject?: string;
      recipient?: string;
      threadMessages?: Array<{
        from: string;
        to?: string;
        date?: string;
        subject?: string;
        body: string;
      }>;
    }): Promise<{ success: boolean; text: string; action: string; model: string }> {
      return await request<{ success: boolean; text: string; action: string; model: string }>(
        "/api/ai/assist",
        {
          method: "POST",
          body: JSON.stringify(data),
        },
      );
    },
  },

  logs: {
    /** Settings → Activity: sends (each step), syncs, mailbox and account changes. */
    async list(params: {
      category?: string;
      status?: string;
      accountId?: string;
      correlationId?: string;
      cursor?: string;
      limit?: number;
    } = {}): Promise<{ items: ActivityItem[]; nextCursor: string | null }> {
      const q = Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== "")
        .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
        .join("&");
      return await request<{ items: ActivityItem[]; nextCursor: string | null }>(`/api/logs${q ? `?${q}` : ""}`);
    },
    /** Records a failure the server may never have seen (offline, timeout). */
    async report(entry: {
      action: string;
      status: "failure" | "success" | "info" | "retry";
      message: string;
      accountId?: string;
      correlationId?: string;
      details?: Record<string, unknown>;
    }): Promise<void> {
      await request("/api/logs", { method: "POST", body: JSON.stringify(entry), timeoutMs: 10000 });
    },
  },

  contacts: {
    async list(query?: string, limit?: number): Promise<{ contacts: ContactEntry[]; total?: number }> {
      const q = query ? `query=${encodeURIComponent(query)}` : "";
      const l = limit ? `limit=${limit}` : "";
      const params = [q, l].filter(Boolean).join("&");
      return await request<{ contacts: ContactEntry[]; total?: number }>(
        `/api/contacts${params ? `?${params}` : ""}`
      );
    },
  },
};
