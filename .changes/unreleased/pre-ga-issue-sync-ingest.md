---
category: Fixed
packages: root, engine
---

- **Issue-sync ingest checks label convergence without a request hash:** an uncertain push leaves the ledger's label ownership in place while clearing `lastRequestHash`; ingest now reports drift when the remote carries a stale or missing mstar-owned label instead of associating it. When the ledger retains no kind labels, ingest falls back to the current local kind label and checks that label too. A first ingest with no ledger row leaves no association behind when its owned label has not converged.

<!-- CN -->
- **issue-sync ingest 在缺少请求哈希时仍检查标签收敛：** 不确定的 push 会保留账本的标签归属但清空 `lastRequestHash`；当远端仍带有过期或缺失的 mstar 所属标签时，ingest 现改为报告 drift，而不是将其关联。当账本未保留 kind 标签时，ingest 回退到当前本地 kind 标签并同样进行检查。首次 ingest 在没有账本行且所属标签尚未收敛时不会写入任何关联记录。
