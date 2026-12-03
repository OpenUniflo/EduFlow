/**
 * Platform-owned MCP catalog metadata.
 *
 * These services are part of EduFlow's product catalog, not administrator
 * supplements and not registry cache rows. They are merged into catalog reads
 * in memory and are never written to Supabase.
 */
export type PlatformMcpService = {
  id: string;
  sourceId: string;
  name: string;
  title: string;
  description: string;
  version: string;
  url: string;
  transport: "streamable-http" | "sse";
  authHint: "oauth" | "none" | "api-key" | "bearer" | "unknown";
  category: string;
  suggestedRef: string;
  featured: boolean;
  connectMode: "config" | "quick" | "login";
  oauthScopes: readonly string[];
  oauthResourceMetadataUrl?: string;
};

type PublicMcpListing = Pick<PlatformMcpService, "sourceId" | "name" | "title" | "category" | "url" | "description">;

const publicServices: readonly PublicMcpListing[] = [
  {
    sourceId: "frankfurter", name: "Frankfurter", title: "汇率换算", category: "finance",
    url: "https://mcp.frankfurter.dev/",
    description: "按最新或历史参考汇率换算金额，例如查一万日元约合多少人民币。",
  },
  {
    sourceId: "open-meteo", name: "Open-Meteo", title: "城市天气", category: "data",
    url: "https://open-meteo.caseyjhand.com/mcp",
    description: "查目的地的气温和降雨概率，看看明天出门要不要带伞。",
  },
  {
    sourceId: "china-stock", name: "Stock MCP", title: "A 股行情", category: "finance",
    url: "https://mcp.pianam.cn/stock-mcp/mcp",
    description: "用股票名称或代码查询最近行情、涨跌幅和数据更新时间。",
  },
  {
    sourceId: "train-tickets", name: "12306 Train MCP", title: "火车票余票", category: "data",
    url: "https://mcp.pianam.cn/train-mcp/mcp",
    description: "查询指定日期两地之间的车次、出发时间和各席别余票。",
  },
  {
    sourceId: "bibooks", name: "bibooks", title: "英语听读", category: "education",
    url: "https://bibooks.org/mcp",
    description: "按英语水平和时长找双语故事，获取阅读页和音频链接。",
  },
  {
    sourceId: "hot-trending", name: "Hot Trending MCP", title: "中文热榜", category: "research",
    url: "https://mcp.pianam.cn/hot-mcp/mcp",
    description: "看看 B 站、微博等平台上哪些话题正在上榜，打开原始链接。",
  },
  {
    sourceId: "pantry-recipes", name: "Al Horno con Papa", title: "按食材找菜谱", category: "other",
    url: "https://mcp.alhornoconpapa.com.ar/mcp",
    description: "输入家里已有的食材，查找匹配的西班牙语菜谱和还需准备的材料。",
  },
  {
    sourceId: "astronomy", name: "Astronomy MCP", title: "月相与观星", category: "education",
    url: "https://astronomy.caseyjhand.com/mcp",
    description: "查询今晚的月相、天体升落时间和下一次满月的日期。",
  },
  {
    sourceId: "food-barcode", name: "Open Food Facts", title: "食品条码查询", category: "data",
    url: "https://openfoodfacts.caseyjhand.com/mcp",
    description: "用包装条码查询食品品牌、规格和已收录的配料记录。",
  },
  {
    sourceId: "china-calendar", name: "China Calendar & Lunar", title: "中国节假日与农历", category: "productivity",
    url: "https://mcp.pianam.cn/calendar-mcp/mcp",
    description: "查公历对应的农历日期，核对已收录年份的节假日和调休安排。",
  },
  {
    sourceId: "tablejourney", name: "TableJourney", title: "旅行美食体验", category: "other",
    url: "https://tablejourney.com/mcp",
    description: "按目的地和菜系找餐厅、美食之旅和烹饪体验。",
  },
  {
    sourceId: "musicbrainz", name: "MusicBrainz", title: "音乐专辑查询", category: "creative",
    url: "https://musicbrainz.caseyjhand.com/mcp",
    description: "查歌手、专辑和曲目信息，例如周杰伦的《范特西》是哪年发行的。",
  },
  {
    sourceId: "tvmaze", name: "TVmaze", title: "剧集版本查询", category: "creative",
    url: "https://tvmaze.caseyjhand.com/mcp",
    description: "比较同名剧集的首播日期、播出平台和平均片长。",
  },
  {
    sourceId: "unesco-heritage", name: "UNESCO Heritage MCP", title: "世界遗产研学", category: "education",
    url: "https://unesco-heritage.caseyjhand.com/mcp",
    description: "查良渚等遗产地的入选年份、评选标准和遗产说明。",
  },
  {
    sourceId: "met-museum", name: "Met Museum MCP", title: "大都会博物馆藏品", category: "education",
    url: "https://met-museum.caseyjhand.com/mcp",
    description: "查馆藏作品的作者、年代、材质，以及博物馆的藏品详情页。",
  },
];

function quickService(listing: PublicMcpListing): PlatformMcpService {
  return {
    ...listing, id: `platform-${listing.sourceId}`, suggestedRef: listing.sourceId.replace(/-/g, "_"),
    version: "", transport: "streamable-http", authHint: "none", featured: true, connectMode: "quick", oauthScopes: [],
  };
}

export const PLATFORM_MCP_SERVICES: readonly PlatformMcpService[] = [
  ...publicServices.map(quickService),
  {
    id: "platform-qichacha-company",
    sourceId: "qichacha-company",
    name: "Qichacha 企业工商",
    title: "企查查企业工商",
    description: "查询企业工商登记等公开企业信息的企查查（Qichacha）数据服务，通过服务方登录授权连接。",
    version: "",
    url: "https://agent.qcc.com/mcp/company/stream",
    transport: "streamable-http",
    authHint: "oauth",
    category: "data",
    suggestedRef: "qichacha_company",
    featured: true,
    connectMode: "login",
    oauthScopes: ["mcp:tools"],
    oauthResourceMetadataUrl: "https://agent.qcc.com/mcp/.well-known/oauth-protected-resource/company/stream",
  },
  {
    id: "platform-linear",
    sourceId: "linear",
    name: "Linear",
    title: "Linear 工单",
    description: "查询 Linear 团队的工作区、项目与工单，通过服务方登录授权连接。",
    version: "",
    url: "https://mcp.linear.app/mcp",
    transport: "streamable-http",
    authHint: "oauth",
    category: "productivity",
    suggestedRef: "linear",
    featured: true,
    connectMode: "login",
    oauthScopes: ["read"],
  },
  {
    id: "platform-notion",
    sourceId: "notion",
    name: "Notion",
    title: "Notion 知识库",
    description: "读取 Notion 工作区中的页面与数据库，通过服务方登录授权连接。",
    version: "",
    url: "https://mcp.notion.com/mcp",
    transport: "streamable-http",
    authHint: "oauth",
    category: "productivity",
    suggestedRef: "notion",
    featured: true,
    connectMode: "login",
    oauthScopes: ["default"],
  },
  {
    id: "platform-cloudbase-cn",
    sourceId: "cloudbase-cn",
    name: "Tencent CloudBase (China)",
    title: "腾讯云开发 CloudBase（国内站）",
    description: "连接腾讯云开发国内站的云函数、数据库与存储资源，通过服务方登录授权。",
    version: "",
    url: "https://tcb-api.cloud.tencent.com/mcp/v1",
    transport: "streamable-http",
    authHint: "oauth",
    category: "developer",
    suggestedRef: "cloudbase_cn",
    featured: true,
    connectMode: "login",
    oauthScopes: ["mcp:full"],
  },
  {
    id: "platform-cloudbase-intl",
    sourceId: "cloudbase-intl",
    name: "Tencent CloudBase (International)",
    title: "腾讯云开发 CloudBase（国际站）",
    description: "连接腾讯云开发国际站的云函数、数据库与存储资源，通过服务方登录授权。",
    version: "",
    url: "https://tcb-api.tencentcloud.com/mcp/v1",
    transport: "streamable-http",
    authHint: "oauth",
    category: "developer",
    suggestedRef: "cloudbase_intl",
    featured: true,
    connectMode: "login",
    oauthScopes: ["mcp:full"],
  },
  {
    id: "platform-aliyun-yunxiao",
    sourceId: "aliyun-yunxiao",
    name: "Aliyun Yunxiao",
    title: "阿里云云效",
    description: "读取阿里云云效的项目、需求、代码库与流水线信息，通过服务方登录授权。",
    version: "",
    url: "https://openapi-rdc.aliyuncs.com/ai/mcp",
    transport: "streamable-http",
    authHint: "oauth",
    category: "developer",
    suggestedRef: "aliyun_yunxiao",
    featured: true,
    connectMode: "login",
    // The service publishes no scopes. Login mode therefore sends no scope
    // parameter and the server still rejects any scope it did not declare.
    oauthScopes: [],
  },
  {
    id: "platform-atlassian-rovo",
    sourceId: "atlassian-rovo",
    name: "Atlassian Rovo",
    title: "Atlassian Rovo",
    description: "只读查询 Jira 工单与 Confluence 页面，通过 Atlassian 登录授权连接。",
    version: "",
    url: "https://mcp.atlassian.com/v2/mcp",
    transport: "streamable-http",
    authHint: "oauth",
    category: "productivity",
    suggestedRef: "atlassian_rovo",
    featured: true,
    connectMode: "login",
    oauthScopes: [
      "read:me",
      "read:account",
      "read:jira:agent-interface",
      "search:jira:agent-interface",
      "read:confluence:agent-interface",
      "search:confluence:agent-interface",
    ],
  },
  {
    id: "platform-sentry",
    sourceId: "sentry",
    name: "Sentry",
    title: "Sentry 错误监控",
    description: "读取 Sentry 组织下的项目与错误事件，通过服务方登录授权连接。",
    version: "",
    url: "https://mcp.sentry.dev/mcp",
    transport: "streamable-http",
    authHint: "oauth",
    category: "developer",
    suggestedRef: "sentry",
    featured: true,
    connectMode: "login",
    oauthScopes: ["org:read"],
  },
  {
    id: "platform-canva",
    sourceId: "canva",
    name: "Canva",
    title: "Canva 设计",
    description: "读取 Canva 账号资料、设计元数据与设计内容，通过服务方登录授权连接。",
    version: "",
    url: "https://mcp.canva.com/mcp",
    transport: "streamable-http",
    authHint: "oauth",
    category: "creative",
    suggestedRef: "canva",
    featured: true,
    connectMode: "login",
    oauthScopes: ["profile:read", "design:meta:read", "design:content:read"],
  },
  {
    id: "platform-globalentity",
    sourceId: "globalentity",
    name: "GlobalEntity",
    title: "GlobalEntity 企业数据",
    description: "查询全球企业的注册与公开信息，通过服务方登录授权连接。",
    version: "",
    url: "https://www.globalentityapi.com/mcp",
    transport: "streamable-http",
    authHint: "oauth",
    category: "data",
    suggestedRef: "globalentity",
    featured: true,
    connectMode: "login",
    oauthScopes: ["company:read"],
  },
];
