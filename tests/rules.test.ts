import test from "node:test";
import assert from "node:assert/strict";
import { describeRule, emptyRule, filingOf, ruleForSender, ruleProblem, setField, setFiling, toggleAction } from "../src/services/rules.ts";

test("a rule from a message looks at its sender", () => {
  const rule = ruleForSender("ann@example.org");
  assert.deepEqual(rule.conditions, [{ field: "from", op: "contains", value: "ann@example.org" }]);
  assert.equal(rule.name, "Mail from ann@example.org");
});

test("filing replaces the earlier place and keeps the other actions", () => {
  let rule = toggleAction(emptyRule(), "star", true);
  rule = setFiling(rule, "archive");
  rule = setFiling(rule, "move:Projects/A");
  assert.deepEqual(rule.actions, [{ type: "star" }, { type: "move", folder: "Projects/A" }]);
  assert.equal(filingOf(rule), "move:Projects/A");
  assert.deepEqual(setFiling(rule, "").actions, [{ type: "star" }]);
  assert.deepEqual(toggleAction(rule, "star", false).actions, [{ type: "move", folder: "Projects/A" }]);
});

test("switching a condition to attachment and back leaves a valid condition", () => {
  const text = { field: "subject", op: "is", value: "x" } as const;
  assert.deepEqual(setField(text, "attachment"), { field: "attachment", op: "is", value: "yes" });
  assert.deepEqual(setField({ field: "attachment", op: "is", value: "no" }, "from"), { field: "from", op: "contains", value: "" });
  assert.deepEqual(setField(text, "body"), { field: "body", op: "is", value: "x" });
});

test("an unfinished rule says what is missing", () => {
  const rule = ruleForSender("a@b.co");
  assert.equal(ruleProblem({ ...rule, name: " " }), "Give the rule a name.");
  assert.equal(ruleProblem(rule), "Choose at least one action.");
  assert.equal(ruleProblem({ ...setFiling(rule, "spam"), conditions: [{ field: "from", op: "is", value: " " }] }), "Every condition needs a value.");
  assert.equal(ruleProblem(setFiling(rule, "spam")), null);
});

test("a rule reads as a sentence", () => {
  const rule = setFiling(
    { ...ruleForSender("ann"), match: "any", conditions: [{ field: "from", op: "contains", value: "ann" }, { field: "attachment", op: "is", value: "no" }] },
    "trash",
  );
  assert.equal(describeRule(rule), 'If sender contains "ann" or has no attachment: move to Trash');
});
