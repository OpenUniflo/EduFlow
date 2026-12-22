# 方案 C 实施记录

[实施基线 v1.6](../EduFlow-Plan-C.md) 随 0d11387 入库。开发分支 prototype，原代码 9b6aee4 与本地 origin/main、origin/prototype 起点相同。只记录本地检查结果，未推送或部署。模型密钥不配置。第 3 节保留原阶段编号，第 5 节的 A01–A47 须分别完成业务验收。

## P0　环境与回退边界

| 目标 | 本次证据 | 写入边界 |
|---|---|---|
| Codex Cloud | 工作区依赖检查 node、workflow、parser 均命中缓存。初始 Docker 无容器或镜像，临时项目 eduflow-plan-c-local 使用隔离卷 | 仅本地代码、合成用例、空库迁移及构建 |
| Preview | 浏览器和服务端地址均匹配 supabase/config.toml 的 remotes.preview。连接器可见项目及其分支未匹配目标，当前 Vercel 连接范围未找到 EduFlow | 未证明隔离。不得执行远端迁移、种账号或写入业务数据 |
| AWS | 开发数据，排除于生产迁移 | 不连接、不清理 |
| 生产 | 未访问。main 跟踪引用不代表生产部署版本 | 预览验收前禁止变更，切换另行确认 |

从仓库根目录运行 `node scripts/plan-c/preflight.mjs`。脚本不联网，不打印地址或密钥。起点有 220 份历史迁移，截止 20261216001000_classwork_artifacts.sql，文件名和内容合并 SHA-256 为 `8da23d3dfc3e5736744e24bd960813afcf6dbccd3d69f36a23a79de8071d0ac6`。源码中 CREATE 声明包括 138 表、411 函数、37 触发器、157 策略，含历史替换。9 个顶层 API 源文件。实际数据库对象和 Vercel 函数数目待部署证据确认。

### 迁移检查清单

| 现状与风险 | 处理阶段与对照依据 |
|---|---|
| 平台 CourseRuntimeData 有课时和覆盖顺序，班级 ClassCourseMap 按章合并同点，缺少原点修订 | P1 按课、版本、位置核对，缺失修订进入待核。不能用当前版覆盖历史 |
| classPractice 排除无关联实践和一般任务，classwork 将发布与发放绑定 | P2、P6 分离授权、发放及作答方式，区分无关联与损坏引用 |
| 班级前置查询曾允许任一旧轮通过，导航按学生获发轮次排序 | P1 对齐学生实际收到的轮次，P2 补齐版本绑定 |
| Micro 进度、学习证据、阅读位置与课程范围粒度不同 | P5 按用户、原始路径和内容修订核查，P7 按评价与撤回来源对账 |
| 班级 runs、artifact、平台 Attempt/Result、本机作品 | P6、P6a、P7 分格式回放，提交不反推实际输出。P8 核对个人记录与旧链接 |
| 授权、RLS、私有文件、静态发布、助手和搜索 | P4a、P9 逐入口验证退班、换号、直链及缓存，P10 对账增量、在途请求和恢复点 |

### 仍需验证

数据负责人需提供可核验的隔离 Preview 项目或分支和迁移渠道，逐项核对远端迁移、认证回调、文件桶、队列、静态目录和构建目标。工程侧采集师生操作截图、请求状态与延迟，教学侧核对样本版本和可见范围。上线前登记负责人及恢复值班人。未完成这些检查时仅推进离线实现和本地测试。正式写入继续走旧服务。

## P1　第一批实现

| 入口 | 变更与验证范围 |
|---|---|
| 课程页和班级任务 | 22cf7a8 提取共享版本选择。按已核验成员的班级、课程和学生查询发放记录，旧版只选对应版本，当前版可沿用之前收到的题面。同一任务按实际收到的最新轮次读有效回执。新轮待交不能借旧轮通过解锁 |
| 课程地图与目录 | 17f5f77 通过同一份发放范围筛选任务，保留实际发放标题。目录不返回另一班的任务 ID。尚未处理分章节开放，旧地图的正文、材料仍按原授权读取 |
| 旧版映射 | a164514 的 planPointMigration 接受平台运行数据或班级快照与实际发放任务 ID。返回按课程、版本、位置区分的稳定键和待核清单。来源修订和摘要须由受控提取流程提供。无证据默认待核，不读写数据库，不判定可见性 |

当前单测覆盖 A04、A14、A22、A29、A46 的部分分支，不能替代 47 项业务验收。后续应补齐不可变学习点修订、授权关系、证据提取、落库幂等和旧链接解析。P2 发布与授权切换仍待实施。

### 复验命令

- `node scripts/plan-c/preflight.mjs` 检查分支和地址。完全离线可查代码清单，配置未知远端或前后端不一致时返回非零。与仓库 preview 配置匹配也不代表可以迁移。
- `pnpm exec vitest run classCourseGraph deliveryVersion courseCatalog studentPractice classwork studentCourseTasks src/features/course/learningPoints` 验证课程范围、旧轮次、地图、统计和迁移判定。
- `scripts/plan-c/inventory.sql` 仅供已确认隔离的本地 Postgres 以 psql 执行。事务只读，输出对象数量、未定位实践、多重覆盖、版本缺口、提交和证据总量，不输出用户、题面或凭据。

### 本地验证

- 开发前依赖检查通过。初次全量测试通过 3,266 项，跳过 4 项。
- 17f5f77 后重跑全量测试，456 个测试文件通过，1 个跳过，3,276 项通过，4 项跳过。上列定向用例 35 项通过。类型检查、lint 和生产模式构建通过，Vite 仍报告大分包及部分模块同时静态与动态导入。
- 客户端密钥检查通过。实施记录归入 docs/architecture，保持 docs/acceptance 中既有文件清单与布局校验不变。未增加新的 Vercel 函数。
- 本地预检对三种输入分别验证。仓库 Preview 地址通过，未知地址返回非零，离线可读取迁移文件清单。未使用托管数据运行测试。

### 空库演练和 P1 映射表

**A40 原始空库路径未通过。** 在全新的本地 Supabase Postgres 17 中按仓库顺序回放，第 44 份 20260909103010_teaching_pattern_library_v1.sql 第 738 行报错 Verified co-occurrence source page missing。早期 20260821100000 迁移仅插入最小课程片段，课程存在不能证明后续资料和知识点已导入。不能因此删除存量资料或编造页面。

为了继续定位后续问题，本次在仓库外临时工作目录复跑。仅对第 44 份文件的第二个 DO 块增加检测，课程资料 cds525-mat-l03 和节点 CDS525-K021 **同时不存在**时跳过该块。只要存在其中一项仍按原逻辑校验第 26 页。经目录差异核对其余历史文件相同。仓库历史文件未改。此路径仅供排障，不能把临时目录推送或部署。正式空库初始化仍须解决历史内容导入顺序，按批准的初始化路径重演。已有环境须先对账历史版本，不重跑已应用的内容迁移。

本次在 /tmp 下建立独立 CLI 工作目录，去除 remotes 配置。因 Cloud Docker 使用 vfs，在本地将 CLI 指定版本的 Postgres、Auth、Storage、Realtime 镜像合并为单层后运行。辅助 Edge Runtime 镜像未缓存，CLI 的 pg-delta 目录缓存失败，未影响本地 migration up。未联调 Edge、HTTP、浏览器或远端服务。

| 本地核验 | 结果 |
|---|---|
| 临时回放 | 220 份历史迁移完成，随后原样应用 20261217090000_learning_point_migration_ledger.sql。再次执行 migration up --local 为 0 个待应用版本 |
| inventory.sql | public 下 115 张表全部开启 RLS，106 项策略、135 个例程、44 个非内部触发器。6 张班级关系表通过 anon 和 authenticated 直接权限检查。未验证具体行级权限语义 |
| 空库样本限制 | 历史迁移产生 1 门课和 1 个任务。发放、提交、学习证据均为 0，无法证明真实存量迁移完整性 |
| check-ledger.sql | 私有映射表拒绝浏览器和 service_role 直接访问，验证同来源跨批次重复、同身份副本和错版引用被拒绝，回滚后行数为 0。仅由迁移角色使用，未接入在线写端 |

在隔离本地库复查时，通过容器执行 `docker exec -i supabase_db_eduflow-plan-c-local psql -X -U postgres < scripts/plan-c/inventory.sql`。将输入文件换为 `scripts/plan-c/check-ledger.sql` 可重跑映射约束测试。后者在事务中写入临时记录并回滚，不对远程库执行。

## 第二批 · 环境复核与空库入口

- 在 Vercel 的 EduFlow 团队下找到了 eduflow 项目。仅核对项目配置中的 Supabase 地址，Preview 的浏览器与服务端均对应仓库 remotes.preview，两个生产地址对应另一个项目。prototype 有单独的预览服务密钥配置，未读取其值。未访问生产数据库、部署或修改远程配置。
- Vercel 的地址隔离已核对。Supabase 连接器仍没有匹配的项目或分支，工作区也没有数据库直连或管理令牌。远端 DDL、迁移版本、Auth、队列与文件桶隔离仍待核实。预览功能开关 EDUFLOW_PLAN_C_PREVIEW 在 Vercel 仅接受 preview 环境、prototype 分支和匹配前后端地址的项目引用。本地只接受 local 与 127.0.0.1:54321。开关默认关闭。
- 空库请使用独立的本地工作目录。在没有同名容器和卷时运行 `workdir=$(node scripts/plan-c/bootstrap.mjs)`，再执行 `pnpm exec supabase db start --workdir "$workdir"`。脚本在临时目录生成无 remotes 的独立项目，校验历史文件摘要后仅应用上文的缺失保护。严禁用该临时目录执行托管迁移。原始仓库迁移仍保留历史行为。
- 已从零创建 eduflow-plan-c-bootstrap，221 份迁移完成，public 下 115 张表全部启用 RLS。首次启动时 pg-delta 缓存不可用，本地数据库启动成功。后续增量使用 `pnpm exec supabase migration up --local --workdir "$workdir"`，先将新增的原始文件同步到该目录。不要把旧临时目录的迁移还原进仓库。

## 第三批 · 独立发课链路（局部验证）

- 本地第 222 份迁移增加按班级、成员、课程及版本定位的阅读授权，课程位置固定到共享图修订。班级成员退出后对应授权随成员关系删除，历史发放仍走原有权限检查。开关关闭时不读取新表。
- 用 `docker exec -i supabase_db_eduflow-plan-c-bootstrap psql -X -U postgres < tests/fixtures/plan-c/course-release.sql` 在事务中验证教师身份、名单变更、空课、重复发布、先发课后布置任务、同课两班与退班。浏览器不能直读两张表或调用发布函数。
- Chromium 通过合成接口响应验证教师从核对到确认、学生从目录地址定位学习点并打开正文。尚未连通本地 PostgREST 做端到端验证。学习状态暂沿用历史读取，正式启用前仍需补齐发布时原件校验、主动升级与副本策略、材料与微学习的修订绑定。
