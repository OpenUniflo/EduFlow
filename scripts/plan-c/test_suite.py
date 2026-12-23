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

    def test_settings(self):
        self.assertFalse(settings('default')['EDUFLOW_PLAN_C_PREVIEW'])
        self.assertEqual(settings('preview')['VITE_SUPABASE_URL'], 'http://127.0.0.1:54321')
        with self.assertRaises(ValueError):
            settings('unknown')
