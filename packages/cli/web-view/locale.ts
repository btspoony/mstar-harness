import type { ViewPendingDecision } from "../../engine/src/domains/view/types";

export type Locale = "zh" | "en";

export type KeyValueStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

const LOCALE_STORAGE_KEY = "mstar-view-locale";

export const dictionaries: Record<Locale, Record<string, string>> = {
  zh: {
    appTitle: "mstar view · 审查工作台",
    searchPlaceholder: "搜索 packet、路径或文件名…",
    pendingOnly: "只看待决",
    nextPending: "下一项待决",
    allDecided: "全部已决",
    rootAll: "全部",
    rootNotes: "笔记",
    rootIterations: "迭代",
    rootEvidence: "证据",
    approve: "批准",
    revise: "修订",
    pins: "审查批注",
    requestChanges: "请求修改",
    confirmChoice: "确认选择",
    recordSteering: "记录方向决策",
    optionalNote: "补充说明（可选）…",
    optionalRationale: "选择理由（可选）…",
    recommended: "推荐",
    decided: "已决定",
    pendingOwner: "待 owner 决定",
    ownerDeck: "Owner 决策面板",
    appendOnly: "仅追加写入 owner-decisions.md",
    decisionsWaiting: "{n} 项决策待定",
    decisionsWaitingSingular: "1 项决策待定",
    allDecidedHint: "当前没有待决事项",
    onThisPage: "本页目录",
    metadataFields: "文档元数据 · {n} 个字段",
    metadataFieldsSingular: "文档元数据 · 1 个字段",
    expand: "展开",
    offlineDemo: "离线演示数据",
    apiMode: "已连接 API",
    themeToggle: "切换浅色 / 深色主题",
    localeToggle: "切换界面语言",
    openMenu: "展开导航侧栏",
    openDrawer: "决策与批注",
    closeDrawer: "关闭抽屉",
    closeLightbox: "关闭预览",
    previewWidth: "预览宽度",
    decisionsTab: "决策回执",
    clearPins: "清空批注",
    copySummary: "复制决策摘要",
    copyReviewDigest: "复制审查摘要",
    selectText: "选择文本",
    lockNotePlaceholder: "可选的锁定条件或修订说明…",
    approvalGoalContractTitle: "批准目标契约",
    approvalDeliveryCompassTitle: "批准交付指南",
    approvalPrompt: "批准 {file}（{revision}）。",
    copied: "已复制到剪贴板",
    copySelected: "请按 Ctrl/Cmd+C 复制已选文本",
    noPins: "暂无批注。使用「添加批注」在当前文档记录一条。",
    noReceipts: "暂无决策记录。在决策面板提交后会出现在这里。",
    noPackets: "当前筛选条件下没有匹配的 packet。",
    sidebarShowing: "已显示 {shown} / {total}",
    loadMore: "加载更多",
    processSubFiles: "过程与子目录文件 ({n})",
    addPin: "添加批注",
    savePin: "保存批注",
    cancel: "取消",
    pinPlaceholder: "批注内容（仅保存在本浏览器会话）…",
    pinSavedOnlyHere: "仅写入 sessionStorage，不改动仓库文件",
    deletePin: "删除批注",
    loadFailed: "文档加载失败",
    recovery: "恢复方式",
    documentUnavailable: "该文档暂无可显示内容。",
    target: "目标",
    of: "共",
    superseded: "已取代",
    historyPreserved: "已保留 {n} 条被取代的历史回执（从不删除）",
    historyPreservedSingular: "已保留 1 条被取代的历史回执（从不删除）",
    drawerSubtitle: "owner-decisions.md 回执 + 浏览器 Review Pins",
    greenfieldBaseline: "新功能基线（Base {sha} 尚无此界面）",
    greenfieldBaselineNoSha: "新功能基线（Base 尚无此界面）",
    openPrototype: "查看原型",
    compareLeftLabel: "左侧对比",
    compareRightLabel: "右侧对比",
    attemptLabel: "尝试",
    attemptLatestSuffix: "（最新）",
    baseReasonLabel: "基线说明",
    backToAll: "← 返回全部",
    copyLink: "复制链接",
    linkCopied: "已复制链接",
    currentPacket: "当前审查包",
    pendingInPacket: "本包待决",
    filesInPacket: "包内文件",
    basePrefix: "基线",
    targetNotFoundTitle: "未找到目标审查包",
    targetNotFoundReason: "当前工作台索引中没有匹配此 deeplink 的审查包。",
    targetNotFoundRecovery: "返回全部审查包，或从命令行重新打开最新链接。",
    targetNotFoundLockedRecovery: "从命令行重新打开有效的目标链接。",
    steeringMemoPrefix: "方向备忘录",
    quickNotesTab: "快速摘要",
    fullNotesTab: "完整笔记",
    quickNotesDecisions: "决策",
    quickNotesPending: "待拍板",
    quickNotesRecorded: "已记录",
    quickNotesBlockers: "阻塞项",
    quickNotesNextActions: "下一步行动",
    quickNotesNoPending: "暂无待拍板决策",
    quickNotesNoRecorded: "暂无已记录决策",
    quickNotesNoBlockers: "当前无阻塞项",
    quickNotesNoNextActions: "暂无待处理的下一步行动",
    quickNotesViewFull: "查看完整笔记",
    quickNotesJump: "查看详情",
  },
  en: {
    appTitle: "mstar view · Review Workbench",
    searchPlaceholder: "Search packets, paths, or files…",
    pendingOnly: "Pending only",
    nextPending: "Next pending",
    allDecided: "All decided",
    rootAll: "All",
    rootNotes: "Notes",
    rootIterations: "Iterations",
    rootEvidence: "Evidence",
    approve: "Approve",
    revise: "Revise",
    pins: "Review Pins",
    requestChanges: "Request changes",
    confirmChoice: "Confirm choice",
    recordSteering: "Record steering",
    optionalNote: "Optional note (context for requesting changes)…",
    optionalRationale: "Optional rationale for the chosen option…",
    recommended: "Recommended",
    decided: "Decided",
    pendingOwner: "Pending owner",
    ownerDeck: "Owner Decision Deck",
    appendOnly: "Append-only to owner-decisions.md",
    decisionsWaiting: "{n} decisions waiting",
    decisionsWaitingSingular: "1 decision waiting",
    allDecidedHint: "Nothing is waiting for an owner decision",
    onThisPage: "On this page",
    metadataFields: "Document metadata · {n} fields",
    metadataFieldsSingular: "Document metadata · 1 field",
    expand: "expand",
    offlineDemo: "Offline demo data",
    apiMode: "Connected to API",
    themeToggle: "Toggle light and dark theme",
    localeToggle: "Toggle interface language",
    openMenu: "Toggle navigation sidebar",
    openDrawer: "Decisions & Notes",
    closeDrawer: "Close drawer",
    closeLightbox: "Close preview",
    previewWidth: "Preview width",
    decisionsTab: "Decision receipts",
    clearPins: "Clear all",
    copySummary: "Copy decision summary",
    copyReviewDigest: "Copy review digest",
    selectText: "Select Text",
    lockNotePlaceholder: "Optional lock condition or revision note…",
    approvalGoalContractTitle: "Approve Goal Contract",
    approvalDeliveryCompassTitle: "Approve Delivery Compass",
    approvalPrompt: "Approve {file} at {revision}.",
    copied: "Copied to clipboard",
    copySelected: "Press Ctrl/Cmd+C to copy the selected text",
    noPins: "No Review Pins yet. Add one to the current document with Add Pin.",
    noReceipts: "No decision receipts yet. Answer a decision in the deck to append one.",
    noPackets: "No packets match this filter.",
    sidebarShowing: "Showing {shown} of {total}",
    loadMore: "Load more",
    processSubFiles: "Process & sub-files ({n})",
    addPin: "+ Pin note",
    savePin: "Save pin",
    cancel: "Cancel",
    pinPlaceholder: "Pin note (kept in this browser session only)…",
    pinSavedOnlyHere: "Written to sessionStorage only; zero repo writes",
    deletePin: "Delete pin",
    loadFailed: "Failed to load document",
    recovery: "Recovery",
    documentUnavailable: "No renderable content for this document.",
    target: "target",
    of: "of",
    superseded: "SUPERSEDED",
    historyPreserved: "{n} superseded receipts preserved in owner-decisions.md (never deleted)",
    historyPreservedSingular: "1 superseded receipt preserved in owner-decisions.md (never deleted)",
    drawerSubtitle: "owner-decisions.md receipts + browser Review Pins",
    greenfieldBaseline: "Greenfield baseline (surface absent at Base {sha})",
    greenfieldBaselineNoSha: "Greenfield baseline (surface absent at Base)",
    openPrototype: "Open prototype",
    compareLeftLabel: "Left slot",
    compareRightLabel: "Right slot",
    attemptLabel: "Attempt",
    attemptLatestSuffix: " (latest)",
    baseReasonLabel: "Base reason",
    backToAll: "← All packets",
    copyLink: "Copy link",
    linkCopied: "Link copied",
    currentPacket: "Current packet",
    pendingInPacket: "Pending here",
    filesInPacket: "Files",
    basePrefix: "base",
    targetNotFoundTitle: "Target packet not found",
    targetNotFoundReason: "No packet in this workbench index matches this deeplink.",
    targetNotFoundRecovery: "Return to all packets, or reopen a fresh link from the CLI.",
    targetNotFoundLockedRecovery: "Reopen a valid target link from the CLI.",
    steeringMemoPrefix: "Steering Memo",
    quickNotesTab: "Quick Notes",
    fullNotesTab: "Full notes",
    quickNotesDecisions: "Decisions",
    quickNotesPending: "Pending decisions",
    quickNotesRecorded: "Recorded",
    quickNotesBlockers: "Blockers",
    quickNotesNextActions: "Next actions",
    quickNotesNoPending: "No pending decisions",
    quickNotesNoRecorded: "No recorded decisions yet",
    quickNotesNoBlockers: "No blockers",
    quickNotesNoNextActions: "No pending next actions",
    quickNotesViewFull: "View Full notes",
    quickNotesJump: "Jump to decision",
  },
};

function isLocale(value: unknown): value is Locale {
  return value === "zh" || value === "en";
}

export function detectLocale(languageTag: string | null | undefined): Locale {
  if (typeof languageTag !== "string") return "en";
  const tag = languageTag.trim().toLowerCase();
  if (tag === "zh" || tag.startsWith("zh-")) return "zh";
  if (tag === "en" || tag.startsWith("en-")) return "en";
  return "en";
}

export function resolveLocale(preference: string | null | undefined, autoTag: string): Locale {
  if (isLocale(preference)) return preference;
  return detectLocale(autoTag);
}

export function loadLocale(storage: KeyValueStorage, autoTag: string): Locale {
  let saved: string | null = null;
  try {
    saved = storage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    saved = null;
  }
  return resolveLocale(saved, autoTag);
}

export function saveLocale(storage: KeyValueStorage, locale: Locale): void {
  storage.setItem(LOCALE_STORAGE_KEY, locale);
}

/** Resolve the initial locale from the server mode; explicit zh/en wins, auto keeps stored/browser preference. */
export function resolveSessionLocale(
  mode: string | null | undefined,
  storage: KeyValueStorage,
  autoTag: string,
): Locale {
  if (mode === "zh" || mode === "en") return mode;
  return loadLocale(storage, autoTag);
}

export function formatCount(template: string, count: number, singularTemplate?: string): string {
  const source = count === 1 && singularTemplate !== undefined ? singularTemplate : template;
  return source.replace("{n}", String(count));
}

const EVIDENCE_ENUM_ZH: Record<
  "verdict" | "baseStatus" | "verificationSurface" | "verificationCadence",
  Record<string, string>
> = {
  verdict: {
    "on-track": "推进正常",
    "impl-drift": "实现漂移",
    "prototype-drift": "原型漂移",
    "evidence-missing": "证据缺失",
    "goal-or-assumption-break": "目标或假设破坏",
  },
  baseStatus: {
    captured: "已采集",
    "feature-absent": "新功能缺席",
    "not-applicable": "不适用",
  },
  verificationSurface: {
    visual: "视觉",
    behavioral: "行为",
    none: "无",
  },
  verificationCadence: {
    "sync-checkpoint": "同步检查点",
    "async-sidecar": "异步伴随",
    "ad-hoc": "临时验证",
    "external-e2e": "外部端到端",
    final: "终验",
  },
};

export function formatEvidenceEnum(
  category: "verdict" | "baseStatus" | "verificationSurface" | "verificationCadence",
  value: string,
  locale: Locale,
): string {
  if (locale !== "zh") return value;
  const table = EVIDENCE_ENUM_ZH[category];
  if (!Object.hasOwn(table, value)) return value;
  const zh = table[value];
  return zh ? `${zh} (${value})` : value;
}

// see docs/adr/implemented/architecture/2026-12-23-mstar-view-review-workbench.md — authored decision content is returned untouched in every locale; only engine-derived approval and Steering Memo titles/prompts are chrome.
export function localizeDecision<T extends ViewPendingDecision>(
  decision: T,
  locale: Locale,
): T {
  if (locale !== "zh") return decision;
  const dict = dictionaries.zh;
  if (decision.kind === "steering") {
    const match = /^Steering Memo\s+(.+)$/.exec(decision.title);
    if (!match) return decision;
    return { ...decision, title: `${dict.steeringMemoPrefix} ${match[1]}` };
  }
  if (decision.kind !== "approval" || decision.decisionKey !== "approve") return decision;
  const approvalFile = decision.approvalFile;
  if (approvalFile !== "goal-contract.md" && approvalFile !== "delivery-compass.md") return decision;
  const title =
    approvalFile === "goal-contract.md" ? dict.approvalGoalContractTitle : dict.approvalDeliveryCompassTitle;
  const prompt = dict.approvalPrompt
    .replace("{file}", approvalFile)
    .replace("{revision}", decision.targetRevision);
  return { ...decision, title, prompt };
}
