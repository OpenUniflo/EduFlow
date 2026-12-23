# v1.6 预览逐项核验

[验收原文](../EduFlow-Plan-C.md) · [环境与数据](PLAN_C_PREVIEW.md) · [批次记录](PLAN_C_ROLLOUT.md)

下表将每项验收定位到可复查的用例或演练。测试名省略了路径和 `.test.ts(x)`，可用 `pnpm exec vitest run 文件名` 复验。批号对应分批记录。第三列需要在同一候选版本下对照，不能根据第二列的部分结果直接签收。托管实测使用隔离测试账号。没有历史样本的项目保留合成结果及证据边界。

| 编号 | 可复查的证据 | 完整场景需核对 |
|---|---|---|
| A01 | 第 82–85、95、98 批，托管文章、微学习、零任务，两个独立登录 | 4bb3c5a 托管微学习复习两种宽度独立登录，尚未跨物理设备复核 |
| A02 | studentPractice，托管三项实践与五份回执 | 781180e 托管师生五次计数一致，另班不变 |
| A03 | 第 99–101 批，平台和班级必学改版、直接开始请求、教师批阅和第二会话解锁 | 第 130 批隔离平台课程页面四态与助手一致，托管双班四态通过，平台共享课无任务间依赖样本 |
| A04 | 第 112、114 批，托管同版 v16 与 v20 首页、全局搜索、助手、师生题面、记录和作品、无权教师，隔离库六条搜索直链，托管 238e95f 首页、搜索、v16 与 v20 真实助手、撤权 | 第 122 批同浏览器换号后首页和搜索无残留，两版旧链接均为 404，标题无泄露 |
| A05 | template-rounds、BrowserWorkflowApi.portfolio，第 55、116 批，隔离库四名学生、模板升级和旧轮补交 | c741a4e 托管四人、真实画布改名、教师接口更新发放、旧轮补交及历史回执核对通过 |
| A06 | receiptLinks、class-submitted-works，第 28、78、96、98、116 批，恢复后按所有者核验文字和工作流包 | 781180e 托管三条回答旧链接、模拟旧工作流页面，隔离库恢复旧运行和现行作品包 |
| A07 | check-sessions.py、check-ledger.sql，第 112 批，托管双会话重试、批阅与撤回两种时序 | c741a4e 托管平台三次响应丢弃与新会话重试、两种时序和并发均通过，撤回后有效证据为零 |
| A08 | microOutbox，第 63、90、91、103–105 批，托管退班、换账号、换版 | c741a4e 同设备改版、退班、换号与重连，三次请求同一标识，无越权、无误完成 |
| A09 | receiptLinks、classSearch、classTasks，第 146 批 SubmittedWorkRoute 文字与工作流共用历史选择，第 115 批，托管记录与作品逐份打开两班回执并返回 | b4c2f0d 两班 12 份回答，记录、作品、首页、搜索、任务、教师批阅和助手接口核对通过，返回位置偏差为零 |
| A10 | rehearse-local.sh、replay-ledger.sql、check-sessions.py，第 88、89、94、102、106、122、127 批，隔离库二次恢复核对新增提交、退回、通过及撤回 | 第 145 批 272 份迁移，空库与升级库逐项对齐。两轮回退及旧发放恢复通过，真实登录恢复后回执 24→26。未切换托管库 |
| A11 | classPlacement、studentPractice，第 60、64、108、109 批，隔离库同点双发布、双轮批阅、零证据 | 第 146 批隔离库首页首段、班级目录、检索、助手与回执，托管自建点首页、路线、搜索直达、记录、助手、零证据通过。文字版本选择另见 A09 |
| A12 | 第 65、110 批，隔离库关联增删、旧证据、附件和依赖对照 | dd02e19 托管三轮移除再恢复关联，两份提交详情、知识和证据不变。失效位置和显式依赖为隔离结果 |
| A13 | chapterScope、studentPractice，第 70、83 批 | 6f1abef 托管阅读升级到混合学习点通过。dd02e19 托管跨章混合必做选做、退回重交和通过只计一次。平台两种顺序有回归用例 |
| A14 | migration、legacy-class-review.sql，第 75 批 | 第 127 批托管只读核对 8 条位置，3 条隐藏不变，真实历史无未关联任务 |
| A15 | workArtifact，第 79、87 批 | 第 126 批记录托管版重新打开个人作品，无可引用项 |
| A16 | dependencies、outputContract、platformTasks，第 110、117 批，隔离班级四种依赖、共享面板来源，第 117 批托管班级五种配置含可选输入 | c741a4e 班级五种配置实际提交、教师读取及来源提示通过，平台任务依赖仅有隔离样本 |
| A17 | dependencies、outputContract、platformTasks，第 110 批 | 5236062 托管甲点先产出、乙点获批解锁甲点另一任务，异班仍锁定。单任务仅提交时设前置仍只有操作图用例 |
| A18 | studentWorkDraft、workflowReferenceUpgrade、BrowserWorkflowApi.portfolio，第 81、116 批，第 121 批两版对比、取消、重新核验与刷新，托管 e8ad420 师生原提交 v3、新编辑 v4 | b4c2f0d 托管复制后修改副本、升级模板、修改原稿和师生原提交完整定义核对通过 |
| A19 | outputSnapshot、workArtifact，第 66 批，第 117 批托管跨班和跨账号读取指定版本均拒绝 | 4bb3c5a 托管双案例多字段、重试和教师复核通过，跨班及无权教师均被拒。旧记录无输出见 A15 |
| A20 | outputConnections，第 116 批，模拟引用接口下三选二及三维坐标对照，第 117 批托管班级三选二、切换后位置不变 | c741a4e 托管班级三选二，单学习点坐标不变，平台多点为隔离结果 |
| A21 | 第 26、68 批，跨会话输出恢复，第 117 批托管新会话验证撤销后下游输出和历史仍可读 | 1594e32 托管独立浏览器之间验证失败、待恢复、重试、单版本读回和撤销后保留历史 |
| A22 | migration、pointProgress、reconcile.sql、check-micro.sql | 按原版本和位置对账，缺依据的条目保留待核 |
| A23 | 第 17、87、107 批，隔离库零选课账号独立学习、重读与无选课副作用 | 第 131 批隔离 Chromium 从地图直接开始、刷新续读、返回地图复习。托管库暂无零课程引用的公开微学习 |
| A24 | pointProgress、classPointProgress、session-flow，第 111 批 | 先地图后课程，检查新增任务、后续解锁与输出范围 |
| A25 | pointProgress、classMap | c741a4e 托管平台先学、两课附加实践和退班后公共事实不变，私有正文隔离见 A30 |
| A26 | classMap、classSearch、assistantClassroom | c741a4e 托管同点同班双课程，核对同编号任务、搜索直链、课程树、助手、历史输入和双向阻断 |
| A27 | atlasVisibility、classMapPoints | 第 144 批隔离库地图并列链接分别打开固定版本，助手同版，无权者被拒。第 131 批托管地图回退及分班隔离 |
| A28 | classMap、classMapPoints，第 83、119 批，托管作者草稿与班外教师隔离，托管 9e4112d 草稿修改后学生版保持原样 | 作者草稿、班外教师、发布后修改三方对照 |
| A29 | chapterScope、classSearch，第 86、88 批，托管 9e4112d 目录、地图、课程、提及和助手均不返回未开放章节 | 4bb3c5a 两班不同开放范围，核对地图、助手、任务、计数、提及、同设备搜索与深链 |
| A30 | classMap，第 19、78、119 批，双班授权合并、双会话逐次撤销 | c741a4e 托管同一私有点两班授权合并、逐次撤销和两条历史链接通过。两门课共用公共点见 A26 |
| A31 | 第 87 批，独立练习及个人工作流 | 课内不直接引用地图练习，基础互认与评价隔离 |
| A32 | pointRemoval、classCourseDraftHydration，第 74、83 批，托管 9e4112d 空课、旧修订冲突、重试及移出后来源核对 | 4bb3c5a 托管空课创建、版本冲突、无孤儿记录和重试通过。移出后保留来源见第 120 批 |
| A33 | platformReferences、courseReferences，第 119 批托管班外引用和深链均拒绝 | 第 133 批隔离双教师改为私有后再保存、直接预览、发布均被拒，恢复公开后可发放及转副本 |
| A34 | session-flow、myPanelProjection、atlasModel，第 111–114 批，托管双课五次状态变化、本地平台页头与三维图例 | b4c2f0d 两课七轮四入口状态及课程时间一致，独立地图基础完成时间由两轮隔离会话核对 |
| A35 | pointProgress、course-release.sql，第 62、70、112 批，过期、重叠、重放、提高时长、正文变化，第 120 批计时组件失焦、离线、重连、换版与无时长确认，托管 238e95f 双登录、提高时长、正文改变及无时长 | 第 135 批隔离复核相同正文与时长、改正文、提高时长及退班。第 131 批托管断线计时 |
| A36 | outputContract、dependencies | 781180e 托管强制引用选做来源拒绝，自行输入后提交、通过与刷新，来源未开始 |
| A37 | outputSnapshot、classPractice，第 68、80、93 批 | 1594e32 托管真实双案例、单字段同步、另一会话选用提交和教师审阅，未测两台物理设备 |
| A38 | outputConnections、outputContract、session-flow 第 93 批，runSources 第 126 批 | 246f7c3 托管双字段合并、改选后保存原版本、双下游运行及独立撤销。第 128 批隔离平台浏览器复核原输入及提交计数 |
| A39 | classMapPoints、atlasVisibility，第 78、88、92 批 | 第 128 批隔离接管、重加与筛选坐标；第 144 批千点分页撤权、双登录助手和计数同版核验 |
| A40 | bootstrap、check-upgrade.sh、rehearse-local.sh、check-isolation.sql | 第 145 批按迁移编号逐项复核，拒绝旧模板。托管旧工作流关闭、私有文件隔离通过。未向生产写入 |
| A41 | courseReferences、platformReferences，第 107 批，双教师与引用保存，第 118 批平台编辑器托管保存补充 | 第 132 批托管移除课程补充，隔离库拒绝冒用原修订，导入降级另见单测 |
| A42 | courseReferences、platformReferences，第 118 批平台正文副本取消与重试，第 140 批 courseAuthoringDraft 移动位置，第 141 批 readingRequirement、PointCopyEditor 副本必读与时长，第 142 批 microEdits 删减单元和步骤，第 143 批 session-flow 平台副本发放权限 | 第 142、143 批托管两个编辑器使用合成来源发班并读回。第 144 批 copy-micro 在隔离库真实读取非空公开路径，双入口删减、发布及独立完成 |
| A43 | pointProgress、classPointProgress、session-flow，第 113 批，助手路线校验新旧修订 | 4bb3c5a 追加题获通过，公共记录仍为空，原要求完成后立即已学。待评价与已通过的区别见第 131 批 |
| A44 | pointProgress、courseReferences，第 120 批隔离双班同名、同材料、同模板，反向完成与第三班再次发放 | 4bb3c5a 托管双向完成、第三班再发放、原点证据和六份回执核对通过 |
| A45 | courseReferences、outputContract，第 118 批模拟平台保留旧版与升级，托管转副本后已发课程快照不变 | 第 132 批 reference-upgrade，隔离库主动升级、转副本、缺字段和回执通过。托管只读原点，复核其余步骤 |
| A46 | migration、legacy-topology.sql，第 75、88 批，第 117 批两轮隔离恢复与来源不明项保留待审，第 122 批五种判定逐表核对 | 138b5a0 两轮匿名重放均保留待核，不自动授予进度 |
| A47 | session-flow，第 111、113、114 批，平台与班级选学原点加必做实践、必学原点延迟发放 | 138b5a0 托管跳过整点后完成本课、另一班暂缓发放，均无公共进度。选学原点的独立样本在隔离库 |
