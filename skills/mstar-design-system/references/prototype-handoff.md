# From a proposed experience to test inputs

Use for a new or revised design, before comparing implementations. A prototype helps someone decide. A fixture helps a check distinguish outcomes. Neither confers the other's authority.

## Design the family, not the one screenshot

Start with the user's critical transition. Show what gains emphasis, disappears, persists and receives focus. Vary content length, input method, available width and relevant states (empty, waiting, error, recovery). Pin down the invariant and the allowed adaptation: for example, the action may move below its summary at narrow widths, but must stay reachable without losing entered data. Keep only variations that reveal a decision or a failure.

Extract repeated decisions into semantic tokens, then primitives, component anatomy, variants, state transitions and composition rules. Connect each proposed rule to a specific source state and its user consequence. Distinguish an intentional exception from a missing pattern. Check accessible names, focus order, reduced motion, contrast and theme roles where applicable. Hand token choices, conflicts and unresolved decisions to the document owner under `mstar-design-md` § Prototype vs document.

## Extract, do not transcribe

1. Record source kind, location, revision, confirmation or provisional disposition and the rendering conditions. An iteration preview in an ignored package can guide decisions; it cannot silently become a CI input. Before enforcing parity, get authorization for a redacted tracked source and follow `references/baseline.md`. Keep private process paths and data out of tracked inputs.
2. **HTML / design export:** expose stable component and state identifiers. Derive semantic roles, content relationships, computed geometry and token references from the source under named conditions. Drive the source transition for focus, input retention and recovery. A hidden variant in markup is not an observed transition.
3. **Image:** identify the frame, scale, crop and visible region. Derive only visible measurements with units, uncertainty and location. Keep estimates distinct from exact values. A still cannot establish semantics, off-frame content, responsive rules or behavior. Obtain a labelled additional state or an approved, inspectable interactive source for those; never synthesize them from pixels.
4. Reuse the consumer's JSON/YAML schema. Separate setup and actions from expected observations and their provenance. Supply stable goal/criterion links when available, source locator, conditions, units and a justified tolerance for approximate measurements. Keep unknowns out of assertions and name them as gaps. Without a runnable deriver, return proposed inputs and the missing extraction step, not a generated artifact.

Illustrative derived case, not a required schema. The selected HTML state and observed transition supply the expectations; the real product is never the generator's input.

```json
{
  "goal": "G1", "criterion": "AC-2",
  "source": {"kind": "html", "revision": "p3", "state": "booking.invalid-date"},
  "setup": {"widthCssPx": 360, "theme": "light", "guest": "Ada"},
  "actions": ["submit invalid date", "correct date"],
  "expectAfter": [
    {"focus": "date", "errorFor": "date", "guest": "Ada"},
    {"errorFor": null, "guest": "Ada", "submitReachable": true}
  ]
}
```

## Hand off a discriminating check

Name the source → extraction command → fixture → consuming component test/comparator and its strict check command. Require each expected state to be reached and compared at the matching step. A negative control that clears `guest` after the error must fail even when the final layout is identical. Give the test owner the smallest such counterexample. Report actual runs and coverage separately from proposed checks; generation alone proves no product behavior. On revision, regenerate from source, identify affected cases and retire stale evidence.
