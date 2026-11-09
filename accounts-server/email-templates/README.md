# 纸上事务邮件模板

当前使用两份txt正文在腾讯云SES中国广州提交纯文本模板；HTML为备选，未提交。内置浏览器通过上传按钮和文件输入均未得到文件选择事件，因此采用可直接编辑正文的纯文本路径。两种格式均为UTF-8，不包含用户数据、实际令牌或API凭证，没有远程图片/字体/跟踪像素。尚未接入后端真实投递，也未解除production启动保护。

| 文件 | 云模板名称 | 邮件主题（发送时设置） | 邮件摘要 |
| --- | --- | --- | --- |
| verify-email.txt（html为备选） | 纸上_邮箱验证_v1 | 验证你的纸上账号邮箱 | 纯文本无需单独摘要 |
| reset-password.txt（html为备选） | 纸上_密码重设_v1 | 重设你的纸上账号密码 | 纯文本无需单独摘要 |

唯一变量为`action_path`，在链接中使用；HTML备用版在href和可复制链接中复用。固定前缀`https://zhishangwall.cn/`不可被变量替换。原始URL路径必须以单个`/`开头，验证同源、认证路径、令牌和回调后去掉路径开头的斜杠，变量从`api/auth/`开始；模板提供固定斜杠，防止双斜杠。API参数中不允许由前端直接提交任意模板变量或收件人。

首次提交因模板`https://zhishangwall.cn{{action_path}}`缺少域名后的固定斜杠被退回。现改为`https://zhishangwall.cn/{{action_path}}`，并同步适配器与完整链接渲染回归；原模板ID不变，不新建重复模板。

未来应从Better Auth生成的完整URL解析路径与查询参数：验证邮件仅接受`/api/auth/verify-email`；重设邮件仅接受当前框架生成的`/api/auth/reset-password/<token>`，并核验回调仍指向本站。必须拒绝控制字符、HTML属性转义字符或未编码的引号/尖括号；不要把任意外部URL或原始用户输入放入该变量。实际URL结构需在接入时通过集成测试再次确认，不凭本说明绕过检查。

有效期30分钟来自当前accounts-server/server.ts配置。若后端策略变化，需要同步模板。密码重设后旧密码失效、旧会话撤销、事项保留已通过本机人工核验；本模板不承诺尚未完成的生产投递。

预览无法证明真实邮箱中的呈现及投递，需在后续用户主动触发的真实邮件关卡验收。SES模板审核通过也不等于网站备案、HTTPS或生产部署完成。

官方依据（2026-11-08核对）：

- https://cloud.tencent.com/document/product/1288/52777：保留固定跳转域名、体现实际业务、变量命名和内容规范。
- https://cloud.tencent.com/document/product/1288/77251：上传HTML并预览、提交审核后才可用于发送。
- https://cloud.tencent.com/document/product/1288/51034：SendEmail模板参数和邮件主题在API请求中指定。
