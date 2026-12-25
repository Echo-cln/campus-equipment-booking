# 物尽其用｜校园共享设备预约与使用登记

> 基于老师提供的《简单的共享设备使用登记系统》模拟服务端 v0.1，完成设备目录、日期日历、登记历史、按日期预约和使用统计。

## 视觉与交互\n\n界面采用低饱和亚麻白、鼠尾草绿、雾蓝与陶土色，按“校园工坊使用档案”组织：减少装饰性渐变、胶囊按钮和悬浮卡片，保留纸张层次、细分隔线、清晰留白与编辑式标题。重点信息使用克制的色彩提示，避免大面积渐变和装饰性视觉噪声。\n\n## 核心架构

本项目将课程核心业务与扩展业务分开，避免用自建数据库冒充老师指定接口：

- **课程模拟服务端 v0.1（核心数据源）**：设备列表、设备登记记录、日期查询、设备编号列表、登记提交。浏览器通过 course-api.js 调用老师提供的 WCF 服务。
- **Supabase（可选扩展）**：邮箱账号、角色、报修、候补、公告、维护及站内消息。Supabase 不替代课程服务端的设备登记记录。

课程接口没有小时级时段、使用用途、登记人身份字段。因此主登记表按**自然日**工作；页面不再要求填写服务端无法保存的时段和用途，也不会虚构这些数据。

## 功能

### 课程核心功能
- 设备列表：调用 getDevices?page=&pageSize=，汇总分页数据后在前端分页展示。
- 设备日历：调用 getRecordByNo?no=&start=&end=，展示指定设备的日期登记情况。
- 当日记录：调用 getRecordByDate?date=&page=&pageSize=，展示当天已登记记录。
- 空闲设备：基于当天完整登记记录与设备列表求差集，不会只用当前分页推断空闲。
- 设备历史：按设备编号读取日期区间内的全部记录，并在页面分页展示。
- 日期登记：调用 regDevice?No=&UseDates=；服务端返回冲突日期时逐一提示，成功后刷新日历和当日记录。
- 设备编号：兼容 getDeviceNo 返回的 XML 字符串数组。
- 离线只读：成功读取的设备目录、日期记录、设备历史会保存为本机只读快照；服务端暂时不可用时允许查看快照，并明确标记离线状态，禁用登记提交。连接状态依据真实请求结果更新，不再仅因接口适配器已加载就显示在线。

### 可选扩展功能
- Supabase Auth 邮箱注册、验证、登录和密码重置。
- 用户/管理员角色、报修、候补、维护公告和站内消息。
- 若没有配置 Supabase，仍可点击登录页的“直接进入设备登记”进入课程访客模式；访客模式仅开放课程核心功能。

## 项目结构

- index.html：页面结构、设备目录、日历、登记弹窗。
- styles.css：响应式布局、纸感配色、组件样式。
- app.js：页面状态、渲染、交互与登记流程。
- course-api.js：老师 v0.1 WCF 服务适配器、XML/.NET 日期解析、请求超时、分页与离线只读缓存。
- dev-server.py：本地静态文件服务器和仅转发五个课程接口的同源代理，不实现业务逻辑。
- cloud-service.js：统一业务接口；核心设备数据转发至课程服务端。
- auth-service.js、cloud-workflow.js：可选 Supabase 账号与扩展工作流。
- config.js：课程服务端地址、Supabase 项目公开 URL/key。
- supabase/migrations/：可选扩展数据库结构与权限策略。
- tests/cloud-config.test.js：静态契约检查。

## 运行方法

### 1. 启动老师的模拟服务端

在运行前端的同一台电脑上启动老师提供的“模拟服务端.exe”，确认监听地址为：

~~~text
http://127.0.0.1:12345
~~~

先在浏览器单独检查：

~~~text
http://127.0.0.1:12345/getDevices?page=1&pageSize=5
http://127.0.0.1:12345/getDeviceNo
~~~

如果服务端启动失败，按老师文档检查端口占用和 URL ACL 权限。

### 2. 启动前端

在项目根目录运行：

~~~powershell
py dev-server.py
~~~

打开 http://127.0.0.1:5500

不要直接双击 index.html。dev-server.py 仅提供静态文件并把 /course-api/ 下的五个白名单请求转发给老师的 127.0.0.1:12345 服务，避免浏览器跨域限制；设备数据和登记逻辑仍完全由老师的模拟服务端处理。访问 http://127.0.0.1:5500/course-api/ 会执行只读健康检查（实际请求 getDevices?page=1&pageSize=1），返回一条设备数据代表代理与老师服务端均连通；若返回 502，请检查老师服务端是否启动及端口 12345。公网部署不能直接访问你电脑上的 localhost 服务，课程演示请在本机运行。

### 3. 配置接口地址

默认配置位于 config.js：

~~~js
courseApiBaseUrl: "http://127.0.0.1:5500/course-api",
courseApiTimeoutMs: 8000
~~~

课程演示使用本机同源代理，因此不要求老师的 WCF 服务额外配置 CORS。

### 4. 可选：启用 Supabase 扩展

项目已连接独立 Supabase 项目。数据库已建立 profiles、equipment、reservations、issues、waitlist、announcements、maintenance_windows、conversations、conversation_members、messages 等表，且业务表已启用 RLS。

Supabase 扩展需要完成邮箱验证/SMTP、管理员账号配置和相应数据初始化。**课程核心设备目录和登记记录不依赖 Supabase 设备表。** 不要把 service_role/secret key 放入浏览器或 GitHub。

## 接口映射

| 老师接口 | 页面用途 | 参数 |
|---|---|---|
| getDevices | 设备列表 | page、pageSize |
| getRecordByNo | 设备月历、设备历史 | no、start、end |
| getRecordByDate | 当日登记、空闲设备 | date、page、pageSize |
| getDeviceNo | 设备编号选项 | 无 |
| regDevice | 提交多日期登记 | No、UseDates（逗号分隔） |

服务端返回的 /Date(milliseconds+0800)/ 使用兼容解析；显示日期时按返回的时区偏移还原，避免在非中国时区浏览器中日期错一天。

## 自测清单

1. 启动模拟服务端，确认设备列表能加载且设备数量与接口返回一致。
2. 切换设备，检查月历日期标记与 getRecordByNo 返回记录一致。
3. 切换日期，检查已登记列表、空闲设备列表和分页。
4. 查看设备历史，检查登记日期和登记时间。
5. 选择一个未冲突日期登记，确认成功后日历与当日记录刷新。
6. 选择已冲突日期登记，确认页面显示服务端返回的冲突日期，且不误报成功。
7. 先成功加载设备和日期记录，再停止模拟服务端，确认页面切换为“离线·只读”，可以查看已有快照但不能提交登记。
8. 在非 UTC+8 时区浏览器检查 .NET 日期解析，确认日期不偏移。

## 本地静态检查

~~~powershell
py -m py_compile dev-server.py
node --check app.js
node --check course-api.js
node --check cloud-service.js
node --check auth-service.js
node --check cloud-workflow.js
node tests/cloud-config.test.js
~~~

## 已知边界

- 老师 v0.1 接口是按日期登记，不支持小时级预约、用途、用户身份、取消登记、服务端统计总页数。
- 当前页面对使用记录按日期展示，不应把它解释为小时级预约系统。
- 离线只读快照保存在当前浏览器本地存储中，仅用于显示最近一次成功读取的数据；不会在离线时伪造或排队提交登记。成功登记后会清除旧快照，重新向服务端读取。
- 本地代理只允许转发文档规定的五个 GET 接口；不提供任意 URL 转发，不修改响应数据，也不保存业务记录。
- Supabase 账号和沟通属于扩展模块，不是老师 v0.1 接口提供的能力。

## 一键启动（Windows）

将老师原版 ZIP 完整解压到项目根目录 `course-server/`，保留 EXE 与原始配置、数据文件的相对位置。运行 `powershell -NoProfile -File .\start-campus.ps1`。脚本先检查真实设备接口，必要时启动原版 EXE，确认接口响应后才启动前端代理。若启动失败，按老师文档检查权限和端口。原版 ZIP 未随本次提交上传；启动脚本尚未在真实 Windows 环境验收。
