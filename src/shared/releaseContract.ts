// Public compatibility metadata, never a session, permission or credential.
// The migration floor identifies the contract. Deployment independently checks
// the actual migration manifest, including any later compatible revisions.
export const releaseHeader = 'x-eduflow-release';
const epochs = { build: 1, api: 1, schema: 326, cache: 2 } as const;
const local = 'http://127.0.0.1:54321';

/** Public client paths must match the resource injected by the Vercel rewrite. */
export const consolidatedResourceForPath: Record<string, "courses" | "authoring" | "intent" | "mapping" | "learning" | "micro" | "progress" | "navigation" | "evidence" | "edge-actions"> = {
  "/api/evidence": "evidence", "/api/edge-actions": "edge-actions",
  "/api/courses": "courses", "/api/course-authoring": "authoring",
  "/api/course-intent": "intent", "/api/course-mapping": "mapping",
  "/api/learning": "learning", "/api/micro": "micro", "/api/progress": "progress", "/api/navigation": "navigation"
};

const pairedPattern = /^\/api\/paired\/(assistant|course|domains|knowledge-generation|knowledge|learner|material-parsing-jobs|materials|workflows)$/;
export function pairedHandlerPath(path: string) {
  const match = pairedPattern.exec(path);
  return match ? "/api/" + match[1] : undefined;
}

// An older deployment does not own this route. Even if traffic switches
// between the bootstrap probe and a submission, it cannot invoke an old write.
export function pairedApiPath(target: URL) {
  const resource = consolidatedResourceForPath[target.pathname];
  let handler = target.pathname;
  if (resource) {
    target.searchParams.set("resource", resource);
    handler = ["courses","authoring","intent","mapping"].includes(resource) ? "/api/course" : "/api/learner";
  }
  const route = handler.replace(/^\/api\//, "/api/paired/");
  if (!pairedHandlerPath(route)) throw new Error("当前服务入口未启用。");
  return route + target.search;
}

type Settings = Readonly<Record<string, string | undefined>>;

function selectedTarget(env: Settings) {
  const preview = env.EDUFLOW_PLAN_C_PREVIEW;
  const release = env.EDUFLOW_PLAN_C_RELEASE;
  if (!preview && !release) return { mode: 'classic' as const, target: 'classic' };
  const pair = (address: string) => env.SUPABASE_URL === address && env.VITE_SUPABASE_URL === address;
  const hosted = Object.keys(env).some(key => (key === 'VERCEL' || key.startsWith('VERCEL_')) && env[key]);
  if (release) {
    if (preview) return null;
    const production = /^production:([a-z]{20})$/.exec(release)?.[1];
    if (production) {
      if (env.VERCEL_ENV !== 'production' || env.VERCEL_GIT_COMMIT_REF !== 'main' ||
          !env.EDUFLOW_RELEASE_REVISION || env.EDUFLOW_RELEASE_REVISION !== env.VERCEL_GIT_COMMIT_SHA ||
          !pair('https://' + production + '.supabase.co')) return null;
      return { mode:'production' as const, target:production };
    }
    // The deployment harness additionally enforces loopback-only networking.
    if (release !== 'isolated' || hosted || !pair(local)) return null;
    return { mode:'isolated' as const, target:'local' };
  }
  if (preview === 'local' && !hosted && pair(local)) return { mode:'preview' as const, target:'local' };
  if (preview && /^[a-z]{20}$/.test(preview) && env.VERCEL_ENV === 'preview' &&
      (env.VERCEL_GIT_COMMIT_REF === 'prototype' || env.VERCEL_GIT_COMMIT_REF === 'frontend/ux-s2-prototype-v25') &&
      pair('https://' + preview + '.supabase.co')) {
    return { mode:'preview' as const, target:preview };
  }
  return null;
}

/** Every enabled target uses the same course rules. Deployment selection is explicit. */
export function releaseContract(env: Settings, modelSync: boolean) {
  const target = selectedTarget(env);
  if (!target) return null;
  const courses = target.mode !== 'classic';
  const revision = courses && (env.EDUFLOW_RELEASE_REVISION || env.VERCEL_GIT_COMMIT_SHA) || '';
  if (revision && (!/^[a-f0-9]{40}$/.test(revision) || (env.VERCEL_GIT_COMMIT_SHA && env.VERCEL_GIT_COMMIT_SHA !== revision))) return null;
  const device = env.VITE_EDUFLOW_BROWSER_FIRST === 'true';
  const browser = env.VITE_EDUFLOW_BROWSER_RUNTIME === 'true';
  const legacyRuntime = env.EDUFLOW_BROWSER_RUNTIME === '1';
  if (courses && (device || browser) !== (legacyRuntime || browser)) return null;
  return {
    ...epochs, ...target, revision, courses, rules: courses ? '2.4' : 'classic', atlas:courses && env.EDUFLOW_PLAN_C_DISABLE_ATLAS !== '1',
    browserRuntime:device || browser, storage:device ? 'device' : 'api',
    evaluation:legacyRuntime ? 'browser' : browser ? 'point' : 'server',
    embedding:env.EDUFLOW_EMBEDDING_ENABLED === 'true',
    files:env.EDUFLOW_WORKFLOW_FILE_MODE === 'local' ? 'local' : 'cloud',
    modelSync
  };
}

export type ReleaseContract = NonNullable<ReturnType<typeof releaseContract>>;

export function releaseKey(r: ReleaseContract) {
  if (!r.courses) return 'classic';
  return [r.mode,r.target,r.rules,r.build,r.api,r.schema,r.cache,r.atlas,r.browserRuntime,r.storage,
    r.evaluation,r.embedding,r.files,r.modelSync].join('.');
}
export function releaseToken(r: ReleaseContract) {
  return releaseKey(r) + (r.revision ? '/' + r.revision : '');
}
export function acceptsRelease(r: ReleaseContract, token: unknown) {
  if (typeof token !== 'string') return false;
  const [key, revision, ...extra] = token.split('/');
  if (r.mode === 'production' && (!revision || !r.revision)) return false;
  return !extra.length && key === releaseKey(r) && (revision === undefined ||
    (!!r.courses && /^[a-f0-9]{40}$/.test(revision) && (!r.revision || r.revision === revision)));
}
