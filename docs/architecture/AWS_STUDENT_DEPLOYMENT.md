# AWS 学生端发布

在 EC2 的 /home/eduflow/workspace/EduFlow 检出准备验收的源码。随后以 AWS 操作账号运行已安装的发布命令。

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
