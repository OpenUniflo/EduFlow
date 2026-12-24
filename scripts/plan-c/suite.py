"""Run the complete Vitest suite in a clean, isolated mode; retain failed reports."""
import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
import os
from pathlib import Path
import re
import subprocess
import sys
from uuid import uuid4

from evidence import SKIPS, ROOT, PLAN, candidate, digest, encode, git, inventory, read, require

SNAPSHOT = 'tests/agentRichContent.test.tsx'
PRIVATE = ROOT/'data/gold-courses/ai-agents-in-depth-rich-content.json'
LOCAL = 'http://127.0.0.1:54321'


# The daily job always runs default and the normal preview too.
# Values give (Plan C, standalone map, browser-first storage).
MODES = {
    'default': (False,False,False),
    'preview': (True,True,False),
    'preview-no-map': (True,False,False),
    'browser': (True,True,True),
    'browser-no-map': (True,False,True),
}
DAILY = tuple(mode for mode in MODES if mode != 'default')


def settings(mode):
    require(mode in MODES, 'unsupported mode')
    preview, atlas, browser = MODES[mode]
    return dict(EDUFLOW_SUITE_MODE=mode, EDUFLOW_PLAN_C_PREVIEW='local' if preview else '',
                SUPABASE_URL=LOCAL if preview else '', VITE_SUPABASE_URL=LOCAL if preview else '',
                EDUFLOW_PLAN_C_DISABLE_ATLAS='1' if preview and not atlas else '',
                VITE_EDUFLOW_BROWSER_RUNTIME=str(browser).lower(), VITE_EDUFLOW_BROWSER_FIRST=str(browser).lower())


def expected_files(tracked=None):
    return set(filter(re.compile(r'^(?:src|api|scripts|tests|build)/.+\.test\.(?:ts|tsx|js|mjs)$').fullmatch,
                      git('ls-files').splitlines() if tracked is None else tracked))


def summarize(report, root, files, historical, has_snapshot):
    results = defaultdict(list)
    seen = set()
    skipped, failures = [], []
    for suite in report['testResults']:
        name = Path(suite['name']).relative_to(root).as_posix()
        require(name not in seen and suite['assertionResults'], f'duplicate or empty file {name}')
        seen.add(name)
        for test in suite['assertionResults']:
            full = ' > '.join([*test['ancestorTitles'], test['title']])
            state = test['status']
            results[name,full].append(state)
            if state == 'skipped':
                require(not has_snapshot and name == SNAPSHOT and test['title'] in SKIPS,
                        f'unreviewed skip {name} {full}')
                skipped.append(test['title'])
            elif state != 'passed':
                failures.append([name, full, state])
    require(seen == files, f'file inventory mismatch: {sorted(seen ^ files)}')
    require(sorted(skipped) == sorted(() if has_snapshot else SKIPS), 'missing private snapshot checks')
    counts = Counter(state for states in results.values() for state in states)
    require(sum(counts.values()) == report['numTotalTests'] and
            counts['passed'] == report['numPassedTests'] and counts['failed'] == report['numFailedTests'] and
            counts['skipped'] == report['numPendingTests'] and report['numTodoTests']==0, 'Vitest counters disagree')
    mapping = {}
    for key, case in historical.items():
        if key.startswith('F'):
            states = results[case['title'], case['expected']]
            require(len(states) == 1, f'{key} missing or ambiguous')
            mapping[key] = states[0]
    # Multiset: parameterized tests sometimes have identical titles.
    names = [(name,title,len(results[name,title])) for name,title in sorted(results)]
    return dict(files=len(seen), tests=sum(counts.values()), counts=dict(counts), inventory=digest(encode(names)),
                historical=mapping, privateSnapshotSkipped=sorted(skipped), failures=failures,
                passed=report['success'] is True and not failures and not report['numFailedTestSuites'])


def now():
    return datetime.now(timezone.utc).isoformat()


def observations(report, root):
    """Remove captured stdout, absolute paths, stack traces and assertion values."""
    fields = ('success', 'numFailedTestSuites', 'numTotalTests', 'numPassedTests',
              'numFailedTests', 'numPendingTests', 'numTodoTests')
    clean = {k:report[k] for k in fields}
    clean['testResults'] = [
        dict(name=Path(suite['name']).relative_to(root).as_posix(),
             assertionResults=[{k:test[k] for k in ('ancestorTitles','title','status')}
                               for test in suite['assertionResults']])
        for suite in report['testResults']]
    return clean


def runtime_matches(meta):
    enabled, atlas, browser = MODES[meta['mode']]
    probe = meta.get('probe')
    return bool(isinstance(probe,str) and re.fullmatch('[0-9a-f]{32}',probe) and
                encode(meta.get('runtime')) == encode(dict(id=probe, server=enabled, courses=enabled, atlas=atlas, browser=browser)))


def evaluate(meta, results, files, history, snapshot):
    summary = summarize(results, Path('.'), files, history, snapshot)
    ok = runtime_matches(meta) and summary['passed'] and meta['exit'] == 0 and meta['before'] == meta['after']
    return dict(summary, mode=meta['mode'], passed=ok, observations=digest(encode(results)),
                process=digest(encode(meta)))


def verify_process(folder, mode, identity):
    started = read(folder/'started.json')
    process = read(folder/'process.json')
    require(process['before'] == process['after'] == identity and identity['clean'] is True,
            'wrong candidate')
    require(process['mode'] == mode and process['config'] == settings(mode), 'wrong configuration')
    start, end = (datetime.fromisoformat(process[k]) for k in ('started','ended'))
    require(type(process['exit']) is int and start.tzinfo and end.tzinfo and end >= start,
            'job interrupted')
    require(runtime_matches(process), 'missing or mismatched runtime switches')
    require(encode({k:v for k,v in process.items() if k not in ('exit','after','ended','runtime')}) == encode(started),
            'job metadata changed')
    return process


def run(mode, out):
    before = candidate()
    require(before['clean'], 'commit the candidate before running the full suite')
    config = settings(mode)
    require(not any((ROOT/name).exists() for name in ('.env','.env.local','.env.test','.env.test.local')),
            'use an isolated checkout without dotenv files')
    env = {k:v for k,v in os.environ.items() if not k.startswith(
        ('GH_', 'GITHUB_', 'VERCEL', 'LLM_', 'SUPABASE_', 'VITE_', 'EDUFLOW_', 'EMBEDDING_'))}
    env.update(config)
    env.setdefault('VITEST_MAX_WORKERS','3')
    out.mkdir(parents=True,exist_ok=False)
    raw = out/'vitest.json'
    receipt = out/'runtime.json'
    probe = uuid4().hex
    env.update(EDUFLOW_SUITE_RECEIPT=str(receipt), EDUFLOW_SUITE_ID=probe)
    args = ['pnpm','run','test','--reporter=default','--reporter=json',f'--outputFile.json={raw}']
    if os.getenv('GITHUB_EVENT_NAME') == 'schedule':
        seed = int(os.environ['GITHUB_RUN_ID']) % (2**31)
        args.extend(['--sequence.shuffle.files',f'--sequence.seed={seed}'])
    meta = dict(probe=probe, run=os.getenv('GITHUB_RUN_ID'), attempt=os.getenv('GITHUB_RUN_ATTEMPT'), started=now(), before=before, config=config, mode=mode, command=args,
                node=subprocess.check_output(['node','--version'], text=True).strip(),
                pnpm=subprocess.check_output(['pnpm','--version'], text=True).strip())
    (out/'started.json').write_bytes(encode(meta))
    code = subprocess.run(args, cwd=ROOT, env=env, check=False).returncode
    meta.update(exit=code, after=candidate(), ended=now(),
                runtime=read(receipt) if receipt.is_file() else None)
    (out/'process.json').write_bytes(encode(meta))
    results = observations(read(raw), ROOT)
    (out/'observations.json').write_bytes(encode(results))
    result = evaluate(meta, results, expected_files(), inventory(PLAN.read_text()), PRIVATE.exists())
    ok = result['passed']
    (out/'result.json').write_bytes(encode(result))
    print(mode, result['counts'], 'passed:',ok)
    return 0 if ok else 1


if __name__ == '__main__':
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument('mode', choices=list(MODES))
    parser.add_argument('directory', type=Path)
    opts = parser.parse_args()
    sys.exit(run(opts.mode, opts.directory.resolve()))
