#!/usr/bin/env python3
"""Operator lookup on the EduFlow EC2 host. Returns operational metadata, never message bodies."""
import argparse
import json
import subprocess
import uuid

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("execution_id",type=uuid.UUID,help="assistant turn ID or workflow run ID")
    args=parser.parse_args()
    identity=str(args.execution_id)
    sql=f"""
    select jsonb_build_object(
      'executions',coalesce((select jsonb_agg(to_jsonb(x)-'owner_user_id') from public.execution_resource_usage x where execution_id='{identity}'),'[]'),
      'spans',coalesce((select jsonb_agg(to_jsonb(x)-'owner_user_id' order by started_at) from public.execution_resource_spans x where execution_id='{identity}'),'[]'),
      'model_requests',coalesce((select jsonb_agg(to_jsonb(x) order by started_at) from
        (select request_id,surface,turn_id,run_id,node_id,provider,model,status,input_tokens,output_tokens,
          cache_read_tokens,cache_miss_tokens,cache_write_tokens,cost_amount,cost_currency,cost_source,started_at,finished_at,error_code
         from public.model_request_usage where (surface='assistant' and turn_id='{identity}')
           or (surface='workflow' and run_id='{identity}')) x),'[]'))
    """
    value=subprocess.check_output(["docker","exec","supabase_db_EduFlow","psql","-XqAt","-v","ON_ERROR_STOP=1",
                                   "-U","supabase_admin","-d","eduflow_p06_stage","-c",sql],text=True)
    data=json.loads(value)
    print(json.dumps(data,indent=2,ensure_ascii=False))
    if not data['executions']:
        raise SystemExit(1)
if __name__=="__main__":
    main()
