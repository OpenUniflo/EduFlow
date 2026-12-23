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
