/** Authorization comes first. History is immutable, including after withdrawal. */
export function practiceLifecycle(status?:string,reason?:string|null) {
  const complete=status==="accepted"||status==="completed";
  const started=status==="started"||status==="in-progress"||status==="needs_revision";
  const viewOnly=complete||status==="submitted";
  return {
    complete,viewOnly,
    canStart:!reason && (started||!status||status==="not_started"||status==="not-started"),
    canSubmit:!reason && started,
    canWithdraw: (row:{withdrawn?:boolean;withdrawnAt?:string|null;withdrawn_at?:string|null})=>
      !(row.withdrawn || row.withdrawnAt || row.withdrawn_at),
  };
}

export const practiceConflict={
  key:"同一次提交的内容或引用已改变，请核对原记录后重新提交。",
  withdrawn:"这次提交已撤回，请重新提交。",
  submitted:"已有待批阅或已通过的提交，请查看原记录。",
  start:"请先开始任务，再提交作品。",
} as const;
