# 前端界面与外壳

> 由 AGENTS.md 拆出。修改本领域代码前必须阅读本文件；与 AGENTS.md 冲突时以 AGENTS.md 为准。

## 复用与定向验证

优先复用设计令牌、共享控件、ObjectShell、导航目标与已有动效。扩展前对照同场景的卡片、侧栏和完整页，保留链接语义、焦点、返回位置、动效反向和减少动态效果。改变交互时实走代表性路径，静态截图不能证明切换或返回正确。

## 自学与班级批阅

- 教学管理、待批数、名单、筛选和对比只使用授权的班级交件。批阅页只有一个范围，保留课程、班级、轮次、版本和返回位置。筛选内的统计必须标明口径。
- 旧的 `source=platform` 和 `source=invited` 列表地址用替换导航回到班级提交。禁止先挂载旧队列、闪现旧控件、请求旧列表或把原有筛选套到另一班。可以恢复链接明确保存的班级筛选。
- 旧链接指定单份回执时，按原身份重新核权。只读展示授权快照，切换账号或目标时清空旧内容。回执缺失、重复、错配或无权时不展示正文，不回退到最新一份。
- 全页、侧栏、助手卡、旧书签和工作流回程统一遵守[课程实践规则](course.md#assignment-experience-boundaries)。按[前端验收表](../architecture/FRONTEND_ACCEPTANCE.md)分别测有无演示数据的行为。

## Product Chrome

- The primary chrome is a left vertical navigation rail with the account avatar at the bottom. It is the single primary chrome. A page title, contextual control, or workspace tool MUST NOT introduce a second full-width fixed header.
- The learner rail is fixed for every logged-in learner: 首页, 作品, 记录 in that order, independent of learning state. 地图 follows 记录 only when `atlasEnabled` is on. While off, hide standalone map links and sharing controls and return old map URLs to Home. Keep the course tree and workflow minimap available. It is not a level or unlock record. Teachers and admins keep their role entries (教学 / 管理) after the learner set; guests receive 首页 only. URL, ⌘K and the Assistant still reach every destination the viewer may access.
- Content and management pages use headings in normal document flow; graph, canvas, and reader pages use only lightweight contextual overlays so their primary workspace remains dominant.
- Micro Learning is interaction-first. Assistant help may be contextual, but product chrome and Assistant actions MUST NOT visually or behaviorally dominate the assessment.

## New UI Shell (2026-10-30)

- Single design source: `docs/design/new-ui/system/tokens.css` (six type sizes 12/13/14/16/20/28, semantic colors, radii, spacing, three shadows, two glass materials `lg-regular`/`lg-clear`, motion tokens). New styles use tokens only; legacy styles are removed page by page as pages migrate.
- Glass MUST degrade to blur-only on Safari and to opaque surfaces under `prefers-reduced-transparency`.
- Document-flow pages scroll the window. Only full-viewport canvases, maps and readers lock the window and own an internal scroll area; dialogs keep their own bounded scroll. Narrow screens reserve the fixed bottom navigation clearance so page controls and footers remain reachable.
- Course design chrome is a responsive stack: title/mode toggle, then authoring controls, then search/meta. The title layer MUST NOT overlap or intercept authoring controls at desktop or phone widths.
- Motion: durations 160/240/400/600 ms and three easings; 600 ms only for scene transitions (Archive → course immersive, 3D → 2D flatten). Every transition is reversible and has a `prefers-reduced-motion` alternative.
- The avatar opens the account menu (first row: 打开我的面板). The 我的 panel opens from the Home top-right toggle and pushes, not covers, the conversation.
- Objects open through one Object Shell with four sizes (card S, card L, side panel, immersive). Expanding never slides a new drawer in from the screen edge; entering a course zooms in place and morphs existing overlays. When one object changes size it stays one mounted instance with its state and moves from where it was; it MUST NOT open a second instance of the same object.
- Conversation layout: the Home scroller fills the main area with its scrollbar at the right edge, so scrolling works anywhere in that area; content sits on a centered 760 column. The composer and the title bar stick inside the scroller. Showing or hiding the jump-to-latest control or an object context tag MUST NOT change the scroll range or the composer position.
- Conversation cards span the conversation column and share its left edge with answer text and event rows. Cards do not nest their own scroll container inside the conversation.
- Assistant answer cards are part of the answer, not page state. Text, tool progress and cards keep the message's real `parts` order; nothing written before a tool is discarded. The model decides whether a card is useful and there is no fixed per-answer count. Cards never disappear, merge, collapse or move because learning state changes; the same object updates in place. A completed 小练习 keeps its card and shows its real step list with green checks instead of a separate completion page. Page state MUST NOT append cards to the timeline tail, and opening, starting, submitting or completing an object MUST NOT append an operation message.
- Retired surfaces: Course Center, Explore page and Assistant Messages page; their routes redirect to Archive / Home.

<a id="shared-object-ui"></a>
## Shared objects and navigation

- 同一业务对象在同一使用场景下优先共享展示组件及交互实现。列表项、卡片和面板各按职责复用。用显式数据契约、作用域及可用能力表达来源、班级、发放、版本、要求、进度和操作。不得按来源复制等价 JSX、样式或导航逻辑，也不得在展示层补造或重算业务事实。区分加载、空结果、无权、失效、读取失败与重试。未读到的进度不能显示为零，禁止拿另一来源的数据兜底。
- 同一操作共享图标、标题、信息层次、进度与下一步、间距、响应式布局和悬停、选中、禁用、键盘焦点样式。导航用链接，原地操作用按钮，元素语义不能造成默认样式分叉。有地址的同类入口共享目标描述，普通点击可在当前面板处理，保留复制地址、修饰键、中键、新标签和重新进入时的授权及版本定位。教师管理、编辑与只读、正式任务与练习、直接链接及历史版本可保留各自的操作边界。
- 同入口同对象共用打开、切换、关闭与返回约定。“我的 → 当前课程”中的平台、班级及适用的个人课程均先在原对话旁打开课程侧栏，再由用户选择进入完整课程。班级始终使用已授权的发放记录、班级和课程版本。保留完整页直链。浏览器前进、后退、刷新和深链接应能按授权恢复目标，返回应恢复原入口、对话、列表滚动、定位和焦点。
- 改动这些链路时，在同一账号、视口和业务状态下比较代表性来源。用桌面及窄屏实图和“进入 → 查看 → 操作 → 返回 → 恢复原位置”的实际结果核对共享实现、上下文与权限隔离。

## Archive Chrome (2026-10-31)

- The Archive toolbar owns discovery and the current person selection. Search, the map assistant, the person/comparison panel and 人与分享 share one panel slot. Gate social controls and people data by the existing visibility rules. Retain the selected people while searching. Only the open trigger shows expanded styling. Explicit collapse leaves no strip, spacer or invisible hit area. An already selected avatar reopens the hidden panel. Toggling a visible single selection clears that focus. Shift-click changes the comparison set.
- Close or Escape dismisses the top layer first and restores the previous expanded or collapsed state. Return keyboard focus to the trigger. On narrow screens let detail and the panel take turns. Keep transitions interruptible and respect reduced motion. Guard against repeated presses reaching the map through a disappearing control. Panel changes and typing must preserve the camera and layout. Initial framing and explicit fit account for the visible controls. Keep the existing course return camera contract.
- Bottom-right holds only zoom out, a monotonic zoom percentage, zoom in and reset view; bottom-left shows the current map level (领域 / 主题 / 知识). There is no locate-me button and no own-subset highlight toggle.

## Conversation Mainline (2026-11-08)

- Home has two derived states: 首次 (no conversation, no learning record) and 对话 (everything else). The first state is one open question, the composer and database-configured examples; it MUST NOT show a half-screen Course recommendation card. A returning learner lands directly in their last conversation, so no welcome page hides the history; with learning records but no conversation they get a new conversation. Starting a conversation removes overview cards from the conversation space.
- Conversation history lives in a collapsible column on the left of Home: new conversation, title search, date groups, rename, delete, and load more beyond one page. It collapses by itself when a right panel leaves the conversation under 640px and returns when the panel closes; an explicit collapse by the learner stays collapsed. Deleting asks for confirmation. A conversation that created a personal Course cannot be deleted; say so and keep rename.
- The server Navigation decision is the reference for teaching order, not a fixed UI strip or the model's only permitted suggestion. The Home header, 我的, route panel and practice result read the same decision; the Assistant may combine it with the conversation but MUST NOT invent progress or mark unlearned content learned. There is no fixed next-step strip and no template completion reply.
- Database-configured fresh-state examples are ordinary messages sent to the model; there is no deterministic button action reply or route-card template. Without configuration the examples are absent and Home still works.
- A route card summarizes its first segment by learning point. 查看完整路线 opens the Home drawer. Home, its expanded form, the learner Course, teacher preview and editing reuse the same winding trail, disks, chapter headings and content summaries. The drawer supports reading, exercises and practice from the selected point. Keep at most one current action on learning surfaces and one entry per activity in the detail. Editing keeps the teaching order and omits learner actions. 进入课程 opens the route for that edition. Preserve the selected point where authorized. Expansion preserves the live pane, scroll and drafts. Honor reduced motion and keep focus and back navigation local to the active level.
- On a full route or 已发任务, let the full available width scroll, including the blank margins. Keep the native scrollbar at the outside edge and limit only the inner content width. Move only the inner trail to make room for a desktop panel. Keep one visible surface on narrow screens. Chapter jumps, focus restoration, interrupted transitions and reduced motion must preserve access to every point and the last action. Avoid nested entrance animations and pointer events falling through to replacement actions.
- Simple 小练习 opens in the conversation card; a 实践任务 opens the right panel. Focused immersive 小练习 is a user action, never the automatic continuation. On Home a running 小练习 can switch at any time between in-conversation, side and immersive forms without losing unsubmitted answers; immersive is a modal over the conversation and exits back to the form it came from. The URL records the form and the owning conversation card, so a reload restores the same card/panel/dialog. `/learn/micro/:id` remains the direct-link page for other surfaces.
- A 小地图 answer card draws one Knowledge node's real neighboring edges from the shared graph with a deterministic layout and opens the Archive focused on that node. A 学习点 answer card uses the Archive node representation (title, icon/dot, `knowledgeStateLabel`) and opens `ArchiveNodePanel` in the Home right panel without leaving the conversation; neither card starts a 小练习 or writes progress.
- 我的 lists current Courses with one whole-row link each. Preserve class and edition identity, personal or platform context, required point counts and actionable receipt states. Group duplicate titles without merging classes or versions. Omit next-step labels, secondary continue buttons, redundant progress bars and activity lists. Opening the row shows its route. Task-only access shows 已发任务 with its own states and no fabricated course progress.
- A newly appearing rail item uses a short, non-blocking transition and respects `prefers-reduced-motion`.
- Objects open from their own card (or My/route row) through the Object Shell and expand in place into the right panel; closing contracts back to the same origin. Card and panel show the same object icon, title and status. The open object highlights its card, switching objects moves the highlight, and closing clears it.
- The composer shows the open object as a context tag. `×` removes only that identity from the next server request and keeps the panel open; acting on the panel again restores it. Opening an object from 我的 or the route panel MUST NOT add a conversation message.
- The task panel and cards read the same live Assignment/Course state. Class cards update in place after an authorized submission. Historical self-study cards open private practice or the exact read-only receipt. A completed 小练习 shows its real step list in every form with a green check on learned steps; review never records progress. The card the learner clicked owns the runner, including a route card; a second card for the same path does not steal it.
- Only an eligible class delivery may offer withdrawal, subject to its current permission and confirmation rules. The Attempt stays in history marked 「已撤回」; the task card and task panel update in place, and no operation message is added.
- The composer accepts `.txt`/`.md`/`.csv` files via `+`, drop or paste and links via `+`; attachments are removable before send and are validated server-side. `@` mentions tasks, Courses, Knowledge and Materials as removable context; `/` runs a common phrase or adds context. Both only supplement the model and never trigger a fixed workflow.
- Completed tool calls render as one collapsible progress line, e.g. 「读取任务要求」. Follow-ups are model-chosen chips (0–3) after an answer; clicking one only fills the composer, newline-appended to an existing draft with the cursor at the end, and never sends. No fixed strip returns. Every write tool renders the same one-line result row from structured output, including failures. An unanswered failed question followed by another question gets one grey 「没有回复」 line.

## Feature Preview

- A feature whose backend is not available MAY ship as a Feature Preview: the real UI and interactions fed by a fixed sample dataset, so users see the intended product.
- Sample datasets live under `src/demo/preview/` and are injected by `src/app` through the same contracts as real repositories.
- Preview regions MUST carry a visible "预览 · 示例数据" marker, use obviously sample identities, never mix with real user data and never write durable state. Replacing a preview with the real backend only swaps the injected source.
