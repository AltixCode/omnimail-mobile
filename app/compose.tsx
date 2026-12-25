import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Modal,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { ThemedSwitch } from "../src/components/ThemedSwitch";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter, router as appRouter } from "expo-router";
import { WebView } from "react-native-webview";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import {
  X,
  Send,
  ChevronDown,
  ChevronRight,
  Check,
  Paperclip,
  FileText,
  Trash2,
  Bold,
  Italic,
  Underline,
  List,
  Clock,
  Calendar,
  Search,
  AlertCircle,
  Save,
  Sparkles,
  WandSparkles,
  RotateCcw,
} from "lucide-react-native";
import { useTheme } from "../src/context/ThemeContext";
import { api } from "../src/services/api";
import { sendWithFeedback } from "../src/services/sendFeedback";
import { toast, runAction, newClientSendId } from "../src/services/feedback";
import { MailAccount, ContactEntry } from "../src/types";
import {
  getStoredContacts,
  saveStoredContacts,
  addStoredContacts,
} from "../src/services/storage";
import { Spacing, Typography } from "../src/constants/theme";
import { usePreferences } from "../src/context/PreferencesContext";
import { ActionSheet, Sheet } from "../src/components/ActionSheet";
import {
  containsSignature,
  forwardedAttachments,
  forwardedBody,
  signatureHtml,
  withSignature,
} from "../src/services/composerExtras";
import { contentSecurityPolicy, linkAction, stripActiveContent } from "../src/services/emailHtml";
import { draftContentKey } from "../src/services/draftKey";
import {
  COMMON_TIMEZONES,
  getDeviceTimezone,
  wallTimeToUTC,
  getWallClockInTimezone,
  getMobileSchedulePresets,
} from "../src/services/timezone";

function plainTextToHtml(text: string): string {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return escaped.replace(/\n/g, "<br>");
}

function htmlToPlainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cleanRedundantListMarkers(html: string): string {
  if (!html) return "";
  let cleaned = html.replace(
    /(<ul\b[^>]*>[\s\S]*?<\/ul>)/gi,
    (ulBlock) => {
      return ulBlock.replace(
        /(<li\b[^>]*>(?:\s*<(?:p|span|div)\b[^>]*>)*)([\s\u00a0]*(?:[-*+•·–—]|\d+[\.\)])[\s\u00a0]*)+/gi,
        (match, prefix) => prefix
      );
    }
  );
  cleaned = cleaned.replace(
    /(<ol\b[^>]*>[\s\S]*?<\/ol>)/gi,
    (olBlock) => {
      return olBlock.replace(
        /(<li\b[^>]*>(?:\s*<(?:p|span|div)\b[^>]*>)*)([\s\u00a0]*(?:\d+[\.\)]|[-*+•·–—])[\s\u00a0]*)+/gi,
        (match, prefix) => prefix
      );
    }
  );
  return cleaned;
}

function formatScheduledDisplay(isoString: string, timeZone: string): string {
  try {
    const d = new Date(isoString);
    return new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(d);
  } catch {
    return isoString;
  }
}

interface LocalAttachment {
  name: string;
  size: number;
  uri?: string;
  mimeType: string;
  dataBase64?: string;
  /** A file of a stored message; the server copies it when sending. */
  sourceAttachmentId?: string;
}

export default function ComposeScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    accountId?: string;
    to?: string;
    cc?: string;
    subject?: string;
    bodyText?: string;
    inReplyTo?: string;
    references?: string;
    threadId?: string;
    scheduledId?: string;
    draftId?: string;
    replyToMessageId?: string;
    forwardFromId?: string;
  }>();

  const isScheduledEdit = Boolean(params.scheduledId);
  const cleanScheduledId = params.scheduledId
    ? params.scheduledId.replace(/^sched_/, "")
    : "";

  const { colors, isDark } = useTheme();
  const { preferences } = usePreferences();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [bccInput, setBccInput] = useState("");
  const [includeSignature, setIncludeSignature] = useState(true);
  // Lets the editor's own script run while anything pasted or forwarded cannot.
  const [scriptNonce] = useState(() => Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2));
  // What the composer looked like before the user touched it.
  const baselineKeyRef = useRef<string>(
    draftContentKey({
      to: (params.to ?? "").split(/[,;]/).map((x) => x.trim().replace(/^<|>$/g, "")).filter(Boolean),
      cc: (params.cc ?? "").split(/[,;]/).map((x) => x.trim().replace(/^<|>$/g, "")).filter(Boolean),
      bcc: [],
      subject: params.subject ?? "",
      bodyHtml: params.bodyText ? plainTextToHtml(params.bodyText) : "",
      attachments: [],
    }),
  );
  const savingPromiseRef = useRef<Promise<unknown>>(Promise.resolve());

  const [accounts, setAccounts] = useState<MailAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>(
    params.accountId || "",
  );
  const [showCc, setShowCc] = useState<boolean>(Boolean(params.cc));

  const initialToChips = useMemo(() => {
    if (!params.to) return [];
    return params.to
      .split(/[,;]/)
      .map((s) => s.trim().replace(/^<|>$/g, ""))
      .filter(Boolean);
  }, [params.to]);

  const initialCcChips = useMemo(() => {
    if (!params.cc) return [];
    return params.cc
      .split(/[,;]/)
      .map((s) => s.trim().replace(/^<|>$/g, ""))
      .filter(Boolean);
  }, [params.cc]);

  const [toChips, setToChips] = useState<string[]>(initialToChips);
  const [toInput, setToInput] = useState<string>("");
  const [ccChips, setCcChips] = useState<string[]>(initialCcChips);
  const [ccInput, setCcInput] = useState<string>("");

  // Draft state
  const [draftId, setDraftId] = useState<string | null>(params.draftId || null);
  const [draftStatus, setDraftStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [lastSavedTime, setLastSavedTime] = useState<Date | null>(null);
  const draftSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftIdRef = useRef<string | null>(params.draftId || null);
  // One idempotency key per message being composed: retries never send twice.
  const clientSendIdRef = useRef<string>(newClientSendId());
  const isSavingDraftRef = useRef<boolean>(false);
  const queuedAutoSaveRef = useRef<boolean>(false);
  const isFinalizedRef = useRef<boolean>(false);
  const lastSavedFingerprintRef = useRef<string | null>(null);
  const loadedDraftIdRef = useRef<string | null>(null);
  const loadedScheduledIdRef = useRef<string | null>(null);

  // Contacts memory and auto-complete state
  const [contacts, setContacts] = useState<ContactEntry[]>([]);
  const [activeRecipientField, setActiveRecipientField] = useState<"to" | "cc" | null>(null);

  // Load contacts from memory and fetch fresh from server
  useEffect(() => {
    getStoredContacts()
      .then((stored) => {
        if (stored && stored.length > 0) {
          setContacts(stored);
        }
      })
      .catch(() => {});

    api.contacts
      .list(undefined, 500)
      .then((res) => {
        if (res.contacts && Array.isArray(res.contacts)) {
          setContacts((prev) => {
            const map = new Map(prev.map((c) => [c.address.toLowerCase(), c]));
            for (const c of res.contacts) {
              map.set(c.address.toLowerCase(), c);
            }
            const merged = Array.from(map.values());
            saveStoredContacts(merged).catch(() => {});
            return merged;
          });
        }
      })
      .catch((err) => {
        console.warn("Could not fetch remote contacts:", err);
      });
  }, []);

  // Merge all user accounts into contacts for global cross-account autocomplete
  useEffect(() => {
    if (accounts && accounts.length > 0) {
      setContacts((prev) => {
        const map = new Map(prev.map((c) => [c.address.toLowerCase(), c]));
        let modified = false;
        for (const acc of accounts) {
          if (acc.emailAddress) {
            const lower = acc.emailAddress.toLowerCase();
            if (!map.has(lower)) {
              map.set(lower, {
                address: lower,
                name: acc.label || null,
                count: 500,
              });
              modified = true;
            }
          }
        }
        return modified ? Array.from(map.values()) : prev;
      });
    }
  }, [accounts]);

  // Debounced server search to guarantee any known contact across all accounts is suggested
  useEffect(() => {
    const rawVal = activeRecipientField === "to" ? toInput : activeRecipientField === "cc" ? ccInput : "";
    const query = rawVal.trim().toLowerCase();
    if (query.length < 2) return;

    const timer = setTimeout(() => {
      api.contacts
        .list(query, 50)
        .then((res) => {
          if (res.contacts && Array.isArray(res.contacts)) {
            setContacts((prev) => {
              const map = new Map(prev.map((c) => [c.address.toLowerCase(), c]));
              let added = false;
              for (const c of res.contacts) {
                const lower = c.address.toLowerCase();
                if (!map.has(lower)) {
                  map.set(lower, c);
                  added = true;
                }
              }
              return added ? Array.from(map.values()) : prev;
            });
          }
        })
        .catch(() => {});
    }, 250);

    return () => clearTimeout(timer);
  }, [toInput, ccInput, activeRecipientField]);

  const getCleanRecipients = (chips: string[], currentInput: string): string[] => {
    const list = [...chips];
    if (currentInput.trim()) {
      const parts = currentInput.split(/[,;]/);
      for (const part of parts) {
        const clean = part.trim().replace(/^<|>$/g, "").replace(/[,;]/g, "");
        if (clean && !list.includes(clean)) {
          list.push(clean);
        }
      }
    }
    return list;
  };

  const getSuggestions = (field: "to" | "cc") => {
    const inputVal = field === "to" ? toInput : ccInput;
    const chips = field === "to" ? toChips : ccChips;
    const query = inputVal.trim().toLowerCase();

    return contacts
      .filter((c) => !chips.includes(c.address))
      .filter((c) => {
        if (!query) return true;
        return (
          c.address.toLowerCase().includes(query) ||
          (c.name && c.name.toLowerCase().includes(query))
        );
      })
      .slice(0, 10);
  };

  const handleRecipientTextChange = (field: "to" | "cc", text: string) => {
    if (text.includes(",") || text.includes(";")) {
      const parts = text.split(/[,;]/);
      const endsWithDelim = text.endsWith(",") || text.endsWith(";");
      const completedParts = endsWithDelim ? parts : parts.slice(0, -1);
      const remainder = endsWithDelim ? "" : (parts[parts.length - 1] || "");

      const toAdd: string[] = [];
      for (const part of completedParts) {
        const clean = part.trim().replace(/^<|>$/g, "").replace(/[,;]/g, "");
        if (clean && !toAdd.includes(clean)) {
          toAdd.push(clean);
        }
      }

      if (field === "to") {
        if (toAdd.length > 0) {
          setToChips((prev) => {
            const next = [...prev];
            for (const c of toAdd) {
              if (!next.includes(c)) next.push(c);
            }
            return next;
          });
        }
        setToInput(remainder);
        setActiveRecipientField(null);
      } else {
        if (toAdd.length > 0) {
          setCcChips((prev) => {
            const next = [...prev];
            for (const c of toAdd) {
              if (!next.includes(c)) next.push(c);
            }
            return next;
          });
        }
        setCcInput(remainder);
        setActiveRecipientField(null);
      }
    } else {
      if (field === "to") {
        setToInput(text);
        setActiveRecipientField("to");
      } else {
        setCcInput(text);
        setActiveRecipientField("cc");
      }
    }
  };

  const handleSelectSuggestion = (field: "to" | "cc", contact: ContactEntry) => {
    if (field === "to") {
      if (!toChips.includes(contact.address)) {
        setToChips((prev) => [...prev, contact.address]);
      }
      setToInput("");
      setActiveRecipientField(null);
    } else {
      if (!ccChips.includes(contact.address)) {
        setCcChips((prev) => [...prev, contact.address]);
      }
      setCcInput("");
      setActiveRecipientField(null);
    }
  };

  const commitCurrentInput = (field: "to" | "cc") => {
    const inputVal = field === "to" ? toInput : ccInput;
    const parts = inputVal
      .split(/[,;]/)
      .map((s) => s.trim().replace(/^<|>$/g, "").replace(/[,;]/g, ""))
      .filter(Boolean);
    if (parts.length > 0) {
      if (field === "to") {
        setToChips((prev) => {
          const next = [...prev];
          for (const item of parts) {
            if (!next.includes(item)) next.push(item);
          }
          return next;
        });
        setToInput("");
      } else {
        setCcChips((prev) => {
          const next = [...prev];
          for (const item of parts) {
            if (!next.includes(item)) next.push(item);
          }
          return next;
        });
        setCcInput("");
      }
    }
  };

  const [subject, setSubject] = useState<string>(params.subject || "");

  // Timezone and scheduling state
  const [effectiveTimezone, setEffectiveTimezone] = useState<string>(getDeviceTimezone());
  const [scheduleTimezone, setScheduleTimezone] = useState<string>(getDeviceTimezone());
  const [scheduleModalVisible, setScheduleModalVisible] = useState<boolean>(false);
  const [scheduleTzModalVisible, setScheduleTzModalVisible] = useState<boolean>(false);
  const [tzSearchQuery, setTzSearchQuery] = useState<string>("");
  const [selectedScheduleDate, setSelectedScheduleDate] = useState<string>("");
  const [selectedScheduleTime, setSelectedScheduleTime] = useState<string>("08:00");
  const [originalScheduledAt, setOriginalScheduledAt] = useState<string | null>(null);
  const [loadingScheduled, setLoadingScheduled] = useState<boolean>(false);

  // Rich text body editor
  const webviewRef = useRef<WebView>(null);
  const initialEditorHtmlRef = useRef<string>(
    params.bodyText ? plainTextToHtml(params.bodyText) : "",
  );
  const [editorHtml, setEditorHtml] = useState<string>(
    initialEditorHtmlRef.current,
  );
  const [editorHeight, setEditorHeight] = useState<number>(250);

  const [attachments, setAttachments] = useState<LocalAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [accountModalVisible, setAccountModalVisible] = useState(false);

  // AI Help Me Write & Rephrasing states
  const [aiModalVisible, setAiModalVisible] = useState(false);
  const [aiInstruction, setAiInstruction] = useState("");
  const [aiTone, setAiTone] = useState("professional");
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [isRephrasing, setIsRephrasing] = useState(false);
  const [aiDraftResult, setAiDraftResult] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [previousHtml, setPreviousHtml] = useState<string | null>(null);
  const [showUndoBanner, setShowUndoBanner] = useState(false);

  const setEditorContent = (html: string) => {
    setEditorHtml(html);
    webviewRef.current?.injectJavaScript(`
      var editor = document.getElementById('editor');
      if (editor) {
        editor.innerHTML = ${JSON.stringify(html)};
        reportHeight();
        reportContent();
      }
      true;
    `);
  };

  const handleAiRephrase = async () => {
    const plainText = htmlToPlainText(editorHtml).trim();
    if (!plainText) {
      Alert.alert(
        "Nothing to Rephrase",
        "Please write some basic text in your email first, or tap 'Draft with AI' to write from scratch.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Draft with AI",
            onPress: () => {
              setAiModalVisible(true);
              setAiInstruction("");
            },
          },
        ]
      );
      return;
    }

    setIsRephrasing(true);
    setAiError(null);
    try {
      setPreviousHtml(editorHtml);
      const res = await api.ai.assist({
        action: "rephrase",
        text: plainText,
        tone: aiTone,
        messageId: params.replyToMessageId,
        threadId: params.threadId,
        subject,
        recipient: toChips.join(", "),
      });

      if (res && res.text) {
        const newHtml = plainTextToHtml(res.text);
        setEditorContent(newHtml);
        setShowUndoBanner(true);
        setTimeout(() => setShowUndoBanner(false), 8000);
      }
    } catch (err: any) {
      Alert.alert("AI Error", err.message || "Failed to rephrase email.");
    } finally {
      setIsRephrasing(false);
    }
  };

  const handleAiDraft = async () => {
    const plainText = htmlToPlainText(editorHtml).trim();
    const prompt = aiInstruction.trim();

    if (!prompt && !plainText) {
      setAiError("Please enter what you want the email to say or change.");
      return;
    }

    setIsAiLoading(true);
    setAiError(null);
    try {
      const res = await api.ai.assist({
        action: "draft",
        text: plainText,
        instruction: prompt || "Draft a helpful, professional reply based on the thread context.",
        tone: aiTone,
        messageId: params.replyToMessageId,
        threadId: params.threadId,
        subject,
        recipient: toChips.join(", "),
      });

      if (res && res.text) {
        setAiDraftResult(res.text);
      }
    } catch (err: any) {
      setAiError(err.message || "Failed to draft email with AI.");
    } finally {
      setIsAiLoading(false);
    }
  };

  const handleInsertAiDraft = () => {
    if (!aiDraftResult) return;
    setPreviousHtml(editorHtml);
    const newHtml = plainTextToHtml(aiDraftResult);
    setEditorContent(newHtml);
    setAiDraftResult(null);
    setAiInstruction("");
    setAiModalVisible(false);
    setShowUndoBanner(true);
    setTimeout(() => setShowUndoBanner(false), 8000);
  };

  const handleUndoAi = () => {
    if (previousHtml !== null) {
      setEditorContent(previousHtml);
      setPreviousHtml(null);
      setShowUndoBanner(false);
    }
  };

  const runEditorCommand = (command: string) => {
    webviewRef.current?.injectJavaScript(
      `document.execCommand('${command}'); true;`,
    );
  };

  const [composeHtmlSource] = useState(() => {
    const textColor = isDark ? "#E2E8F0" : "#1E293B";
    const bgColor = isDark ? "#111827" : "#FFFFFF";
    const placeholderColor = isDark ? "#94A3B8" : "#5B6A81";
    return `
      <!DOCTYPE html>
      <html>
        <head>
          <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(scriptNonce, preferences.remoteImages === "always")}">
          <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
          <style>
            html, body { margin: 0; padding: 0; }
            body {
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
              font-size: 15px;
              line-height: 1.55;
              color: ${textColor};
              background-color: ${bgColor};
              padding: 16px;
              word-wrap: break-word;
              overflow-wrap: break-word;
            }
            #editor { min-height: 200px; outline: none; }
            #editor:empty:before {
              content: attr(data-placeholder);
              color: ${placeholderColor};
            }
            ul, ol { padding-left: 20px; }
          </style>
        </head>
        <body>
          <div id="editor" contenteditable="true" data-placeholder="Compose email..."></div>
          <script nonce="${scriptNonce}">
            var editor = document.getElementById('editor');
            editor.innerHTML = ${JSON.stringify(initialEditorHtmlRef.current).replace(/</g, "\\u003c")};

            function post(type, payload) {
              if (window.ReactNativeWebView) {
                window.ReactNativeWebView.postMessage(JSON.stringify({ type: type, payload: payload }));
              }
            }
            function reportHeight() {
              post('height', document.body.scrollHeight);
            }
            function reportContent() {
              post('content', editor.innerHTML);
            }

            editor.addEventListener('input', function () {
              reportContent();
              reportHeight();
            });

            reportHeight();
            window.addEventListener('load', reportHeight);
            var reportCount = 0;
            var reportInterval = setInterval(function () {
              reportHeight();
              reportCount += 1;
              if (reportCount > 10) clearInterval(reportInterval);
            }, 300);
            if (window.ResizeObserver) {
              new ResizeObserver(reportHeight).observe(document.body);
            }
          </script>
        </body>
      </html>
    `;
  });

  // Load accounts and timezone preferences
  useEffect(() => {
    loadAccounts();
    loadTimezonePreference();
  }, []);

  // If editing an existing scheduled email, fetch full details once per ID
  useEffect(() => {
    if (params.scheduledId && loadedScheduledIdRef.current !== params.scheduledId) {
      loadedScheduledIdRef.current = params.scheduledId;
      loadScheduledEmail(params.scheduledId);
    }
  }, [params.scheduledId]);

  // If opening an existing draft, fetch full details once per ID
  useEffect(() => {
    if (params.draftId && loadedDraftIdRef.current !== params.draftId) {
      loadedDraftIdRef.current = params.draftId;
      loadDraftEmail(params.draftId);
    }
  }, [params.draftId]);

  // Leaving by any route (close, swipe down, Android back) keeps what was
  // written. Sending and discarding mark the composer final first.
  const saveOnLeaveRef = useRef<() => void>(() => {});
  useEffect(() => {
    return () => {
      const done = isFinalizedRef.current;
      isFinalizedRef.current = true;
      if (draftSaveTimeoutRef.current) {
        clearTimeout(draftSaveTimeoutRef.current);
        draftSaveTimeoutRef.current = null;
      }
      if (!done) saveOnLeaveRef.current();
    };
  }, []);

  const loadAccounts = async () => {
    try {
      const res = await api.accounts.list();
      const activeAccounts = (res.accounts || []).filter(
        (a) => a.syncActive !== false,
      );
      setAccounts(activeAccounts);
      const preferred =
        activeAccounts.find((a) => a.id === (params.accountId || preferences.defaultAccountId)) ??
        activeAccounts[0];
      if (!selectedAccountId && preferred) {
        setSelectedAccountId(preferred.id);
      }
      if (params.forwardFromId) await loadForward(params.forwardFromId, preferred?.signature);
    } catch (err) {
      console.warn("Failed to load accounts for composer:", err);
    }
  };

  const loadForward = async (messageId: string, signature?: string | null) => {
    try {
      const { message: original } = await api.messages.get(messageId);
      const html = stripActiveContent(
        withSignature("", signature) + forwardedBody(original),
      );
      const files: LocalAttachment[] = forwardedAttachments(original.attachments, original.bodyHtml).map((a) => ({
        name: a.filename,
        size: a.size,
        mimeType: a.contentType,
        sourceAttachmentId: a.sourceAttachmentId,
      }));
      initialEditorHtmlRef.current = html;
      setEditorContent(html);
      setAttachments((prev) => [...files, ...prev]);
      baselineKeyRef.current = draftContentKey({
        to: [],
        cc: [],
        bcc: [],
        subject: params.subject ?? "",
        bodyHtml: html,
        attachments: files,
      });
    } catch (err: any) {
      toast.error("Could not load the original message", {
        description: err?.message,
        action: { label: "Retry", onPress: () => void loadForward(messageId, signature) },
      });
    }
  };

  const loadTimezonePreference = async () => {
    try {
      const pref = await api.settings.timezone.get();
      if (pref.timezoneMode === "manual" && pref.timezone) {
        setEffectiveTimezone(pref.timezone);
        setScheduleTimezone(pref.timezone);
      } else {
        const devTz = getDeviceTimezone();
        setEffectiveTimezone(devTz);
        setScheduleTimezone(devTz);
      }
    } catch (err) {
      const devTz = getDeviceTimezone();
      setEffectiveTimezone(devTz);
      setScheduleTimezone(devTz);
    }
  };

  const loadScheduledEmail = async (id: string) => {
    try {
      setLoadingScheduled(true);
      const cleanId = id.replace(/^sched_/, "");
      const res = await api.messages.scheduled.get(cleanId);
      const msg = res.message;
      if (msg) {
        if (msg.accountId) setSelectedAccountId(msg.accountId);

        let toArr: string[] = [];
        try {
          const parsed = JSON.parse(msg.toAddresses || "[]");
          toArr = Array.isArray(parsed) ? parsed : [String(parsed)];
        } catch {
          toArr = (msg.toAddresses || "").split(/[,;]/);
        }
        setToChips(toArr.map((s) => s.trim().replace(/^<|>$/g, "")).filter(Boolean));
        setToInput("");

        let ccArr: string[] = [];
        if (msg.ccAddresses) {
          try {
            const parsed = JSON.parse(msg.ccAddresses);
            ccArr = Array.isArray(parsed) ? parsed : [String(parsed)];
          } catch {
            ccArr = msg.ccAddresses.split(/[,;]/);
          }
        }
        const cleanedCc = ccArr.map((s) => s.trim().replace(/^<|>$/g, "")).filter(Boolean);
        setCcChips(cleanedCc);
        setCcInput("");
        if (cleanedCc.length > 0) setShowCc(true);

        setSubject(msg.subject || "");
        let bccArr: string[] = [];
        try {
          const parsed = JSON.parse(msg.bccAddresses || "[]");
          bccArr = Array.isArray(parsed) ? parsed : [String(parsed)];
        } catch {
          bccArr = (msg.bccAddresses || "").split(/[,;]/);
        }
        bccArr = bccArr.map((x) => x.trim().replace(/^<|>$/g, "")).filter(Boolean);
        setBccInput(bccArr.join(", "));
        if (bccArr.length > 0) setShowCc(true);

        const bodyHtmlContent = stripActiveContent(
          msg.bodyHtml || (msg.bodyText ? plainTextToHtml(msg.bodyText) : ""),
        );
        setEditorHtml(bodyHtmlContent);
        initialEditorHtmlRef.current = bodyHtmlContent;

        // Inject into WebView DOM if already mounted
        webviewRef.current?.injectJavaScript(`
          if (document.getElementById('editor')) {
            document.getElementById('editor').innerHTML = ${JSON.stringify(bodyHtmlContent)};
          }
          true;
        `);

        if (msg.scheduledAt) {
          setOriginalScheduledAt(msg.scheduledAt);
          const scheduledDate = new Date(msg.scheduledAt);
          const tz = msg.timezone || effectiveTimezone;
          setScheduleTimezone(tz);
          const wall = getWallClockInTimezone(scheduledDate, tz);
          setSelectedScheduleDate(
            `${wall.year}-${String(wall.month).padStart(2, "0")}-${String(wall.day).padStart(2, "0")}`,
          );
          setSelectedScheduleTime(
            `${String(wall.hour).padStart(2, "0")}:${String(wall.minute).padStart(2, "0")}`,
          );
        }

        if (msg.attachments && Array.isArray(msg.attachments)) {
          setAttachments(
            msg.attachments.map((att: any) => ({
              name: att.filename,
              size: att.size || 0,
              mimeType: att.contentType || "application/octet-stream",
              dataBase64: att.dataBase64,
            })),
          );
        }
      }
    } catch (err: any) {
      console.error("Failed to load scheduled email:", err);
      Alert.alert("Error", err.message || "Failed to load scheduled email.");
    } finally {
      setLoadingScheduled(false);
    }
  };

  const loadDraftEmail = async (id: string) => {
    try {
      const res = await api.messages.get(id);
      const msg = res.message;
      if (msg) {
        if (msg.accountId) setSelectedAccountId(msg.accountId);

        let toArr: string[] = [];
        try {
          const parsed = JSON.parse(msg.toAddresses || "[]");
          toArr = Array.isArray(parsed) ? parsed : [String(parsed)];
        } catch {
          toArr = (msg.toAddresses || "").split(/[,;]/);
        }
        setToChips(toArr.map((s) => s.trim().replace(/^<|>$/g, "")).filter(Boolean));
        setToInput("");

        let ccArr: string[] = [];
        if (msg.ccAddresses) {
          try {
            const parsed = JSON.parse(msg.ccAddresses);
            ccArr = Array.isArray(parsed) ? parsed : [String(parsed)];
          } catch {
            ccArr = msg.ccAddresses.split(/[,;]/);
          }
        }
        const cleanedCc = ccArr.map((s) => s.trim().replace(/^<|>$/g, "")).filter(Boolean);
        setCcChips(cleanedCc);
        setCcInput("");
        if (cleanedCc.length > 0) setShowCc(true);

        setSubject(msg.subject || "");
        let bccArr: string[] = [];
        try {
          const parsed = JSON.parse(msg.bccAddresses || "[]");
          bccArr = Array.isArray(parsed) ? parsed : [String(parsed)];
        } catch {
          bccArr = (msg.bccAddresses || "").split(/[,;]/);
        }
        bccArr = bccArr.map((x) => x.trim().replace(/^<|>$/g, "")).filter(Boolean);
        setBccInput(bccArr.join(", "));
        if (bccArr.length > 0) setShowCc(true);

        const bodyHtmlContent = stripActiveContent(
          msg.bodyHtml || (msg.bodyText ? plainTextToHtml(msg.bodyText) : ""),
        );
        setEditorHtml(bodyHtmlContent);
        initialEditorHtmlRef.current = bodyHtmlContent;

        webviewRef.current?.injectJavaScript(`
          if (document.getElementById('editor')) {
            document.getElementById('editor').innerHTML = ${JSON.stringify(bodyHtmlContent)};
          }
          true;
        `);

        const loadedAttachments: LocalAttachment[] =
          msg.attachments && Array.isArray(msg.attachments)
            ? msg.attachments.map((att: any) => ({
                name: att.filename,
                size: att.size || 0,
                mimeType: att.contentType || "application/octet-stream",
                dataBase64: att.dataBase64,
              }))
            : [];

        if (loadedAttachments.length > 0) {
          setAttachments(loadedAttachments);
        }
        draftIdRef.current = id;
        setDraftId(id);
        baselineKeyRef.current = draftContentKey({
          to: toArr.map((x) => x.trim().replace(/^<|>$/g, "")).filter(Boolean),
          cc: cleanedCc,
          bcc: bccArr,
          subject: msg.subject || "",
          bodyHtml: bodyHtmlContent,
          attachments: loadedAttachments,
        });
        lastSavedFingerprintRef.current = JSON.stringify({
          accountId: msg.accountId || selectedAccountId || "",
          to: toArr.map((s) => s.trim().replace(/^<|>$/g, "")).filter(Boolean),
          cc: cleanedCc,
          subject: (msg.subject || "").trim(),
          bodyHtml: cleanRedundantListMarkers(bodyHtmlContent),
          attachments: loadedAttachments.map((a) => `${a.name}:${a.size}:${a.uri || ""}`),
        });
        setDraftStatus("saved");
      }
    } catch (err: any) {
      console.error("Failed to load draft email:", err);
    }
  };

  // Compute preset dates based on scheduleTimezone
  const schedulePresets = useMemo(() => {
    return getMobileSchedulePresets(new Date(), scheduleTimezone);
  }, [scheduleTimezone]);

  // Ensure default custom date is tomorrow in scheduleTimezone
  useEffect(() => {
    if (!selectedScheduleDate) {
      const wall = getWallClockInTimezone(new Date(), scheduleTimezone);
      const base = new Date(Date.UTC(wall.year, wall.month - 1, wall.day + 1, 12, 0, 0));
      setSelectedScheduleDate(
        `${base.getUTCFullYear()}-${String(base.getUTCMonth() + 1).padStart(2, "0")}-${String(base.getUTCDate()).padStart(2, "0")}`,
      );
    }
  }, [scheduleTimezone, selectedScheduleDate]);

  const selectedAccount = accounts.find((a) => a.id === selectedAccountId);

  const formatFileSize = (bytes: number): string => {
    if (!bytes || bytes === 0) return "0 B";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const totalAttachmentsSize = attachments.reduce((sum, a) => sum + a.size, 0);

  const handlePickAttachment = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        multiple: true,
        copyToCacheDirectory: true,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const newItems: LocalAttachment[] = result.assets.map((asset) => ({
          name: asset.name,
          size: asset.size || 0,
          uri: asset.uri,
          mimeType: asset.mimeType || "application/octet-stream",
        }));

        const MAX_TOTAL_SIZE = 25 * 1024 * 1024;
        const currentSum = attachments.reduce((sum, a) => sum + a.size, 0);
        const incomingSum = newItems.reduce((sum, a) => sum + a.size, 0);

        if (currentSum + incomingSum > MAX_TOTAL_SIZE) {
          Alert.alert(
            "Attachment Size Exceeded",
            "Total attachment size cannot exceed 25 MB. Please select smaller files.",
          );
          return;
        }

        setAttachments((prev) => [...prev, ...newItems]);
      }
    } catch (err: any) {
      console.warn("Error picking document:", err);
      Alert.alert("Attachment Error", err.message || "Failed to attach file.");
    }
  };

  const handleRemoveAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const getEncodedAttachments = async () =>
    attachments.length === 0 ? undefined : getEncodedAttachmentsFromList(attachments);

  const selectedSignature = selectedAccount?.signature;
  /** The body as it will be sent: the signature is added once, at the end. */
  const outgoingHtml = () => {
    const html = cleanRedundantListMarkers(editorHtml);
    return includeSignature && !containsSignature(html, selectedSignature)
      ? withSignature(html, selectedSignature)
      : html;
  };
  const bccList = () => getCleanRecipients([], bccInput);

  const validateEmailFields = (): boolean => {
    if (!selectedAccountId) {
      Alert.alert("Missing Account", "Please select an account to send from.");
      return false;
    }
    const finalTo = getCleanRecipients(toChips, toInput);
    if (finalTo.length === 0) {
      Alert.alert(
        "Missing Recipient",
        "Please enter at least one recipient email address in 'To'.",
      );
      return false;
    }
    if (!subject.trim()) {
      Alert.alert("Missing Subject", "Please provide a subject line.");
      return false;
    }
    return true;
  };

  const latestDraftStateRef = useRef({
    selectedAccountId,
    accounts,
    toChips,
    toInput,
    ccChips,
    ccInput,
    subject,
    editorHtml,
    attachments,
    sending,
    isScheduledEdit,
    bccInput,
  });
  latestDraftStateRef.current = {
    bccInput,
    selectedAccountId,
    accounts,
    toChips,
    toInput,
    ccChips,
    ccInput,
    subject,
    editorHtml,
    attachments,
    sending,
    isScheduledEdit,
  };

  const getEncodedAttachmentsFromList = async (list: LocalAttachment[]) => {
    if (list.length === 0) return [];
    return await Promise.all(
      list.map(async (att) => {
        if (att.sourceAttachmentId) {
          return {
            sourceAttachmentId: att.sourceAttachmentId,
            filename: att.name,
            contentType: att.mimeType,
            size: att.size,
          };
        }
        let base64Data = att.dataBase64 || "";
        if (!base64Data && att.uri) {
          if (Platform.OS === "web") {
            const fetchRes = await fetch(att.uri);
            const blob = await fetchRes.blob();
            base64Data = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onloadend = () => {
                const resStr = (reader.result as string) || "";
                const commaIdx = resStr.indexOf(",");
                resolve(commaIdx !== -1 ? resStr.slice(commaIdx + 1) : resStr);
              };
              reader.onerror = reject;
              reader.readAsDataURL(blob);
            });
          } else {
            base64Data = await FileSystem.readAsStringAsync(att.uri, {
              encoding: FileSystem.EncodingType.Base64,
            });
          }
        }
        return {
          filename: att.name,
          content: base64Data,
          contentType: att.mimeType,
          size: att.size,
        };
      }),
    );
  };

  const contentKey = () => {
    const state = latestDraftStateRef.current;
    return draftContentKey({
      to: getCleanRecipients(state.toChips, state.toInput),
      cc: getCleanRecipients(state.ccChips, state.ccInput),
      bcc: getCleanRecipients([], state.bccInput),
      subject: state.subject,
      bodyHtml: state.editorHtml,
      attachments: state.attachments,
    });
  };
  const isUntouched = () => contentKey() === baselineKeyRef.current;

  const draftPayload = async (accountId: string) => {
    const state = latestDraftStateRef.current;
    const cc = getCleanRecipients(state.ccChips, state.ccInput);
    const html = cleanRedundantListMarkers(state.editorHtml);
    return {
      draftId: draftIdRef.current || undefined,
      accountId,
      to: getCleanRecipients(state.toChips, state.toInput),
      cc: cc.length > 0 ? cc : undefined,
      bcc: getCleanRecipients([], state.bccInput),
      subject: state.subject.trim(),
      bodyText: htmlToPlainText(html),
      bodyHtml: html,
      inReplyTo: params.inReplyTo,
      threadId: params.threadId,
      attachments: await getEncodedAttachmentsFromList(state.attachments),
    };
  };

  const handleSaveDraft = async (isAutoSave: boolean = false) => {
    const state = latestDraftStateRef.current;
    if (state.isScheduledEdit || state.sending || isFinalizedRef.current) return;

    const accId = state.selectedAccountId || state.accounts[0]?.id;
    if (!accId) return;

    const finalTo = getCleanRecipients(state.toChips, state.toInput);
    const finalCc = getCleanRecipients(state.ccChips, state.ccInput);
    const cleanHtml = cleanRedundantListMarkers(state.editorHtml);
    const plain = htmlToPlainText(cleanHtml);
    const hasAnyContent =
      finalTo.length > 0 ||
      finalCc.length > 0 ||
      state.subject.trim().length > 0 ||
      plain.length > 0 ||
      state.attachments.length > 0;

    if (!hasAnyContent) {
      if (!isAutoSave) {
        Alert.alert("Empty Draft", "Cannot save an empty email as a draft.");
      }
      return;
    }

    const fingerprint = JSON.stringify({
      accountId: accId,
      bcc: state.bccInput,
      to: finalTo,
      cc: finalCc,
      subject: state.subject.trim(),
      bodyHtml: cleanHtml,
      attachments: state.attachments.map((a) => `${a.name}:${a.size}:${a.uri || ""}`),
    });

    if (isAutoSave && isUntouched()) return;

    if (
      isAutoSave &&
      lastSavedFingerprintRef.current !== null &&
      fingerprint === lastSavedFingerprintRef.current
    ) {
      return;
    }

    if (isSavingDraftRef.current) {
      if (isAutoSave) {
        queuedAutoSaveRef.current = true;
      }
      return;
    }

    isSavingDraftRef.current = true;
    let finishSaving: () => void = () => {};
    savingPromiseRef.current = new Promise<void>((resolve) => (finishSaving = resolve));

    try {
      setDraftStatus("saving");
      const payload = await draftPayload(accId);
      if (isFinalizedRef.current) return;

      const res = await api.messages.draft.save(payload);

      // Recorded even if the screen has closed, so no second draft is created.
      if (res.draft?.id) draftIdRef.current = res.draft.id;
      if (isFinalizedRef.current) return;

      if (res.draft?.id) setDraftId(res.draft.id);
      lastSavedFingerprintRef.current = fingerprint;
      setDraftStatus("saved");
      setLastSavedTime(new Date());

      if (!isAutoSave) toast.success("Draft saved");
    } catch (err: any) {
      if (!isFinalizedRef.current) {
        console.warn("Save draft error:", err);
        setDraftStatus("error");
        if (!isAutoSave) {
          Alert.alert("Draft Error", err.message || "Failed to save draft.");
        }
      }
    } finally {
      isSavingDraftRef.current = false;
      finishSaving();
      if (queuedAutoSaveRef.current && !isFinalizedRef.current) {
        queuedAutoSaveRef.current = false;
        handleSaveDraft(true);
      } else {
        queuedAutoSaveRef.current = false;
      }
    }
  };

  saveOnLeaveRef.current = () => {
    const state = latestDraftStateRef.current;
    const accountId = state.selectedAccountId || state.accounts[0]?.id;
    if (state.isScheduledEdit || !accountId || isUntouched()) return;
    void runAction({
      label: "Save draft",
      success: "Saved to Drafts",
      accountId,
      run: async () => {
        await savingPromiseRef.current;
        return api.messages.draft.save(await draftPayload(accountId));
      },
    });
  };

  const discardAndClose = async () => {
    isFinalizedRef.current = true;
    if (draftSaveTimeoutRef.current) {
      clearTimeout(draftSaveTimeoutRef.current);
      draftSaveTimeoutRef.current = null;
    }
    router.back();
    await savingPromiseRef.current;
    const id = draftIdRef.current;
    if (!id) return;
    await runAction({
      label: "Discard draft",
      success: "Draft discarded",
      run: () => api.messages.draft.delete(id),
    });
  };

  const handleClose = () => {
    if (isScheduledEdit || isUntouched()) {
      isFinalizedRef.current = true;
      router.back();
      return;
    }
    setSheet({
      title: "Close message",
      items: [
        { label: "Save draft", onPress: () => router.back() },
        { label: "Discard draft", destructive: true, onPress: () => void discardAndClose() },
      ],
    });
  };

  const insertTemplate = (body: string) => {
    const current = htmlToPlainText(editorHtml) ? `${editorHtml}<br>` : "";
    setEditorContent(current + plainTextToHtml(body));
  };

  const openTemplates = () =>
    setSheet({
      title: "Insert template",
      items: preferences.templates.map((t) => ({ label: t.name, onPress: () => insertTemplate(t.body) })),
    });

  const handleDiscardDraft = () => {
    const activeDraftId = draftIdRef.current || draftId;
    if (activeDraftId) {
      Alert.alert(
        "Discard Draft",
        "Are you sure you want to discard this draft? It will be deleted permanently.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Discard",
            style: "destructive",
            onPress: async () => {
              isFinalizedRef.current = true;
              if (draftSaveTimeoutRef.current) {
                clearTimeout(draftSaveTimeoutRef.current);
                draftSaveTimeoutRef.current = null;
              }
              try {
                await api.messages.draft.delete(activeDraftId);
              } catch (err: any) {
                console.warn("Failed to delete draft:", err);
              }
              draftIdRef.current = null;
              setDraftId(null);
              router.back();
            },
          },
        ],
      );
    } else {
      isFinalizedRef.current = true;
      if (draftSaveTimeoutRef.current) {
        clearTimeout(draftSaveTimeoutRef.current);
        draftSaveTimeoutRef.current = null;
      }
      router.back();
    }
  };

  useEffect(() => {
    if (isScheduledEdit || sending || isFinalizedRef.current) return;

    const finalTo = getCleanRecipients(toChips, toInput);
    const finalCc = getCleanRecipients(ccChips, ccInput);
    const plain = htmlToPlainText(editorHtml);
    const hasAnyContent =
      finalTo.length > 0 ||
      finalCc.length > 0 ||
      subject.trim().length > 0 ||
      plain.length > 0 ||
      attachments.length > 0;

    if (!hasAnyContent) return;

    if (draftSaveTimeoutRef.current) {
      clearTimeout(draftSaveTimeoutRef.current);
    }

    draftSaveTimeoutRef.current = setTimeout(() => {
      draftSaveTimeoutRef.current = null;
      handleSaveDraft(true);
    }, 2500);

    return () => {
      if (draftSaveTimeoutRef.current) {
        clearTimeout(draftSaveTimeoutRef.current);
        draftSaveTimeoutRef.current = null;
      }
    };
  }, [toChips, toInput, ccChips, ccInput, bccInput, subject, editorHtml, attachments, isScheduledEdit, sending, selectedAccountId]);

  const handleSend = async () => {
    if (!validateEmailFields()) return;

    if (draftSaveTimeoutRef.current) {
      clearTimeout(draftSaveTimeoutRef.current);
      draftSaveTimeoutRef.current = null;
    }
    isFinalizedRef.current = true;

    try {
      setSending(true);
      const encodedAttachments = await getEncodedAttachments();
      const finalTo = getCleanRecipients(toChips, toInput);
      const finalCc = getCleanRecipients(ccChips, ccInput);
      const cleanHtml = outgoingHtml();
      await savingPromiseRef.current;
      const activeDraftId = draftIdRef.current || draftId;

      const finish = () => {
        draftIdRef.current = null;
        setDraftId(null);
        addStoredContacts([...finalTo, ...finalCc]).catch(() => {});
        router.back();
      };

      // Retries temporary failures itself and reports the outcome in a toast
      // (with Retry on failure). The composer stays open, content intact,
      // until the message is actually out.
      const sent = await sendWithFeedback(
        {
          accountId: selectedAccountId,
          to: finalTo,
          cc: finalCc.length > 0 ? finalCc : undefined,
          subject: subject.trim(),
          bodyText: htmlToPlainText(cleanHtml),
          bodyHtml: cleanHtml,
          inReplyTo: params.inReplyTo,
          references: params.references,
          threadId: params.threadId,
          draftId: activeDraftId || undefined,
          attachments: encodedAttachments,
          bcc: bccList(),
          delaySeconds: preferences.undoSendSeconds || undefined,
        },
        {
          clientSendId: clientSendIdRef.current,
          onRetrySuccess: finish,
          onUndone: (id) => appRouter.push(`/compose?draftId=${id}`),
        },
      );

      if (!sent) {
        isFinalizedRef.current = false;
        return;
      }
      finish();
    } catch (err: any) {
      // Only local problems land here (e.g. reading an attachment failed);
      // network and server failures are handled by the toast above.
      isFinalizedRef.current = false;
      console.error("Send error:", err);
      toast.error("Send message failed", { description: err?.message || "Could not prepare the message." });
    } finally {
      setSending(false);
    }
  };

  const parseScheduleTargetUTC = (
    dateStr: string,
    timeStr: string,
    tz: string,
  ): Date | null => {
    const parts = dateStr.trim().split("-");
    const timeParts = timeStr.trim().split(":");
    if (parts.length !== 3 || timeParts.length < 2) return null;

    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    const d = parseInt(parts[2], 10);
    const h = parseInt(timeParts[0], 10);
    const min = parseInt(timeParts[1], 10);

    if (isNaN(y) || isNaN(m) || isNaN(d) || isNaN(h) || isNaN(min)) {
      return null;
    }
    return wallTimeToUTC(y, m, d, h, min, 0, tz);
  };

  const handleConfirmSchedule = async (targetDate?: Date) => {
    if (!validateEmailFields()) return;

    let finalTargetDate: Date;
    if (targetDate) {
      finalTargetDate = targetDate;
    } else {
      const parsed = parseScheduleTargetUTC(
        selectedScheduleDate,
        selectedScheduleTime,
        scheduleTimezone,
      );
      if (!parsed) {
        Alert.alert(
          "Invalid Date or Time",
          "Please enter a valid date (YYYY-MM-DD) and time (HH:MM).",
        );
        return;
      }
      finalTargetDate = parsed;
    }

    if (finalTargetDate.getTime() <= Date.now() + 30 * 1000) {
      Alert.alert(
        "Scheduled Time in the Past",
        "The scheduled time must be at least 1 minute in the future.",
      );
      return;
    }

    if (draftSaveTimeoutRef.current) {
      clearTimeout(draftSaveTimeoutRef.current);
      draftSaveTimeoutRef.current = null;
    }
    isFinalizedRef.current = true;

    try {
      setSending(true);
      const encodedAttachments = await getEncodedAttachments();
      const scheduledAtISO = finalTargetDate.toISOString();
      const finalTo = getCleanRecipients(toChips, toInput);
      const finalCc = getCleanRecipients(ccChips, ccInput);
      const activeDraftId = draftIdRef.current || draftId;

      const formattedTime = new Intl.DateTimeFormat("en-US", {
        timeZone: scheduleTimezone,
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(finalTargetDate);

      const cleanHtml = outgoingHtml();

      if (isScheduledEdit && cleanScheduledId) {
        await api.messages.scheduled.update(cleanScheduledId, {
          accountId: selectedAccountId,
          to: finalTo,
          cc: finalCc.length > 0 ? finalCc : undefined,
          bcc: bccList(),
          subject: subject.trim(),
          bodyText: htmlToPlainText(cleanHtml),
          bodyHtml: cleanHtml,
          scheduledAt: scheduledAtISO,
          timezone: scheduleTimezone,
          draftId: activeDraftId || undefined,
          attachments: encodedAttachments,
        });

        draftIdRef.current = null;
        setDraftId(null);
        addStoredContacts([...finalTo, ...finalCc]).catch(() => {});

        setScheduleModalVisible(false);
        toast.success("Schedule updated", { description: `Sends ${formattedTime} (${scheduleTimezone})` });
        router.back();
      } else {
        const finish = () => {
          draftIdRef.current = null;
          setDraftId(null);
          addStoredContacts([...finalTo, ...finalCc]).catch(() => {});
          setScheduleModalVisible(false);
          router.back();
        };
        const scheduled = await sendWithFeedback(
          {
            accountId: selectedAccountId,
            to: finalTo,
            cc: finalCc.length > 0 ? finalCc : undefined,
            bcc: bccList(),
            subject: subject.trim(),
            bodyText: htmlToPlainText(cleanHtml),
            bodyHtml: cleanHtml,
            inReplyTo: params.inReplyTo,
            references: params.references,
            threadId: params.threadId,
            scheduledAt: scheduledAtISO,
            timezone: scheduleTimezone,
            draftId: activeDraftId || undefined,
            attachments: encodedAttachments,
          },
          { scheduled: true, clientSendId: clientSendIdRef.current, onRetrySuccess: finish },
        );
        if (!scheduled) {
          isFinalizedRef.current = false;
          return;
        }
        toast.success("Message scheduled", { description: `Sends ${formattedTime} (${scheduleTimezone})` });
        finish();
      }
    } catch (err: any) {
      isFinalizedRef.current = false;
      console.error("Schedule error:", err);
      toast.error("Schedule failed", {
        description: err?.message || "Failed to schedule email.",
        action: { label: "Retry", onPress: () => void handleConfirmSchedule(targetDate) },
      });
    } finally {
      setSending(false);
    }
  };

  const handleUpdateScheduledEmail = async () => {
    if (!validateEmailFields()) return;

    let targetDate: Date | null = null;
    if (originalScheduledAt) {
      targetDate = new Date(originalScheduledAt);
      if (targetDate.getTime() <= Date.now() + 30 * 1000) {
        setScheduleModalVisible(true);
        return;
      }
    } else {
      targetDate = parseScheduleTargetUTC(
        selectedScheduleDate,
        selectedScheduleTime,
        scheduleTimezone,
      );
    }

    if (!targetDate || targetDate.getTime() <= Date.now() + 30 * 1000) {
      setScheduleModalVisible(true);
      return;
    }

    handleConfirmSchedule(targetDate);
  };

  const handleSendNow = () => {
    if (!cleanScheduledId) return;
    Alert.alert("Send Now", "Send this scheduled email immediately now?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Send Now",
        onPress: async () => {
          try {
            setSending(true);
            const encodedAttachments = await getEncodedAttachments();
            const finalTo = getCleanRecipients(toChips, toInput);
            const finalCc = getCleanRecipients(ccChips, ccInput);
            await api.messages.scheduled.update(cleanScheduledId, {
              accountId: selectedAccountId,
              to: finalTo,
              cc: finalCc.length > 0 ? finalCc : undefined,
              subject: subject.trim(),
              bcc: bccList(),
              bodyText: htmlToPlainText(outgoingHtml()),
              bodyHtml: outgoingHtml(),
              attachments: encodedAttachments,
            });
            const finish = () => {
              addStoredContacts([...finalTo, ...finalCc]).catch(() => {});
              router.back();
            };
            const ok = await runAction({
              label: "Send now",
              loading: "Sending…",
              success: "Message sent",
              successDescription: () => "Saved to Sent",
              accountId: selectedAccountId,
              run: () => api.messages.scheduled.sendNow(cleanScheduledId),
              onRetrySuccess: finish,
            });
            if (ok !== undefined) finish();
          } catch (err: any) {
            toast.error("Send now failed", { description: err?.message || "Could not save the changes first." });
          } finally {
            setSending(false);
          }
        },
      },
    ]);
  };

  const handleCancelScheduled = () => {
    if (!cleanScheduledId) return;
    Alert.alert(
      "Cancel Scheduled Email",
      "Are you sure you want to cancel and delete this scheduled email?",
      [
        { text: "Keep", style: "cancel" },
        {
          text: "Cancel Send",
          style: "destructive",
          onPress: async () => {
            try {
              setSending(true);
              const ok = await runAction({
                label: "Cancel scheduled email",
                success: "Scheduled email cancelled",
                accountId: selectedAccountId,
                run: () => api.messages.scheduled.delete(cleanScheduledId),
                onRetrySuccess: () => router.back(),
              });
              if (ok !== undefined) router.back();
            } finally {
              setSending(false);
            }
          },
        },
      ],
    );
  };

  const setQuickDateOffset = (offsetDays: number) => {
    const wall = getWallClockInTimezone(new Date(), scheduleTimezone);
    const d = new Date(Date.UTC(wall.year, wall.month - 1, wall.day + offsetDays, 12, 0, 0));
    setSelectedScheduleDate(
      `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`,
    );
  };

  const setQuickNextMonday = () => {
    const wall = getWallClockInTimezone(new Date(), scheduleTimezone);
    const currentUtcDay = new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay();
    let daysUntilMonday = (1 - currentUtcDay + 7) % 7;
    if (daysUntilMonday <= 0) daysUntilMonday += 7;
    setQuickDateOffset(daysUntilMonday);
  };

  const filteredTimezones = useMemo(() => {
    const q = tzSearchQuery.trim().toLowerCase();
    if (!q) return COMMON_TIMEZONES;
    return COMMON_TIMEZONES.filter((tz) =>
      tz.toLowerCase().includes(q) || tz.replace(/_/g, " ").toLowerCase().includes(q),
    );
  }, [tzSearchQuery]);

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={["top", "left", "right"]}
    >
      {/* Top Header */}
      <View style={[styles.topHeader, { borderBottomColor: colors.border }]}>
        <TouchableOpacity
          onPress={handleClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
          style={styles.closeButton}
          disabled={sending}
        >
          <X size={24} color={colors.textPrimary} />
        </TouchableOpacity>

        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
          {isScheduledEdit ? "Edit Scheduled" : draftId ? "Edit Draft" : "New Message"}
        </Text>

        <View style={styles.headerRightActions}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={attachments.length > 0 ? `Attach file, ${attachments.length} attached` : "Attach file"}
            onPress={handlePickAttachment}
            disabled={sending}
            style={[
              styles.attachButton,
              { backgroundColor: colors.surfaceHighlight },
            ]}
          >
            <Paperclip size={18} color={colors.textPrimary} />
            {attachments.length > 0 && (
              <View style={[styles.badge, { backgroundColor: colors.primaryDark }]}>
                <Text style={styles.badgeText}>{attachments.length}</Text>
              </View>
            )}
          </TouchableOpacity>

          {isScheduledEdit ? (
            <>
              {/* Send Now Icon Button */}
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Send now"
                onPress={handleSendNow}
                disabled={sending}
                style={[
                  styles.attachButton,
                  { backgroundColor: colors.surfaceHighlight },
                ]}
              >
                <Send size={16} color={colors.textPrimary} />
              </TouchableOpacity>

              {/* Update Schedule Button */}
              <TouchableOpacity
                accessibilityRole="button"
                onPress={handleUpdateScheduledEmail}
                disabled={sending}
                style={[
                  styles.sendButton,
                  {
                    backgroundColor: colors.primaryDark,
                    opacity: sending ? 0.7 : 1,
                  },
                ]}
              >
                {sending ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Clock size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                    <Text style={styles.sendButtonText}>Update</Text>
                  </>
                )}
              </TouchableOpacity>
            </>
          ) : (
            <>
              {/* Save Draft Icon Button */}
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => handleSaveDraft(false)}
                disabled={sending || draftStatus === "saving"}
                style={[
                  styles.attachButton,
                  { backgroundColor: colors.surfaceHighlight },
                ]}
                accessibilityLabel="Save Draft"
              >
                {draftStatus === "saving" ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Save size={18} color={colors.textPrimary} />
                )}
              </TouchableOpacity>

              {/* Schedule Send Modal Opener */}
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Schedule send"
                onPress={() => setScheduleModalVisible(true)}
                disabled={sending}
                style={[
                  styles.attachButton,
                  { backgroundColor: colors.surfaceHighlight },
                ]}
              >
                <Clock size={18} color={colors.textPrimary} />
              </TouchableOpacity>

              {/* Immediate Send Button */}
              <TouchableOpacity
                accessibilityRole="button"
                onPress={handleSend}
                disabled={sending}
                style={[
                  styles.sendButton,
                  {
                    backgroundColor: colors.primaryDark,
                    opacity: sending ? 0.7 : 1,
                  },
                ]}
              >
                {sending ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Send size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                    <Text style={styles.sendButtonText}>Send</Text>
                  </>
                )}
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>

      {/* Draft status indicator banner */}
      {!isScheduledEdit && (draftStatus === "saving" || draftStatus === "saved" || draftStatus === "error") && (
        <View
          style={[
            styles.draftStatusBar,
            {
              backgroundColor: isDark ? "#1E293B" : "#F1F5F9",
              borderBottomColor: colors.border,
            },
          ]}
        >
          <Text
            style={[
              styles.draftStatusText,
              { color: draftStatus === "error" ? colors.danger : colors.textSecondary },
            ]}
          >
            {draftStatus === "saving"
              ? "Saving draft..."
              : draftStatus === "saved" && lastSavedTime
              ? `Draft saved at ${lastSavedTime.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
              : draftStatus === "saved"
              ? "Draft saved"
              : "Failed to auto-save draft"}
          </Text>
          {draftId && (
            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleDiscardDraft}>
              <Text style={[styles.discardDraftText, { color: colors.danger }]}>Discard</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Scheduled Info Banner (if editing scheduled email) */}
      {isScheduledEdit && (
        <View
          style={[
            styles.scheduledBanner,
            {
              backgroundColor: isDark
                ? "rgba(245, 158, 11, 0.15)"
                : "#FEF3C7",
              borderBottomColor: isDark
                ? "rgba(245, 158, 11, 0.3)"
                : "#FDE68A",
            },
          ]}
        >
          <Clock
            size={16}
            color={isDark ? "#FBBF24" : "#D97706"}
            style={{ marginRight: 8 }}
          />
          <View style={{ flex: 1 }}>
            <Text
              style={[
                styles.scheduledBannerTitle,
                { color: isDark ? "#FCD34D" : "#92400E" },
              ]}
            >
              Scheduled:{" "}
              {originalScheduledAt
                ? formatScheduledDisplay(originalScheduledAt, scheduleTimezone)
                : `${selectedScheduleDate} ${selectedScheduleTime}`}
            </Text>
            <Text
              style={[
                styles.scheduledBannerSub,
                { color: isDark ? "#FBBF24" : "#B45309" },
              ]}
            >
              Timezone: {scheduleTimezone}
            </Text>
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Change schedule"
            onPress={() => setScheduleModalVisible(true)}
            style={[
              styles.bannerActionBtn,
              {
                backgroundColor: isDark
                  ? "rgba(245, 158, 11, 0.25)"
                  : "#FDE68A",
              },
            ]}
          >
            <Text
              style={[
                styles.bannerActionText,
                { color: isDark ? "#FDE68A" : "#78350F" },
              ]}
            >
              Change
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {loadingScheduled ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            Loading scheduled email...
          </Text>
        </View>
      ) : (
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={{ flex: 1 }}
        >
          <ScrollView
            style={styles.formScroll}
            keyboardShouldPersistTaps="handled"
          >
            {/* From Account Selector */}
            <TouchableOpacity
              accessibilityRole="button"
              style={[styles.fieldRow, { borderBottomColor: colors.border }]}
              onPress={() => setAccountModalVisible(true)}
            >
              <Text
                style={[styles.fieldLabel, { color: colors.textSecondary }]}
              >
                From:
              </Text>
              <View style={styles.fromAccountWrapper}>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.fromAccountText,
                    { color: colors.textPrimary },
                  ]}
                >
                  {selectedAccount
                    ? `${selectedAccount.label} <${selectedAccount.emailAddress}>`
                    : "Select sending account..."}
                </Text>
                <ChevronDown
                  size={16}
                  color={colors.textSecondary}
                  style={{ marginLeft: 6 }}
                />
              </View>
            </TouchableOpacity>

            {/* To Field */}
            <View
              style={[
                styles.fieldRow,
                { borderBottomColor: colors.border, alignItems: "flex-start" },
              ]}
            >
              <Text
                style={[styles.fieldLabel, { color: colors.textSecondary, paddingTop: 6 }]}
              >
                To:
              </Text>
              <View style={styles.chipsContainer}>
                {toChips.map((chip, idx) => (
                  <View
                    key={idx}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: colors.surfaceHighlight,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.chipText, { color: colors.textPrimary }]}
                      numberOfLines={1}
                    >
                      {chip}
                    </Text>
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${chip}`}
                      onPress={() => setToChips((prev) => prev.filter((_, i) => i !== idx))}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      style={styles.chipRemove}
                    >
                      <X size={12} color={colors.textSecondary} />
                    </TouchableOpacity>
                  </View>
                ))}
                <TextInput
                  style={[styles.chipInput, { color: colors.textPrimary }]}
                  placeholder={toChips.length === 0 ? "recipient@example.com" : "Add recipient..."}
                  placeholderTextColor={colors.textMuted}
                  value={toInput}
                  onChangeText={(text) => handleRecipientTextChange("to", text)}
                  onFocus={() => setActiveRecipientField("to")}
                  onSubmitEditing={() => commitCurrentInput("to")}
                  onKeyPress={({ nativeEvent }) => {
                    if (nativeEvent.key === "Backspace" && toInput === "" && toChips.length > 0) {
                      setToChips((prev) => prev.slice(0, -1));
                    }
                  }}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="next"
                />
              </View>
              {!showCc && (
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => setShowCc(true)}
                  style={[styles.ccToggle, { paddingTop: 6 }]}
                >
                  <Text style={[styles.ccToggleText, { color: colors.primary }]}>
                    Cc/Bcc
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Suggestions for To */}
            {activeRecipientField === "to" && getSuggestions("to").length > 0 && (
              <View
                style={[
                  styles.suggestionsBox,
                  {
                    backgroundColor: colors.surface,
                    borderBottomColor: colors.border,
                  },
                ]}
              >
                {getSuggestions("to").map((contact) => (
                  <TouchableOpacity
                    accessibilityRole="button"
                    key={contact.address}
                    style={[styles.suggestionItem, { borderBottomColor: colors.border }]}
                    onPress={() => handleSelectSuggestion("to", contact)}
                  >
                    <View style={[styles.suggestionAvatar, { backgroundColor: colors.primaryDark }]}>
                      <Text style={styles.suggestionAvatarText}>
                        {(contact.name || contact.address).slice(0, 2).toUpperCase()}
                      </Text>
                    </View>
                    <View style={styles.suggestionDetails}>
                      {contact.name ? (
                        <Text style={[styles.suggestionName, { color: colors.textPrimary }]} numberOfLines={1}>
                          {contact.name}
                        </Text>
                      ) : null}
                      <Text style={[styles.suggestionEmail, { color: colors.textSecondary }]} numberOfLines={1}>
                        {contact.address}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {/* Cc Field (Optional) */}
            {showCc && (
              <>
                <View
                  style={[
                    styles.fieldRow,
                    { borderBottomColor: colors.border, alignItems: "flex-start" },
                  ]}
                >
                  <Text
                    style={[styles.fieldLabel, { color: colors.textSecondary, paddingTop: 6 }]}
                  >
                    Cc:
                  </Text>
                  <View style={styles.chipsContainer}>
                    {ccChips.map((chip, idx) => (
                      <View
                        key={idx}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: colors.surfaceHighlight,
                            borderColor: colors.border,
                          },
                        ]}
                      >
                        <Text
                          style={[styles.chipText, { color: colors.textPrimary }]}
                          numberOfLines={1}
                        >
                          {chip}
                        </Text>
                        <TouchableOpacity
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${chip}`}
                          onPress={() => setCcChips((prev) => prev.filter((_, i) => i !== idx))}
                          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                          style={styles.chipRemove}
                        >
                          <X size={12} color={colors.textSecondary} />
                        </TouchableOpacity>
                      </View>
                    ))}
                    <TextInput
                      style={[styles.chipInput, { color: colors.textPrimary }]}
                      placeholder="colleague@example.com"
                      placeholderTextColor={colors.textMuted}
                      value={ccInput}
                      onChangeText={(text) => handleRecipientTextChange("cc", text)}
                      onFocus={() => setActiveRecipientField("cc")}
                      onSubmitEditing={() => commitCurrentInput("cc")}
                      onKeyPress={({ nativeEvent }) => {
                        if (nativeEvent.key === "Backspace" && ccInput === "" && ccChips.length > 0) {
                          setCcChips((prev) => prev.slice(0, -1));
                        }
                      }}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      returnKeyType="next"
                    />
                  </View>
                </View>

                {/* Suggestions for Cc */}
                {activeRecipientField === "cc" && getSuggestions("cc").length > 0 && (
                  <View
                    style={[
                      styles.suggestionsBox,
                      {
                        backgroundColor: colors.surface,
                        borderBottomColor: colors.border,
                      },
                    ]}
                  >
                    {getSuggestions("cc").map((contact) => (
                      <TouchableOpacity
                        accessibilityRole="button"
                        key={contact.address}
                        style={[styles.suggestionItem, { borderBottomColor: colors.border }]}
                        onPress={() => handleSelectSuggestion("cc", contact)}
                      >
                        <View style={[styles.suggestionAvatar, { backgroundColor: colors.primaryDark }]}>
                          <Text style={styles.suggestionAvatarText}>
                            {(contact.name || contact.address).slice(0, 2).toUpperCase()}
                          </Text>
                        </View>
                        <View style={styles.suggestionDetails}>
                          {contact.name ? (
                            <Text style={[styles.suggestionName, { color: colors.textPrimary }]} numberOfLines={1}>
                              {contact.name}
                            </Text>
                          ) : null}
                          <Text style={[styles.suggestionEmail, { color: colors.textSecondary }]} numberOfLines={1}>
                            {contact.address}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </>
            )}

            {showCc && (
              <View style={[styles.fieldRow, { borderBottomColor: colors.border }]}>
                <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Bcc:</Text>
                <TextInput
                  accessibilityLabel="Bcc recipients"
                  style={[styles.fieldInput, { color: colors.textPrimary }]}
                  placeholder="Hidden recipients, separated by commas"
                  placeholderTextColor={colors.textMuted}
                  value={bccInput}
                  onChangeText={setBccInput}
                  onFocus={() => setActiveRecipientField(null)}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
            )}

            {/* Subject Field */}
            <View
              style={[styles.fieldRow, { borderBottomColor: colors.border }]}
            >
              <Text
                style={[styles.fieldLabel, { color: colors.textSecondary }]}
              >
                Subject:
              </Text>
              <TextInput
                style={[
                  styles.fieldInput,
                  {
                    color: colors.textPrimary,
                    fontWeight: Typography.weights.medium,
                  },
                ]}
                placeholder="Subject"
                placeholderTextColor={colors.textMuted}
                value={subject}
                onChangeText={setSubject}
              />
            </View>

            {/* Attachments Section */}
            {attachments.length > 0 && (
              <View
                style={[
                  styles.attachmentsContainer,
                  {
                    backgroundColor: colors.surfaceHighlight,
                    borderBottomColor: colors.border,
                  },
                ]}
              >
                <View style={styles.attachmentsTopRow}>
                  <View style={{ flexDirection: "row", alignItems: "center" }}>
                    <Paperclip
                      size={14}
                      color={colors.textSecondary}
                      style={{ marginRight: 4 }}
                    />
                    <Text
                      style={[
                        styles.attachmentsLabel,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Attachments ({attachments.length}) ·{" "}
                      {formatFileSize(totalAttachmentsSize)}
                    </Text>
                  </View>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={handlePickAttachment}
                    style={styles.addMoreBtn}
                  >
                    <Text
                      style={[styles.addMoreText, { color: colors.primary }]}
                    >
                      + Add more
                    </Text>
                  </TouchableOpacity>
                </View>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.attachmentsList}
                >
                  {attachments.map((att, idx) => (
                    <View
                      key={idx}
                      style={[
                        styles.attachmentChip,
                        {
                          backgroundColor: colors.surface,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <FileText
                        size={14}
                        color={colors.primary}
                        style={{ marginRight: 6 }}
                      />
                      <View style={{ maxWidth: 120 }}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.attachmentChipName,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {att.name}
                        </Text>
                        <Text
                          style={[
                            styles.attachmentChipSize,
                            { color: colors.textMuted },
                          ]}
                        >
                          {formatFileSize(att.size)}
                        </Text>
                      </View>
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${att.name}`}
                        onPress={() => handleRemoveAttachment(idx)}
                        style={styles.removeAttachmentBtn}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <X size={14} color={colors.textMuted} />
                      </TouchableOpacity>
                    </View>
                  ))}
                </ScrollView>
              </View>
            )}

            {/* Rich Text Toolbar */}
            <View
              style={[styles.rtToolbar, { borderBottomColor: colors.border }]}
            >
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Bold"
                onPress={() => runEditorCommand("bold")}
                style={styles.rtToolbarButton}
              >
                <Bold size={17} color={colors.textPrimary} />
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Italic"
                onPress={() => runEditorCommand("italic")}
                style={styles.rtToolbarButton}
              >
                <Italic size={17} color={colors.textPrimary} />
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Underline"
                onPress={() => runEditorCommand("underline")}
                style={styles.rtToolbarButton}
              >
                <Underline size={17} color={colors.textPrimary} />
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Bulleted list"
                onPress={() => runEditorCommand("insertUnorderedList")}
                style={styles.rtToolbarButton}
              >
                <List size={17} color={colors.textPrimary} />
              </TouchableOpacity>
              {preferences.templates.length > 0 && (
                <TouchableOpacity
                  onPress={openTemplates}
                  style={styles.rtToolbarButton}
                  accessibilityRole="button"
                  accessibilityLabel="Insert template"
                >
                  <FileText size={17} color={colors.textPrimary} />
                </TouchableOpacity>
              )}

              <View style={styles.rtToolbarDivider} />

              {/* AI Draft Button */}
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => {
                  setAiModalVisible(true);
                  setAiError(null);
                }}
                style={[
                  styles.aiActionButton,
                  {
                    backgroundColor: isDark ? "#312E81" : "#EEF2FF",
                    borderColor: isDark ? "#4338CA" : "#C7D2FE",
                  },
                ]}
                activeOpacity={0.7}
              >
                <Sparkles size={13} color="#6366F1" style={{ marginRight: 4 }} />
                <Text
                  style={[
                    styles.aiActionText,
                    { color: isDark ? "#C7D2FE" : "#4F46E5" },
                  ]}
                >
                  Help me write
                </Text>
              </TouchableOpacity>

              {/* AI Rephrase Button */}
              <TouchableOpacity
                accessibilityRole="button"
                onPress={handleAiRephrase}
                disabled={isRephrasing}
                style={[
                  styles.aiActionButton,
                  {
                    backgroundColor: isDark ? "#3B0764" : "#FAF5FF",
                    borderColor: isDark ? "#6B21A8" : "#E9D5FF",
                  },
                ]}
                activeOpacity={0.7}
              >
                {isRephrasing ? (
                  <ActivityIndicator size="small" color="#9333EA" style={{ marginRight: 4 }} />
                ) : (
                  <WandSparkles size={13} color="#9333EA" style={{ marginRight: 4 }} />
                )}
                <Text
                  style={[
                    styles.aiActionText,
                    { color: isDark ? "#E9D5FF" : "#7E22CE" },
                  ]}
                >
                  {isRephrasing ? "Rephrasing..." : "Rephrase"}
                </Text>
              </TouchableOpacity>
            </View>

            {/* AI Undo Banner */}
            {showUndoBanner && (
              <View
                style={[
                  styles.undoBanner,
                  {
                    backgroundColor: isDark ? "#2E1065" : "#F3E8FF",
                    borderBottomColor: isDark ? "#581C87" : "#D8B4FE",
                  },
                ]}
              >
                <View style={styles.undoBannerLeft}>
                  <Sparkles size={14} color="#9333EA" />
                  <Text style={[styles.undoBannerText, { color: isDark ? "#E9D5FF" : "#6B21A8" }]}>
                    Updated with AI ✨
                  </Text>
                </View>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={handleUndoAi}
                  style={styles.undoBtn}
                >
                  <RotateCcw size={12} color="#7E22CE" style={{ marginRight: 4 }} />
                  <Text style={styles.undoBtnText}>Undo</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Body Rich Text Editor */}
            {Platform.OS === "web" ? (
              <iframe
                srcDoc={composeHtmlSource}
                style={{
                  width: "100%",
                  minHeight: 250,
                  border: "none",
                  backgroundColor: isDark ? "#111827" : "#FFFFFF",
                }}
              />
            ) : (
              <WebView
                ref={webviewRef}
                originWhitelist={["*"]}
                source={{ html: composeHtmlSource }}
                style={[
                  styles.rtWebView,
                  {
                    height: editorHeight,
                    backgroundColor: isDark ? "#111827" : "#FFFFFF",
                  },
                ]}
                scalesPageToFit={false}
                hideKeyboardAccessoryView
                setSupportMultipleWindows={false}
                onShouldStartLoadWithRequest={(request) => linkAction(request.url) === "load"}
                onLoadEnd={() => {
                  if (editorHtml) {
                    webviewRef.current?.injectJavaScript(`
                      var editor = document.getElementById('editor');
                      if (editor && !editor.innerHTML) {
                        editor.innerHTML = ${JSON.stringify(editorHtml)};
                      }
                      true;
                    `);
                  }
                }}
                onMessage={(event) => {
                  try {
                    const msg = JSON.parse(event.nativeEvent.data);
                    if (
                      msg.type === "height" &&
                      typeof msg.payload === "number"
                    ) {
                      setEditorHeight(Math.max(200, Math.ceil(msg.payload)));
                    } else if (msg.type === "content") {
                      setEditorHtml(msg.payload);
                    }
                  } catch {}
                }}
              />
            )}

            {signatureHtml(selectedSignature) !== "" && !containsSignature(editorHtml, selectedSignature) && (
              <View style={[styles.signatureRow, { borderTopColor: colors.border }]}>
                <Text
                  style={[
                    styles.signatureText,
                    { color: colors.textSecondary, opacity: includeSignature ? 1 : 0.45 },
                  ]}
                >
                  {selectedSignature}
                </Text>
                <View style={styles.signatureToggle}>
                  <Text style={[styles.signatureLabel, { color: colors.textSecondary }]}>Signature</Text>
                  <ThemedSwitch label="Add signature"
                    value={includeSignature}
                    onChange={setIncludeSignature}
                  />
                </View>
              </View>
            )}

            {/* Bottom Action for Scheduled Email: Cancel Send */}
            {isScheduledEdit && (
              <View style={styles.cancelSendContainer}>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={handleCancelScheduled}
                  style={[
                    styles.cancelSendBtn,
                    { borderColor: colors.danger },
                  ]}
                >
                  <Trash2
                    size={16}
                    color={colors.danger}
                    style={{ marginRight: 6 }}
                  />
                  <Text
                    style={[
                      styles.cancelSendText,
                      { color: colors.danger },
                    ]}
                  >
                    Cancel Scheduled Send
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      )}

      <ActionSheet sheet={sheet} onClose={() => setSheet(null)} />

      {/* Account Picker Modal */}
      <Modal
        visible={accountModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setAccountModalVisible(false)}
      >
        <TouchableOpacity
          // The backdrop must not swallow the list for screen readers.
          accessible={false}
          onAccessibilityEscape={() => setAccountModalVisible(false)}
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setAccountModalVisible(false)}
        >
          <View
            style={[
              styles.modalContent,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
              Send From Account
            </Text>
            <ScrollView>
              {accounts.map((acc) => (
                <TouchableOpacity
                  accessibilityRole="button"
                  key={acc.id}
                  style={[
                    styles.modalItem,
                    {
                      backgroundColor:
                        selectedAccountId === acc.id
                          ? colors.surfaceHighlight
                          : "transparent",
                    },
                  ]}
                  onPress={() => {
                    setSelectedAccountId(acc.id);
                    setAccountModalVisible(false);
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.modalItemText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      {acc.label}
                    </Text>
                    <Text
                      style={[
                        styles.modalItemSubtext,
                        { color: colors.textMuted },
                      ]}
                    >
                      {acc.emailAddress}
                    </Text>
                  </View>
                  {selectedAccountId === acc.id && (
                    <Check size={18} color={colors.primary} />
                  )}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Schedule Send Modal (Gmail style) */}
      <Modal
        visible={scheduleModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setScheduleModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.scheduleModalContent,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            {/* Modal Header */}
            <View style={styles.scheduleModalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Clock
                  size={20}
                  color={colors.primary}
                  style={{ marginRight: 8 }}
                />
                <Text
                  style={[
                    styles.modalTitle,
                    { color: colors.textPrimary, marginBottom: 0 },
                  ]}
                >
                  {isScheduledEdit ? "Reschedule Send" : "Schedule Send"}
                </Text>
              </View>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={() => setScheduleModalVisible(false)}
                style={{ padding: 4 }}
              >
                <X size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              {/* Timezone Indicator & Selector */}
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => setScheduleTzModalVisible(true)}
                style={[
                  styles.tzSelectorRow,
                  {
                    backgroundColor: colors.surfaceHighlight,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      styles.tzSelectorLabel,
                      { color: colors.textMuted },
                    ]}
                  >
                    Sending Timezone
                  </Text>
                  <Text
                    style={[
                      styles.tzSelectorValue,
                      { color: colors.textPrimary },
                    ]}
                  >
                    {scheduleTimezone}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <Text
                    style={[
                      styles.tzChangeButtonText,
                      { color: colors.primary },
                    ]}
                  >
                    Change
                  </Text>
                  <ChevronRight
                    size={16}
                    color={colors.primary}
                    style={{ marginLeft: 4 }}
                  />
                </View>
              </TouchableOpacity>

              {/* Quick Presets */}
              <Text
                style={[
                  styles.scheduleSectionTitle,
                  { color: colors.textSecondary },
                ]}
              >
                QUICK PRESETS
              </Text>
              <View style={styles.presetsList}>
                {schedulePresets.map((preset) => (
                  <TouchableOpacity
                    accessibilityRole="button"
                    key={preset.id}
                    onPress={() => handleConfirmSchedule(preset.date)}
                    style={[
                      styles.presetItem,
                      {
                        backgroundColor: colors.surfaceHighlight,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.presetLabel,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {preset.label}
                      </Text>
                      <Text
                        style={[
                          styles.presetDisplayTime,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {preset.displayTime}
                      </Text>
                    </View>
                    <ChevronRight size={18} color={colors.textSecondary} />
                  </TouchableOpacity>
                ))}
              </View>

              {/* Custom Date & Time Picker */}
              <Text
                style={[
                  styles.scheduleSectionTitle,
                  { color: colors.textSecondary, marginTop: Spacing.md },
                ]}
              >
                CUSTOM DATE & TIME
              </Text>

              {/* Quick Date Pills */}
              <View style={styles.quickPillsRow}>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => setQuickDateOffset(1)}
                  style={[
                    styles.quickPill,
                    {
                      backgroundColor: colors.surfaceHighlight,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.quickPillText,
                      { color: colors.textPrimary },
                    ]}
                  >
                    Tomorrow
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => setQuickDateOffset(2)}
                  style={[
                    styles.quickPill,
                    {
                      backgroundColor: colors.surfaceHighlight,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.quickPillText,
                      { color: colors.textPrimary },
                    ]}
                  >
                    +2 Days
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={setQuickNextMonday}
                  style={[
                    styles.quickPill,
                    {
                      backgroundColor: colors.surfaceHighlight,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.quickPillText,
                      { color: colors.textPrimary },
                    ]}
                  >
                    Next Mon
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Date Input */}
              <View style={styles.inputFieldBlock}>
                <Text
                  style={[styles.inputFieldLabel, { color: colors.textSecondary }]}
                >
                  Date (YYYY-MM-DD)
                </Text>
                <TextInput
                  style={[
                    styles.customInput,
                    {
                      backgroundColor: colors.surfaceHighlight,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                    },
                  ]}
                  value={selectedScheduleDate}
                  onChangeText={setSelectedScheduleDate}
                  placeholder="2026-10-27"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>

              {/* Quick Time Pills */}
              <View style={styles.quickPillsRow}>
                {["08:00", "09:00", "13:00", "17:00", "20:00"].map((t) => (
                  <TouchableOpacity
                    accessibilityRole="button"
                    key={t}
                    onPress={() => setSelectedScheduleTime(t)}
                    style={[
                      styles.quickPill,
                      {
                        backgroundColor:
                          selectedScheduleTime === t
                            ? colors.primary
                            : colors.surfaceHighlight,
                        borderColor:
                          selectedScheduleTime === t
                            ? colors.primary
                            : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.quickPillText,
                        {
                          color:
                            selectedScheduleTime === t
                              ? "#FFFFFF"
                              : colors.textPrimary,
                          fontWeight:
                            selectedScheduleTime === t ? "700" : "500",
                        },
                      ]}
                    >
                      {t}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Time Input */}
              <View style={styles.inputFieldBlock}>
                <Text
                  style={[styles.inputFieldLabel, { color: colors.textSecondary }]}
                >
                  Time (HH:MM)
                </Text>
                <TextInput
                  style={[
                    styles.customInput,
                    {
                      backgroundColor: colors.surfaceHighlight,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                    },
                  ]}
                  value={selectedScheduleTime}
                  onChangeText={setSelectedScheduleTime}
                  placeholder="08:00"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>

              {/* Submit Button */}
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => handleConfirmSchedule()}
                disabled={sending}
                style={[
                  styles.confirmScheduleButton,
                  { backgroundColor: colors.primaryDark, opacity: sending ? 0.7 : 1 },
                ]}
              >
                {sending ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Clock
                      size={18}
                      color="#FFFFFF"
                      style={{ marginRight: 8 }}
                    />
                    <Text style={styles.confirmScheduleText}>
                      {isScheduledEdit ? "Update Schedule" : "Schedule Send"}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Timezone Search & Select Sub-Modal */}
      <Modal
        visible={scheduleTzModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setScheduleTzModalVisible(false)}
      >
        <SafeAreaView style={[styles.modalBackdrop, { padding: Spacing.md }]}>
          <View
            style={[
              styles.tzModalContent,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.tzModalHeader}>
              <Text
                style={[styles.modalTitle, { color: colors.textPrimary, marginBottom: 0 }]}
              >
                Select Timezone
              </Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={() => setScheduleTzModalVisible(false)}
                style={{ padding: 4 }}
              >
                <X size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <View
              style={[
                styles.tzSearchBox,
                {
                  backgroundColor: colors.surfaceHighlight,
                  borderColor: colors.border,
                },
              ]}
            >
              <Search
                size={16}
                color={colors.textMuted}
                style={{ marginRight: 8 }}
              />
              <TextInput
                style={[styles.tzSearchInput, { color: colors.textPrimary }]}
                placeholder="Search timezone (e.g. London, Tokyo)..."
                placeholderTextColor={colors.textMuted}
                value={tzSearchQuery}
                onChangeText={setTzSearchQuery}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {tzSearchQuery.length > 0 && (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Clear search" onPress={() => setTzSearchQuery("")}>
                  <X size={16} color={colors.textMuted} />
                </TouchableOpacity>
              )}
            </View>

            <ScrollView style={{ flex: 1 }}>
              {filteredTimezones.map((tz) => {
                const isSelected = scheduleTimezone === tz;
                return (
                  <TouchableOpacity
                    accessibilityRole="button"
                    key={tz}
                    onPress={() => {
                      setScheduleTimezone(tz);
                      setScheduleTzModalVisible(false);
                    }}
                    style={[
                      styles.tzItemRow,
                      {
                        backgroundColor: isSelected
                          ? colors.surfaceHighlight
                          : "transparent",
                        borderBottomColor: colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.tzItemText,
                        {
                          color: isSelected
                            ? colors.primary
                            : colors.textPrimary,
                          fontWeight: isSelected ? "700" : "400",
                        },
                      ]}
                    >
                      {tz}
                    </Text>
                    {isSelected && (
                      <Check size={18} color={colors.primary} />
                    )}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </SafeAreaView>
      </Modal>

      {/* AI Help Me Write Modal */}
      <Modal
        visible={aiModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => {
          if (!isAiLoading) {
            setAiModalVisible(false);
            setAiDraftResult(null);
            setAiError(null);
          }
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.aiModalOverlay}
        >
          <View
            style={[
              styles.aiModalContent,
              {
                backgroundColor: isDark ? "#1E293B" : "#FFFFFF",
                borderTopColor: colors.border,
              },
            ]}
          >
            {/* Header */}
            <View style={styles.aiModalHeader}>
              <View style={styles.aiModalTitleRow}>
                <Sparkles size={20} color="#6366F1" />
                <View>
                  <Text
                    style={[
                      styles.aiModalTitle,
                      { color: colors.textPrimary },
                    ]}
                  >
                    Help me write
                  </Text>
                  <Text style={styles.aiModalSubtitle}>
                    Context-aware via Gemini 3.8
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={() => {
                  setAiModalVisible(false);
                  setAiDraftResult(null);
                  setAiError(null);
                }}
                disabled={isAiLoading}
                style={{ padding: 4 }}
              >
                <X size={20} color={colors.textMuted} />
              </TouchableOpacity>
            </View>

            {/* Tone Selector */}
            <View style={styles.aiToneRow}>
              {(["professional", "casual", "concise", "formal"] as const).map(
                (t) => (
                  <TouchableOpacity
                    accessibilityRole="button"
                    key={t}
                    onPress={() => setAiTone(t)}
                    style={[
                      styles.aiToneChip,
                      {
                        backgroundColor:
                          aiTone === t
                            ? "#4F46E5"
                            : isDark
                            ? "#334155"
                            : "#F1F5F9",
                        borderColor:
                          aiTone === t
                            ? "#4338CA"
                            : isDark
                            ? "#475569"
                            : "#E2E8F0",
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.aiToneChipText,
                        {
                          color:
                            aiTone === t
                              ? "#FFFFFF"
                              : isDark
                              ? "#E2E8F0"
                              : "#475569",
                        },
                      ]}
                    >
                      {t}
                    </Text>
                  </TouchableOpacity>
                )
              )}
            </View>

            {/* Instruction Input */}
            <View
              style={[
                styles.aiInputContainer,
                {
                  backgroundColor: isDark ? "#0F172A" : "#F8FAFC",
                  borderColor: isDark ? "#334155" : "#E2E8F0",
                },
              ]}
            >
              <TextInput
                value={aiInstruction}
                onChangeText={setAiInstruction}
                placeholder={
                  htmlToPlainText(editorHtml).trim()
                    ? "Tell AI what to change about this draft... (e.g. 'Make it shorter', 'Ask for Friday instead')"
                    : "What do you want this email to say? (e.g. 'Politely decline the invite and propose next Tuesday at 3pm')"
                }
                placeholderTextColor={colors.textMuted}
                multiline
                style={[
                  styles.aiInput,
                  { color: colors.textPrimary },
                ]}
                editable={!isAiLoading}
              />
            </View>

            {aiError && (
              <Text style={styles.aiErrorText}>{aiError}</Text>
            )}

            {/* Action Buttons */}
            <View style={styles.aiActionRow}>
              <TouchableOpacity
                accessibilityRole="button"
                onPress={handleAiDraft}
                disabled={isAiLoading}
                style={[
                  styles.aiGenerateBtn,
                  isAiLoading && { opacity: 0.6 },
                ]}
              >
                {isAiLoading ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Sparkles size={16} color="#FFFFFF" />
                )}
                <Text style={styles.aiGenerateBtnText}>
                  {isAiLoading
                    ? "Drafting..."
                    : htmlToPlainText(editorHtml).trim() && aiInstruction.trim()
                    ? "Refine Email"
                    : "Generate Draft"}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Preview Card */}
            {aiDraftResult && (
              <View
                style={[
                  styles.aiPreviewCard,
                  {
                    backgroundColor: isDark ? "#1E1B4B" : "#F5F3FF",
                    borderColor: isDark ? "#4338CA" : "#C7D2FE",
                  },
                ]}
              >
                <View style={styles.aiPreviewTitleRow}>
                  <Text style={styles.aiPreviewTitle}>
                    Draft Preview
                  </Text>
                  <Text
                    style={{
                      fontSize: 10,
                      color: isDark ? "#A5B4FC" : "#6366F1",
                    }}
                  >
                    Ready to insert
                  </Text>
                </View>
                <ScrollView
                  style={styles.aiPreviewScroll}
                  nestedScrollEnabled
                >
                  <Text
                    style={[
                      styles.aiPreviewText,
                      { color: isDark ? "#E0E7FF" : "#1E1B4B" },
                    ]}
                  >
                    {aiDraftResult}
                  </Text>
                </ScrollView>
                <View style={styles.aiInsertRow}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => setAiDraftResult(null)}
                    style={styles.aiDiscardBtn}
                  >
                    <Text
                      style={[
                        styles.aiDiscardBtnText,
                        { color: colors.textMuted },
                      ]}
                    >
                      Discard
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={handleInsertAiDraft}
                    style={styles.aiInsertBtn}
                  >
                    <Check size={14} color="#FFFFFF" />
                    <Text style={styles.aiInsertBtnText}>
                      Insert into Email
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  closeButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    fontSize: Typography.sizes.base,
    fontWeight: Typography.weights.semibold,
  },
  headerRightActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  attachButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  sendButton: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  sendButtonText: {
    color: "#FFFFFF",
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.semibold,
  },
  badge: {
    position: "absolute",
    top: -2,
    right: -2,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: {
    color: "#FFFFFF",
    fontSize: 9,
    fontWeight: Typography.weights.bold,
  },
  scheduledBanner: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderBottomWidth: 1,
  },
  scheduledBannerTitle: {
    fontSize: Typography.sizes.xs + 1,
    fontWeight: Typography.weights.semibold,
  },
  scheduledBannerSub: {
    fontSize: Typography.sizes.xs - 1,
    marginTop: 1,
  },
  bannerActionBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    marginLeft: 8,
  },
  bannerActionText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.bold,
  },
  loadingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingText: {
    marginTop: Spacing.sm,
    fontSize: Typography.sizes.sm,
  },
  formScroll: {
    flex: 1,
  },
  fieldRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  fieldLabel: {
    width: 65,
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.medium,
  },
  fromAccountWrapper: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
  },
  fromAccountText: {
    flex: 1,
    fontSize: Typography.sizes.sm,
  },
  fieldInput: {
    flex: 1,
    fontSize: Typography.sizes.sm,
    padding: 0,
  },
  chipsContainer: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: "90%",
  },
  chipText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.medium,
    marginRight: 4,
  },
  chipRemove: {
    padding: 2,
  },
  chipInput: {
    flex: 1,
    minWidth: 120,
    fontSize: Typography.sizes.sm,
    paddingVertical: 2,
  },
  suggestionsBox: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    maxHeight: 200,
  },
  suggestionItem: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  suggestionAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginRight: Spacing.sm,
  },
  suggestionAvatarText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.bold,
    color: "#FFFFFF",
  },
  suggestionDetails: {
    flex: 1,
  },
  suggestionName: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
    marginBottom: 1,
  },
  suggestionEmail: {
    fontSize: Typography.sizes.xs - 1,
  },
  ccToggle: {
    paddingLeft: Spacing.sm,
  },
  ccToggleText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
  },
  signatureRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: Spacing.md,
    padding: Spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  signatureText: { flex: 1, fontSize: Typography.sizes.sm, lineHeight: 18 },
  signatureToggle: { alignItems: "center", gap: 4 },
  signatureLabel: { fontSize: Typography.sizes.xs },
  rtToolbar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    // The AI buttons drop to a second line on a phone instead of off screen.
    flexWrap: "wrap",
    columnGap: 8,
  },
  rtToolbarButton: {
    minWidth: 40,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  rtToolbarDivider: {
    width: 1,
    height: 18,
    backgroundColor: "#CBD5E1",
    marginHorizontal: 4,
  },
  aiActionButton: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    minHeight: 36,
    borderRadius: 8,
    borderWidth: 1,
  },
  aiActionText: {
    fontSize: 12,
    fontWeight: "600",
  },
  undoBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: Spacing.lg,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  undoBannerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  undoBannerText: {
    fontSize: 12,
    fontWeight: "600",
  },
  undoBtn: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: "#FFFFFF",
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#D8B4FE",
  },
  undoBtnText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#7E22CE",
  },
  aiModalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.5)",
    justifyContent: "flex-end",
  },
  aiModalContent: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: Spacing.lg,
    maxHeight: "85%",
  },
  aiModalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: Spacing.md,
  },
  aiModalTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  aiModalTitle: {
    fontSize: Typography.sizes.md,
    fontWeight: "700",
  },
  aiModalSubtitle: {
    fontSize: 11,
    fontWeight: "500",
    color: "#6366F1",
  },
  aiToneRow: {
    flexDirection: "row",
    gap: 6,
    marginBottom: Spacing.md,
  },
  aiToneChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 14,
    borderWidth: 1,
  },
  aiToneChipText: {
    fontSize: 11,
    fontWeight: "600",
    textTransform: "capitalize",
  },
  aiInputContainer: {
    borderWidth: 1,
    borderRadius: 12,
    padding: Spacing.md,
    marginBottom: Spacing.md,
  },
  aiInput: {
    fontSize: 14,
    minHeight: 80,
    textAlignVertical: "top",
  },
  aiActionRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
    marginBottom: Spacing.md,
  },
  aiGenerateBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#4F46E5",
    paddingHorizontal: Spacing.lg,
    paddingVertical: 10,
    borderRadius: 10,
  },
  aiGenerateBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  aiPreviewCard: {
    borderWidth: 1,
    borderColor: "#C7D2FE",
    borderRadius: 12,
    padding: Spacing.md,
    marginBottom: Spacing.md,
  },
  aiPreviewTitleRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  aiPreviewTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: "#4F46E5",
  },
  aiPreviewScroll: {
    maxHeight: 180,
  },
  aiPreviewText: {
    fontSize: 13,
    lineHeight: 19,
  },
  aiInsertRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 8,
  },
  aiInsertBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#059669",
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    borderRadius: 8,
  },
  aiInsertBtnText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  aiDiscardBtn: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    borderRadius: 8,
  },
  aiDiscardBtnText: {
    fontSize: 12,
    fontWeight: "600",
  },
  aiErrorText: {
    fontSize: 12,
    color: "#E11D48",
    marginBottom: Spacing.sm,
  },
  rtWebView: {
    width: "100%",
    minHeight: 250,
  },
  attachmentsContainer: {
    padding: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  attachmentsTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: Spacing.xs,
  },
  attachmentsLabel: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
  },
  addMoreBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  addMoreText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
  },
  attachmentsList: {
    flexDirection: "row",
    gap: 8,
    paddingVertical: 2,
  },
  attachmentChip: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  attachmentChipName: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.medium,
  },
  attachmentChipSize: {
    fontSize: Typography.sizes.xs - 2,
  },
  removeAttachmentBtn: {
    marginLeft: 6,
    padding: 2,
  },
  cancelSendContainer: {
    padding: Spacing.lg,
    alignItems: "center",
  },
  cancelSendBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 8,
    borderWidth: 1,
    width: "100%",
  },
  cancelSendText: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.semibold,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "center",
    padding: Spacing.xl,
  },
  modalContent: {
    borderRadius: 16,
    borderWidth: 1,
    padding: Spacing.lg,
    maxHeight: "70%",
  },
  modalTitle: {
    fontSize: Typography.sizes.md,
    fontWeight: Typography.weights.bold,
    marginBottom: Spacing.md,
  },
  modalItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginBottom: 4,
  },
  modalItemText: {
    fontSize: Typography.sizes.base,
    fontWeight: Typography.weights.medium,
  },
  modalItemSubtext: {
    fontSize: Typography.sizes.xs,
    marginTop: 2,
  },
  scheduleModalContent: {
    borderRadius: 16,
    borderWidth: 1,
    padding: Spacing.lg,
    maxHeight: "85%",
  },
  scheduleModalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: Spacing.md,
  },
  tzSelectorRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: Spacing.md,
  },
  tzSelectorLabel: {
    fontSize: Typography.sizes.xs - 1,
    fontWeight: Typography.weights.medium,
  },
  tzSelectorValue: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.semibold,
    marginTop: 2,
  },
  tzChangeButtonText: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.semibold,
  },
  scheduleSectionTitle: {
    fontSize: Typography.sizes.xs,
    fontWeight: Typography.weights.bold,
    letterSpacing: 0.5,
    marginBottom: Spacing.xs,
  },
  presetsList: {
    gap: 8,
    marginBottom: Spacing.xs,
  },
  presetItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  presetLabel: {
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.semibold,
  },
  presetDisplayTime: {
    fontSize: Typography.sizes.xs,
    marginTop: 2,
  },
  quickPillsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: Spacing.xs,
  },
  quickPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
  },
  quickPillText: {
    fontSize: Typography.sizes.xs,
  },
  inputFieldBlock: {
    marginBottom: Spacing.sm,
  },
  inputFieldLabel: {
    fontSize: Typography.sizes.xs,
    marginBottom: 4,
  },
  customInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: Typography.sizes.sm,
  },
  confirmScheduleButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    borderRadius: 10,
    marginTop: Spacing.sm,
    marginBottom: Spacing.xs,
  },
  confirmScheduleText: {
    color: "#FFFFFF",
    fontSize: Typography.sizes.sm,
    fontWeight: Typography.weights.bold,
  },
  tzModalContent: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1,
    padding: Spacing.lg,
  },
  tzModalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: Spacing.md,
  },
  tzSearchBox: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: Spacing.sm,
  },
  tzSearchInput: {
    flex: 1,
    fontSize: Typography.sizes.sm,
    padding: 0,
  },
  tzItemRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tzItemText: {
    fontSize: Typography.sizes.sm,
  },
  draftStatusBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  draftStatusText: {
    fontSize: Typography.sizes.xs,
    fontWeight: "500",
  },
  discardDraftText: {
    fontSize: Typography.sizes.xs,
    fontWeight: "600",
  },
});
