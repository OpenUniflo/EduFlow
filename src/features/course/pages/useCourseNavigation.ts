import {startTransition, useOptimistic} from "react";
import {flushSync} from "react-dom";
import {useLocation, useNavigate} from "react-router-dom";

/** A second input in the same frame must reverse the pending switch.
 * After navigation (including Back), the URL owns the selection again. */
export function useCourseNavigation(current:URLSearchParams){
  const location=useLocation();
  const navigate=useNavigate();
  const [params,show]=useOptimistic(current);
  function update(next:URLSearchParams){
    flushSync(()=>startTransition(()=>{
      show(next);
      void navigate({search:next.toString(),hash:location.hash},{state:location.state,preventScrollReset:true});
    }));
  }
  return [params,update] as const;
}
