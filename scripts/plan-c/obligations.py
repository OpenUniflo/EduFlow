"""Pre-register the acceptance work from the plan, independently of collected tests.

The route lists describe which part of each scenario to exercise at each stage.
They are requirements, never observations, coverage or a release verdict.
"""
from collections import defaultdict
import re
from evidence import PLAN, DEVICES, SCOPES, require
from trace_failures import TRACKS

# Ordered by implementation dependency, not by the number after P.
PHASES = {
    'P0b':(1,'双配置全量、测试明细、进程与清单摘要'),
    'P1':(4,'身份、授权来源与期限、拒绝零写、迁移对账'),
    'P2':(4,'草稿与发布摘要、接受或拒绝、版本重读'),
    'P5':(5,'逐项要求、分母、时间、缺口与证据变更'),
    'P6a':(5,'动作、前置与输入分别判定、来源版本及拒绝原因'),
    'P6':(6,'确认清单、实际请求、事务、作品与回执重读'),
    'P7':(6,'权限、历史轮次、评价、撤回、证据与重试差异'),
    'P4':(7,'实际树位置、动作目标、原因和返回地址'),
    'P3':(7,'同稿编辑、教师模拟与学生操作对照'),
    'P4a':(7,'授权前后地图、图谱、开关与缓存差异'),
    'P8':(7,'入口、历史定位、统计与实际打开对象'),
    'P9':(7,'搜索候选、模型工具与直接操作请求结果对照'),
    'P10':(11,'最终候选全链证据、原始产物、影响复核、定向复验和独立复算'),
}
ROLES = dict(S='学生',T='课程所有者',R='获权评阅人',X='无权用户',A='普通管理员',
             H='获权接管者',O='隔离库操作员',L='另一学生',U='其他教师',V='验收人员')
SURFACES = {
    'course':SCOPES, 'map':(*SCOPES,'atlas-on','atlas-off'),
    'solo':('atlas-on','atlas-off','no-enrolment'), 'session':(*SCOPES,'fresh-session','offline'),
    'data':('isolated-empty','isolated-upgrade','isolated-restore'),
    'provider':(*SCOPES,'browser-runtime','server-runtime'),
}
# Stable IDs are explicit, so that a missing row cannot renumber subsequent tests.
# Operations separated by > are ordered, including the negative controls.
ROUTES = """
A01 TS course P2,P5,P4 发布无作业课程>阅读与完成微学习>独立登录重读
A02 TSR course P2,P5,P6a,P6,P7,P4,P8 发布三项>开始并提交>退回一项>重交并对账
A03 TSR course P2,P5,P6a,P6,P7,P4 未学尝试>补学后提交>待评检查后继
A04 TSLX course P1,P2,P5,P6,P4,P8,P9 分班发不同版本>同人加入>比对各入口>班外拒绝
A05 TSR course P2,P6,P7,P8 四种进度保存>改模板开新轮>查原件
A06 OSR data P1,P6,P7,P8 退回撤回通过各一次>迁移新旧运行>旧链逐件重读
A07 SR course P6,P7,P8 写后断响应>刷新重试>撤回与批阅并发>查事务
A08 SL session P1,P5,P6,P4a,P8 离线换号>改版退班>重连重放
A09 STR course P6,P7,P4,P8,P9 多入口定位>打开指定提交>历史只读并返回
A10 OSR data P1,P6,P7 停写后完整备份>独立还原与回退>对账提交撤回评价及适用增量
A11 TSR course P2,P5,P6,P7,P4,P8,P9 发布纯实践>多入口直达>提交退回重交通过>查证据
A12 TS course P2,P5,P6a,P6,P7 新版增删关联>查旧提交与证据>尝试失效引用
A13 TS course P2,P5,P4,P3 发布阅读>加实践和微学习>比对顺序与空区
A14 OTX data P1,P2 迁移隐藏和无关联项>检查位置与不可判定项
A15 S course P2,P6a,P6,P8 运行无提交练习>查作品和下游候选
A16 S course P2,P5,P6a,P4 前置与引用四组合>对照禁用原因>分别满足条件
A17 TS course P2,P6a,P6 同点传值>制造环和缺失错型>检查可达性
A18 TS course P2,P6a,P6,P3 固定旧版>升级源>主动升级>核对旧件
A19 SLXU course P1,P6a,P6 选择字段>查无真实记录情形>跨班跨人越权读取
A20 ST map P6a,P6,P4,P4a 三选二实际消费>追溯共享来源>切换视图
A21 SR session P5,P6a,P6,P7,P8 撤回上游>查下游历史>独立登录比较本地和同步版本
A22 OS data P1,P2,P5 迁移交叉覆盖和改版>对账失版与待核项
A23 S solo P1,P5,P4a,P8,P9 无选课直学>刷新续学>排查隐式选课
A24 TS map P2,P5,P6a,P6,P4a,P8,P9 先学地图>入课加实践>检查解锁与输出范围
A25 TS map P1,P5,P4a,P8,P9 先学课程>地图重读>退班查保留与隐藏
A26 ST map P1,P2,P6a,P4a,P8,P9 两课共点异任务>深链与搜索定位>跨课引用拒绝
A27 SLX map P1,P2,P4,P4a,P8,P9 改版或无公开版>撤权切号>关地图查课内
A28 TUS map P1,P2,P3,P4a,P8,P9 草稿分角色读取>发布>改稿重查
A29 TSLX map P1,P2,P4a,P8,P9 分班分章开放>查直链关系与搜索>核对缓存
A30 TS map P1,P5,P4a,P8,P9 双授权去重>先后退出两班>重读历史
A31 S map P1,P5,P6a,P6,P4a,P8,P9 地图练习另存>检查课内隔离和基础互认
A32 TS map P1,P2,P3,P4a 空课建点>注入失败>保存发班>查地图权限
A33 TUX map P1,P2,P3,P4a 未发和班私有直链拒绝>获权引用>旧版建副本
A34 TSR map P2,P5,P6,P7,P4,P4a,P8,P9 地图完成>两课异门槛>逐事件比对各端状态
A35 S session P2,P5,P4a 后台及双会话重叠>离线重放>去除时长与改版
A36 TS course P2,P6a,P6,P3 唯一选做源拒发>增加替代>跳过原源消费
A37 SRX session P6a,P6,P7 选择多案例字段>中断同步>独立重登>比对提交与教师读取
A38 S course P2,P6a,P6,P8 点内传值>跨点汇合分发>删引用查历史
A39 THAUX map P1,P4a,P9 离职接管>到期撤销重加>查审计缓存和布局
A40 O data P1,P2 空库初始化>存量升级与全量对账>还原并核对写入水位>幂等重跑排查污染
A41 TU map P1,P2,P3,P4a 追加再删补充>比原摘要>伪造覆盖与导入降级
A42 TU map P1,P2,P3,P4a 分别改删降级隐藏>取消重试建副本>移动位置
A43 TSR map P2,P5,P7,P3,P4a 仅追加题满分>只满足基础而追加待评>查地图
A44 TS map P1,P2,P5,P7,P3,P4a 同名同资源双向完成>再引用副本>查原点证据
A45 TUS map P1,P2,P6a,P6,P3,P4a 原作者改版>升级或转副本>断字段拒发>查原件
A46 OT data P1,P2,P5,P4a 迁移追加删改来源不明三组>重跑核对身份和证据
A47 TS map P2,P5,P4a 原选做加课内必做>跳过或延迟原必做>核对基础状态
A48 TSR course P2,P5,P6,P7 选做无微学习>提交>通过>逐次核分母
A49 TSR course P2,P5,P6a,P6,P7 纯实践提交>检查锁定>通过解锁>查知识事实
A50 TO course P2,P5,P6a 前置与引用交叉成环>分别发布和导入>比拒绝原因
A51 T course P2,P5,P6a 设置无必做项的硬前置>预检和实际发布
A52 TSR course P2,P5,P6a,P6,P3 配三种门槛>预检学习提交>恢复与预览
A53 T course P2,P3 互换编辑入口>撤销保存>发布重读同稿
A54 S course P5,P4,P3 对照树面板统计路线>核重复位置计数
A55 TS course P2,P5,P6a,P4,P3 建选做必做待发放>对照模拟预览与学生
A56 TSR course P6a,P6,P7 五类任务各走开始与确认>拒绝与重试>撤回
A57 SR course P6,P7 分范围轮次筛提交>查反馈证据>重复决议
A58 TS course P1,P2,P5 发布追加版>清缓存重启>原点改版查原发布
A59 TS map P2,P6a,P4a 双课共点>单课增删前置>检查另一课和图谱
A60 TSR course P2,P6,P7 提交换题换量规>批阅旧件>核对旧标准
A61 TUX map P1,P2,P3,P4a 作者跨课与他班复用>到期或受众变化>重验保存发布
A62 SRX course P6,P7,P8,P9 两份提交按链接刷新>撤权或缺失后重开
A63 S course P6,P4,P8 仅位置绑定>三入口直达原件>检查返回和只读
A64 SR course P6,P7,P8 记录两轮>撤回>复查导出热力图计数和证据
A65 S map P5,P6a,P4,P4a,P8,P9 待发放或待评>有替代动作>全部受阻
A66 S course P1,P5,P4,P8 自主加两班>查版本和动作>退出一班
A67 SXL map P1,P4,P8,P9 分别搜点章节同名任务>助手对照>打开目标
A68 TA course P2,P6a,P3 手建与自动生成>重新发布>查旧项目与任意输出复用
A69 T course P2,P3 发布合法组合>缺可选资源>无效或缺必需资源
A70 TS map P2,P4,P3,P4a,P8,P9 建课发布和报错>检查界面导出与无障碍标签
A71 O data P1 运行同批迁移判定>逐条比对两端最终结果>重复落库
A72 TSRO course P2,P6,P7,P8 构造历史与在途草稿>分别撤下重发>对账归属摘要权限
A73 TS course P6a,P6,P4,P3,P9 切换有效过期撤销错型>多入口对照运行资格
A74 TSHXL map P1,P4a,P8,P9 换号与退班>接管移除到期>检查授权和静态资源
A75 SRX provider P6,P7,P9 双运行时真实流式>正式评价重试>模型工具与直接操作比权
A76 OSR data P10 一次生产等价隔离迁移与完整恢复>重登核身份权限历史作品成绩及文件>零写入证明或增量恢复对账>旧端兼容与故障回退
B01 TS course P2,P6a,P4,P9 增撤必学路径>核旧版启动>撤权重验
B02 T course P2,P3 重新打开已发课程>改稿重新上架>核版本
B03 S map P5,P6,P7,P4 纯实践开始>部分微学习>地图完成入双班>逐事件对时
B04 SR course P6,P7 预览确认>核请求与落库>检查教师可见范围
B05 S map P4,P4a,P8,P9 待评和选学场景>同点多任务>只读和全阻塞
B06 TS course P2,P6a,P6 无替代拒发>增替代消费>失效重选与跳过
B07 S course P6a,P6 未开始直交>合法开始>重交及重放
B08 TS course P6a,P4,P3 同点多位置任务>切换模拟状态>对照学生
B09 TS course P1,P2,P5,P4,P8,P9 重复位置覆盖>分别定位>核去重
B10 SR course P7,P8 退回再交>教师定位旧件>查详情
B11 S course P8 多运行按指定标识打开>缺失或无权重试
R01 S course P5,P4,P8 有下一步与无下一步>对照状态
R02 TS map P2,P5,P6a,P4a,P9 固定微学习版本>改授权和路径>跨入口比对
R03 TSR course P2,P6,P7 三种配置与组合>首错末对>重试并核可见清单
R04 TSR course P2,P5,P7 缺省与显式条件>提交评阅>查两端进度
R05 S course P5,P6a,P6,P9 逐次修改资格>对照动作与实际提交
R06 S course P4,P8 打开旧版>中途发新版>关闭返回
R07 S course P5,P4,P8 开始未交>提交撤回>核状态和时间
R08 TS course P6a,P3 模拟输入与外部阻塞>对照学生实际资格
R09 T course P2,P6 生成案例与次数不同任务>缺字段拒绝>核提交
R10 S map P4,P4a,P8,P9 重复位置分别进入>比对去重和返回
R11 S course P4,P8,P9 同点多任务>按下一项打开>核目标和动作
R12 S course P4,P8,P9 新旧首页路线和工作室逐入口核对>复查退出
Dec1 SR course P2,P6,P7 仅交定义>缺依赖及越权拒绝>核隐私
Dec2 SR course P2,P6,P7 分别缺案例和次数>重复错版跨人>有效证明重读
Dec3 SR course P2,P6,P7 多案例选择>确认后变更或撤权>复查上交字段
Dec4 T course P1,P2 所有者建课改稿引用>越界修改与公开拒绝
Dec5 UAX map P1,P2,P7 他人草稿和私人资源拒绝>按职责读取审计
Dec6 HAT course P1,P7,P8 接管>转交到期撤销>核历史权限与审计
Dec7 TS course P2,P5,P4 双章不同要求>冲突拒发>查开放并集和去重
Dec8 TS session P1,P2,P6,P8 入班再退再加>同发放和新轮对照>离线重连
Dec9 SR course P5,P6a,P6,P7 上游撤回>重新判断下游>恢复与仅引用对照
"""

# Stage gates are not learner observations. Require explicit administrative
# evidence even if a related business test is already successful.
GATES = {
    'G01':([2,8], 'repository database traces', '三向建表>故意漏登>对账复原', '三份清单、漏项和实际路径'),
    'G02':([7,9], 'browser', '乱序同名>按键直达>撤权重读', '控件、请求、目标和读回'),
    'G03':([1,3], 'push pull_request', '双模式>漏文件取消旧提交和单端失败>恢复', '作业、必需检查和阻断结果'),
    'G04':([3,4,5,6,7,8], 'repository database', '改名间接导入与新写端>拦截>缩减例外', '违规样本、调用图与清单差异'),
    'G05':([9], 'generated', '枚举可行组合>重放种子>对账覆盖', '生成器、排除证明和覆盖分母'),
    'G06':([5,6,9], 'stateful', '三层和五层依赖>逐步撤回恢复>失败缩减', '种子、序列、逐步事实和差异'),
    'G07':([4,5,6,7,8,9], 'browser api database', '允许与拒绝>事务重读>越权零写', '请求、授权、事务与读回'),
    'G08':([3,11], 'preview isolated-release-shape', '独立构建>逐入口比较>注入错开关', '包摘要、部署目标与决策来源'),
    'G09':([10], 'independent', '需求与操作复查>持久化与异常复查', '独立复核身份、两轮原件和第 5.9 节变更影响及计轮结论'),
    'G10':([1,3], 'ci', '核触发>模拟漏跑与到期>核告警处置', '负责人、告警和回归记录'),
}
CROSS_CHECKS = {5:'回验发布可达性与拒发',6:'用真实回执重算进度与资格',7:'从页面反查版本、动作与回执'}


def required_owners(plan):
    """Read the domain clauses separately: the matrix's first owner is not exhaustive."""
    clauses, required = set(), defaultdict(set)
    owner=None
    for line in plan.splitlines():
        if line.startswith('### '):
            header=re.match(r'^### (?:阶段 [4-7] · )?(P\d+a?)　',line)
            owner=header[1] if header else None
        elif owner in PHASES and owner not in ('P0b','P10') and line.startswith(
                ('- **验收**','- **签收补项**')):
            if line.startswith('- **验收**'):
                require(owner not in clauses and 'A' in line, 'missing or duplicate clause '+owner)
                clauses.add(owner)
            for prefix, first, last in re.findall(r'([ARBF])(\d\d)(?:–\1?(\d\d))?',line):
                require(not last or last>=first,'reversed range')
                for n in range(int(first),int(last or first)+1):
                    required[f'{prefix}{n:02}'].add(owner)
    require(clauses==PHASES.keys()-{'P0b','P10'}, 'missing domain clauses')
    return required


def register(items):
    entries, by_stage = {}, defaultdict(list)
    def add(key, roles, scopes, modes, actions, checks):
        require(key in items and key not in entries, 'unregistered or duplicate route '+key)
        require(all(actions.split('>')) and checks and scopes and modes and roles, 'empty route '+key)
        require([c[0] for c in checks]==sorted(c[0] for c in checks),'unordered checks '+key)
        steps=[]
        for stage, owner, evidence in checks:
            step = f'{key}/{stage}/{owner}'
            require(step not in by_stage[stage], 'duplicate check '+step)
            by_stage[stage].append(step)
            steps.append(dict(id=step, stage=stage, owner=owner, evidence=evidence))
        entries[key]=dict(roles=[ROLES[r] for r in roles], scopes=scopes, modes=modes,
                          actions=actions.split('>'), checks=steps)

    def phases(path):
        return [(PHASES[p][0],p,PHASES[p][1]) for p in path]
    for line in ROUTES.strip().splitlines():
        key, roles, target, route, actions=line.split()
        checks=phases(route.split(','))
        if key=='R12':
            checks.append((8,'P8/P9','新路径触达、旧来源和隐藏入口调用计数'))
        if checks[-1][0]<9:
            checks.append((9,'联验','原场景完整顺序、正反例及组合重放'))
        if checks[-1][0]<11:
            checks.extend(phases(['P10']))
        modes=['isolated-database','hosted-preview']
        if target!='data' or set(route.split(',')) & {'P4a','P3','P4','P8','P9'}:
            modes.extend(['browser','direct-api'])
        scopes=SURFACES[target]
        if 'P4a' in route and 'atlas-on' not in scopes:
            scopes+=('atlas-on','atlas-off')
        add(key,roles,scopes,modes,actions,checks)
    for key,(stages,scope,actions,evidence) in GATES.items():
        add(key,'V',scope.split(),['verification'],actions,[(s,'验收',evidence) for s in stages])
    for key in items:
        if key.startswith('F'):
            number=int(key[1:])
            _,owners,action=next(row for row in TRACKS if number<=row[0])
            roles=('SRX' if 20<=number<=26 else 'TAHX' if 42<=number<=45 else
                   'T' if 46<=number<=48 else 'S')
            add(key,roles,[items[key]['title']],['default','local-preview'],action,
                phases(['P0b',*owners.split('/'),'P10']))
        elif key.startswith('S'):
            add(key,'V',[items[key]['title']],['default','local-preview'],
                '核对私有快照是否存在>有则执行原用例，缺失时核准跳过并单列合成对照',
                phases(['P0b','P10']))
    require(entries.keys()==items.keys(), 'missing routes '+str(items.keys()-entries.keys()))
    for key,owners in required_owners(PLAN.read_text()).items():
        missing = owners - {c['owner'] for c in entries[key]['checks']}
        require(not missing, f'{key} missing domain checks {sorted(missing)}')
    return dict(routes=entries, stages=dict(sorted(by_stage.items())),
                crossChecks=CROSS_CHECKS, deferredPhysicalOnly=DEVICES)
