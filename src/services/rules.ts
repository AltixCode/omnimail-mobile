// Rules for new inbox mail. The server checks and runs them (web: src/lib/mail-rules.ts).
export type RuleField = "from" | "to" | "subject" | "body" | "attachment";
export type RuleOp = "contains" | "not_contains" | "is";
export type RuleActionType = "move" | "archive" | "spam" | "trash" | "mark_read" | "star";

export interface RuleCondition {
  field: RuleField;
  op: RuleOp;
  value: string;
}
export interface RuleAction {
  type: RuleActionType;
  /** Folder path, for "move". */
  folder?: string;
}
export interface RuleInput {
  name: string;
  accountId: string | null;
  match: "all" | "any";
  conditions: RuleCondition[];
  actions: RuleAction[];
}
export interface Rule extends RuleInput {
  id: string;
  enabled: boolean;
}

export const FIELD_LABELS: Record<RuleField, string> = {
  from: "Sender",
  to: "Recipient",
  subject: "Subject",
  body: "Message text",
  attachment: "Attachment",
};
export const OP_LABELS: Record<RuleOp, string> = {
  contains: "contains",
  not_contains: "does not contain",
  is: "is exactly",
};
export const FILING_LABELS: Record<string, string> = {
  "": "Leave in the inbox",
  archive: "Archive",
  trash: "Move to Trash",
  spam: "Move to Spam",
};

export const ruleForSender = (sender: string): RuleInput => ({
  name: `Mail from ${sender}`,
  accountId: null,
  match: "all",
  conditions: [{ field: "from", op: "contains", value: sender }],
  actions: [],
});
export const emptyRule = (): RuleInput => ({ ...ruleForSender(""), name: "" });

const isFiling = (a: RuleAction) => a.type !== "mark_read" && a.type !== "star";

/** Where the rule files mail: "", "archive", "trash", "spam" or "move:<path>". */
export function filingOf(rule: Pick<RuleInput, "actions">): string {
  const filing = rule.actions.find(isFiling);
  return !filing ? "" : filing.type === "move" ? `move:${filing.folder}` : filing.type;
}

export function setFiling(rule: RuleInput, value: string): RuleInput {
  const rest = rule.actions.filter((a) => !isFiling(a));
  if (!value) return { ...rule, actions: rest };
  const filing: RuleAction = value.startsWith("move:")
    ? { type: "move", folder: value.slice(5) }
    : { type: value as RuleActionType };
  return { ...rule, actions: [...rest, filing] };
}

export function toggleAction(rule: RuleInput, type: "mark_read" | "star", on: boolean): RuleInput {
  const rest = rule.actions.filter((a) => a.type !== type);
  return { ...rule, actions: on ? [...rest, { type }] : rest };
}

export function setField(condition: RuleCondition, field: RuleField): RuleCondition {
  if (field === "attachment") return { field, op: "is", value: "yes" };
  return condition.field === "attachment" ? { field, op: "contains", value: "" } : { ...condition, field };
}

/** What still has to be filled in, or null. */
export function ruleProblem(rule: RuleInput): string | null {
  if (!rule.name.trim()) return "Give the rule a name.";
  if (rule.conditions.some((c) => !c.value.trim())) return "Every condition needs a value.";
  return rule.actions.length ? null : "Choose at least one action.";
}

export function describeRule(rule: RuleInput): string {
  const when = rule.conditions
    .map((c) =>
      c.field === "attachment"
        ? `${c.value === "yes" ? "has an" : "has no"} attachment`
        : `${FIELD_LABELS[c.field].toLowerCase()} ${OP_LABELS[c.op]} "${c.value}"`,
    )
    .join(rule.match === "any" ? " or " : " and ");
  const then = rule.actions
    .map((a) => {
      if (a.type === "move") return `move to ${a.folder}`;
      if (a.type === "mark_read") return "mark as read";
      if (a.type === "star") return "star";
      return { archive: "archive", trash: "move to Trash", spam: "move to Spam" }[a.type];
    })
    .join(", ");
  return `If ${when}: ${then}`;
}
