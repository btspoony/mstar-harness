# Wish stage

Opens on the `wish` trigger: the request has a product goal and no self-contained Wish Prompt in the request or conversation.

1. Take the user's goal and fixed constraints as the subject. If the goal is empty, ask for the product or goal once; if the repository or conversation can resolve the subject, constraints or baseline, read them instead of asking.
2. Run the Wish method owned by skill `mstar-wish` (`SKILL.md` § Workflow and § Evidence): evidence and assumptions first, hard-constraint ledger, problem-existence challenge, one user-value target, the deliberately delusional lead plus ambitious and conservative alternatives, the metric and falsifier package, and a self-contained Wish Prompt.
3. Label every claim evidence or hypothesis; never invent a baseline — write `unknown` with its first measurement. Keep every hard constraint intact; an approach that trades one away is infeasible.
4. Return the report with its `Wish Prompt` section ready to paste into the next handoff. This stage writes no file, captures no issue, starts no agent and commits nothing.
5. Stop after the report. A later invocation of the `orche-with-wish` skill with the HC Agent and that Wish Prompt opens `handoff`; if the user supplied a Wish Prompt in this invocation, that is already `handoff` rather than this stage.
