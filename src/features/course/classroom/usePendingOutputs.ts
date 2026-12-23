import {useEffect,useRef,useState} from "react";
import {readAccountData,updateAccountData} from "@/shared/browser/accountStore";
import type {OutputSnapshot} from "../learningPoints/outputSnapshot";

export type PendingOutput={
  run?:import("../learningPoints/runBinding").RunBinding;requestId:string;outputId:string;body:OutputSnapshot;sources:Record<string,string>;sourceVersions?:Record<string,number>;
};

/** Mounted inside an owner and release keyed panel. Only explicitly confirmed
 * snapshots enter the retry list. Never upload on mount or on reconnect. */
export function usePendingOutputs(owner:string,delivery:string,release:string) {
  const key=JSON.stringify(["pending-outputs",delivery,release]);
  const [items,setItems]=useState<PendingOutput[]>([]);
  const [warning,warn]=useState("");
  const generation=useRef(0);
  useEffect(()=>{
    const version=++generation.current;
    void readAccountData<PendingOutput[]>(owner,key).then(saved=>{
      if(version===generation.current && Array.isArray(saved))setItems(saved);
    }).catch(()=>{if(version===generation.current)warn("本机存储不可用，请保持页面打开直到保存成功。");});
    return ()=>{generation.current++;};
  },[owner,key]);
  async function change(id:string,pending?:PendingOutput) {
    const version=++generation.current;
    const apply=(rows:PendingOutput[]=[])=>pending
      ? rows.some(row=>row.requestId===id)?rows:[...rows,pending]
      : rows.filter(row=>row.requestId!==id);
    try {
      const next=await updateAccountData<PendingOutput[]>(owner,key,apply);
      if(version===generation.current){setItems(next);warn("");}
    } catch {
      if(version!==generation.current)return;
      setItems(apply);
      warn(pending?"本机存储不足，未同步版本仅保留到关闭页面前。":"本机记录未能清理，刷新后请核对同步状态。");
    }
  }
  return {items,warning,change};
}
