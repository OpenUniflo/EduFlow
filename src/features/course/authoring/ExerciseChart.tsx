import type {ChartKind} from "./exerciseScoring";

export function ExerciseChart({values,kind,labels=false}:{values:number[];kind:ChartKind;labels?:boolean}){
  const max=Math.max(...values);
  const sum=values.reduce((a,b)=>a+b,0);
  const dx=144/(values.length-1);
  const width=Math.min(20,dx*.6);
  const coords=values.map((v,i)=>({x:15+i*dx,y:99-v/max*84}));
  const points=coords.map(p=>p.x+","+p.y).join(" ");
  return <svg role="img" aria-label={values.join("、")} viewBox={labels?"0 -8 174 118":"0 0 174 110"} className="me-chart">
    {kind==="ring"?values.map((v,i)=>{
      const start=values.slice(0,i).reduce((a,b)=>a+b,0)*100/sum;
      return <circle key={i} cx="87" cy="55" r="39" transform="rotate(-90 87 55)" pathLength="100" fill="none"
        stroke="var(--brand)" strokeOpacity={[1,.7,.35,.55,.88][i%5]} strokeWidth="21"
        strokeDasharray={Math.max(v/sum*100-1,0)+" 100"} strokeDashoffset={-start}/>;
    }):<>
      {[19,59,99].map(y=><path key={y} d={"M1 "+y+"h172"} stroke="var(--line)" strokeDasharray={y===99?undefined:"3 4"}/>)}
      {kind==="line"&&<><polygon points={"15,99 "+points+" 159,99"} fill="var(--brand-soft)"/>
        <polyline points={points} stroke="var(--brand)" strokeLinejoin="round" fill="none" strokeWidth={4}/></>}
      {coords.map(({x,y},i)=><g key={i}>{kind==="bar"?
        <rect x={x-width/2} y={y} width={width} height={99-y} rx={3} fill="var(--brand)" opacity=".85"/>:
        <circle cx={x} cy={y} r={Math.min(4.5,dx*.35)} fill="var(--surface)" stroke="var(--brand)" strokeWidth={3}/>}
        {labels&&<text x={x} y={y-8} textAnchor="middle" fill="var(--ink-2)" fontSize={10}>{values[i]}</text>}</g>)}
    </>}
  </svg>;
}
