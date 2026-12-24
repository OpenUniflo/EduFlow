from copy import deepcopy
import unittest

from discover import catalog, compare, service, sql_hints, rpc_links, relation_links


class DiscoveryTest(unittest.TestCase):
    def test_service(self):
        rows = list(service('worker.py', """
@app.post('/start')
async def start(ctx):
    await ctx.call("queue", "private payload")
    await ctx.execute("delete from workflow_memory.store where id=%s", (ctx.id,))
    await ctx.execute(f"select {name}()")
    ctx.json_request("/rest/v1/rpc/finish", {})
    if ctx.allowed:
        return True
"""))
        self.assertEqual([(k,r['kind'],r['value']) for k,r in rows], [
            ('entries','route','/start'), ('access','call','queue'),
            ('access','execute','workflow_memory.store'), ('access','execute',None),
            ('access','json_request','/rest/v1/rpc/finish'), ('decisions','If',None)])
        self.assertNotIn('private payload',str(rows))

    def test_catalog_preserves_long_identifiers(self):
        base = 'public|constraint|'+'a'*64
        line = base+'one|'+'1'*64
        with self.assertRaisesRegex(ValueError,'duplicate'):
            catalog(line+'\n'+line)
        with self.assertRaisesRegex(ValueError,'incomplete'):
            catalog(line+'\n'+base+'two|'+'1'*64)

    def test_catalog_join_retains_unknowns_and_wrong_schema(self):
        record = dict(file='api/access.ts',line=2,owner='write',kind='rpc',fingerprint='entry',
                      alternatives=['save','privateOnly'],unresolved=True)
        procedures = [dict(schema=schema,kind='routine',name=name) for schema,name in
                      [('public','save(text)'), ('public','save(uuid)'), ('private','privateOnly()')]]
        rows = list(rpc_links([record],procedures))
        self.assertEqual([(r['target'],r['signatures']) for r in rows],
                         [('save',['save(text)','save(uuid)']), ('privateOnly',[]), (None,[])])

    def test_omissions_and_extras(self):
        baseline = dict(candidate='pinned',groups={
            'links':[dict(kind='dynamic',target='module.ts')],
            'decisions':[dict(kind='BinaryExpression',value=['role'])],
            'access':[r for k,r in service('worker.py','cursor.execute("delete from demo")') if k=='access'],
            'sql':list(sql_hints('migration.sql','insert into demo(a) values(1)'))})
        for group in baseline['groups']:
            with self.subTest(group=group):
                report = deepcopy(baseline)
                self.assertTrue(report['groups'][group])
                value = report['groups'][group].pop()
                with self.assertRaisesRegex(ValueError,group+': 1 missing'):
                    compare(baseline,report)
                report['groups'][group].extend([value,value])
                with self.assertRaisesRegex(ValueError,group+': 0 missing, 1 extra'):
                    compare(baseline,report)
                report['groups'][group].pop()
                compare(baseline,report)

    def test_relation_names_do_not_hide_unresolved_branches(self):
        reads = [dict(file='example.ts',line=1,operation='select',fingerprint='op',
                      tables=['current','history','missing'],unresolved=True)]
        objects = [dict(schema=schema,kind=kind,name=name,fingerprint=name+'-definition')
                   for schema,kind,name in [('public','table','current'),('public','view','history'),
                                            ('public','routine','missing'),('private','table','missing')]]
        rows = list(relation_links(reads,objects))
        self.assertEqual([(r['target'],r['kind']) for r in rows],
                         [('current','table'),('history','view'),('missing',None),(None,None)])
        self.assertEqual(rows[1]['definition'],'history-definition')
