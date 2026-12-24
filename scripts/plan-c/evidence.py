"""Freeze Plan C obligations and independently replay scoped evidence (no network)."""
import argparse
from collections import Counter
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
PLAN = ROOT / 'docs/EduFlow-Plan-C.md'
DEVICES = ('A01', 'A21', 'A37', 'A76')
SKIPS = (
    'keeps this reviewed course free of source, production and course-route prose',
    'preserves reviewed example and simulation boundaries',
    'renders every reviewed body and feedback with stable step identities',
    'keeps the reviewed summaries as teaching and adds the bounded S02 result check',
)
SCOPES = ('platform', 'class-a', 'class-b')
DECISIONS = ('仅交工作流定义', '要求指定案例和最低有效运行次数', '要求提交选定结果',
             '课程所有者', '其他教师、普通管理角色', '经明确授权的接管者',
             '同一学习点在同一版课程的两章要求不同', '学生退班后又加入', '上游撤回后，下游已经通过')


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, f'duplicate field {key}')
        result[key] = value
    return result


def read(path):
    return json.loads(path.read_bytes(), object_pairs_hook=unique)


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT, text=True).strip()


def candidate():
    """Use tracked blobs for migration identity. Never read dotenv or service keys."""
    return dict(commit=git('rev-parse', 'HEAD'), tree=git('rev-parse', 'HEAD^{tree}'),
                migrations=git('rev-parse', 'HEAD:supabase/migrations'),
                lock=digest((ROOT / 'pnpm-lock.yaml').read_bytes()),
                plan=digest(PLAN.read_bytes()), clean=not git('status', '--porcelain'))


def inventory(plan):
    """Read the agreed matrix, not the tests that happen to have executed."""
    items = {}
    def add(key, title, expected, owner):
        require(key not in items and title and expected, f'missing or duplicate {key}')
        items[key] = dict(title=title, expected=expected, owner=owner)

    file = None
    for line in plan.splitlines():
        if line.startswith('<summary>'):
            file = line.split('>')[1].split(' · ')[0]
        elif line == '</details>':
            file = None
        elif match := re.fullmatch(r'- (F\d\d)　`(.+)`', line):
            require(file is not None, 'orphan test')
            add(match[1], file, match[2], 'P0b')
        elif line.startswith('| '):
            cells = [c.strip() for c in line.strip('|').split('|')]
            title = cells[0]
            if re.match(r'^A\d\d\D', title):
                add(title[:3], title, cells[-1], cells[2] if len(cells) == 4 else 'P10')
            elif re.match(r'^[RG]\d\d\D', title):
                add(title[:3], title, cells[-1], cells[1] if title[0] == 'G' else title.split('·')[-1].strip())
            elif re.match(r'^\d\d ', title):
                add('B'+title[:2], title, cells[2], cells[1].split()[0])
            elif title in DECISIONS:
                add(f'Dec{DECISIONS.index(title)+1}', title, ' | '.join(cells[1:]), 'P10')
    for prefix, count in [('A',76), ('B',11), ('G',10), ('R',12), ('F',64)]:
        require({key for key in items if key.startswith(prefix)} ==
                {f'{prefix}{i:02}' for i in range(1,count+1)}, f'{prefix} inventory drift')
    require(len(items) == 182 and len({v['title'] for k,v in items.items() if k.startswith('F')}) == 18,
            'decision or historical file inventory drift')
    for i, title in enumerate(SKIPS, 1):
        add(f'S{i:02}', 'tests/agentRichContent.test.tsx', title, 'P0b')
    return items


def freeze():
    from obligations import register
    cases = inventory(PLAN.read_text())
    return {'candidate':candidate(), 'obligations':cases, 'verification':register(cases),
            'devices_due_before_production':DEVICES}


def artifact(root, ref):
    path = (root / ref['path']).resolve()
    require(path.is_relative_to(root.resolve()) and path.is_file(), 'missing artifact or outside evidence root')
    data = path.read_bytes()
    require(data and digest(data) == ref['sha256'], 'artifact hash mismatch')
    return json.loads(data, object_pairs_hook=unique)


def read_index(folder, pinned):
    # The runner seals the exact bytes after exit or interruption. Parse those
    # same bytes so that the observed process result is part of the replay.
    path = (folder/'index.json').resolve()
    require(path.is_relative_to(folder.resolve()) and path.is_file(), 'missing or external run index')
    data = path.read_bytes()
    require(digest(data) == pinned, 'untrusted run index')
    return json.loads(data, object_pairs_hook=unique)


def verify_plan(spec):
    require(spec['candidate']['clean'] is True and spec['steps'], 'dirty candidate or empty steps')
    require(set(spec['contexts']) and spec['run'], 'missing run identity')
    for ctx in spec['contexts'].values():
        require(all(ctx.get(k) for k in ('mode','target','build','config')), 'missing context')
    for key, step in spec['steps'].items():
        require(step['context'] in spec['contexts'] and step['role'] and step['event'] and
                step['owner'] and step['cases'], f'incomplete step {key}')
        scopes = set(step['expected'])
        if step['kind'] == 'parity':
            require(scopes == set(SCOPES), 'parity requires three independent observations')
        else:
            require(step['kind'] == 'single' and len(scopes) == 1, 'invalid evidence kind')
        for expected in step['expected'].values():
            require(isinstance(expected, dict) and expected, 'missing independent expectation')
            if step['kind'] == 'parity':
                require({'denominator','completed','recognizedAt','action'} <= expected.keys(),
                        'missing progress expectation')


def replay(spec, index, root, pinned):
    """Validate an externally pinned set of steps. Never infer a global release verdict."""
    verify_plan(spec)
    require(digest(encode(spec)) == pinned, 'untrusted manifest')
    require(index['before'] == index['after'] == spec['candidate'], 'candidate changed')
    require(index['run'] == spec['run'] and index['manifest'] == pinned, 'wrong run')
    require(index['finished'] is True and type(index['exit']) is int, 'interrupted')
    expected = {(key, scope) for key, step in spec['steps'].items() for scope in step['expected']}
    results, consumed = {}, set()
    for ref in index['observations']:
        row = artifact(root, ref)
        identity = row['step'], row['scope']
        require(identity in expected and identity not in results, 'unexpected or duplicate observation')
        key, scope = identity
        step = spec['steps'][key]
        require(row['candidate'] == spec['candidate'] and row['run'] == spec['run'] and
                row['context'] == spec['contexts'][step['context']], 'observation identity mismatch')
        require(row['event'] == step['event'] and row['role'] == step['role'], 'wrong operation')
        require(row['operation'] and row['source'] and row['reviewer'], 'missing provenance')
        require(datetime.fromisoformat(row['observedAt']).tzinfo is not None, 'timestamp without offset')
        raw = artifact(root, row['raw'])
        token = row['raw']['sha256']
        require(token not in consumed, 'reused raw capture')
        consumed.add(token)
        for field in ('run','step','scope','operation','event','role','source','candidate','context'):
            require(raw[field] == row[field], f'wrong raw {field}')
        actual = raw['actual']
        wanted = step['expected'][scope]
        require(type(actual) is dict and actual.keys() == wanted.keys(), 'missing or extra measured fields')
        results[identity] = 'pass' if encode(actual) == encode(wanted) else 'fail'
    missing = expected - results.keys()
    for identity in missing:
        results[identity] = 'missing'
    return dict(run=spec['run'], manifest=pinned, exit=index['exit'],
                steps=[dict(step=k, scope=s, status=results[k,s]) for k,s in sorted(results)],
                counts=dict(Counter(results.values())),
                scopedPass=index['exit'] == 0 and all(v == 'pass' for v in results.values()))


def recheck(root, ledger, pinned):
    """Recompute all attempts in order. The last must cover the full affected scope."""
    require(digest(encode(ledger)) == pinned and ledger['attempts'], 'missing or untrusted ledger')
    expected = ledger['required']
    require(expected and ledger['issue'] and ledger['origin'] >= ledger['responsible'] >= 0,
            'missing impact analysis')
    seen, rounds = set(), []
    previous, contexts = set(), {}
    for entry in ledger['attempts']:
        folder = (root / entry['folder']).resolve()
        require(folder.is_relative_to(root.resolve()), 'outside evidence root')
        spec = read(folder/'manifest.json')
        require(spec['run'] not in seen, 'run already used')
        seen.add(spec['run'])
        # Preserve the original manifests. A discovery may add a test, never
        # replace its oracle or remove a consumer from any subsequent run.
        steps = set(spec['steps'])
        require(previous <= steps <= expected.keys() and
                all(encode(spec['steps'][k]) == encode(expected[k]) for k in steps),
                'affected steps or requirements changed')
        added = sorted(steps - previous) if previous else []
        require(not added or entry.get('additionReason'), 'unexplained scope addition')
        previous = steps
        verify_plan(spec)
        for key, value in spec['contexts'].items():
            # Builds change with the candidate. Modes, environment and feature
            # configuration are distinct obligations and cannot trade places.
            scope = encode({k:v for k,v in value.items() if k != 'build'})
            require(contexts.setdefault(key,scope)==scope, 'context changed between attempts')
        require(entry['reason'] and entry['reviewer'], 'missing reason or review')
        index = read_index(folder, entry.get('indexSha256'))
        if index.get('finished') is False:
            require(digest(encode(spec))==entry['manifest']==index['manifest'] and
                    spec['run']==index['run'] and spec['candidate']==index['before'],
                    'unidentified interruption')
            interrupted = [dict(step=k,scope=s,status='interrupted') for k in sorted(steps)
                           for s in sorted(expected[k]['expected'])]
            result = dict(run=spec['run'],manifest=entry['manifest'],exit=None,scopedPass=False,
                          counts=dict(interrupted=len(interrupted)),steps=interrupted)
        else:
            result = replay(spec, index, folder, entry['manifest'])
        rounds.append(dict(result, candidate=spec['candidate'], reason=entry['reason'],
                           added=added, additionReason=entry.get('additionReason'),
                           reviewer=entry['reviewer']))
    require(previous == expected.keys(), 'affected steps or requirements changed')
    require(rounds[-1]['candidate'] == ledger['target'], 'stale final attempt')
    return dict(issue=ledger['issue'], rounds=rounds, scopedPass=rounds[-1]['scopedPass'])


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    commands = parser.add_subparsers(dest='cmd', required=True)
    commands.add_parser('freeze')
    history = commands.add_parser('recheck')
    history.add_argument('directory', type=Path)
    history.add_argument('--ledger-sha256', required=True)
    audit = commands.add_parser('replay')
    audit.add_argument('directory', type=Path)
    audit.add_argument('--manifest-sha256', required=True)
    audit.add_argument('--index-sha256', required=True)
    args = parser.parse_args()
    if args.cmd == 'freeze':
        result = freeze()
        ok = result['candidate']['clean']
    elif args.cmd == 'recheck':
        ledger = read(args.directory/'ledger.json')
        require(ledger['target'] == candidate(), 'wrong candidate')
        result = recheck(args.directory, ledger, args.ledger_sha256)
        ok = result['scopedPass']
    else:
        root = args.directory
        spec = read(root/'manifest.json')
        require(spec['candidate'] == candidate(), 'wrong candidate')
        result = replay(spec, read_index(root, args.index_sha256), root, args.manifest_sha256)
        ok = result['scopedPass']
    print(encode(result).decode())
    return 0 if ok else 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (ValueError, KeyError, TypeError, OSError) as exc:
        print(f'invalid evidence: {exc}', file=sys.stderr)
        sys.exit(2)
