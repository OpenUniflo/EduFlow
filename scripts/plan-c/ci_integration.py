"""Capture and replay the loopback DB and browser checks for a single CI attempt."""
import argparse
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from evidence import ROOT, candidate, digest, encode, read, require, unique
from three_scopes import capture, replay

BROWSER = Path(__file__).with_name('check-membership.py')


def context():
    identity = candidate()
    require(identity['clean'] and identity['commit'] == os.environ['PLAN_C_CANDIDATE'], 'unexpected checkout')
    return dict(candidate=identity, run=os.environ['GITHUB_RUN_ID'], attempt=os.environ['GITHUB_RUN_ATTEMPT'])


def check(folder, pin, expected):
    manifest = read(folder/'index.json')
    require(digest(encode(manifest)) == pin, 'integration index mismatch')
    require(manifest['context'] == expected, 'stale integration job')
    raw = (folder/'browser.jsonl').read_bytes()
    require(digest(raw) == manifest['browser'], 'browser report changed')
    rows = [json.loads(line, object_pairs_hook=unique) for line in raw.splitlines()]
    runpy.run_path(str(BROWSER))['verify'](rows, expected['candidate'])
    return replay(folder/'scopes', manifest['scopes'])['measurement']


def collect(folder, expected):
    # Only publish a successful synthetic trace. Keep setup output, errors,
    # credentials and process diagnostics out of the uploaded artifact.
    require(not folder.resolve().is_relative_to(ROOT), 'use a separate output directory')
    require(os.environ.get('PLAN_C_LOCAL_INSTANCE','').isascii()
            and os.environ['PLAN_C_LOCAL_INSTANCE'].isdigit(), 'numbered local bootstrap required')
    with TemporaryDirectory() as tmp:
        stage = Path(tmp)
        subprocess.run(['bash','scripts/plan-c/check-access.sh'], cwd=ROOT, check=True)
        with (stage/'browser.jsonl').open('xb') as report:
            subprocess.run([sys.executable, str(BROWSER)], cwd=ROOT, stdout=report, check=True)
        pin = capture(stage/'scopes', observations_only=True)
        report = dict(context=expected, scopes=pin, browser=digest((stage/'browser.jsonl').read_bytes()))
        (stage/'index.json').write_bytes(encode(report))
        checksum = digest(encode(report))
        check(stage, checksum, expected)
        require(context() == expected, 'integration candidate changed')
        (folder/'scopes').mkdir(parents=True,mode=0o700,exist_ok=False)
        for name in ('browser.jsonl','index.json','scopes/started.json','scopes/process.json','scopes/observations.json'):
            shutil.copyfile(stage/name,folder/name)
        return checksum


if __name__ == '__main__':
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument('action', choices=['capture','replay'])
    parser.add_argument('folder', type=Path)
    args = parser.parse_args()
    expected = context()
    if args.action == 'capture':
        value = collect(args.folder, expected)
        print('index-sha256=' + value)
    else:
        print(check(args.folder, os.environ['PLAN_C_INTEGRATION_INDEX'], expected))
