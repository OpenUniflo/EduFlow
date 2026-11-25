import json
import pytest
from eduflow_workflow.agent import execute_agent, validate_agent
from eduflow_workflow.contracts import ExecutionError
from eduflow_workflow.registry import OPERATIONS


def literal(value):
    return {"source":"literal","value":value}


def state(path):
    return {"source":"state","pointer":path,"onMissing":{"mode":"error"}}


def configured(tool="catalog", attempts=1):
    return {"config":{
        "providerRef":"provider","modelRef":"model","modelParameters":{},"allowedToolRefs":["catalog"],
        "prompt":{"messages":[{"role":"user","content":[{"type":"text","text":"Use the evidence."}]}]},
        "agent":{"steps":[
            {"id":"lookup","kind":"tool","toolRef":tool,"inputs":{},"attempts":attempts},
            {"id":"answer","kind":"model","inputs":{}},
            {"id":"conditional","kind":"tool","toolRef":tool,"inputs":{},
             "when":{"op":"eq","left":state("/answer/decision"),"right":literal("more")}},
        ],"outputs":{"answer":state("/answer/text")}},
    }}


@pytest.mark.parametrize(("ref","effect","attempts"),[("unlisted","read",1),("catalog","unknown",2),("catalog","write",2)])
def test_agent_rejects_unlisted_tools_and_retries_on_uncertain_effects(ref,effect,attempts):
    snapshot={"tools":[{"ref":"catalog","available":True,"sideEffect":effect}],"operations":OPERATIONS}
    with pytest.raises(ExecutionError,match="authorized|trusted read"):
        validate_agent(configured(ref,attempts),snapshot,True)


async def test_agent_skips_an_unneeded_tool_and_records_one_real_model_attempt():
    class Executor:
        env={"tools":[{"name":"Lookup","ref":"catalog"}]}
        calls=[]
        events=[]

        async def guard(self): pass
        def assert_no_secrets(self,value): pass
        def remaining(self): return 5

        async def tools(self,calls,refs,*,timeout_seconds,stage):
            self.calls.append(stage)
            return [{"content":[{"text":json.dumps({"fact":"evidence"})}]}]

        async def event(self,kind,payload):
            self.events.append((kind,payload))

        async def llm(self,node,resolved):
            assert node["config"]["allowedToolRefs"]==[]
            return {"text":"Grounded answer","decision":"finish"},{"inputTokens":12,"outputTokens":3}

    ex=Executor()
    value,usage=await execute_agent(ex,configured(),{})
    assert ex.calls==["lookup"]
    assert [kind for kind,_ in ex.events]==["node.attempt.started","node.attempt.completed"]
    assert usage=={"inputTokens":12,"outputTokens":3}
    assert value["answer"]=="Grounded answer"
