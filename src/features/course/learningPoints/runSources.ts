import {stableJson} from "../classroom/assessment.js";
import type {PracticeRun} from "../classroom/model.js";
import {matchesSource,type OutputReference} from "./outputContract.js";
import type {OutputVersion} from "./outputSnapshot.js";

/** Only the snapshots recorded at launch can explain an earlier run. The
 * caller reads them under the current user's delivery and release scope.
 * The save transaction checks access again before persisting the links. */
export async function resolveRunSources(
  run: Pick<PracticeRun,"input"|"outputInputs">,
  references: readonly OutputReference[],
  read: (id:string)=>Promise<OutputVersion | undefined>,
  delivery?:string,
) {
  const originals=run.outputInputs ?? {};
  const input=run.input;
  const invalid=()=>new Error("无法核对此次运行的来源版本，请重新选择成果并运行。");
  if(Object.keys(originals).some(key=>!references.some(link=>link.input===key))) throw invalid();
  const reads=new Map<string,Promise<OutputVersion | undefined>>();
  const sources:Record<string,string>={};
  const versions:Record<string,number>={};
  for(const link of references){
    const key=link.input;
    const id=Object.prototype.hasOwnProperty.call(originals,key) ? originals[key] : undefined;
    if(id===undefined && !link.required)continue;
    if(typeof id!=="string" || !id)throw invalid();
    const lookup=reads.get(id) ?? read(id);
    reads.set(id,lookup);
    const row=await lookup;
    if(!row?.body || row.id!==id || !matchesSource(link,row,delivery))throw invalid();
    // A workflow copy supplies the execution definition, not a data field.
    // The server checks the exact copy ID against the consuming delivery.
    if(row.body.type==="workflow"){
      if(key!=="workflow")throw invalid();
      sources[key]=id;
      versions[key]=row.version;
      continue;
    }
    if(!input || typeof input!=="object" || Array.isArray(input) || !Object.prototype.hasOwnProperty.call(input,key) ||
      stableJson(input[key])!==stableJson(row.body.value))throw invalid();
    sources[key]=id;
    versions[key]=row.version;
  }
  return {sources,versions};
}
