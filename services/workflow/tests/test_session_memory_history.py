"""Meaningful P5 boundaries; Live SQL and browser acceptance remain independent."""
import pytest
from langchain_core.messages import AIMessageChunk
from eduflow_workflow.session_memory_history import stream_model,namespace,validate_request,scope_definition,HistorySaver
from eduflow_workflow.contracts import ExecutionError
from test_runtime import execution
from test_contracts import sample

class Model:
    def __init__(self,chunks,fail=False):self.chunks=chunks;self.fail=fail
    async def astream(self,messages,**options):
        for text in self.chunks:yield AIMessageChunk(content=text,id='message')
        if self.fail:raise RuntimeError('controlled provider failure')
        yield AIMessageChunk(content='',id='message',response_metadata={'finish_reason':'stop'})

async def test_real_sdk_chunks_accumulate_and_end_snapshot_stays_bounded():
    run=execution();text='x'*20000
    response=await stream_model(run,Model([text[:10000],text[10000:]]),[])
    assert response.content==text
    deltas=[p for k,p in run.storage.events if k=='node.output.delta']
    end=[p for k,p in run.storage.events if k=='node.output.end'][-1]
    assert ''.join(p['text'] for p in deltas)==text
    assert end['finalFromStep'] and len(str(end))<1000
    assert len({p['streamId'] for p in deltas})==1

async def test_split_secret_never_enters_published_delta(monkeypatch):
    run=execution();secret='sensitive-managed-token-0001'
    run.env['providers']=[{'ref':'test','secretRef':'WORKFLOW_P5_TEST_SECRET'}]
    monkeypatch.setenv('WORKFLOW_P5_TEST_SECRET',secret)
    with pytest.raises(ExecutionError) as caught:await stream_model(run,Model(['prefix '+secret[:9],secret[9:]]),[])
    assert caught.value.code=='SECRET_IN_EXECUTION_DATA'
    assert secret not in str(run.storage.events)
    assert secret[:9] not in str(run.storage.events)

async def test_failed_stream_is_explicitly_interrupted_and_no_computed_end():
    run=execution()
    with pytest.raises(RuntimeError):await stream_model(run,Model(['part'*200],True),[])
    ends=[p for k,p in run.storage.events if k=='node.output.end']
    assert ends[-1]['status']=='interrupted' and not any(e['status']=='computed' for e in ends)

@pytest.mark.parametrize('body,reason,code',[
    ('unfinished','length','MODEL_OUTPUT_TRUNCATED'),
    ('','length','MODEL_OUTPUT_TRUNCATED'),
    ('','stop','EMPTY_MODEL_RESPONSE'),
    ('   ','stop','EMPTY_MODEL_RESPONSE'),
    ('blocked','content_filter','MODEL_RESPONSE_INCOMPLETE'),
    ('partial',None,'MODEL_RESPONSE_INCOMPLETE'),
])
async def test_incomplete_sdk_response_cannot_be_computed_or_committed(body,reason,code):
    class FinishedModel:
        async def astream(self,messages,**options):
            yield AIMessageChunk(content=body,id='message',response_metadata={'finish_reason':reason})
    run=execution()
    with pytest.raises(ExecutionError) as caught:await stream_model(run,FinishedModel(),[])
    assert caught.value.code==code
    assert not run.storage.completed and run.state_version==0
    ends=[p for k,p in run.storage.events if k=='node.output.end']
    assert ends[-1]['status']=='interrupted' and not any(e['status']=='computed' for e in ends)

async def test_valid_sdk_tool_call_may_have_no_visible_text():
    class ToolModel:
        async def astream(self,messages,**options):
            yield AIMessageChunk(content='',id='message',tool_call_chunks=[{'name':'lookup','args':'{"value":1}','id':'call-1','index':0}],response_metadata={'finish_reason':'tool_calls'})
    run=execution();response=await stream_model(run,ToolModel(),[])
    assert response.tool_calls[0]['args']=={'value':1}
    assert [p for k,p in run.storage.events if k=='node.output.end'][-1]['status']=='computed'

async def test_stream_output_limit_stops_before_unbounded_publication():
    run=execution()
    with pytest.raises(ExecutionError) as caught:await stream_model(run,Model(['x'*65537]),[])
    assert caught.value.code=='MODEL_OUTPUT_TOO_LARGE'
    assert not any(k=='node.output.delta' for k,p in run.storage.events)

@pytest.mark.parametrize('body',[{}, {'ownerId':'a','action':'prepare','threadId':'bad','checkpointId':'x','idempotencyKey':'k'}, {'ownerId':'a','action':'threads','workflowId':'x','privilege':'admin'}])
def test_p5_request_rejects_forged_fields_or_invalid_ids(body):
    with pytest.raises(ExecutionError):validate_request(body)

def test_namespace_isolates_owner_environment_and_shared_vs_workflow():
    common=('a','production','workflow')
    private=namespace(*common,'workflow','prefs')
    assert private!=namespace('b','production','workflow','workflow','prefs')
    assert private!=namespace('a','test','workflow','workflow','prefs')
    assert private!=namespace(*common,'shared','prefs')
    assert namespace('a','env.name','w','shared','x')!=namespace('a','env','w','shared','x')

def test_history_version_policy_matches_product_coordinator():
    # Official default strings cannot be mixed with already persisted integer channels.
    assert HistorySaver.get_next_version(None,4,None)==5

def test_scope_projection_does_not_accept_a_non_subgraph_namespace():
    with pytest.raises(ExecutionError):scope_definition(sample(),'eduflow_node_0:forged')

async def test_history_reads_one_exact_child_checkpoint(monkeypatch):
    from contextlib import asynccontextmanager
    from types import SimpleNamespace
    import eduflow_workflow.session_memory_history as history
    from eduflow_workflow.compiler import encode_state

    root=sample()
    child=sample()
    root['nodes'][1].update(type='core.subgraph',config={'graph':child})
    call_id=root['nodes'][1]['id']
    node_index=sorted(node['id'] for node in root['nodes']).index(call_id)
    ns=f'eduflow_node_{node_index}:invocation'
    thread_id='00000000-0000-4000-8000-000000000001'
    state=child['state']['initial']

    async def owned_thread(owner,thread,registry,*,allow_stale):
        assert (owner,thread,allow_stale)==('owner',thread_id,True)
        return {'thread':{'thread_id':thread_id,'snapshot':{}},'definition':root},{'providers':[],'tools':[],'connectors':[]},True

    class Saver:
        def __init__(self,conn):pass

        async def aget_tuple(self,config):
            value=config['configurable']
            assert value['thread_id']==thread_id and value['checkpoint_ns']==ns
            if value['checkpoint_id']!='waiting':
                return None
            return SimpleNamespace(config=config,checkpoint={'channel_values':encode_state(child,state),'ts':'waiting-ts'},metadata={'step':3},parent_config=None)

    class Connection:
        async def execute(self,*_):return self
        async def fetchall(self):return [{'checkpoint_ns':ns}]

    @asynccontextmanager
    async def connection():yield Connection()

    monkeypatch.setenv('WORKFLOW_DATABASE_URL','postgresql://unused')
    monkeypatch.setattr(history,'load',owned_thread)
    monkeypatch.setattr(history,'HistorySaver',Saver)
    monkeypatch.setattr(history,'connection',connection)
    request={'ownerId':'owner','action':'history','threadId':thread_id,'namespace':ns,'graphPath':[call_id],'checkpointId':'waiting'}
    result=await history.operation(request,None)
    assert result['nextCursor'] is None
    assert [(item['checkpointId'],item['state']) for item in result['items']]==[('waiting',state)]
    with pytest.raises(ExecutionError) as error:
        await history.operation({**request,'checkpointId':'missing'},None)
    assert error.value.code=='CHECKPOINT_MISSING'
    with pytest.raises(ExecutionError):
        validate_request({**request,'before':'previous'})

@pytest.mark.asyncio
async def test_thread_list_marks_stale_compile_fingerprint_as_read_only(monkeypatch):
    from datetime import datetime, timezone
    from eduflow_workflow.compiler import compile_definition
    from eduflow_workflow.registry import Registry
    import eduflow_workflow.session_memory_history as history
    import eduflow_workflow.storage as storage_module

    definition=sample();registry=Registry({"environments":[{"ref":"test-env","name":"Test","ownerIds":["test-user"]}]})
    env=registry.environment("test-env","test-user")
    current=compile_definition(definition,registry.snapshot(env))["compileFingerprint"]
    thread={"thread_id":"00000000-0000-4000-8000-000000000001","current_run_id":"run","checkpoint_id":"cp","status":"closed","round_number":1,"state":{},"updated_at":datetime.now(timezone.utc).isoformat()}
    read={"thread":{**thread,"snapshot":{"environment_ref":"test-env","registry_snapshot":{},"compile_fingerprint":current}},"definition":definition,"run":{"status":"success"},"archived":False}
    class FakeStorage:
        def __init__(self,*args,**kwargs):pass
        async def call(self,operation,*args):
            if operation=="p5_read" and args[1]=="threads":return [{**thread,"snapshot":{}}]
            if operation=="p5_read" and args[1]=="thread":return read
            raise AssertionError(operation)
    monkeypatch.setattr(storage_module,"Storage",FakeStorage)
    monkeypatch.setenv("WORKFLOW_DATABASE_URL","postgresql://unused")
    monkeypatch.setattr(registry,"environment",lambda *args,**kwargs: env)
    live=await history.operation({"ownerId":"test-user","action":"threads","workflowId":"w"},registry)
    assert live["items"][0]["resumable"] is True
    stale={**read,"thread":{**read["thread"],"snapshot":{**read["thread"]["snapshot"],"compile_fingerprint":"stale"}}}
    class StaleStorage(FakeStorage):
        async def call(self,operation,*args):
            if operation=="p5_read" and args[1]=="threads":return [{**thread,"snapshot":{}}]
            if operation=="p5_read" and args[1]=="thread":return stale
            raise AssertionError(operation)
    monkeypatch.setattr(storage_module,"Storage",StaleStorage)
    blocked=await history.operation({"ownerId":"test-user","action":"threads","workflowId":"w"},registry)
    assert blocked["items"][0]["resumable"] is False
    assert blocked["items"][0]["blockedCode"]=="COMPILE_FINGERPRINT_CHANGED"
    _,_,eligible=await history.load("test-user",thread["thread_id"],registry,allow_stale=True)
    assert eligible is False
    with pytest.raises(ExecutionError) as error:
        await history.load("test-user",thread["thread_id"],registry)
    assert error.value.code=="COMPILE_FINGERPRINT_CHANGED"


async def test_configurable_custom_progress_uses_actual_sdk_execution():
    d=sample();d['nodes'][1].update(type='core.progress',config={'message':'阶段处理完成','percent':35},inputs={},writes={'value':'/percent'})
    run=execution(d)
    assert await run.run_graph()=={'value':35}
    assert len(run.storage.completed)==3

@pytest.mark.skipif(__import__('os').environ.get('WORKFLOW_TEST_LOCAL_DB')!='1',reason='Explicit Local DB opt-in')
async def test_store_ttl_is_invisible_before_watchdog_and_cas_restarts_at_zero():
    import json,uuid
    from pathlib import Path
    from eduflow_workflow.session_memory_history import connection,memory_get,memory_write,expire_memory
    from langgraph.store.postgres.aio import AsyncPostgresStore
    settings=json.loads(Path('.acceptance/workflow-v2-m1/runtime-private.json').read_text())
    ns=namespace(str(uuid.uuid4()),'ttl-test','rollback-only','workflow','test')
    async with connection(settings['databaseUrl']) as conn:
        async with conn.transaction() as txn:
            await AsyncPostgresStore(conn).aput(ns,'expired',{'version':3,'data':False,'deleted':False},ttl=1)
            await conn.execute("update workflow_memory.store set expires_at=now()-interval '1 second' where prefix=%s",('.'.join(ns),))
            assert await memory_get(conn,ns,'expired')=={'found':False,'value':None,'version':0}
            assert (await memory_write(conn,ns,'expired',0,0,'put',1))['version']==1
            await conn.execute("update workflow_memory.store set expires_at=now()-interval '1 second' where prefix=%s",('.'.join(ns),))
            await expire_memory(conn,ns)
            assert await AsyncPostgresStore(conn).asearch(ns,refresh_ttl=False)==[]
            txn.force_rollback=True
