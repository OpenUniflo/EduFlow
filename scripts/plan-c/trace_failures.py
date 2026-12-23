"""Join the initial clean-room reruns to both modes without concealing new failures."""
import argparse
from pathlib import Path
import sys

from evidence import git, digest, encode, inventory, PLAN, read, require
from suite import observations, evaluate, expected_files, summarize, settings

# The full test identity is retained verbatim. These notes explain which contract it now reaches.
TRACKS = [
    (3, 'P6', '真实课程路线和开始事务，核对用户、位置和写入'),
    (10, 'P6', '使用发布课和真实路线，前置或状态不满足时拒绝且零写入'),
    (17, 'P6', '运行身份、冻结的子流程及缺失引用，核对提交或零写入'),
    (18, 'P6', '模型评价只能待评，客户端通过标记无效'),
    (19, 'P6', '重做携带原提交标识，保留既有记录'),
    (21, 'P7', '评阅范围与队列摘要，排除完整定义和输出'),
    (23, 'P7', '授权明细读取冻结定义，失权者拒绝'),
    (24, 'P7', '撤回仅展示审计字段，历史版本只读，失权后不可见'),
    (26, 'P7', '按权限读取历史回答和冻结运行'),
    (27, 'P4', '推荐来源与实际首任务和位置同时匹配'),
    (33, 'P8', '隔离用户范围、读回位置与班级回执，校验链接和顺序'),
    (34, 'P8', '旧结构缺表可读，当前配置缺表及权限或超时错误必须抛出'),
    (35, 'P8', '历史回执缺少撤回列，保留学生范围'),
    (36, 'P6/P9', '完成分页，核对纯文本提交不夹带附件'),
    (39, 'P4a', '编译开关与旧入口重定向正反预期'),
    (41, 'P7', '本人可见发放和有效成员关系，核对撤回及重复回执'),
    (42, 'P1/P2', '本人保存不完整草稿，普通管理员越权零写入'),
    (43, 'P1/P2', '本人空课程拒发，发布事务零调用'),
    (45, 'P1/P2', '本人核对发布摘要和固定版本，过期摘要拒发'),
    (46, 'P2', '直接发布从保存的内容判定空课程'),
    (47, 'P2', '直接发布校验来源戳、学习点修订和发行事务'),
    (48, 'P2', '第 1001 项材料段引用失效，定位错误并拒绝发布'),
    (55, 'P4a/P9', '地图开关下检查导航、角色和搜索入口'),
    (56, 'P4/P8', '分母、状态、班级与自主学习入口独立展示'),
    (61, 'P4a/P9', '地图开关下检查入口、权限和安全返回地址'),
    (62, 'P5', '等待第二次请求发出，换账号后旧应答不串写'),
    (64, 'P6a/P6', '同源换版、异源同号和取消，隔离副本按版本号比较会失败'),
]


def trace(baseline, output):
    files = expected_files()
    cases = inventory(PLAN.read_text())
    results, evidence = {}, {}
    original_id = '59fa69d5894b5fc04cf9009538a3c7150c49f6fa'
    old_files = expected_files(git('ls-tree','-r','--name-only',original_id).splitlines())
    for mode in ('default','preview'):
        original = baseline/f'run-{mode}.json'
        info = (baseline/f'run-{mode}.info').read_text().splitlines()
        require(info[0] == info[6] == original_id and info[1] == info[7] == git('rev-parse',original_id+'^{tree}'),
                'unverified baseline')
        old = read(original)
        results['old-'+mode] = summarize(old,baseline/'baseline',old_files,cases,False)
        errors = {(Path(file['name']).relative_to(baseline/'baseline').as_posix(),
                   ' > '.join([*t['ancestorTitles'],t['title']])): t['failureMessages'][0].splitlines()[0][:180]
                  for file in old['testResults'] for t in file['assertionResults'] if t['status']=='failed'}
        results['old-'+mode]['firstError'] = errors
        folder = output/mode
        meta = read(folder/'process.json')
        require(meta['mode'] == mode and meta['config'] == settings(mode), 'incorrect configuration')
        require(meta['before'] == meta['after'] and meta['before']['clean'], 'dirty candidate')
        raw = read(folder/'vitest.json')
        observed = observations(raw,output/'tree')
        require(observed == read(folder/'observations.json'), 'raw test records changed')
        result = evaluate(meta, observed, files, cases, False)
        require(result == read(folder/'result.json'), 'candidate report changed')
        results[mode] = result
        evidence[mode] = dict(candidate=meta['before'],original=digest(original.read_bytes()),
                              current=digest((folder/'vitest.json').read_bytes()),process=result['process'])
    require(evidence['default']['candidate'] == evidence['preview']['candidate'], 'mixed candidates')
    for prefix in ('old-',''):
        require(results[prefix+'preview']['inventory'] == results[prefix+'default']['inventory'], 'mixed tests')
    rows = {}
    for i in range(1,65):
        key = f'F{i:02}'
        _,owner,reason = next(track for track in TRACKS if i<=track[0])
        case = cases[key]
        failure = results['old-preview']['firstError'].get((case['title'],case['expected']))
        rows[key] = dict(file=case['title'],name=case['expected'],review=owner,contract=reason,firstError=failure,
                         results={mode:r['historical'][key] for mode,r in results.items()})
    return dict(baseline=original_id,evidence=evidence,history=rows,additionalFailures={
        mode:result['failures'] for mode,result in results.items() if not mode.startswith('old-')},
        suitesPassed=all(results[m]['passed'] for m in ('default','preview')))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument('baseline', type=Path)
    parser.add_argument('candidate', type=Path)
    opts = parser.parse_args()
    report = trace(opts.baseline.resolve(), opts.candidate.resolve())
    print(encode(report).decode())
    sys.exit(0 if report['suitesPassed'] else 1)
