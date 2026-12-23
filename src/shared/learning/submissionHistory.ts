/** The caller supplies a single authorized scope, newest first. History
 * addresses never fall through to a different submission. */
export function selectedSubmission<T>(rows:readonly T[],id:(row:T)=>string,withdrawn:(row:T)=>boolean,selected?:string) {
  return rows.find(row=>selected===undefined ? !withdrawn(row) : id(row)===selected);
}
