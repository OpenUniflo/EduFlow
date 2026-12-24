"""Recompute both suites against the checkout selected by CI."""
import os
import re
from pathlib import Path
import sys

from evidence import PLAN, candidate, inventory, read, require, encode
from suite import DAILY, verify_process, evaluate, expected_files


def replay_mode(path, mode, identity, run, attempt, files, history):
    process = verify_process(path, mode, identity)
    require(process['run'] == run and process['attempt'] == attempt, 'stale job')
    require(process['exit'] == 0, 'job failed')
    result = evaluate(process, read(path/'observations.json'), files, history, False)
    require(result['passed'] and encode(read(path/'result.json')) == encode(result), 'failed or altered report')
    return result['inventory']


def verify_pair(default, preview, expected):
    require(default == preview, 'different inventory across modes')
    require(default == expected, f'unreviewed inventory drift: {default}')


def target(env):
    event_sha = env['GITHUB_SHA']
    selected = env.get('PLAN_C_CANDIDATE',event_sha)
    if env.get('GITHUB_EVENT_NAME') == 'schedule':
        require(env.get('PLAN_C_SOURCE') == 'refs/heads/prototype' and
                re.fullmatch('[0-9a-f]{40}',env.get('PLAN_C_CANDIDATE','')), 'missing daily candidate')
    else:
        require(selected == event_sha, 'unexpected change of CI candidate')
    return selected


def main(directory):
    identity = candidate()
    require(identity['commit'] == target(os.environ), 'stale checkout')
    files, history = expected_files(), inventory(PLAN.read_text())
    run, attempt = os.environ['GITHUB_RUN_ID'], os.environ['GITHUB_RUN_ATTEMPT']
    modes = ('default',*DAILY) if os.getenv('GITHUB_EVENT_NAME') == 'schedule' else ('default','preview')
    fingerprints = [replay_mode(directory/f'plan-c-{mode}-{attempt}', mode, identity, run, attempt,
                                files, history) for mode in modes]
    pin = Path(__file__).with_name('suite-inventory.sha256').read_text().strip()
    for fingerprint in fingerprints[1:]:
        verify_pair(fingerprints[0], fingerprint, pin)
    print('Recomputed full suites:', identity['commit'], modes, fingerprints[0])


if __name__ == '__main__':
    main(Path(sys.argv[1]))
