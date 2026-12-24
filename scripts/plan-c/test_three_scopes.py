"""Negative controls for reading isolated platform and two-class traces."""
import unittest
from copy import deepcopy
from evidence import SCOPES, digest
from three_scopes import verify, EVENTS, export_rows
from evidence import encode


def example():
    rows=[]
    for index,scope in enumerate(SCOPES):
        def version(i):
            return digest(f'scope-{index}-submission-{i}'.encode())
        def history_item(i,outcome,withdrawn=False):
            return dict(receipt=version(i),submittedAt=1000*i+index,status=outcome,withdrawn=withdrawn)
        pending,rejected,passed=(('submitted','needs_revision','accepted') if index else ('pending','failed','passed'))
        returned=history_item(1,rejected)
        histories=[[],[],[history_item(1,pending)],[returned],[history_item(2,pending),returned]]
        histories.extend([[history_item(2,passed,n==3),returned] for n in range(4)])
        for i,history in enumerate(histories):
            done=5<=i<=7
            latest=history[1 if i==8 else 0]['receipt'] if history else None
            actions=['now','now','quiet','now','quiet','done','done','done','now'] if not index else [
                'practice','practice','review','practice','review','none','none','none','practice']
            rows.append(dict(event=EVENTS[i],scope=scope,history=history,active=latest,
                             revision=version(0),round=1 if index else None,started=i!=0,
                             denominator=1,completed=int(done),action=actions[i],evidence=0,
                             completedAt=2500+index if done else None,recognizedAt=2800+index if done else None))
    return [deepcopy(rows[i+offset]) for i in range(9) for offset in (0,9,18)]


class ThreeScopeControls(unittest.TestCase):
    def test_export_omits_console_and_rejects_extra_fields(self):
        rows=example()
        def lines():
            return b'PASS private sample\n'+b'\n'.join(b'PLAN_C_SCOPE '+encode(r) for r in rows)
        self.assertEqual(export_rows(lines()),encode(rows))
        rows[0]['comment']='private'
        with self.assertRaisesRegex(ValueError,'measurement fields'):
            export_rows(lines())
        del rows[0]['comment']
        rows[6]['history'][0]['account']='private'
        with self.assertRaisesRegex(ValueError,'receipt fields'):
            export_rows(lines())


    def test_measured_clocks_are_independent(self):
        self.assertEqual(verify(example())['observations'],27)

    def test_missing_or_replaced_scope(self):
        rows=example()
        with self.assertRaises(ValueError):
            verify(rows[:-1])
        rows[5]=rows[4]
        with self.assertRaises(ValueError):
            verify(rows)

    def test_no_credit_or_history_drift(self):
        for i,changes in [(15,dict(recognizedAt=None)),(17,dict(denominator=2)),
                          (19,dict(recognizedAt=5000)),(24,dict(completed=1)),(26,dict(evidence=1)),
                          (5,dict(action='quiet')),(8,dict(active=None))]:
            rows=example()
            rows[i].update(changes)
            with self.subTest(step=i),self.assertRaises(ValueError):
                verify(rows)
