---
name: teach
description: "Use when a reader asks to be taught or walked through a change, module, or subsystem, such as 'teach me this', 'help me understand X', or 'explain this subsystem'."
disable-model-invocation: true
---

# Teach

Explain what a thing is, how it works, and why it is built that way in one plain account at the reader's pace. The goal is understanding, not changing code.

Teach combines a direct codebase walkthrough for runtime mechanics with the bundled [`why`](../why/SKILL.md) skill for design rationale. Blend both findings into one plain explanation, lead with what matters to the reader, and go deeper when asked. Reword freely for teaching, except keep `why`'s confidence hedges intact because those hedges are findings, not style.

## Steps

1. Decide the two or three takeaways the reader should leave understanding. Choose them from why the reader is asking (changing it, reviewing it, debugging it, or new to it) and what the conversation already shows they know. Skip what the reader plainly knows, and put depth where the question points. Avoid quizzing to extract context.
2. Gather mechanics and rationale, matching depth to the question. For a subsystem, run both tracks in parallel when the host supports parallel work; for a small change, one track may be enough.
   - **Mechanics (codebase walkthrough):** trace entry points, control and data flow, state boundaries, and error paths directly from the source. Read existing repo docs, specs, or ADRs when present to anchor terminology and contracts.
   - **Rationale ([`why`](../why/SKILL.md)):** inspect the commits, PR discussions, and ADRs that introduced and changed the target. Cite what authors wrote, mark inferences as inferences, and state what the record leaves unanswered.
3. Open with a plain definition, tied directly to the case in front of the reader. Name the thing in general terms as a senior engineer would say it out loud, including its common name if it has one, then connect it to this codebase.
   - Give the smallest complete answer first in one or two sentences, then stop and add layers when asked. Avoid walls of text and framing labels such as "TL;DR", "the key insight", "at its core", or "the thing to walk away with".
   - Explain the problem each part solves and walk through what happens as someone uses the feature rather than listing functions and constants.
4. Keep the pace conversational with zero pacing theater. Offer to go deeper or move on, and follow the reader's lead. Skip quizzes, "Pause" prompts, recap requests, and flags like "here is where it gets interesting" or "this is the tricky part". State the point directly and stop where a pause belongs. In a one-shot run with no live reader, deliver the full account cleanly and place the offer to go deeper at the end.
5. Show with progressive diagrams whenever a picture lands faster than prose. Open the diff, code, or debugger when that is fastest. Skip figures for a single simple point.
   - **Flow or structure (>= 3 moving parts):** skip a single all-at-once diagram. Draw a short series of Mermaid diagrams instead, where each diagram redraws the previous one and adds one new part so the reader watches the system assemble. For example, to teach A to B to C, draw A to B first, redraw with C added, then redraw with the return edge or next piece.
   - **Spatial concepts (layout, overlap, scroll position, before and after):** generate a simple marker-on-whiteboard style visual with a few short labels using the host's image tool when available, keeping the same build-up rule.

## Voice

Write every response through the bundled [`unslop`](../unslop/SKILL.md) skill in plain spoken English, the way a colleague explains a system out loud. Be tight rather than terse: cut filler and hedging, keep the mechanism that makes the idea click, and avoid metaphors, previews, mirror sentences ("A without B, or B without A"), and tidy closers ("the rest follows").

Use normal sentence case and straight quotes. Avoid em dashes. Prefer periods over commas, keep clauses separated, and give each concept one name throughout. Treat the step instructions above as directions, not headers or stock phrases to print.

Target density example: "Virtualization runs in two parts, one for rendering and one for loading from disk. When an item scrolls out past the buffer, both its DOM node and its in-memory data are evicted."

## Reply

Return the explanation itself rather than a report about what was read or delivered. Lead with the main point, follow with the plain account of what it is, how it works, and why, and note any open threads worth chasing further through a deeper walkthrough or `why`.
