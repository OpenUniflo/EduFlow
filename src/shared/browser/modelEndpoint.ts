import { browserNetworkAddressSpace } from "./networkAddressSpace.js";

export const browserModelAccessHelp = "若模型服务不允许浏览器跨域访问，请向管理员获取已配置模型的服务端版入口，登录后重新提问。";

export class UnsupportedResponsesEndpoint extends Error {
  constructor() {
    super("请填写兼容 Chat Completions 的 API 基础地址。仅支持 Responses 的模型无法使用。");
  }
}

export function modelEndpoint(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error("请填写完整的模型 API 地址。"); }
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && browserNetworkAddressSpace(url.hostname))) || url.username || url.password || url.hash || url.search) {
    throw new Error("请填写 HTTPS API 地址，或本机及局域网的 HTTP 地址。地址中请勿填写凭据或查询参数。");
  }
  const endpoint = url.href.replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  if (endpoint.endsWith("/responses")) throw new UnsupportedResponsesEndpoint();
  return endpoint;
}
