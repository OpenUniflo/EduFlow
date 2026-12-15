"""Authenticated, internal-only compiler/catalog boundary."""
import copy
import hmac
import json
import os
from fastapi import FastAPI, Request, HTTPException
from .compiler import compile_definition, envelope, validate_structure
from .contracts import ExecutionError, VERSION, digest, validate_value, canonical, bind, DEPENDENCY_MANIFEST
from .registry import Registry, HARD_LIMITS, OPERATIONS, requested_variable_environment, restore_frozen_environment
from .references import resolve_definition_references, frozen_references_from_snapshot, authorize_frozen_references, current_reference_snapshot, environment_for
from .tools import discover
from .credentials import assert_no_secrets
from .support import stategraph_support

registry=Registry()
app=FastAPI(docs_url=None,redoc_url=None,openapi_url=None)

def refresh():
    path=os.environ.get("WORKFLOW_ENVIRONMENTS_FILE")
    if os.environ.get('WORKFLOW_DEPLOYMENT_MODE') == 'hosted':
        import time
        if time.monotonic() - getattr(registry, '_refreshed_at', -100) >= 5:
            from .operations import assert_hosted_configuration
            assert_hosted_configuration()
            new=Registry(); registry.environments=new.environments
            registry._refreshed_at=time.monotonic()
        return
    if not path: return
    from pathlib import Path
    catalog=os.environ.get("WORKFLOW_CATALOG_FILE")
    stamp=(Path(path).stat().st_mtime_ns,Path(catalog).stat().st_mtime_ns if catalog and Path(catalog).exists() else 0)
    if getattr(registry,"_file_stamp",None)!=stamp:
        new=Registry(); registry.environments=new.environments
    registry._file_stamp=stamp


@app.middleware("http")
async def authenticate(request:Request,call_next):
    token=os.environ.get("WORKFLOW_INTERNAL_TOKEN")
    if not token or not hmac.compare_digest(request.headers.get("authorization",""),"Bearer "+token):
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=401,content={"error":{"code":"UNAUTHORIZED","message":"Service identity required"}})
    if int(request.headers.get("content-length","0"))>2097152:
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=413,content={"error":{"code":"PAYLOAD_TOO_LARGE","message":"Request exceeds limit"}})
    refresh()
    return await call_next(request)

@app.exception_handler(ExecutionError)
async def execution_error(request,error):
    from fastapi.responses import JSONResponse
    return JSONResponse(status_code=422,content={"error":error.dto()})

@app.exception_handler(404)
async def unknown_route(request, error):
    from fastapi.responses import JSONResponse
    return JSONResponse(status_code=404,content={"error":{"code":"UNKNOWN_INTERNAL_ROUTE","message":"Internal service route is unavailable"},"path":request.scope.get('path'),"rootPath":request.scope.get('root_path')})

@app.get("/health")
async def health(): return {"status":"ok","protocolVersion":"1","compilerVersion":VERSION}

@app.get("/ready")
async def ready():
    from .operations import readiness
    from fastapi.responses import JSONResponse
    result = await readiness()
    return JSONResponse(status_code=200 if result["status"]=="ready" else 503,content=result)

@app.get("/v1/cache-info")
async def worker_cache_info():
    from pathlib import Path
    path=os.environ.get("WORKFLOW_CACHE_INFO_FILE")
    if not path and os.environ.get("WORKFLOW_CATALOG_FILE"): path=os.environ["WORKFLOW_CATALOG_FILE"]+".cache-info.json"
    if not path: return {"available":False}
    try: payload=json.loads(Path(path).read_text())
    except (OSError,ValueError): return {"available":False}
    if payload.get("executorDigest")!=DEPENDENCY_MANIFEST["executorDigest"]: return {"available":False}
    counters=payload.get("cacheInfo",{})
    if any(not isinstance(counters.get(key),int) or isinstance(counters.get(key),bool) or counters[key]<0 for key in ("hits","misses","maxsize","currsize")): return {"available":False}
    return {"available":True,"source":"worker","cacheInfo":{key:counters[key] for key in ("hits","misses","maxsize","currsize")},"observedAt":payload.get("observedAt"),"processId":payload.get("processId"),"executorDigest":payload["executorDigest"]}

_OPERATION_LABELS = {
    "core.identity": "原样传递",
    "core.add": "数字相加",
    "core.concat": "文本连接",
    "core.message": "构建对话消息",
    "core.record": "组合字段",
    "core.firstDefined": "选择第一个非空对象",
    "core.decodeObject": "解析 JSON 对象",
    "core.reopenTextFields": "清空指定文本字段",
}

@app.get("/capabilities")
async def capabilities():
    operations = {
        ref: {**contract, "label": _OPERATION_LABELS.get(ref, ref)}
        for ref, contract in registry.operations.items()
    }
    return {"protocolVersion":"1","nodes":registry.nodes,"operations":operations,"features":["serial","bounded-loop","live","polling"],"limits":HARD_LIMITS,"dependencyManifest":DEPENDENCY_MANIFEST,"stategraph":stategraph_support()}

@app.post("/v1/catalog")
async def catalog(body:dict):
    owner=body["ownerId"]
    envs=[env for env in registry.environments if registry.environment_allowed(env,owner)]
    variable_environment_id=requested_variable_environment(body)
    if body.get("environmentRef"):
        env=registry.environment(body["environmentRef"],owner,variable_environment_id)
        return {"items":registry.public_tools(env),"nextCursor":None,"environment":registry.public_environment(env)}
    return {"items":[registry.public_environment(registry.environment(env["ref"],owner,variable_environment_id)) for env in envs]}

@app.post("/v1/discover")
async def discovery(body:dict):
    env=registry.environment(body["environmentRef"],body["ownerId"],requested_variable_environment(body))
    try:
        tools=await discover(registry,env,body["connectorRef"],include_all=True)
    except ExecutionError:
        raise
    except Exception:
        raise ExecutionError("CONNECTOR_UNAVAILABLE","MCP connector cannot be reached","infrastructure",effect="none") from None
    path=os.environ.get("WORKFLOW_CATALOG_FILE")
    if os.environ.get('WORKFLOW_DEPLOYMENT_MODE') == 'hosted':
        from .storage import Storage
        from .extensions import save_discovered_catalog
        connector=next(c for c in env['connectors'] if c['ref']==body['connectorRef'])
        await save_discovered_catalog(Storage(os.environ['WORKFLOW_DATABASE_URL']),env['ref']+':'+connector['ref'],connector,tools)
        registry._refreshed_at=-100
        refresh();env=registry.environment(env['ref'],body['ownerId'])
    elif path:
        from pathlib import Path
        from .extensions import connector_cache_digest
        connector=next(c for c in env["connectors"] if c["ref"]==body["connectorRef"])
        catalog=json.loads(Path(path).read_text()) if Path(path).exists() else {}
        catalog[env["ref"]+":"+connector["ref"]]={"connectorDigest":connector_cache_digest(connector),"tools":tools}
        temporary=Path(path+".tmp");temporary.write_text(json.dumps(catalog));temporary.replace(path)
        # Reload so all process roles observe the same catalog revision.
        refresh();env=registry.environment(body["environmentRef"],body["ownerId"])
    connector=next((c for c in env["connectors"] if c["ref"]==body["connectorRef"]),None)
    return {"items":registry.public_tools(env),"nextCursor":None,"environment":registry.public_environment(env),"discoveredToolNames":list(connector.get("discoveredToolNames") or []) if connector else []}

def enforce_owned_model_references(definition, owner):
    nodes = definition.get("nodes")
    for node in nodes if isinstance(nodes, list) else []:
        if not isinstance(node, dict) or not isinstance(config := node.get("config"), dict):
            continue
        if node.get("type") == "core.llm" and (provider_ref := config.get("providerRef")):
            parts = provider_ref.split(":") if isinstance(provider_ref, str) else []
            is_owned = (
                len(parts) == 4 and parts[0] == "p4" and bool(parts[1])
                and (not owner or parts[1] == owner) and bool(parts[2]) and parts[3].isdigit()
            )
            if not is_owned:
                raise ExecutionError(
                    "WORKFLOW_MODEL_CONNECTION_REQUIRED",
                    "Choose a model from your own Resource Center connections.",
                    "auth",
                )
        if node.get("type") == "core.subgraph" and isinstance(config.get("graph"), dict):
            enforce_owned_model_references(config["graph"], owner)


@app.post("/v1/document")
async def document(body:dict):
    definition=body["definition"]; envelope(definition)
    result=validate_structure(definition,registry.nodes,OPERATIONS)
    from .node_responsibilities import enforce_responsibilities, responsibility_issues
    if body.get("admission") in ("save", "template-package"):
        enforce_owned_model_references(definition, body.get("ownerId"))
        references=None
        from .references import REFERENCE_VERSION, ReferenceSet, has_references
        if body.get("admission") == "save" and body.get("ownerId") and has_references(definition):
            from .storage import Storage
            if os.environ.get("WORKFLOW_DATABASE_URL"):
                resolved=await Storage(os.environ["WORKFLOW_DATABASE_URL"]).call("workflow_reference_resolve",body["ownerId"],definition)
                references=ReferenceSet.from_snapshot({
                    "version":REFERENCE_VERSION,"root":resolved.get("root",{}),"rootEnvironmentRef":body.get("environmentRef") or "local",
                    "targets":resolved["targets"],"environments":[],
                })
        issues=enforce_responsibilities(definition,references)
    else:
        issues=responsibility_issues(definition)
    return {"definitionHash":digest(definition),"structuralValidity":result["valid"],
            "diagnostics":[*result["diagnostics"],*({**item,"severity":"warning"} for item in issues)]}

@app.post("/v1/hash")
async def hash_value(body:dict): return {"digest":digest(body["value"])}

@app.post("/v1/validate")
async def validation(body:dict):
    # Authorization is always fresh. This endpoint performs no save, enqueue,
    # provider construction, model invocation, discovery or tool execution.
    variable_environment_id=requested_variable_environment(body)
    env=environment_for(registry,body["environmentRef"],body["ownerId"],variable_environment_id)
    definition=body["definition"]
    assert_no_secrets(definition,env)
    snapshot=registry.snapshot(env)
    structure=validate_structure(definition,registry.nodes,OPERATIONS)
    diagnostics=[{**item,"scope":"definition"} for item in structure["diagnostics"]]
    result=structure
    references=None
    environment_ready=False
    if structure["valid"]:
        from .storage import Storage
        storage=Storage(os.environ["WORKFLOW_DATABASE_URL"]) if os.environ.get("WORKFLOW_DATABASE_URL") else None
        references=await resolve_definition_references(storage,registry,body["ownerId"],definition,env["ref"],variable_environment_id)
        from .node_responsibilities import enforce_responsibilities
        enforce_responsibilities(definition,references)
        result=compile_definition(definition,snapshot,references)
        if references is not None:
            snapshot={**snapshot,"workflowReferences":references}
        # Authoring warnings are already reported by structure validation; only
        # blocking environment diagnostics decide readiness.
        diagnostics.extend({**item,"scope":"environment"} for item in result["diagnostics"] if item.get("severity","error")=="error")
        for node in definition["nodes"]:
            if node["type"]=="core.llm":
                config=node["config"]
                if not any(p["ref"]==config["providerRef"] and config["modelRef"] in p["modelRefs"] and (not p.get("secretRef") or p["secretRef"].startswith("vault:") or os.environ.get(p["secretRef"])) for p in env["providers"]):
                    diagnostics.append({"code":"MODEL_UNAVAILABLE","severity":"error","scope":"environment","nodeId":node["id"],"pointer":"/nodes/"+node["id"]+"/config/modelRef","message":"Model or credential reference unavailable"})
        for key,limit in env["limits"].items():
            if definition["policy"].get(key,0)>limit:
                diagnostics.append({"code":"POLICY_LIMIT_EXCEEDED","severity":"error","scope":"environment","pointer":"/policy/"+key,"message":"Environment limit exceeded"})
        environment_ready=not any(item["scope"]=="environment" and item.get("severity","error")=="error" for item in diagnostics)
    input_check="unchecked"
    if "input" in body and structure["valid"]:
        input_check=True
        try:
            assert_no_secrets(body["input"],env)
            validate_value(definition["inputSchema"],body["input"],"INVALID_RUN_INPUT")
            state={**copy.deepcopy(definition["state"]["initial"]),**bind(definition["state"]["inputBindings"],body["input"],{})}
            validate_value(definition["state"]["schema"],state,"INVALID_INITIAL_STATE")
            if len(canonical(body["input"]))>definition["policy"]["maxInputBytes"]: raise ExecutionError("INPUT_TOO_LARGE","Input exceeds budget","policy")
            if len(canonical(state))>definition["policy"]["maxStateBytes"]: raise ExecutionError("STATE_TOO_LARGE","Initial state exceeds budget","policy")
        except ExecutionError as error:
            input_check=False
            diagnostic={"code":error.code,"severity":"error","scope":"definition" if error.code=="INVALID_INITIAL_STATE" else "input","message":str(error)}
            if error.pointer is not None: diagnostic["pointer"]=("/state/initial" if error.code=="INVALID_INITIAL_STATE" else "")+error.pointer
            diagnostics.append(diagnostic)
    valid=structure["valid"] and environment_ready and input_check is not False
    return {**result,"valid":valid,"diagnostics":diagnostics,"checks":{"structure":structure["valid"],"environment":environment_ready,"input":input_check},"environmentReadiness":"ready" if environment_ready else "not_ready","environmentRevision":env["revision"],"variableEnvironment":env.get("variableEnvironment"),"variableEnvironmentId":env.get("variableEnvironmentId"),"registrySnapshot":snapshot,**({"definitionHash":digest(definition)} if structure["valid"] else {})}

_node_test_slots=None
@app.post("/v1/test-node")
async def node_test(body:dict):
    import asyncio
    from .node_test import test_node
    global _node_test_slots
    if _node_test_slots is None: _node_test_slots=asyncio.Semaphore(2)
    if _node_test_slots.locked(): raise HTTPException(429,"Node test capacity reached")
    async with _node_test_slots:
        return await test_node(body,registry)


@app.post('/v1/resume-validate')
async def resume_validation(body:dict):
    from .interrupts import validate_resume
    from .storage import Storage
    thread=body['thread']; snapshot=thread['snapshot']; definition=body['definition']
    variable_environment_id=snapshot['registry_snapshot'].get('variableEnvironmentId') if isinstance(snapshot.get('registry_snapshot'),dict) else None
    env=environment_for(registry,snapshot['environment_ref'],body['ownerId'],variable_environment_id)
    # Ordinary workspace values and the variable environment selection are frozen;
    # authorization/catalog identity stays fresh.
    restore_frozen_environment(env,snapshot['registry_snapshot'])
    references=frozen_references_from_snapshot(snapshot.get('registry_snapshot'))
    storage=Storage(os.environ["WORKFLOW_DATABASE_URL"]) if os.environ.get("WORKFLOW_DATABASE_URL") else None
    current_environments=await authorize_frozen_references(storage,registry,body['ownerId'],references,env['ref'],variable_environment_id)
    current_references=current_reference_snapshot(references,current_environments) if references is not None else None
    result=compile_definition(definition,registry.snapshot(env,admitted=snapshot['registry_snapshot']),current_references)
    if not result['valid'] or result['compileFingerprint']!=snapshot['compile_fingerprint'] or env['revision']!=snapshot['environment_revision']:
        raise ExecutionError('COMPILE_FINGERPRINT_CHANGED','Frozen checkpoint executor or authorization has changed')
    await assert_checkpoints(thread)
    validate_resume(definition,thread,body['responses'],env,references)
    return {'valid':True}


async def assert_checkpoints(thread):
    from psycopg.errors import ConnectionTimeout
    from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
    from psycopg.rows import dict_row
    from .storage import open_connection
    try:
        connection=await open_connection(os.environ['WORKFLOW_DATABASE_URL'],connect_timeout=5, tcp_user_timeout=20000,autocommit=True,row_factory=dict_row,options='-c search_path=workflow_checkpoints -c statement_timeout=15000 -c lock_timeout=3000')
    except ConnectionTimeout:
        raise ExecutionError('CHECKPOINT_TEMPORARILY_UNAVAILABLE','暂时无法读取检查点，请重试这次回应。','infrastructure',retryable=True,effect='none') from None
    async with connection:
        saver=AsyncPostgresSaver(connection)
        root=await saver.aget_tuple({'configurable':{'thread_id':str(thread['thread_id']),'checkpoint_ns':'','checkpoint_id':thread['checkpoint_id']}})
        if root is None: raise ExecutionError('CHECKPOINT_MISSING','The persisted root checkpoint is missing; execution was not restarted')
        for item in thread.get('interrupts',[]):
            ns=item.get('namespace',''); ns=ns.rsplit('|',1)[0] if '|' in ns else ''
            if not ns or not item.get('checkpointId'): continue
            scoped=await saver.aget_tuple({'configurable':{'thread_id':str(thread['thread_id']),'checkpoint_ns':ns,'checkpoint_id':item['checkpointId']}})
            if scoped is None: raise ExecutionError('CHECKPOINT_MISSING','The persisted subgraph checkpoint is missing; execution was not restarted')


@app.post('/v1/extensions')
async def extensions(body:dict):
    from .extensions import catalog_operation
    return await catalog_operation(body,registry)

@app.post('/v1/p5')
async def p5_operation(body:dict):
    from .session_memory_history import operation
    try:return await operation(body,registry)
    except ExecutionError:raise
    except Exception as error:
        code=getattr(getattr(error,'diag',None),'message_primary','')
        allowed={'CHECKPOINT_MISSING','NOT_FOUND','THREAD_STATE_CONFLICT','IDEMPOTENCY_CONFLICT','WORKFLOW_ARCHIVED','THREAD_QUOTA_EXCEEDED','RUN_QUOTA_EXCEEDED','ROUND_BUDGET_EXCEEDED','LEASE_LOST','MEMORY_VERSION_CONFLICT'}
        raise ExecutionError(code if code in allowed else 'P5_OPERATION_FAILED','The operation could not be completed safely','validation' if code in allowed else 'infrastructure',effect='none') from None
