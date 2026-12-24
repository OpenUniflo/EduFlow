"""Independent checks on the nine user actions, retaining measured fields per scope."""
from collections import Counter
from pathlib import Path
import argparse
from datetime import datetime, timezone
import json
import os
import subprocess
import uuid
from tempfile import TemporaryFile
import re
import sys

from evidence import ROOT, SCOPES, candidate, digest, encode, read, unique, require

EVENTS = ('issued','started','submitted','returned','resubmitted','approved',
          'origin-upgraded','output-revoked','withdrawn')
CREDIT = {'approved','origin-upgraded','output-revoked'}
PENDING = {'submitted','resubmitted'}


def verify(rows):
    expected = [(event,scope) for event in EVENTS for scope in SCOPES]
    require([(r['event'],r['scope']) for r in rows] == expected, 'incomplete, duplicate or reordered capture')
    receipts, clocks, revisions = {}, {}, {}
    for row in rows:
        require(set(row)=={'event','scope','revision','round','denominator','completed','completedAt',
                           'recognizedAt','action','started','history','active','evidence'},
                'unexpected measurement fields')
        event, scope = row['event'], row['scope']
        label = f'{event}/{scope}'
        platform = scope=='platform'
        done = event in CREDIT
        action = (('done','none') if done else ('quiet','review') if event in PENDING
                  else ('now','practice'))[0 if platform else 1]
        require(row['action']==action,label+' next action')
        require(type(row['denominator']) is int and row['denominator']==1 and
                type(row['completed']) is int and row['completed']==int(done),label+' progress')
        require(type(row['evidence']) is int and row['evidence']==0,label+' unwarranted global credit')
        require(row['round'] is None if platform else type(row['round']) is int and row['round']==1,
                label+' wrong release round')
        require(re.fullmatch('[0-9a-f]{64}',row['revision']) and
                revisions.setdefault(scope,row['revision'])==row['revision'],label+' revision drift')
        require(row['started'] is (event!='issued'),label+' start state')
        prior = ('failed' if platform else 'needs_revision')
        pending = ('pending' if platform else 'submitted')
        approved = ('passed' if platform else 'accepted')
        statuses = {
            'issued':[], 'started':[], 'submitted':[pending], 'returned':[prior],
            'resubmitted':[pending,prior],
        }.get(event,[approved,prior])
        history=row['history']
        require([r['status'] for r in history]==statuses,label+' history')
        for i,r in enumerate(history):
            require(set(r)=={'receipt','submittedAt','status','withdrawn'}, 'unexpected receipt fields')
            revision=len(history)-i
            require(r['withdrawn'] is (event=='withdrawn' and i==0),label+' withdrawal')
            require(type(r['submittedAt']) is int and r['submittedAt']>0,label+' submission time')
            require(re.fullmatch('[0-9a-f]{64}',r['receipt']),label+' receipt')
            receipt=(r['receipt'],r['submittedAt'])
            require(receipts.setdefault((scope,revision),receipt)==receipt,label+' receipt drift')
        if len(history)==2:
            require(history[0]['submittedAt']>=history[1]['submittedAt'],label+' history order')
        active=next((r['receipt'] for r in history if not r['withdrawn']),None)
        require(row['active']==active,label+' active receipt')
        times=row['completedAt'],row['recognizedAt']
        if done:
            require(all(type(t) is int for t in times) and times[1]>=times[0]>=history[0]['submittedAt'],
                    label+' completion clock')
            require(clocks.setdefault(scope,times)==times,label+' time rewritten')
        else:
            require(times==(None,None),label+' unexpected credit')
    require(len({r[0] for r in receipts.values()})==6,'reused receipt across scopes or submissions')
    return dict(events=len(EVENTS),observations=len(rows),receipts=len(receipts),
                byScope=dict(Counter(row['scope'] for row in rows)),digest=digest(encode(rows)))


def extract(lines):
    return [json.loads(line.removeprefix('PLAN_C_SCOPE '),object_pairs_hook=unique)
            for line in lines if line.startswith('PLAN_C_SCOPE ')]


def now():
    return datetime.now(timezone.utc).isoformat()


def capture(folder, *, observations_only=False):
    identity=candidate()
    require(identity['clean'] and not folder.resolve().is_relative_to(ROOT),'use clean checkout and external folder')
    instance=os.environ.get('PLAN_C_LOCAL_INSTANCE','')
    require(re.fullmatch('[0-9]{1,8}',instance),'numbered local bootstrap required')
    env={k:v for k,v in os.environ.items() if not k.startswith(
        ('GH_','GITHUB_','VERCEL','LLM_','VITE_','SUPABASE_','EDUFLOW_','EMBEDDING_','PLAN_C_'))}
    env.update(PLAN_C_THREE_SCOPES='1',PLAN_C_LOCAL_INSTANCE=instance,
               PLAN_C_AUTH_IMAGE=os.getenv('PLAN_C_AUTH_IMAGE','supabase/gotrue:v2.195.0'))
    require(env['PLAN_C_AUTH_IMAGE'] in ('supabase/gotrue:v2.195.0',
            'localhost:5000/supabase/gotrue:v2.195.0'),'unexpected local Auth build')
    def preflight():
        command = '''set -euo pipefail
source scripts/plan-c/local-candidate.sh bootstrap
[[ $(docker port "$container" 5432/tcp) == 127.0.0.1:57322 ]]
check_local_candidate
docker inspect "$container" --format "{{.Id}} {{.Image}}"
docker image inspect "$PLAN_C_AUTH_IMAGE" --format "{{.Id}}"
precheck < scripts/plan-c/catalog.sql
postgrest --version
node --version
pnpm --version'''
        return digest(subprocess.check_output(['bash','-c',command],env=env,cwd=ROOT))
    folder.mkdir(mode=0o700,parents=True,exist_ok=False)
    start=dict(run=uuid.uuid4().hex,before=identity,mode='local-three-scopes',target=preflight(),
               observationsOnly=observations_only,
               started=now(),oracle=digest(Path(__file__).read_bytes()))
    (folder/'started.json').write_bytes(encode(start))
    cmd=[sys.executable,'-u','scripts/plan-c/check-sessions.py']
    # Console output is local diagnostics, never a CI artifact.
    with (TemporaryFile() if observations_only else (folder/'trace.log').open('x+b')) as trace:
        result=subprocess.run(cmd,env=env,cwd=ROOT,stdout=trace,stderr=subprocess.STDOUT,check=False)
        trace.seek(0)
        raw=trace.read()
    if observations_only:
        raw=export_rows(raw)
        (folder/'observations.json').write_bytes(raw)
    index=dict(**start,ended=now(),exit=result.returncode,after=candidate(),
               targetAfter=preflight(),trace=digest(raw))
    (folder/'process.json').write_bytes(encode(index))
    pin=digest(encode(index))
    print('process-sha256',pin,flush=True)
    return pin


def export_rows(raw):
    rows=extract(raw.decode().splitlines())
    verify(rows)
    return encode(rows)


def replay(folder,pin):
    meta=read(folder/'process.json')
    require(digest(encode(meta))==pin,'untrusted capture index')
    require(meta['before']==meta['after']==candidate() and meta['before']['clean'] is True,'source changed')
    require(meta['mode']=='local-three-scopes' and meta['target']==meta['targetAfter'],'target changed')
    require(meta['oracle']==digest(Path(__file__).read_bytes()),'wrong verification rules')
    require(meta['exit']==0 and datetime.fromisoformat(meta['ended'])>=datetime.fromisoformat(meta['started']),
            'incomplete session')
    start={k:v for k,v in meta.items() if k not in ('after','ended','exit','targetAfter','trace')}
    require(encode(read(folder/'started.json'))==encode(start),'altered session metadata')
    reduced=meta['observationsOnly']
    require(type(reduced) is bool,'unknown trace format')
    raw=(folder/('observations.json' if reduced else 'trace.log')).read_bytes()
    require(digest(raw)==meta['trace'],'corrupt trace')
    rows=json.loads(raw,object_pairs_hook=unique) if reduced else extract(raw.decode().splitlines())
    return dict(run=meta['run'],candidate=meta['before'],measurement=verify(rows))


if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__,allow_abbrev=False)
    actions=cli.add_subparsers(dest='action',required=True)
    for op in ('capture','replay'):
        cmd=actions.add_parser(op)
        cmd.add_argument('folder',type=Path)
        if op=='replay':
            cmd.add_argument('--process-sha256',required=True)
    args=cli.parse_args()
    pin=capture(args.folder) if args.action=='capture' else args.process_sha256
    print(encode(replay(args.folder,pin)).decode())
