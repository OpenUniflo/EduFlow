# 方案 C v1.7 预览验收台账

[验收矩阵](../EduFlow-Plan-C.md#parity)逐项指定 A48–A76 的原始证据类别、预期和复验动作。下表补充入口和责任分工。全部由 Codex 按指定阶段执行，P10 在同一候选复验，未经实测不得把代码检查登记为通过。A01–A47 仍为必测。仅 prototype。旧读端兼容至 P12 经批准退役，期间由各自阶段负责人维护。

## P0 本地基线

- 代码 `83d2a644f2a7a5b076d54d18c220522900d8babb`。运行 `node scripts/plan-c/preflight.mjs`，客户端与服务端源匹配 Preview。272 项迁移清单摘要 `d3207a91251ea24e1ebbf13307675526f0df7a6ba3c94d835c9293055ee257a8`。
- 本地 bootstrap 145，核对 migration-history 和 check-isolation，272 项一致，存储桶、策略、队列和任务等 11 项偏差均为零。远端部署、Auth 回调、开关、网络及独立设备未签收。未开放远端写入。
- `pnpm exec tsx --test tests/fixtures/plan-c/parity.probe.ts` 以目标行为断言。基线 7 项业务断言失败，零运行异常。分别为选学误入分母、通过后未解锁、平台接受混合死锁、带修订的选学前置通过、预览多出两步、历史链接无提交 ID、未发放点排在可学点前。每项修复后迁入常规测试，P10 不允许遗留失败或跳过。

| 用例 | 实际入口和复验边界 | 负责阶段 |
|---|---|---|
| A48、49、52 | projectCourseProgress、classPointProgress、practicePlacement、Micro、导航与写前资格 | P5 |
| A50、51、53 | courseRelease、platformTasks、course-authoring、classwork、导入和重新发布 | P2 |
| A54、65 | CourseGraphPage、CourseImmersivePage、StudentCourse、courseStops、navigationDecision | P4 |
| A55、70 | CourseStudioPage、ClassCourseEditor、ClassCourseCanvas、界面与导出 | P3 |
| A56 | PracticeObject、StudentWork、TaskWorkspace、提交与撤回 API | P6 |
| A57、60 | SubmissionGrade、班级回执、平台 Result、旧轮回放 | P7 |
| A58、59、68、69、72 | 平台公开发布、发班、管理员生成、静态目录、材料与旧任务外键 | P2 |
| A61、71 | 地图、reusable-knowledge、courseReferences、迁移预演与 stage-mappings | P1 |
| A62–64、66 | MyPanel、WorkflowLibraryPage、records、旧书签、CSV | P8 |
| A67、75 | 全局搜索、助手工具、模型流与正式评价 | P9 |
| A73 | 工作流运行、提交、输出快照、教师预览和助手 | P6a |
| A74 | 个人地图、授权目录、离线恢复与换账号 | P4a |
| A76 | check-sessions、rehearse-local、升级、恢复、后台队列和旧客户端 | P10 |

### 规则衔接

- P1 按 course 中 Q3、Q4 区分维护权、阅读和复用。P2、P3 验证目标受众及显式公开。knowledge-atlas 的共享图谱、独立领域归属不变，课程前置另存。
- P5 保持 learning-state 中知识证据与课程完成分离，实践位置不自动产生知识覆盖。P6–P8 按 Q1、Q2 处理指定撤回、历史和统计。material 的位置与覆盖分开，阅读只满足显式要求。
- P6a 保留 workflow 的运行与任务身份，输出不等于前置。P3、P4 在 frontend-ui 下合并展示，P9 修订 assistant 的旧术语，保留服务端导航和权限。platform 的 RLS、匿名与密钥边界始终有效。

P0 本地基线通过。typecheck、lint、build、rehearse-local 通过，含恢复、故障回滚和重复回放。只读复查 Vercel Preview 为 prototype 同提交 READY。EduFlow Preview 连接器返回健康状态，272 个迁移版本顺序完全一致，check-isolation 的 11 项偏差为零。未据此推断回调、部署变量和授权行为已验。P1 起逐阶段补验，七项基线反例仍开放。

## P1 身份与授权

- 保留 Course、课程位置、授权、轮次、Attempt 和回执的原身份。按课程 ID 归组，班级范围再按班级 ID 分开。studentPractice、courseCatalog、currentTasks 和 classPointProgress 使用 deliveryVersion 选择轮次。指定历史仅在已授权范围查精确任务和发放。practiceDestination 对平台带 attemptId，对班级带发放及 receipt。记录和评价共享链接构造。A62 的跳转参数已修正，页面刷新与失权留给 P8。
- 选点、保存、升级、整课复制、班级预检及公开发布对原件调用 reusable_point_revisions。仅服务端可调用。公共库的当前修订与可证明已发班的历史修订按原可复用权限登记，未证明的历史版本不自动授权。后续公共库发布登记对应修订，不重置过期或撤销的许可。教师私有点需有效作者身份和原课程维护权。副本仍须检查来源许可，私有版本不直接允许公开。
- A61 运行 tests/fixtures/plan-c/reuse-rights.sql（隔离库事务回滚）以及 check-sessions.py 内 reference-upgrade.ts。前者核对角色、私有、未发布历史、受众、到期、撤销、归档和数据库权限。后者以真实会话在另一门课保存私有引用，核对原修订、补充、无意外学生授权、他人不可引用和过期拒绝。P2 补发班落库、公开副本、导入和资源许可，P4a 补地图与缓存联验。
- A22、46、71 通过 check-mappings.sh 对照原始修订、位置、来源和副本谱系，逐项检查仅追加、确认副本、缺修订、伪造原件、降低条件无副本和错误副本。仅建议复制时结论仍待核。reconcilePointMappings 比较精确目标版本。账本旧格式 1.6 保持兼容，重复回放不创建任何新身份。
- 恢复方式为撤回应用候选并保留新表与授权记录。旧客户端无法直接操作新权限表。只能在隔离数据库恢复原备份，不删除已落地身份。预览部署时须先应用增量迁移，再切换调用该 RPC 的应用。

P1 本层通过。隔离库 273 项迁移，A61 SQL 事务和 A71 跨语言脚本通过。相关单测 53 个文件 341 项通过，增加复制和发布负例后重跑 3 个文件 34 项通过。最终 typecheck、lint、build 和本地七账号 API 会话均成功（55 条 PASS），构建保留分块体积提醒。该轮未改页面。未执行远端迁移，未据此签收发布与跨端界面。

## P5 学习点完成和执行资格

- positionProgress 判断选学、未完成、已完成和具体缺口。平台 coursePositions 和班级 classPointProgress 提供事实，后者用 pointProgress 先核对发放、步骤和有效时间。平台 UserAssignmentState 只有状态和更新时间时不伪造完成或认可时间，P6、P7 补实际回执和批阅时间。知识掌握仍只读取集中策略。
- teachingGaps 按完成、掌握和指定实践通过区分前置。只有完成前置传播上游阻塞。班级、平台实践、微学习和导航按同一条件求值。读取有效步骤统一经过 currentMicroProgress，平台新写入按当前选课路线与可见事实重查。输出不参与学习门槛。移除旧 accessiblePracticePoints 和未使用的 firstChapterFinished。
- A48、49、52 的 positionParity.test.ts 分别对照自主和双班。验证仅选学、待评、退回、重交、通过、撤回、仅基础已掌握、重复位置和不同门槛。session-flow.ts 在平台纯实践通过后真实开始后续任务、检查 Micro 准入，再撤回，在第二会话验证新操作拒绝，知识状态及证据均未增加。课程树和实际播放器仍须 P4、P4a 联验。
- 本地七账号会话 56 条 PASS，相关单测 169 个文件 1273 项通过。typecheck 通过，合并重复导入后 lint 复验通过。未改库与页面。回退应用即可恢复原读取行为，未写入新的掌握事实。P2 验证门槛编辑数据随版本发布，P3 验教师界面，P4 检查等待状态下推荐，P6a 检查输出消费。
P5 本层通过，build 成功，保留构建分块大小提示。

## P2 冻结发布版本

- 课程编辑、管理页和班级发放使用 buildCourseRelease。先解析受众、原修订、本课追加、开放章节、材料分段、模板和案例，再通过 releaseIssues 和 positionIssues 验证操作可达性。platformTasks 保留协议校验和学生可读字段投影。班级发放确认同时提交修订、摘要、名单和轮次。公开发布的资源核对摘要包含同一份发布内容。原有个人课程仍走本人私有入口。
- 278 项迁移。班级跨课引用在插入位置时按真实作者、来源链和许可重新核对。新增的公开副本经确认获得新身份，原私有历史不扩大可见性。平台发布事务保存版本和批阅依据，选课、学习或提交时绑定版本。原任务的历史外键引用稳定身份，移出当前课程不再删除提交。发布消耗草稿后修订号继续递增。课程关系不再改写全局边。旧版缺原修订的内容不补造原文。
- 管理端生成不再合成最终项目。旧项目按原关系读取。仅缺可选课件、实践、微学习或章节成果不告警。材料按关联分段发放，身份和内容保留。导入对本地生成的课程快照先事务回滚并运行可达性检查，核对重放摘要后仅进入草稿，正式面向学生的可见性仍由发布流程决定。
- 隔离库 A50、51、52 对同一份课程比较班级预览、班级发放、平台资源核对和平台发布的具体操作错误。A50 用同一依赖和输出组合走本地 SQL 导入，硬前置失败并回滚，软前置可进入草稿。A58 核对原点升级、两端补充正文、下架再公开、匿名静态目录重建及私有副本拒绝和显式发布。A59、72 在移除整点及任务后对比原学生、第二会话和新学生，核对历史内容和共享边。A61 旧版固定引用跨课实际发放及过期拒绝。A68、69 另见 courseMapping、courseFoundation。
- 静态目录按真实匿名 API 从一次性库生成到临时目录并重读。历史迁移所建的无主 H5P 样例缺 Storage 文件，仅在一次性库中设为草稿。该测试覆盖 3 门课、8 个学习点，不含 PDF、H5P 包体。H5P 另测授权、版次和答题回执。发布面板使用 jsdom 测试核对失效、回退、确认及请求参数，真实页面和设备联验留给 P3、P10。
- 运行 check-mappings.sh 与 rehearse-local.sh。原建库样本在同一事务内创建两个旧修订，现显式记录曾发布的修订授权。迁移判定一致，初始恢复、增量恢复和重复重放核对通过。回退需先停发并保全新增身份、版本和回执，从旧快照恢复后按增量核对，禁止直接切回会级联删除任务的写入路径。
- 后续联验。P6、P7 在开始、提交、撤回和评价中按固定版本取题面与规则，复验旧件可操作性及真实时间。P6a 复验输出实际运行、输入冻结及历史读取。P4、P3 复验学生阅读、选学、编辑升级及公开副本确认。P4a 复验授权缓存。P10 以同一候选重做恢复和资源验收。
- 本阶段最终检查通过。7 个真实鉴权会话共 62 项通过，单元与界面测试 89 个文件 578 项通过，类型检查、lint 和构建通过。
