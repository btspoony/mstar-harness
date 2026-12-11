---
category: Fixed
packages: engine,commands
---

- Resume replay now trusts only the engine-recorded `operation_kind`, so an `evidence.running` shadow receipt whose id ends in `.running` can no longer be replayed as a lifecycle transition.
- An unpinned resume fences an explicit `resumeRef` against the addressed workflow, store/epoch and caller session, and refuses with `workflow.resume-ref-mismatch`.
