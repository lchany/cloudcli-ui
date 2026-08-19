# Codex 子 Agent 右侧抽屉实现计划

- 设计规格：`docs/specs/2026-08-18-codex-subagent-drawer-design.md`
- 目标 provider：Codex
- 交付方式：按任务顺序实现，每个任务先补失败测试，再写最小代码

## 实现结论

第一版使用父会话作用域的 REST 快照接口读取子线程，并在活动期间有限轮询。直接输入复用父 Codex 运行时当前存活的 app-server client：活动 turn 调用 `turn/steer`，空闲且仍加载的线程调用 `turn/start`。父会话和子线程不新增数据库会话行，左侧会话列表保持不变。

## 约束

- 仅支持 Codex；其他 provider 保留当前表现。
- 不使用当前 Codex 0.147.0 尚未实现的 `thread/items/list`。
- 所有读取和输入接口都验证子线程属于父会话对应的原生 Codex thread。
- `canAcceptDirectInput` 不是前端授权。服务端发送前必须重新读取并验证。
- 子线程不写入顶层 sessions 数据库，也不进入左侧会话列表。
- Backend route 仅解析参数、调用 service、包装响应。
- 默认测试脚本存在 tsconfig 缺陷；后端测试使用 `TSX_TSCONFIG_PATH=server/tsconfig.json`。

## 实现前协议门禁

schema 已确认 `turn/steer`、`turn/start`、`expectedTurnId` 和 `canAcceptDirectInput` 的字段契约，但尚未在“CloudCLI 父 runtime 正持有 app-server writer”的真实活动子线程上验证直接输入。

任务 4 开始时先建立一个受控父线程和 child，验证同一个活动 client 能完成以下只读/最小输入探测：

1. `thread/list({ ancestorThreadId })` 返回 child；
2. `thread/read({ includeTurns: true })` 返回 `canAcceptDirectInput: true` 和当前 turn ID；
3. `turn/steer` 接受带 `expectedTurnId` 的最小测试输入；
4. child 完成后 handler 正常解除订阅。

若任一前置条件不成立，继续交付可查看的抽屉，但保持输入区只读，并把协议差异记录为阻塞项。禁止启动第二个 writer、fork child 或把 `null` capability 当作 `true`。

## 任务 1：定义稳定 DTO 和子线程元数据

### 修改文件

- `server/shared/types.ts`
- `src/stores/useSessionStore.ts`
- `src/components/chat/types/types.ts`

### 步骤

1. 在 `server/shared/types.ts` 增加带详细注释的共享类型：
   - `CodexSubagentSummary`
   - `CodexSubagentThreadDetail`
   - `CodexSubagentTurnStatus`
2. 为 `NormalizedMessage` 增加可选字段：
   - `subagentThreadId`
   - `subagentParentThreadId`
   - `subagentNickname`
   - `subagentRole`
3. 在前端 `NormalizedMessage` 和 `ChatMessage` 对应类型中加入相同的只读元数据。
4. 更新 `normalizedToChatMessages` 的共享字段复制逻辑，确保元数据进入触发卡片。

### 验证

```bash
npm run typecheck
```

## 任务 2：统一 Codex app-server ThreadItem 规范化

### 新增文件

- `server/modules/providers/list/codex/codex-thread-items.provider.ts`
- `server/modules/providers/tests/codex-thread-items.test.ts`

### 修改文件

- `server/modules/providers/list/codex/codex-runtime.provider.ts`

### 步骤

1. 先为以下 item 写失败测试：
   - `userMessage`
   - `agentMessage`
   - `reasoning`
   - `commandExecution`
   - `fileChange`
   - `mcpToolCall`
   - `webSearch`
   - `plan`
   - `collabAgentToolCall`
   - `subAgentActivity`
   - 未知 item 的安全回退
2. 新增 `CodexThreadItemNormalizer`。该 provider 内部组件把一个 app-server item 转成一个或多个 `NormalizedMessage`。
3. 对有输出的工具生成成对的 `tool_use`/`tool_result`，共用稳定 `toolId`。
4. `collabAgentToolCall` 和 `subAgentActivity` 映射为带 `subagentThreadId` 的 `Task` 消息或活动通知。
5. 用该 normalizer 替换 runtime 中的 `adaptCompletedItem` 分支，避免 live 和 drawer 快照产生两种显示语义。

### 验证

```bash
TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test \
  server/modules/providers/tests/codex-thread-items.test.ts \
  server/modules/providers/tests/codex-app-server.test.ts
```

## 任务 3：补齐父会话历史中的 child thread ID

### 修改文件

- `server/modules/providers/list/codex/codex-sessions.provider.ts`
- `server/modules/providers/tests/codex-sessions.test.ts`

### 步骤

1. 扩展测试夹具，使 `sub_agent_activity` 同时包含 `event_id`、`agent_path` 和 `agent_thread_id`。
2. 扩展 `CodexSubagentRecord`，保存 `agentThreadId`。
3. 把 `agent_thread_id` 写入合成 `Task` 消息的规范化元数据或 `toolInput`。
4. 验证历史消息重新打开后，子 Agent 卡片能得到确切 `threadId`，而不是根据任务名猜测。
5. 保持 synchronizer 排除子 rollout 顶层索引的既有测试为绿色。

### 验证

```bash
TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test \
  server/modules/providers/tests/codex-sessions.test.ts
```

## 任务 4：实现父会话作用域的子线程 service

### 新增文件

- `server/modules/providers/services/codex-subagents.service.ts`
- `server/modules/providers/tests/codex-subagents.service.test.ts`

### 修改文件

- `server/modules/providers/list/codex/codex-runtime.provider.ts`

### 步骤

1. 为 service 注入 app-server client factory 和“活动父 Codex 访问器”，使测试不启动真实 CLI。
2. 先执行“实现前协议门禁”。把实际响应字段固化为测试 fixture；失败时按门禁规则降级为只读，不继续实现发送分支。
3. 在 runtime 中暴露窄接口，只允许 service：
   - 取得活动父 thread ID；
   - 在同一 client 上执行 `thread/list`、`thread/read`、`turn/steer` 和 `turn/start`；
   - 不直接取得或停止底层 client。
4. 为活动 session 增加 child handler 生命周期表。子线程开始/steer 前注册 handler；`turn/completed`、父 runtime 结束或异常时解除订阅。
5. child handler 复用现有审批映射，把审批请求绑定到父 app session；其他 child 增量不写入父消息列表，抽屉仍以轮询快照为权威来源。
6. `listSubagents(parentSessionId)`：
   - 从数据库解析父 app session；
   - 验证 provider 为 Codex 且存在 `provider_session_id`；
   - 调用 `thread/list({ parentThreadId })`；
   - 返回轻量摘要。
7. `getSubagent(parentSessionId, threadId)`：
   - 使用 `thread/list({ ancestorThreadId })` 验证后代关系；
   - 使用活动 client 优先读取，否则使用短生命周期只读 client；
   - 调用 `thread/read({ includeTurns: true })`；
   - 用 `CodexThreadItemNormalizer` 返回规范化消息。
8. `sendInput(parentSessionId, threadId, content)`：
   - 只允许使用活动父 client；
   - 再次验证后代关系和 `canAcceptDirectInput === true`；
   - 最近 turn 为 `inProgress` 时调用 `turn/steer`，并传入 `expectedTurnId`；
   - 没有活动 turn 时调用 `turn/start`；
   - capability、活动 client 或 turn 前置条件变化时返回稳定 `409` 错误。
9. `finally` 中只停止 service 自己创建的只读 client，绝不停止 runtime 持有的活动 client。

### 必测错误

- 父会话不存在；
- 父会话不是 Codex；
- 父会话尚无原生 thread ID；
- child 不属于该父线程；
- app-server 不可用；
- `canAcceptDirectInput` 为 `false`、`null` 或缺失；
- `expectedTurnId` 竞争冲突；
- child 审批请求仍能进入父 session 的审批通道；
- child handler 在完成和父 runtime 退出时解除订阅；
- 只读 client 正常和异常路径都被关闭。

### 验证

```bash
TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test \
  server/modules/providers/tests/codex-subagents.service.test.ts
```

## 任务 5：添加薄 REST routes

### 修改文件

- `server/modules/providers/provider.routes.ts`
- `server/modules/providers/tests/codex-subagents.service.test.ts`
- `server/modules/providers/tests/codex-subagent-routes.test.ts`

### 接口

```text
GET  /api/providers/codex/sessions/:parentSessionId/subagents
GET  /api/providers/codex/sessions/:parentSessionId/subagents/:threadId
POST /api/providers/codex/sessions/:parentSessionId/subagents/:threadId/input
```

### 步骤

1. 复用现有 session ID 校验，并为 `threadId` 使用相同的保守字符规则。
2. POST body 只接受去除首尾空白后仍非空的字符串 `content`，上限为 20,000 个 JavaScript 字符单元。
3. route 调用 `codexSubagentsService`，使用 `createApiSuccessResponse` 返回结果。
4. service 将关系失败映射为 `404`，能力/活动状态竞争映射为 `409`，Codex 不可用映射为可重试的 `503`。
5. 不在 route 中访问数据库或创建 app-server client。
6. 复用 `/api/providers` 的现有认证中间件和同源 `authenticatedFetch`；不接受客户端提供 cwd、provider、parent native ID 或 app-server 参数。
7. 错误响应只返回稳定 code 和用户可理解的说明，不回传 CLI 路径、原始 RPC payload 或堆栈。
8. 不记录输入正文、线程消息或工具结果；日志只记录脱敏后的 app session ID、错误类别和状态码。
9. 为 path/body 解析函数添加 route 单元测试，覆盖非法 ID、空输入、超长输入和多余字段忽略行为。

### 验证

```bash
npm run typecheck
TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test \
  server/modules/providers/tests/codex-subagents.service.test.ts \
  server/modules/providers/tests/codex-subagent-routes.test.ts
```

## 任务 6：实现前端 API 与抽屉状态 hook

### 新增文件

- `src/components/chat/subagents/subagentApi.ts`
- `src/components/chat/subagents/useSubagentDrawer.ts`
- `src/components/chat/subagents/subagentState.test.ts`

### 步骤

1. `subagentApi.ts` 封装三个父会话作用域接口，并统一解析 `{ success, data }` 和 API 错误。
2. `useSubagentDrawer` 管理：
   - 当前 `threadId`；
   - 面包屑路径；
   - loading/error/stale 状态；
   - 输入草稿与提交状态；
   - 抽屉宽度和本地持久化；
   - 返回触发元素的 focus ref。
3. 使用 `?subagent=<threadId>` 恢复第一层抽屉；嵌套层级写入 history state，使浏览器返回键逐级退出。
4. 抽屉可见且线程 `status.type === 'active'` 时每 2 秒读取一次权威快照。
5. `idle`、`notLoaded`、`systemError`、页面隐藏或抽屉关闭时停止轮询。
6. 请求使用 `AbortController`；切换 thread 时丢弃旧响应。
7. 把宽度 clamp、路径 push/pop、轮询判断拆成纯函数，使用 Node test 覆盖，不新增测试框架依赖。

### 验证

```bash
node --import tsx --test src/components/chat/subagents/subagentState.test.ts
npm run typecheck
```

## 任务 7：实现右侧抽屉和线程内容

### 新增文件

- `src/components/chat/subagents/SubagentDrawer.tsx`
- `src/components/chat/subagents/SubagentThreadView.tsx`
- `src/components/chat/subagents/SubagentComposer.tsx`
- `src/components/chat/subagents/SubagentDrawer.test.tsx`
- `src/components/chat/subagents/index.ts`

### 修改文件

- `src/shared/view/ui/Dialog.tsx`
- `src/shared/view/ui/index.ts`

### 步骤

1. 扩展 `DialogContent.onEscapeKeyDown`，传入键盘事件；调用方 `preventDefault()` 时不自动关闭。保持现有 Dialog 行为不变。
2. `SubagentDrawer` 复用 Dialog 的 portal、overlay、focus trap 和 focus restore，并覆盖为右侧定位和滑入样式。
3. 添加键盘可操作的宽度分隔条：方向键按固定步长调整，指针拖动使用同一 clamp 函数。
4. 桌面默认 `56vw`，限制 `420–900px`，并保证父区域至少 `320px`；不足时切换全屏。
5. 标题栏展示关闭按钮、面包屑、昵称、角色和状态文字。
6. `SubagentThreadView` 使用 `normalizedToChatMessages` 和现有消息/工具渲染能力；未知 item 保留安全回退卡片。
7. `SubagentComposer` 仅在 `canAcceptDirectInput === true` 时显示可编辑输入。提交 `409` 时保留草稿并刷新详情。
8. SSR 测试覆盖只读、可输入、错误、空线程和嵌套面包屑标记；交互状态由任务 6 的纯函数测试覆盖。

### 验证

```bash
node --import tsx --test \
  src/components/chat/subagents/subagentState.test.ts \
  src/components/chat/subagents/SubagentDrawer.test.tsx
npm run typecheck
```

## 任务 8：把父消息卡片接入抽屉

### 修改文件

- `src/components/chat/tools/components/SubagentContainer.tsx`
- `src/components/chat/tools/ToolRenderer.tsx`
- `src/components/chat/view/subcomponents/MessageComponent.tsx`
- `src/components/chat/view/subcomponents/ToolGroupContainer.tsx`
- `src/components/chat/view/subcomponents/ChatMessagesPane.tsx`
- `src/components/chat/view/ChatInterface.tsx`
- `src/components/chat/hooks/useChatMessages.ts`

### 步骤

1. `SubagentContainer` 增加 `onOpenSubagent` 和可访问的“查看详情”按钮；缺少 `subagentThreadId` 时保持当前折叠摘要。
2. 从 `ChatInterface` 创建唯一 drawer hook，并把打开回调向下传到消息组件。
3. `ChatInterface` 在父消息区域之外渲染一个 `SubagentDrawer`，确保父聊天状态不因打开/关闭而卸载。
4. 同时覆盖普通消息和 `ToolGroupContainer` 内消息的回调传递。
5. 关闭抽屉后恢复触发按钮焦点；父滚动容器和 ChatComposer state 不重置。
6. 只有 provider 为 Codex 且消息包含有效 child thread ID 时启用入口。

### 验证

```bash
npm run typecheck
node --import tsx --test \
  src/components/chat/subagents/subagentState.test.ts \
  src/components/chat/subagents/SubagentDrawer.test.tsx
```

## 任务 9：补充文案、响应式与手工验收

### 修改文件

- `src/i18n/locales/en/chat.json`
- `src/i18n/locales/zh-CN/chat.json`
- 其他仓库要求同步的 locale 文件

### 步骤

1. 添加标题、状态、只读原因、加载、重试、发送冲突和返回父会话文案。
2. 保证缺失翻译有英文 default value，不阻塞现有 locale。
3. 使用真实父线程、两个直接 child 和一个二级 child 执行规格中的七步验收。
4. 验证刷新带 `?subagent=` 的页面能恢复父会话和抽屉。
5. 验证 400px、768px、1440px 三种宽度。
6. 验证键盘 Tab、Shift+Tab、Escape、左右方向键和焦点恢复。

## 任务 10：完整回归与提交

### 自动验证

```bash
TSX_TSCONFIG_PATH=server/tsconfig.json npm test
node --import tsx --test \
  src/components/chat/subagents/subagentState.test.ts \
  src/components/chat/subagents/SubagentDrawer.test.tsx \
  src/components/chat/tools/components/ContentRenderers/QuestionAnswerContent.test.tsx \
  src/components/chat/utils/localFileLinks.test.ts \
  src/components/git-panel/utils/commitGraph.test.ts \
  src/lib/httpStreamSocket.test.ts \
  src/stores/sessionMessageReconciliation.test.ts
npm run typecheck
npm run lint
npm run build
```

### 审查清单

- Backend 跨模块 import 只通过 barrel；
- routes 不包含数据库、进程或协议业务逻辑；
- 新增 export 都有消费者说明；
- 没有创建子 Agent session 数据库行；
- 所有 child 读取/发送均校验父子关系；
- `null` capability 始终只读；
- runtime client 所有权明确，service 不会停止活动 client；
- 父会话滚动、草稿和处理状态不受抽屉影响；
- 未修改无关 lint 警告或遗留架构债务。
- 输入长度受限，重复提交在请求完成前被禁用；服务端仍以 `expectedTurnId` 防止竞态。
- API 错误和日志不包含线程正文、CLI 路径、凭据或原始 RPC payload。

## 建议提交拆分

1. `feat(codex): expose parent-scoped subagent threads`
2. `feat(chat): add Codex subagent drawer`
3. `test(chat): cover subagent drawer navigation`

每个提交都应保持 typecheck 和对应窄测试为绿色。最终提交前运行完整回归。
