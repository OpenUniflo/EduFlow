"""Recompute both suites against the checkout selected by CI."""
import os
from pathlib import Path
import sys

from evidence import PLAN, candidate, inventory, read, require, encode
from suite import verify_process, evaluate, expected_files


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


def main(directory):
    identity = candidate()
    require(identity['commit'] == os.environ['GITHUB_SHA'], 'stale checkout')
    files, history = expected_files(), inventory(PLAN.read_text())
    run, attempt = os.environ['GITHUB_RUN_ID'], os.environ['GITHUB_RUN_ATTEMPT']
    fingerprints = [replay_mode(directory/f'plan-c-{mode}-{attempt}', mode, identity, run, attempt,
                                files, history) for mode in ('default','preview')]
    pin = Path(__file__).with_name('suite-inventory.sha256').read_text().strip()
    verify_pair(*fingerprints, pin)
    print('Recomputed both full suites:', identity['commit'], fingerprints[0])


if __name__ == '__main__':
    main(Path(sys.argv[1]))
