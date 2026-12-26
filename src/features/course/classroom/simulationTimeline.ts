import type {SimulationFacts} from "./courseSimulation";

type Times=Record<string,number|undefined>;
export type SimulationTimeline={
  step?:number;issued?:number;
  readings?:Times;paths?:Times;submitted?:Times;reviewed?:Times;
};

// Logical steps belong to the current preview, never to an account or to
// wall-clock time. A missing entry conveys no evidence of when it happened.
export const initialScenario=():SimulationFacts=>({timeline:{issued:0,step:0}});

export function simulationDate(step?:number) {
  return step!==undefined && Number.isSafeInteger(step) && step>=0 && step<=8640000000000000
    ? new Date(step).toISOString() : "";
}

export function simulateActivity(facts:SimulationFacts,activity:"readings"|"paths",id:string,done:boolean) {
  const timeline=facts.timeline;
  const step=(timeline?.step??0)+1;
  return {...timeline,step,[activity]:{...timeline?.[activity],[id]:done?step:undefined}};
}

export function simulateReceipt(facts:SimulationFacts,id:string,status:NonNullable<SimulationFacts["tasks"]>[string]){
  const timeline=facts.timeline;
  let step=(timeline?.step??0)+1;
  const review=status==="accepted" || status==="needs_revision";
  const prior=facts.tasks?.[id];
  const pending=prior==="submitted" || prior==="accepted" || prior==="needs_revision";
  const submitted=status==="submitted"?step:review?pending?timeline?.submitted?.[id]:step++:undefined;
  return {...timeline,step,submitted:{...timeline?.submitted,[id]:submitted},
    reviewed:{...timeline?.reviewed,[id]:review?step:undefined}};
}
