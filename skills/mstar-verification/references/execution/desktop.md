# Desktop and Electron evidence

Read the current `cua-driver` skill before operating a native application. Bind the exact app/window and permitted side effects from the assignment; helper availability does not authorize a new target.

## Native desktop

1. Start the authorized app if needed and identify its exact window. Read narrowly with an accessibility query; widen only when the target is missing.
2. Observe the before state, including relevant fields, selection, dialogs and focus.
3. Act through snapshot-bound element tokens or native menu paths. Use pixels only for surfaces the accessibility tree cannot expose, from a fresh screenshot of the same window.
4. Batch known actions and observe the result. After a dialog or sheet, check whether the interrupted action landed before retrying.
5. Verify the postcondition from fresh window state. For a save, also read the resulting file or receiving application; for a cross-app handoff, inspect the receiving app with the same input/session identity.

A focused window, dismissed dialog or clicked button proves only that action, not the promised transfer or durable change.

## Electron

Use an authorized CDP driver for renderer content and CUA Driver for native menus, dialogs, windows or OS integration. Correlate both observations with the same input and session. A DOM trace can establish renderer state but not a native save dialog, file write or OS handoff; a native screenshot can establish the shell but not hidden application state.

## Isolation and recovery

Use an isolated profile, fixture data or an authorized sandbox when the interaction could affect personal data or shared application state. Do not silently replace a named desktop target with a sandbox. If accessibility or screen-recording permission is missing, report the exact grant needed through the supported driver interface; do not infer success from an unavailable capture.
