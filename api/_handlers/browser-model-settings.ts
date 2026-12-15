import { z } from "zod";
import { modelEndpoint } from "../../src/shared/browser/modelEndpoint.js";
import { decryptBrowserModelSettings, encryptBrowserModelSettings } from "../_lib/browserModelEncryption.js";
import { ApiError, handleApi, json, methodNotAllowed } from "../_lib/http.js";
import { createServerSupabase, createUserSupabase } from "../_lib/supabase.js";

const configurationSchema = z.strictObject({
  endpoint: z.string().trim().min(1).max(2048),
  model: z.string().trim().min(1).max(200),
  key: z.string().trim().max(4096).regex(/^[\x21-\x7e]*$/),
});

export default handleApi(async (request, response) => {
  response.setHeader("Cache-Control", "private, no-store");
  response.setHeader("Vary", "Authorization");
  const secret = process.env.EDUFLOW_BROWSER_MODEL_STORAGE_KEY;
  if (process.env.EDUFLOW_BROWSER_RUNTIME !== "1" || !secret) {
    throw new ApiError(404, "MODEL_SYNC_DISABLED", "此环境尚未开启模型配置同步。");
  }
  if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error("Invalid browser model settings storage key");
  if (request.method !== "GET" && request.method !== "PUT" && request.method !== "DELETE") {
    return methodNotAllowed(response, ["GET", "PUT", "DELETE"]);
  }

  const { user } = await createUserSupabase(request);
  if (request.headers["x-eduflow-account"] !== user.id) {
    throw new ApiError(409, "MODEL_SYNC_ACCOUNT_CHANGED", "登录账号已切换，请重新打开模型设置。");
  }
  const key = Buffer.from(secret, "hex");
  const table = createServerSupabase().from("browser_model_cloud_settings");

  if (request.method === "GET") {
    const { data, error } = await table.select("encrypted_configuration").eq("owner_user_id", user.id).maybeSingle();
    if (error) throw new Error("Cloud model settings read failed");
    if (!data) return json(response, 200, { configuration: null });
    try {
      const plaintext = decryptBrowserModelSettings(data.encrypted_configuration, key, user.id);
      return json(response, 200, { configuration: configurationSchema.parse(JSON.parse(plaintext)) });
    } catch {
      throw new Error("Invalid stored cloud model settings");
    }
  }
  if (request.method === "DELETE") {
    const { error } = await table.delete().eq("owner_user_id", user.id);
    if (error) throw new Error("Cloud model settings removal failed");
    return json(response, 200, { deleted: true });
  }

  const parsed = configurationSchema.safeParse(request.body);
  if (!parsed.success) throw new ApiError(422, "MODEL_SYNC_INVALID_CONFIGURATION", "请检查模型地址、名称和 API Key。");
  let endpoint: string;
  try { endpoint = modelEndpoint(parsed.data.endpoint); } catch (error) {
    throw new ApiError(422, "MODEL_SYNC_INVALID_ENDPOINT", (error as Error).message);
  }
  const encrypted = encryptBrowserModelSettings(JSON.stringify({ ...parsed.data, endpoint }), key, user.id);
  const { error } = await table.upsert({
    owner_user_id: user.id, encrypted_configuration: encrypted, updated_at: new Date().toISOString(),
  }, { onConflict: "owner_user_id" });
  if (error) throw new Error("Cloud model settings save failed");
  return json(response, 200, { saved: true });
});
