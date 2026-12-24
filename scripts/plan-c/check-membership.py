"""Isolated browser storage check for progress queue ordering. Requires Python Playwright."""
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from evidence import ROOT, candidate, digest, require

# Import the real repository and account store in a test-only bundle. No dotenv,
# app shell, service credentials, persisted browser profile or external requests.
BUILD = """
import {build} from 'vite';
import {resolve} from 'node:path';
await build({
  configFile:false, envDir:false, mode:'test', publicDir:false, logLevel:'error',
  resolve:{alias:{'@':resolve('src')}},
  build:{outDir:process.argv[2],emptyOutDir:false,lib:{
    entry:resolve('src/features/learning/progress/ApiLearningProgressRepository.ts'),
    name:'Progress',formats:['iife'],fileName:()=> 'repo.js'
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


def check(browser, bundle):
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
    page.evaluate("""async () => {
      repo.updateMaterialReadingState('first','course','chapter-1','article',{progress:82});
      await repo.flush();
    }""")
    peer.evaluate("""async () => {
      repo.updateMaterialReadingState('first','course','chapter-2','other',{progress:27});
      await repo.flush();
    }""")
    for tab in (page,peer):
        actual.append(tab.evaluate("""async () => {
          await repo.hydrateBrowserAccount('first',['course']);
          const row = repo.getCourseState('first','course');
          return [row.materialStates.article?.progress,row.materialStates.other?.progress,row.recentLessonId];
        }"""))
    context.close()
    require(not unexpected, f'page error or unexpected request: {unexpected}')
    return actual


if __name__ == '__main__':
    identity = candidate()
    require(identity["clean"],"clean checkout required")
    env = {k:v for k,v in os.environ.items() if k in ('PATH','HOME','TMPDIR','LANG')}
    with TemporaryDirectory() as temp:
        subprocess.run(['node','--input-type=module','-',temp],input=BUILD,text=True,
                       check=True,cwd=ROOT,env=env)
        bundle=Path(temp)/'repo.js'
        with sync_playwright() as p:
            for engine,options in [(p.chromium,dict(executable_path=shutil.which('chromium'))),(p.firefox,{})]:
                browser=engine.launch(headless=True,env=env,**options)
                try:
                    facts=check(browser, bundle)
                    print(json.dumps(dict(before=identity,engine=engine.name,version=browser.version,
                                          bundle=digest(bundle.read_bytes()),observations=facts)),flush=True)
                    require(facts==EXPECTED,'membership drift across reload')
                finally:
                    browser.close()
        require(identity==candidate(),'source changed during check')
