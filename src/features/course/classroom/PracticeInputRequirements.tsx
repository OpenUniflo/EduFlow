import {candidates,submissionReferences,type OutputContract} from "../learningPoints/outputContract";
import type {PracticeSettings} from "./model";
import {outputName} from "./outputPresentation";
import {taskChoiceTitles} from "./labels";

type Source = {id:string;title:string;outputContract?:OutputContract};

// Only use the contracts and names supplied by this screen's authorized read.
export function PracticeInputRequirements({contract,sources=[],mode}:{
  contract?:OutputContract;sources?:readonly Source[];mode?:PracticeSettings["submissionMode"];
}){
  const links=contract?.references??[];
  if(!links.length)return null;
  const titles=taskChoiceTitles([...sources]);
  const named=sources.map(source=>({...source,title:titles.get(source.id)??source.title}));
  const forSubmission=submissionReferences(links,mode);
  const answer=links.length===1 && links[0].input==="answer"?links[0]:undefined;
  if(answer && !answer.allowSelf && !answer.alternatives?.length && named.some(item=>item.id===answer.taskId)){
    const source=outputName({task_id:answer.taskId,output_id:answer.outputId},named);
    return <section className="cw-input-requirements">
      <h3>{answer.required?"作答时需要":"可选参考"}</h3><p>{source}。请选用已保存的版本，不可自行替代。</p>
    </section>;
  }
  return <section className="cw-input-requirements"><h3>需要的成果与输入</h3>
    <ul>{links.map((link,index)=>{
      const names=candidates(link).map(ref=>{
        return named.some(source=>source.id===ref.taskId)
          ? outputName({task_id:ref.taskId,output_id:ref.outputId},named)
          : "上游实践（名称待核对）";
      });
      const own=link.allowSelf && link.input!=="workflow";
      const input=link.input==="workflow"?"工作流":link.input==="answer"?"回答":link.input||"待指定输入";
      return <li key={index}><strong>{input} · {link.required?"必需":"可选"}</strong>
        {!forSubmission.includes(link) && "（仅运行时使用）"}
        <p>{names.join(" 或 ")}。请选用已保存且仍可用的成果版本。{own?"也可以自行提供。":"不可自行替代。"}
          {link.required && !own && "没有可选版本时，先到来源实践保存成果。"}
        </p></li>;
    })}</ul></section>;
}
