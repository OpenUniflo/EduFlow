"""Exercise missing files, flapping historical IDs and skip accounting without a live DB."""
from pathlib import Path
import unittest

from suite import settings, summarize, SKIPS, SNAPSHOT


class SuiteControls(unittest.TestCase):
    def setUp(self):
        self.tests = [dict(title='first', ancestorTitles=['unit'], status='passed')]
        self.doc = dict(success=True,numFailedTestSuites=0,numTotalTests=5,numPassedTests=1,numFailedTests=0,
                        numPendingTests=4,numTodoTests=0,testResults=[
                            dict(name='/repo/test.ts',assertionResults=self.tests),
                            dict(name='/repo/'+SNAPSHOT,assertionResults=[
                                dict(title=name,ancestorTitles=[],status='skipped') for name in SKIPS])])
        self.history = {'F01':dict(title='test.ts',expected='unit > first')}

    def check(self):
        return summarize(self.doc,Path('/repo'),{'test.ts', SNAPSHOT},self.history,False)

    def test_missing_suite(self):
        self.doc['testResults'].pop()
        with self.assertRaisesRegex(ValueError, 'file inventory'):
            self.check()

    def test_unregistered_skip(self):
        self.tests[0]['status']='skipped'
        with self.assertRaisesRegex(ValueError, 'unreviewed'):
            self.check()

    def test_replaced_assertion(self):
        self.tests[0]['title']='replacement'
        with self.assertRaisesRegex(ValueError, 'F01'):
            self.check()

    def test_failure_cannot_hide_behind_summary(self):
        self.assertTrue(self.check()['passed'])
        self.tests[0]['status']='failed'
        self.doc.update(numFailedTests=1,numPassedTests=0)
        self.assertFalse(self.check()['passed'])

    def test_daily_matrix_covers_both_map_switches_and_storage_modes(self):
        from suite import DAILY, runtime_matches
        seen=set()
        for mode in DAILY:
            config=settings(mode)
            browser=config['VITE_EDUFLOW_BROWSER_FIRST']=='true'
            atlas=config['EDUFLOW_PLAN_C_DISABLE_ATLAS']!='1'
            self.assertEqual(config['EDUFLOW_PLAN_C_PREVIEW'],'local')
            seen.add((browser,atlas))
            receipt=dict(id='c'*32,server=True,courses=True,atlas=atlas,browser=browser)
            meta=dict(mode=mode,probe='c'*32,runtime=receipt)
            self.assertTrue(runtime_matches(meta))
            receipt['browser']=not browser
            self.assertFalse(runtime_matches(meta))
        self.assertEqual(seen,{(False,False),(True,False),(False,True),(True,True)})

    def test_schedule_binds_to_prototype_without_changing_push_or_pr_candidates(self):
        from ci_gate import target
        event=dict(GITHUB_SHA='a'*40, GITHUB_EVENT_NAME='schedule', PLAN_C_CANDIDATE='b'*40,
                   PLAN_C_SOURCE='refs/heads/prototype')
        self.assertEqual(target(event),'b'*40)
        for key,value in [('PLAN_C_CANDIDATE',''),('PLAN_C_SOURCE','refs/heads/main'),
                          ('GITHUB_EVENT_NAME','push'),('GITHUB_EVENT_NAME','pull_request')]:
            with self.subTest(key=key),self.assertRaises(ValueError):
                target(dict(event,**{key:value}))

    def test_settings(self):
        self.assertFalse(settings('default')['EDUFLOW_PLAN_C_PREVIEW'])
        self.assertEqual(settings('preview')['VITE_SUPABASE_URL'], 'http://127.0.0.1:54321')
        with self.assertRaises(ValueError):
            settings('unknown')

class ReplayControls(unittest.TestCase):
    def setUp(self):
        from tempfile import TemporaryDirectory
        from suite import evaluate
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name)
        self.identity = dict(clean=True,commit='a'*40)
        self.files = {'test.ts', SNAPSHOT}
        first = SuiteControls()
        first.setUp()
        self.history = first.history
        self.raw = first.doc
        for row in self.raw['testResults']:
            row['name'] = row['name'].removeprefix('/repo/')
        self.process = dict(run='one',attempt='1',started='2026-01-01T01:00:00Z',before=self.identity,
                            mode='preview',config=settings('preview'),probe='a'*32)
        self.save('started', self.process)
        self.process.update(runtime=dict(id='a'*32, server=True, courses=True, atlas=True, browser=False))
        self.process.update(after=self.identity,ended='2026-01-01T01:01:00Z',exit=0)
        self.save('process',self.process)
        self.save('observations',self.raw)
        self.save('result',evaluate(self.process,self.raw,self.files,self.history,False))

    def save(self, name, obj):
        from evidence import encode
        (self.path/(name+'.json')).write_bytes(encode(obj))

    def check(self):
        from ci_gate import replay_mode
        return replay_mode(self.path,'preview',self.identity,'one','1',self.files,self.history)

    def test_replay(self):
        self.assertEqual(len(self.check()),64)

    def test_effective_switches_and_current_process_required(self):
        from suite import verify_process
        for key, value in [('server',False),('atlas',False),('courses',False),('id','b'*32),('server',1)]:
            with self.subTest(key=key), self.assertRaisesRegex(ValueError,'runtime'):
                runtime = dict(self.process['runtime'], **{key:value})
                self.save('process',dict(self.process,runtime=runtime))
                verify_process(self.path,'preview',self.identity)
        missing = dict(self.process)
        del missing['runtime']
        self.save('process',missing)
        with self.assertRaisesRegex(ValueError,'runtime'):
            verify_process(self.path,'preview',self.identity)

    def test_stale_commit(self):
        self.identity['commit'] = 'b'*40
        with self.assertRaisesRegex(ValueError,'candidate'):
            self.check()

    def test_old_attempt_or_cancelled(self):
        for fields in [dict(attempt='0'),dict(exit=130)]:
            self.save('process',dict(self.process,**fields))
            with self.assertRaises(ValueError):
                self.check()

    def test_drop_file(self):
        self.raw['testResults'].pop()
        self.save('observations',self.raw)
        with self.assertRaisesRegex(ValueError,'inventory'):
            self.check()

    def test_green_report_over_failed_raw(self):
        self.raw['testResults'][0]['assertionResults'][0]['status'] = 'failed'
        self.raw.update(numFailedTests=1,numPassedTests=0,success=False)
        self.save('observations',self.raw)
        with self.assertRaisesRegex(ValueError,'failed'):
            self.check()

    def test_same_deletion_in_both_modes_is_not_consensus(self):
        from ci_gate import verify_pair
        from suite import evaluate
        # A new checkout could lose the same test on both sides. The remaining
        # tests still agree with git and both reports still show success.
        base=self.check()
        self.raw['testResults'][0]['assertionResults'].append(
            dict(title="enforces authorization",ancestorTitles=["guard"],status="passed"))
        self.raw.update(numPassedTests=2,numTotalTests=6)
        original=evaluate(self.process,self.raw,self.files,self.history,False)['inventory']
        verify_pair(original,original,original)
        for left,right in [(base,base),(base,original),(original,base)]:
            with self.assertRaisesRegex(ValueError,'inventory'):
                verify_pair(left,right,original)

    def test_gate_invokes_inventory_check(self):
        from unittest.mock import patch
        from ci_gate import main
        with patch.dict('os.environ',GITHUB_SHA=self.identity['commit'],GITHUB_RUN_ID='one',GITHUB_RUN_ATTEMPT='1',
                        GITHUB_EVENT_NAME='push',PLAN_C_CANDIDATE=self.identity['commit']), \
             patch('ci_gate.candidate',return_value=self.identity), \
             patch('ci_gate.replay_mode',return_value=self.check()), \
             self.assertRaisesRegex(ValueError,'inventory'):
            main(self.path)

    def test_daily_gate_requires_all_five_suites(self):
        from unittest.mock import patch
        from ci_gate import main
        called = []
        def replay(path, mode, *args):
            called.append(mode)
            return 'other' if mode == 'browser-no-map' else 'known'
        with patch.dict('os.environ',GITHUB_SHA='d'*40,GITHUB_RUN_ID='one',GITHUB_RUN_ATTEMPT='1',
                        GITHUB_EVENT_NAME='schedule',PLAN_C_SOURCE='refs/heads/prototype',
                        PLAN_C_CANDIDATE=self.identity['commit']), \
             patch('ci_gate.candidate',return_value=self.identity), \
             patch('ci_gate.replay_mode',side_effect=replay), \
             patch('ci_gate.Path.read_text',return_value='known'), \
             patch('ci_gate.inventory',return_value={}), \
             self.assertRaisesRegex(ValueError,'different inventory'):
            main(self.path)
        self.assertCountEqual(called,['default','preview','browser','preview-no-map','browser-no-map'])

    def test_pair_from_old_checkout_and_edited_start_are_rejected(self):
        from suite import verify_process
        with self.assertRaisesRegex(ValueError,'candidate'):
            verify_process(self.path,'preview',dict(self.identity,commit='b'*40))
        self.save('started',dict(self.process,mode='default'))
        with self.assertRaisesRegex(ValueError,'metadata'):
            verify_process(self.path,'preview',self.identity)

    def test_failure_is_traceable_but_not_accepted_by_ci(self):
        from suite import verify_process
        self.save('process',dict(self.process,exit=1))
        self.assertEqual(verify_process(self.path,'preview',self.identity)['exit'],1)
        with self.assertRaisesRegex(ValueError,'job failed'):
            self.check()
        for fields in (dict(exit=False),dict(ended='2026-01-01T00:59:59Z')):
            self.save('process',dict(self.process,**fields))
            with self.assertRaisesRegex(ValueError,'interrupted'):
                self.check()
