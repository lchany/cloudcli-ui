# CloudCLI 固定 HTTPS/SSE 实时传输设计

## 目标

让 `cloudcli.lchych.fun` 与 `dsl666.lchych.fun` 在公司网络拦截 WebSocket 的条件下，主聊天 `/ws` 和网页终端 `/shell` 都能正常交互。

公网入口保持在 `47.236.98.70`。浏览器不再尝试原生 WebSocket，也不增加探测、超时回退或双栈兼容逻辑；两类实时连接固定使用普通 HTTPS 请求和 SSE 下行流。

## 已确认现状

- 两个域名均指向公网入口 `47.236.98.70`，由 Nginx 提供静态页面并转发后端请求。
- 当前 1.37.0 前端对主聊天直接执行 `new WebSocket(.../ws)`，网页终端直接执行 `new WebSocket(.../shell)`。
- 公网入口已有主聊天用的 HTTP/SSE bridge 和 `/ws-compat/` Nginx 路由，但当前新版前端没有调用它。
- Nginx 只负责 HTTPS 路由；HTTP/SSE 与后端 WebSocket 之间的协议转换由 bridge 完成。

## 方案选择

### 方案 A：共享传输适配器和单个双通道 bridge（采用）

前端实现一个最小 `HttpStreamSocket` 接口，主聊天和网页终端共同使用。公网入口上每个后端保留一个 bridge 实例，bridge 只允许两个固定目标：`/ws` 和 `/shell`。

优点是前端协议逻辑只有一份，每个后端仍只维护一个 bridge 服务，认证、清理和日志行为一致。bridge 必须使用固定通道白名单，不能接受任意 WebSocket 地址。

### 方案 B：聊天和终端分别运行 bridge 实例

每个后端为 `/ws`、`/shell` 各运行一个 bridge，代码改动较小，但服务、端口、systemd 单元和 Nginx upstream 数量翻倍，长期运维成本更高。

### 方案 C：在两个前端模块中分别实现 HTTP/SSE

可以减少类型抽象，但会重复 SSE 解析、发送、关闭、认证和异常处理，后续两条通道容易出现行为漂移，因此不采用。

三个方案都不包含原生 WebSocket fallback；根据用户要求采用方案 A。

## 请求链路

主聊天：

```text
Browser HTTPS/SSE
  -> 47 Nginx /ws-compat/
  -> per-domain bridge channel=ws
  -> FRP upstream /ws
  -> CloudCLI
```

网页终端：

```text
Browser HTTPS/SSE
  -> 47 Nginx /shell-compat/
  -> per-domain bridge channel=shell
  -> FRP upstream /shell
  -> CloudCLI
```

域名继续决定实际后端：`cloudcli.lchych.fun` 使用当前 13 机器的 FRP upstream，`dsl666.lchych.fun` 使用当前 59 机器的 FRP upstream。前端只访问同源相对路径，不包含机器地址或 FRP 端口。

## 前端设计

新增一个小型实时传输接口，暴露业务当前真正使用的能力：

- `readyState`
- `send(string | binary)`
- `close()`
- `onopen`、`onmessage`、`onclose`、`onerror`

`HttpStreamSocket` 的行为：

1. 生成不可预测的连接 ID。
2. 使用带 `Authorization: Bearer <token>` 的同源 `fetch` 打开 SSE 下行流。
3. 解析 bridge 的 `open`、`message`、`close`、`error` 事件；文本帧原样交给现有 JSON 解析，二进制帧按 bridge 协议进行 base64 解码。
4. `send()` 通过同源 HTTPS POST 上传帧，保持调用顺序。
5. `close()` 中止下行请求并向 bridge 发送关闭请求，确保服务端 WebSocket 和子进程及时释放。

公网静态包使用 `VITE_REALTIME_TRANSPORT=http-stream` 明确选择传输模式。该构建中，主聊天上下文创建 `HttpStreamSocket('/ws-compat', token)`，保留现有事件分发和三秒断线重连语义；网页终端创建 `HttpStreamSocket('/shell-compat', token)`，保留 init、输入、resize、停止、输出和退出码处理逻辑。

这是构建期选择，不是运行时探测或回退。普通本地开发和桌面构建继续使用原生 WebSocket，以免要求这些环境部署 47 上的 bridge；公网构建不修改业务消息格式，也不会执行 `new WebSocket`。

## Bridge 与 Nginx 设计

现有 bridge 扩展为两个固定路由组：聊天组连接后端 `/ws`，终端组连接后端 `/shell`。目标地址由服务启动配置和固定通道映射拼接，客户端不能提交 host、port、scheme 或任意 path。

Nginx 为每个域名配置两个同源 location：

- `/ws-compat/` 转发到该域名对应 bridge 的聊天路由。
- `/shell-compat/` 转发到同一 bridge 的终端路由。

SSE location 关闭响应缓冲和缓存，增加适合长连接的读取超时；POST/close 请求保持普通代理行为。现有 `/api`、静态资源和 FRP upstream 不改变。

## 认证与安全边界

- token 仅通过同源 HTTPS `Authorization` 请求头传递，不放入 URL、SSE 数据或日志。
- connect、send、close 三类请求都必须认证；bridge 将连接绑定到首次认证身份，后续请求必须匹配。
- 连接 ID 使用浏览器安全随机源，不能作为唯一鉴权依据。
- bridge 仅允许预配置的 `/ws` 和 `/shell`，防止变成任意 WebSocket 转发器。
- Nginx 和 bridge 错误日志不得记录 Authorization 值或请求体中的终端输入。
- 每个连接在客户端中止、上游关闭、超时或服务退出时双向清理。

## 错误处理

- 建连 HTTP 非 2xx、SSE 格式错误或上游连接失败统一触发 `onerror`，随后触发一次 `onclose`。
- 聊天连接继续由现有上下文按三秒间隔重连，确保同一时刻最多一个活动连接。
- 终端连接失败时退出 connecting 状态并显示现有连接遮罩；由现有终端交互重新连接，不引入无限快速重试。
- 上传请求按调用顺序串行化；一次发送失败关闭当前连接，避免后续终端输入或聊天命令乱序。
- 页面卸载、token 刷新和用户主动断开会 abort 下行 fetch，并清理 bridge 端连接。

## 验证与验收

本地验证：

1. 为 SSE 增量解析、跨 chunk 事件、base64 帧、顺序发送、关闭清理和认证失败增加单元测试。
2. 为主聊天和终端分别验证 open/message/send/close 生命周期。
3. 运行定向测试、TypeScript 类型检查、lint 和生产构建。
4. 执行 `git diff --check` 和变更范围审查。

公网入口验证：

1. 分别从两个域名打开主聊天，确认 Nginx 只出现 `/ws-compat/` 请求，后端会话能持续流式输出。
2. 分别打开网页终端，确认 `/shell-compat/` 能完成 init、输入、resize、输出和关闭。
3. 浏览器网络面板确认没有 `/ws` 或 `/shell` WebSocket 握手。
4. 断开并恢复连接，确认聊天仅建立一个新连接，旧 bridge 连接已释放。
5. 从外部网络复测两个域名；公司网络最终验收由用户完成。

## 部署与回滚

先备份并升级 47 上的 bridge，再更新 Nginx 配置并执行配置检查，随后用 `VITE_REALTIME_TRANSPORT=http-stream` 生成并部署新的前端静态构建。两个域名逐一做聊天和终端验收。

回滚时恢复 bridge、Nginx 配置和上一版静态目录。回滚不会改动 13、59 的 CloudCLI 服务或 FRP 配置。

## 提交边界

规格文档单独提交。用户确认规格后，再修改前端和测试；47 上的 bridge 与 Nginx 配置作为部署变更单独备份和记录，不混入仓库源码提交。当前分支已有功能提交和 `.gbrain-project.yaml`，本任务不得修改或纳入它们。
