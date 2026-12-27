"""Isolated browser checks for progress ordering and late Micro responses. Requires Python Playwright."""
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from evidence import ROOT, candidate, digest, require, encode

# Import the real repository and account store in a test-only bundle. No dotenv,
# app shell, service credentials, persisted browser profile or external requests.
BUILD = """
import {build} from 'vite';
import {resolve} from 'node:path';
await build({
  configFile:false, envDir:false, mode:'test', publicDir:false, logLevel:'error',
  resolve:{alias:{'@':resolve('src')}},
  build:{outDir:process.argv[2],emptyOutDir:false,lib:{
    entry:resolve(process.argv[3]),
    name:process.argv[4],formats:['iife'],fileName:()=> 'repo.js'
  }}
});
"""
ORIGIN = 'http://127.0.0.1:5173/'
SCENARIO = """async () => {
  const repository = new Progress.ApiLearningProgressRepository();
  const hydrate = owner => repository.hydrateBrowserAccount(owner, ['course']);
  const state = () => {
    const row = repository.getCourseState('first','course');
    return [row.isActive, row.materialStates.article?.progress, row.recentLessonId];
  };
  await hydrate('first');
  repository.updateMaterialReadingState('first','course','lesson','article',{progress:20});
  await repository.deactivateCourse('course');
  await repository.flush();
  const removed=state();
  await hydrate('first');
  const removedReloaded=state();
  await repository.activateCourse('course');
  const removal=repository.deactivateCourse('course');
  repository.updateMaterialReadingState('first','course','later','article',{progress:60});
  await removal;
  await repository.flush();
  const resumed=state();
  await hydrate('first');
  const resumedReloaded=state();
  await hydrate('second');
  const other=repository.getCourseState('second','course');
  return [removed,removedReloaded,resumed,resumedReloaded,[other.isActive,Object.keys(other.materialStates).length]];
}"""
EXPECTED = [[False,20,'lesson']]*2 + [[True,60,'later']]*2 + [[False,0]] + [[82,27,"chapter-2"]]*2


MICRO = """async () => {
  const repo=new Micro.ApiMicroLearningRepository();
  const path={id:'p',revision:1,knowledgeId:'k',scope:'global',mode:'learn',title:'Sample',required:true,status:'published',
    units:[{id:'u',pathId:'p',required:true,steps:[{id:'s',kind:'check',interaction:{type:'choice',options:['A','B'],correctIndex:0}}]}]};
  const load=user=>repo.hydrate(user,{paths:[path]});
  await load('first');
  const start=repo.start('p');
  repo.resetAuthenticatedState();
  let notifications=0;
  const unsubscribe=repo.subscribe(()=>notifications++);
  await start;
  const lateStart=notifications;
  unsubscribe();
  await load('first');
  const started=repo.getPathProgress('p')?.status;
  const save=repo.completeStep('p','u','s','A');
  repo.resetAuthenticatedState();
  let changes=0;
  const end=repo.subscribe(()=>changes++);
  const result=await save;
  end();
  await load('second');
  const empty=repo.getPathProgress('p')===undefined && repo.browserKnowledgeProjection().length===0;
  await load('first');
  const saved=repo.getPathProgress('p')?.status;
  await load('second');
  await repo.start('p');
  const current=await repo.completeStep('p','u','s','A');
  return [lateStart,started,result,changes,empty,saved,current];
}"""
MICRO_EXPECTED = [0,'in_progress',{'correct':False,'completed':False},0,True,'completed',{'correct':True,'completed':True}]


def check(browser, bundle, micro):
    context = browser.new_context(service_workers='block')
    unexpected = []
    def intercept(route):
        if route.request.url == ORIGIN:
            route.fulfill(content_type='text/html',body='<meta charset="utf-8">')
        else:
            unexpected.append(route.request.resource_type)
            route.abort()
    context.route('**/*', intercept)
    page = context.new_page()
    page.on('pageerror',lambda error: unexpected.append(type(error).__name__))
    page.goto(ORIGIN)
    page.add_script_tag(path=str(bundle))
    actual = page.evaluate(SCENARIO)
    # Both tabs start from the same saved position. The later tab edits a
    # different article, so it must not replace the first tab's newer progress.
    peer = context.new_page()
    peer.on('pageerror',lambda error: unexpected.append(type(error).__name__))
    peer.goto(ORIGIN)
    peer.add_script_tag(path=str(bundle))
    for tab in (page,peer):
        tab.evaluate("""async () => {
          window.repo = new Progress.ApiLearningProgressRepository();
          await repo.hydrateBrowserAccount('first',['course']);
        }""")
    saved = page.evaluate("""async () => {
      repo.updateMaterialReadingState('first','course','chapter-1','article',{progress:82});
      await repo.flush();
      return await repo.hydrateBrowserAccount('first',['course']);
    }""")
    # A different article still shares the recent lesson. The stale tab must
    # not move that position until the learner checks and confirms the merge.
    conflict = peer.evaluate("""async () => {
      repo.updateMaterialReadingState('first','course','chapter-2','other',{progress:27});
      try { await repo.flush(); }
      catch (error) { return error.code; }
    }""")
    require(conflict == 'course_activity_changed', 'stale visit did not report an activity conflict')
    later = peer.evaluate("""async () => {
      const version = repo.getCourseState('first','course').activityVersion;
      const visit = { activityVersion:version, segmentCount:100 };
      const write = { revision:'v1', visit, report() {} };
      repo.updateMaterialReadingState('first','course','chapter-1','article',{progress:82},write);
      await repo.flush();
      repo.updateMaterialReadingState('first','course','chapter-2','other',{progress:27},write);
      try { await repo.flush(); }
      catch (error) { return [visit.activityVersion === version, error.code]; }
    }""")
    require(later == [True,'course_activity_changed'], 'a redundant read advanced an earlier visit')
    current = peer.evaluate("""async () => await repo.hydrateBrowserAccount('first',['course'])""")
    require(current == saved and current[0]['recentLessonId'] == 'chapter-1'
            and current[0]['materialStates']['article']['progress'] == 82
            and 'other' not in current[0]['materialStates'], 'stale visit changed the saved activity')
    # Separate explicit confirmation, using the activity just reviewed.
    peer.evaluate("""async () => {
      repo.updateMaterialReadingState('first','course','chapter-2','other',{progress:27});
      await repo.flush();
    }""")
    # An old card can read back the active course but cannot navigate on
    # another tab's activity. A fresh selection after review is still valid.
    join = """async () => {
      const receipt = await repo.activateCourse('course','first');
      return [receipt.isActive, receipt.changed, receipt.activityMatched];
    }"""
    require(page.evaluate(join) == [True,False,False], 'a stale selection received a fresh confirmation')
    for tab in (page,peer):
        actual.append(tab.evaluate("""async () => {
          await repo.hydrateBrowserAccount('first',['course']);
          const row = repo.getCourseState('first','course');
          return [row.materialStates.article?.progress,row.materialStates.other?.progress,row.recentLessonId];
        }"""))
    require(page.evaluate(join) == [True,False,True], 'a fresh selection could not confirm current enrollment')
    page.add_script_tag(path=str(micro))
    micro_facts = page.evaluate(MICRO)
    context.close()
    require(not unexpected, f'page error or unexpected request: {unexpected}')
    return dict(membership=actual, micro=micro_facts)


def verify(rows, identity):
    require([row['engine'] for row in rows] == ['chromium', 'firefox'], 'missing browser run')
    for row in rows:
        require(set(row) == {'before','engine','version','bundles','observations'}, 'unknown browser fields')
        require(row['before'] == identity and re.fullmatch(r'[0-9]+(?:\.[0-9]+)*',row['version']),
                'wrong browser candidate')
        require(row['bundles'] == rows[0]['bundles'] and set(row['bundles']) == {'Progress','Micro'}
                and all(re.fullmatch('[0-9a-f]{64}', pin) for pin in row['bundles'].values()), 'different browser bundles')
        require(encode(row['observations']) == encode(dict(membership=EXPECTED, micro=MICRO_EXPECTED)),
                'membership or micro response drift')


if __name__ == '__main__':
    from playwright.sync_api import sync_playwright
    identity = candidate()
    require(identity["clean"],"clean checkout required")
    env = {k:v for k,v in os.environ.items() if k in ('PATH','HOME','TMPDIR','LANG')}
    with TemporaryDirectory() as temp:
        entries = {'Progress':'progress/ApiLearningProgressRepository.ts', 'Micro':'micro/ApiMicroLearningRepository.ts'}
        bundles, rows = {}, []
        for name, entry in entries.items():
            dest = Path(temp)/name
            subprocess.run(['node','--input-type=module','-',str(dest),'src/features/learning/'+entry,name],
                           input=BUILD,text=True,check=True,cwd=ROOT,
                           env={**env,'VITE_EDUFLOW_BROWSER_FIRST':'true','VITE_EDUFLOW_BROWSER_RUNTIME':'true'})
            bundles[name] = dest/'repo.js'
        pins = {key:digest(file.read_bytes()) for key,file in bundles.items()}
        with sync_playwright() as p:
            for engine,options in [(p.chromium,dict(executable_path=shutil.which('chromium'))),(p.firefox,{})]:
                browser=engine.launch(headless=True,env=env,**options)
                try:
                    facts=check(browser, bundles['Progress'], bundles['Micro'])
                    rows.append(dict(before=identity,engine=engine.name,version=browser.version,
                                     bundles=pins,observations=facts))
                    print(json.dumps(rows[-1]),flush=True)
                finally:
                    browser.close()
        verify(rows, identity)
        require(identity==candidate(),'source changed during check')
