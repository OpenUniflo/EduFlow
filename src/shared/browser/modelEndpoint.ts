import { browserNetworkAddressSpace } from "./networkAddressSpace.js";

export function modelEndpoint(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error("请填写完整的模型 API 地址。"); }
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && browserNetworkAddressSpace(url.hostname))) || url.username || url.password || url.hash || url.search) {
    throw new Error("请填写 HTTPS API 地址，或本机及局域网的 HTTP 地址。地址中请勿填写凭据或查询参数。");
  }
  return url.href.replace(/\/$/, "").replace(/\/chat\/completions$/, "");
}
