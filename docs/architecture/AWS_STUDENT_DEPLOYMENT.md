# AWS 学生端发布

在 EC2 的 指定的源码目录 检出准备验收的源码。随后以 AWS 操作账号运行已安装的发布命令。

```sh
eduflow-deploy-student --stage
eduflow-deploy-student --publish
```

预览模式构建并安装一个独立版本，输出预览 HTML 路径。发布模式从当前源码生成完整版本，再原子替换线上 index.html。发布前校验 HTML 只加载 Vite manifest 中唯一入口，并逐项核对静态和动态依赖。入口、CSS、动态模块和 Worker 都从同一版本目录读取。此前的版本目录可继续服务尚未刷新的标签页，也可用于回滚。

AWS 构建把浏览器的 Supabase 地址编译成 window.location.origin。学生登录和课程 API 请求均发送到浏览器当前访问的 HTTPS 地址。构建使用环境中的公开 Supabase key，服务端继续使用私有地址和服务端凭据。

更换 Elastic IP 时，将新公网地址关联到实例上承载学生端 HTTPS 的次要私网 IPv4。保持端口 80 和 443 可达，然后在实例上运行以下命令。

```sh
sudo eduflow-set-student-origin NEW_PUBLIC_IPV4 PRIVATE_IPV4
```

该命令为新公网 IP 签发或复用证书，并更新 Nginx 的 HTTP 跳转和签名材料链接。发布后的登录检查通过传入的私网地址连接 Nginx，并使用新公网地址校验 HTTPS 证书。学生密码登录使用同一份前端构建。Supabase 的 site_url 用于邮件确认、密码重置等跳转。若启用这些流程，需将运行态 Supabase 配置的 site_url 同步到新地址，并重启本机 Supabase。本试用环境的密码重置入口默认关闭。

使用新的浏览器会话登录，进入课程并切换「路线」和「课程树」。浏览器应只请求当前发布目录下的一个入口模块，密码登录请求应发往当前站点的 /auth/v1/token。

## 构建输入

由部署管理员在受控环境中指定源码目录 `EDUFLOW_SOURCE_ROOT`、静态站点目录 `EDUFLOW_WEB_ROOT`、无特权构建用户 `EDUFLOW_BUILD_USER` 和 Node 可执行文件目录 `EDUFLOW_NODE_BIN`。目录均使用绝对路径。构建账号需有权限读取公开配置和获准分发的目录快照。切换地址的维护脚本另需 `EDUFLOW_NGINX_CONFIG`、`EDUFLOW_ACME_ROOT` 和 `EDUFLOW_CERT_NAME`，可用 `EDUFLOW_CERTBOT_BIN` 指定证书工具。仅由管理员为安装后的维护脚本提供这些值。

### MCP 资源市场

浏览器优先版从仓库外注入经过授权的同版本目录快照。两个文件会原样公开给浏览器，请先确认可再分发，移除任何凭据和私有连接信息。不要将快照或实际环境配置提交到 Git。

1. 从可信的目录发布方取得首屏 JSON、全量 gzip JSON 和独立传递的 SHA-256 清单。将两份文件保存在专用目录中，文件名为 `mcp-market.json` 和 `mcp-market.pack`。
2. 在构建环境设置 `MCP_MARKET_DIR` 为该目录的绝对路径，将清单中的两个哈希分别设为 `MCP_MARKET_JSON_SHA256` 和 `MCP_MARKET_PACK_SHA256`。使用 `sha256sum` 对照清单，不能用未经核实的下载内容生成可信哈希。
3. 运行 `pnpm build`，或按学生端流程执行构建。浏览器优先版需要两份资源。构建插件检查 SHA-256、解压及结构、条目数量、唯一标识、分类、时间和首屏顺序，只将这两个文件写入构建根目录。配置缺失或不匹配时先核实来源，再重新构建。
4. 用输出文件哈希复核，打开推荐页，验证搜索、分类和翻页。资源服务应按原始 gzip 文件提供 pack，由浏览器主动解压。若无法获得分发授权，不发布此版本。

文件扫描服务可通过 systemd 覆盖配置指定安装位置。服务和 API 应使用相同的 `WORKFLOW_FILE_SOCKET`，保持套接字仅对授权服务账号可用。

### 动态课程与浏览器运行模式

启用 VITE_EDUFLOW_BROWSER_RUNTIME 时也必须提供市场。AWS 继续使用上面的本地目录。托管构建改用 MCP_MARKET_JSON_URL 和 MCP_MARKET_PACK_URL，同时提供两个 SHA-256 值，不设 MCP_MARKET_DIR。两个对象必须来自 SUPABASE_URL 对应项目的私有桶 eduflow-mcp-catalog，同一版本与哈希子目录，分别以 application/json 和 application/octet-stream 存储。构建输出包含可供用户读取的目录元数据，必须先审核来源、许可和凭据。

仅为受信分支设置敏感的服务端构建变量。用 90 天的只读签名，每次在到期前 14 天为同一对对象重新签发，更新两项链接并触发一次构建验证。旧链接在到期前仍可用。不要在工单、构建日志或客户端配置中记录链接。更新目录时新建版本，不覆盖原对象，重新核对两个哈希。无目录的普通 CI 应关闭两种浏览器运行开关并省略所有市场变量。
