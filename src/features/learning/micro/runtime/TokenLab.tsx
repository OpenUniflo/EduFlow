import {
  initialTokenLabAnswer, labSamplingSettings, maxLabTextLength, samplingDistribution,
  temperatureRange, tokenizeForLab, tokenGranularities, topPRange,
  type TokenGranularity, type TokenLab as Definition,
} from "@/shared/learning/tokenLabs";
import type { MicroLearningAnswer } from "../microLearning";
import "./tokenLab.css";

type Props = {
  lab: Definition;
  answer: MicroLearningAnswer;
  disabled: boolean;
  onAnswer(answer: MicroLearningAnswer): void;
};

const granularityLabels: Record<TokenGranularity, string> = {
  character: "字符", word: "词", subword: "子词",
};

function showCharacter(text: string) {
  return text === " " ? "空格" : text;
}

function TokenizationLab({ lab, answer, disabled, onAnswer }: Props & { lab: Extract<Definition, { type: "tokenization-lab" }> }) {
  const [firstMode, firstText] = initialTokenLabAnswer(lab);
  const mode = tokenGranularities.find(value => Array.isArray(answer) && answer[0] === value) ?? firstMode;
  const text = Array.isArray(answer) && typeof answer[1] === "string" ? answer[1] : firstText;
  const vocabulary = lab.vocabularies[mode];
  const pieces = tokenizeForLab(text, vocabulary);
  const unknown = pieces.reduce((count, token) => count + Number(token.id === 0), 0);
  return (
    <section className="micro-token-lab" aria-label="分词工作台">
      <label className="micro-token-lab-input">
        <span>待切分文本</span>
        <input type="text" value={text} disabled={disabled} autoComplete="off"
          onChange={event => onAnswer([mode, Array.from(event.target.value).slice(0, maxLabTextLength).join("")])}/>
      </label>
      <div className="micro-token-lab-buttons" role="group" aria-label="示例文本">
        {lab.samples.map(sample => <button type="button" key={sample} disabled={disabled}
          aria-pressed={sample === text} onClick={() => onAnswer([mode, sample])}>{sample}</button>)}
      </div>
      <div className="micro-token-lab-buttons" role="group" aria-label="切分粒度">
        {tokenGranularities.map(granularity => <button type="button" key={granularity} disabled={disabled}
          aria-pressed={granularity === mode} onClick={() => onAnswer([granularity, text])}>{granularityLabels[granularity]}</button>)}
      </div>
      <p className="micro-token-lab-counts" role="status">
        <span>片段 <strong>{pieces.length}</strong></span>
        <span>词表大小 <strong>{vocabulary.length + 1}</strong></span>
        <span>未知字符 <strong>{unknown}</strong></span>
      </p>
      <ul className="micro-token-lab-pieces" aria-label="分词结果">
        {pieces.map((token, index) => <li key={index} data-unknown={token.id === 0}>
          <strong>{showCharacter(token.text)}</strong>
          <span>{token.id === 0 ? "[UNK] · ID 0" : `ID ${token.id}`}</span>
        </li>)}
      </ul>
      <details>
        <summary>查看当前教学词表</summary>
        <ul className="micro-token-lab-vocab">
          <li>[UNK] · 0</li>
          {vocabulary.map((piece, index) => <li key={piece}>{showCharacter(piece)} · {index + 1}</li>)}
        </ul>
      </details>
    </section>
  );
}

const percent = new Intl.NumberFormat("zh-CN", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });

function SamplingLab({ lab, answer, disabled, onAnswer }: Props & { lab: Extract<Definition, { type: "sampling-lab" }> }) {
  const parsed = labSamplingSettings(answer, lab.candidates.length);
  const settings = parsed.success ? parsed.data : initialTokenLabAnswer(lab);
  const [temperature, topK, topP] = settings;
  const distribution = samplingDistribution(lab.candidates, settings);
  return (
    <section className="micro-token-lab" aria-label="采样参数实验">
      <div className="micro-sampling-controls">
        <label><span>温度 <strong>{temperature.toFixed(2)}</strong></span>
          <input type="range" {...temperatureRange} value={temperature} disabled={disabled}
            onChange={event => onAnswer([Number(event.target.value), topK, topP])}/></label>
        <label><span>Top-k <strong>{topK}</strong></span>
          <input type="range" min={1} max={lab.candidates.length} step={1} value={topK} disabled={disabled}
            onChange={event => onAnswer([temperature, Number(event.target.value), topP])}/></label>
        <label><span>Top-p <strong>{topP.toFixed(2)}</strong></span>
          <input type="range" {...topPRange} value={topP} disabled={disabled}
            onChange={event => onAnswer([temperature, topK, Number(event.target.value)])}/></label>
      </div>
      <p className="micro-token-lab-counts" role="status">
        <span>保留 <strong>{distribution.filter(candidate => candidate.retained).length} / {distribution.length}</strong> 项</span>
        <span aria-hidden="true">温度 → Top-k → Top-p</span>
      </p>
      <div className="micro-sampling-table">
        <table>
          <thead><tr><th scope="col">候选</th><th scope="col">温度后概率</th><th scope="col">最终采样概率</th></tr></thead>
          <tbody>{distribution.map(candidate => (
            <tr key={candidate.label} data-retained={candidate.retained}>
              <th scope="row">{candidate.label}<small>分数 {candidate.logit}</small></th>
              <td>{percent.format(candidate.probability)}
                <meter aria-label={`${candidate.label} 温度后概率`} min={0} max={1} value={candidate.probability}/></td>
              <td>{candidate.retained ? percent.format(candidate.finalProbability) : "已截去"}
                {candidate.retained && <meter aria-label={`${candidate.label} 最终采样概率`} min={0} max={1} value={candidate.finalProbability}/>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}

export default function TokenLab({ lab, ...props }: Props) {
  return lab.type === "tokenization-lab" ? <TokenizationLab lab={lab} {...props}/> : <SamplingLab lab={lab} {...props}/>;
}
