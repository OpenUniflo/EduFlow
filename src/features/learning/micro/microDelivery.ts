import { ReleaseFailure } from "@/shared/api/releaseClient";
import {ApiRequestError,ApiResponseError} from "@/shared/api/apiClient";

export function transientMicroFailure(error:unknown) {
  if(error instanceof ReleaseFailure || error instanceof TypeError || error instanceof ApiResponseError)return true;
  if(!(error instanceof ApiRequestError))return false;
  const retry=error.details && typeof error.details==="object" &&
    "retryable" in error.details && error.details.retryable===true;
  return error.status>=500 || [408,425,429].includes(error.status) ||
    (error.status===409 && (retry===true || error.code==="micro_write_retry"));
}

// An expired or different signed-in session says nothing about the original
// student's access. Replay remains restricted to the original account.
export function definitiveMicroRejection(error:unknown):error is ApiRequestError {
  return error instanceof ApiRequestError && error.status>=400 && error.status!==401 &&
    error.code!=="learning_owner_changed" && error.code!=="observation_owner_changed" &&
    !transientMicroFailure(error);
}
