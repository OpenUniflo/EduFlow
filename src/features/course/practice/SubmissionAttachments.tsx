export function SubmissionAttachments({ count }: { count: number }) {
  return count > 0 ? <div><dt>附件</dt><dd>{count} 份原始文件</dd></div> : null;
}
