/**
 * The Chinese copy.
 *
 * Typed as `Copy` (which is `typeof en`), so a key present in one locale and
 * missing in the other is a `tsc` error rather than a runtime fallback. The parity
 * test then checks the runtime shape, because a type can be satisfied by a cast
 * and a test cannot.
 *
 * The same three rules as `en.ts` hold here: no enum value, id, path or timestamp
 * (those stay literal English — a Chinese `open` would break a copy-paste into the
 * CLI); no key for a fact IA §8 removed; and the two copy constraints the read
 * model fixes — the plan line is the plan's *recorded* progress, and the five gate
 * steps are all named while only the first four can be marked.
 */
import type { Copy } from "./en.ts";

export const zh: Copy = {
  state: {
    "not-applicable": {
      labelWord: "无法判定",
      body: "这一项无法对应到具体对象，因此答案尚未确定。",
    },
    absent: {
      labelWord: "未声明此概念",
      body: "该记录没有声明这一项。",
      pointer: "这个概念在本仓库的其他位置存在。",
    },
    empty: {
      labelWord: "空",
      body: "读取成功，但目前没有内容。",
      hint: "这里还没有创建任何内容。",
    },
    "empty-filtered": {
      labelWord: "空",
      body: "没有记录符合当前筛选条件。",
      hint: "清除某个筛选条件可能会看到更多。",
    },
    unavailable: {
      labelWord: "不可读",
      body: "这一项读取失败。",
    },
  },

  shell: {
    nav: {
      primary: "主导航",
      overview: "总览",
      issues: "问题",
      milestones: "里程碑",
    },
    skipLink: "跳到主要内容",
    footer: "里程碑可在此编辑 · 其余变更请通过 CLI 进行",
    openIssueCount: (n: number): string => `${n} 项未关闭`,
    storeRevision: (n) => `${n} 次存储修订`,
    theme: { label: "配色方案", light: "浅色", dark: "深色" },
    language: { label: "语言", en: "English", zh: "中文" },
    store: {
      sessionOnly: "此浏览器禁止存储，因此这些选择仅在本次会话内有效。",
    },
  },

  common: {
    previous: "上一页",
    next: "下一页",
    clear: "清除筛选",
    anyOption: "全部",
    notKnown: "未知",
    dateUnknown: "日期未知",
    none: "无",
    dash: "—",
  },

  overview: {
    identityRead: (at) => `读取于 ${at}`,
    screenSubtitle: (open, clock) => `${open} 项未关闭${clock === null ? "" : ` · ${clock}`}`,
    pageTitle: "总览",
    trendHeading: "问题走势",
    trendRange: (from, to) => `${from} → ${to}`,
    trendChartTitle: (from, to) => `捕获与退役累计走势，${from} 至 ${to}`,
    trendCaptured: "捕获（累计）",
    trendRetired: "退役（累计）",
    trendLegend: (datedOpen, recordedOpen) => `${datedOpen} 有日期未关闭 · ${recordedOpen} 记录未关闭`,
    trendGap: (datedOpen, undated) =>
      undated === 0
        ? `有日期历史收在 ${datedOpen} 项未关闭。`
        : `有日期历史收在 ${datedOpen} 项未关闭；${undated} 个事件没有记录日期。`,
    /**
     * see packages/ui/src/components/IssueFlowTable.tsx（表头单元格）与
     * packages/ui/src/view-model/overview.ts（`flowModel`）— 原型 `.mini-table` 表头的短
     * 形式；该表打印的正是上方曲线所画的同一组累计列，所以「累计」的限定留在图例里，
     * 不在五个表头上重复。
     */
    flowDate: "日期",
    flowCaptured: "捕获",
    flowRetired: "退役",
    flowOpen: "未解决差额",
    flowOrigin: "来源",
    residualsHeading: "未关闭的遗留项",
    residualsTotal: () => "按严重度",
    milestonesHeading: "里程碑",
    openMilestones: "打开里程碑",
    milestonesSummary: (milestones, open) => `${milestones} 个里程碑 · ${open} 项未关闭`,
    milestoneProgress: (done, total) => `${done}/${total}`,
    milestoneEffort: (sessions: number | null) => (sessions === null ? "未估算" : `${sessions} 个会话`),
    milestoneOpenCount: (open: number) => ` · ${open} 未关闭`,
    milestoneOpen: (open) => `${open} 项未关闭`,
    severityLabels: {
      critical: "致命",
      high: "高",
      medium: "中",
      low: "低",
      nit: "细微",
    },
  },

  issues: {
    filtersHeading: "筛选",
    pageTitle: "问题",
    tableCaption: "问题",
    columns: {
      id: "编号",
      title: "标题",
      severity: "严重度",
      disposition: "处置",
      kind: "类型",
      milestone: "里程碑",
      lastActivity: "最近活动",
    },
    filters: {
      disposition: "处置",
      kind: "类型",
      severity: "严重度",
      search: "搜索",
      clear: "清除筛选",
    },
    // 摘要行陈述当前选中的处置状态：`未解决` 只对默认视图成立。
    scope: (disposition) => (disposition === "" ? "全部" : disposition),
    order: "严重度降序 · 最近活动降序 · ID 升序",
    trendTableSummary: "有日期历史（表格替代）",
    resultSummary: (total) => `${total} 条结果`,
    range: (from, to, total) => `第 ${from}–${to} 条，共 ${total} 条`,
  },

  issueDetail: {
    breadcrumb: { label: "位置导航", current: "问题" },
    identityHeading: "身份",
    revisionLabel: "修订版本",
    fields: {
      id: "编号",
      milestone: "里程碑",
      kind: "类型",
      severity: "严重度",
      disposition: "处置",
      owner: "负责人",
      occurrences: "出现次数",
      registeredAt: "登记时间",
      closedAt: "关闭时间",
      noMilestone: "无",
      noOwner: "未指派",
    },
    occurrenceCount: (count) => `已出现 ${count} 次`,
    impactHeading: "影响",
    acceptanceHeading: "验收标准",
    closureNoteHeading: "关闭说明",
    identityKeysHeading: "标识键",
    relationsHeading: "关联",
    provenanceHeading: "溯源",
    historyHeading: "处置历史",
    occurrencesHeading: "出现记录",
    occurrenceObservedAt: "观测于",
    occurrenceLocation: "位置",
    occurrenceRecorded: "记录时间",
    historyColumns: { from: "从", to: "到", reason: "原因", actor: "操作者", recorded: "记录时间" },
    historyNote: "只显示已记录的转换。中间状态从未记录，也不会被推断。",
    provenanceColumns: { kind: "类型", target: "目标", sourceHash: "来源哈希", origin: "来源", importedAt: "导入时间" },
    relationsColumns: { relation: "关系", issue: "问题", title: "标题" },
    sourceHeading: "来源",
    sourceKindLabel: "来源类型",
    sourceIdentityLabel: "来源标识",
    sourceLocationLabel: "位置",
    sourceRootCauseLabel: "根因键",
    sourceAcceptanceLabel: "验收键",
    identityKeyLabel: "标识键",
    providerLabel: "提供方",
  },

  milestones: {
    pageTitle: "里程碑",
    milestonesHeading: "里程碑板",
    milestonesUnit: "个里程碑",
    unassignedUnit: "个未归属问题",
    milestoneOpen: (open) => `${open} 项未关闭`,
    effort: (sessions) => `${sessions} 个会话`,
    unestimated: "未估算",
    countLabels: { open: "未关闭", resolved: "已解决", retired: "未解决即退役", total: "总计" },
    unassigned: (count) => `${count} 个问题未归属到里程碑`,
    timelineUnassigned: "未归属",
    timelineUnassignedIssues: (count: number) => `${count} 个问题`,
    writes: {
      create: "创建",
      nameLabel: "里程碑名称",
      effortLabel: "会话数",
      effortInvalid: "会话数必须是大于等于 1 的整数，或留空。",
      statusLabel: "状态",
      edit: "编辑",
      save: "保存",
      cancel: "取消",
      assign: "分配问题",
      unassign: "取消分配",
      assignCap: "仅显示前 50 个未归属的未关闭问题；请缩小问题列表以查看其余。",
      assignLoading: "正在读取可分配的问题…",
      assignFailed: "无法读取可分配的问题：",
      assignRetry: "重试",
      remove: "移除",
      removeConfirm: "移除该里程碑？",
      refusalLead: "存储拒绝了此次变更：",
    },
  },
}
