# Codex 子 Agent 右侧抽屉设计规格

- 状态：已确认
- 日期：2026-08-18
- 范围：CloudCLI UI 的 Codex provider

## 结论

CloudCLI 在父会话中保留现有上下文，并用右侧独立抽屉展示 Codex 子 Agent 的完整线程。抽屉不创建新的侧边栏会话，也不替换父会话路由。只有 Codex 明确返回 `canAcceptDirectInput: true` 时，抽屉才允许用户向该子线程发送消息。

## 问题

当前 UI 能识别部分 subagent/Task 结果，但只把它们渲染成父消息内的折叠摘要。用户可以知道父 Agent 派出了子 Agent，却无法完成以下操作：

- 打开子 Agent 的独立消息流；
- 查看子 Agent 的运行状态、角色和完整工具记录；
- 在嵌套子 Agent 之间导航；
- 在协议允许时直接向子 Agent 追加输入。

Codex 已为线程提供父子关系和独立内容读取能力。UI 需要保留这层关系，而不是把子 Agent 降级为普通工具调用或扁平历史会话。

## 目标

第一版必须满足以下结果：

1. 用户从父会话内的子 Agent 卡片打开右侧抽屉。
2. 父会话继续挂载，并保留滚动位置和输入草稿。
3. 抽屉展示选中子线程的完整消息、工具活动、状态和元数据。
4. 嵌套子 Agent 在同一个抽屉内切换，通过面包屑返回祖先线程。
5. 输入能力由 `canAcceptDirectInput` 控制；未知、`null` 或 `false` 均按只读处理。
6. 桌面端支持调整抽屉宽度，窄屏端使用全屏层。

## 非目标

第一版不包含以下能力：

- 把子 Agent 持久化为左侧一级会话；
- 同时叠加多个抽屉；
- 在一个页面并排监督多个子 Agent；
- 为缺少 Codex 能力标记的线程强行发送输入；
- 改变 Claude、Cursor 或其他 provider 的 subagent 交互；
- 依赖尚未在当前 Codex 运行时实现的 `thread/items/list`。

## 已确认的交互

### 从父会话打开抽屉

父消息中的子 Agent 卡片保留摘要信息，并增加明确的可进入状态。卡片至少显示：

- Agent 昵称或回退名称；
- 角色；
- 运行状态；
- 最近活动或最终结果摘要；
- “查看详情”入口。

点击卡片后，UI 打开右侧抽屉并读取对应 `threadId`。左侧会话选中项和父会话 URL 不变。抽屉状态通过查询参数或页面内状态表达，不能把子线程伪装成普通父会话。

建议使用以下可分享 URL：

```text
/session/:parentSessionId?subagent=:threadId
```

直接打开该 URL 时，页面先恢复父会话，再打开子 Agent 抽屉。无效或不属于该父会话的 `threadId` 必须显示错误，不能静默打开其他线程。

### 抽屉结构

抽屉包含四个固定区域：

1. **标题栏**：关闭按钮、Agent 名称、provider、角色和更多操作。
2. **状态栏**：运行状态、父任务名称和运行时长。
3. **线程内容**：按原始顺序展示消息、推理摘要、工具调用、变更和嵌套 Agent 活动。
4. **输入区**：仅在线程可接收直接输入时启用。

抽屉关闭后，父会话恢复原有视觉状态。关闭操作不得重新请求父消息、清空父输入或改变父会话滚动位置。

### 嵌套子 Agent

子线程再次产生子 Agent 时，内容区展示可进入的嵌套 Agent 卡片。点击后复用当前抽屉，不再叠加第二层抽屉。

标题栏显示完整导航路径：

```text
父会话 > 子 Agent A > 子 Agent B
```

点击任一祖先节点时，抽屉读取该节点对应线程。浏览器返回键按相反顺序退出嵌套层级；回到第一层后再次返回才关闭抽屉。

### 输入能力

输入区遵循默认拒绝原则：

| `canAcceptDirectInput` | UI 行为 |
|---|---|
| `true` | 显示可编辑输入框和发送按钮 |
| `false` | 显示只读说明，不显示发送按钮 |
| `null` 或缺失 | 按只读处理，并说明能力未知 |

发送前，服务端必须重新检查线程能力。前端状态不能作为授权依据。若线程在用户输入期间结束或失去输入能力，服务端返回可识别的冲突错误，前端保留草稿并切换为只读状态。

### 尺寸与响应式行为

- 桌面端默认宽度为视口的 `56%`。
- 用户可拖动左边界调整宽度。
- 宽度限制为 `420–900px`，同时不能让父会话可见区域小于 `320px`。
- 视口宽度不足以同时满足两个最小宽度时，抽屉切换为全屏层。
- 用户调整后的宽度保存在本地偏好中，不写入会话数据。

## 数据来源与后端边界

### 已验证的 Codex 能力

当前安装的 Codex app-server 提供以下可用能力：

- `thread/list({ parentThreadId })`：读取直接子线程；
- `thread/list({ ancestorThreadId })`：读取全部后代线程；
- `thread/read({ threadId, includeTurns: true })`：读取完整子线程；
- 线程元数据：`parentThreadId`、`agentNickname`、`agentRole`、`canAcceptDirectInput` 和状态；
- 线程项目：`collabAgentToolCall` 和 `subAgentActivity`。

虽然生成的 schema 包含 `thread/items/list`，当前 Codex `0.147.0` 运行时返回“不支持”。第一版不得依赖该方法。

### 建议的服务端接口

Provider route 只负责参数解析和响应包装。Codex app-server 调用、父子关系校验和错误映射放入 Codex service/provider 层。

```text
GET /api/providers/codex/sessions/:parentSessionId/subagents
GET /api/providers/codex/sessions/:parentSessionId/subagents/:threadId
POST /api/providers/codex/sessions/:parentSessionId/subagents/:threadId/input
```

列表响应包含直接子线程的轻量摘要：

```ts
type CodexSubagentSummary = {
  threadId: string;
  parentThreadId: string;
  agentNickname: string | null;
  agentRole: string | null;
  status: string;
  canAcceptDirectInput: boolean | null;
  updatedAt: string | null;
};
```

详情响应包含线程元数据、按 turn 分组的规范化项目，以及直接子线程摘要。API 不向前端暴露 app-server 的原始 JSON-RPC envelope。

### 关系校验

服务端不能只凭 `threadId` 返回线程。每次读取和发送都必须验证：

1. 当前用户可以访问父 CloudCLI 会话；
2. 子线程的祖先链包含该父会话对应的 Codex thread；
3. provider 为 Codex；
4. 发送输入时 `canAcceptDirectInput` 仍为 `true`。

关系校验失败返回 `404`，避免泄露其他线程是否存在。能力冲突返回 `409`。

## 前端状态模型

抽屉状态与父聊天消息状态分离：

```ts
type SubagentDrawerState = {
  parentSessionId: string;
  activeThreadId: string;
  navigationPath: CodexSubagentSummary[];
  width: number;
  mode: 'drawer' | 'fullscreen';
};
```

建议组件边界：

- `SubagentTriggerCard`：父消息内的入口；
- `SubagentDrawer`：抽屉容器、尺寸和关闭行为；
- `SubagentBreadcrumbs`：嵌套导航；
- `SubagentThreadView`：子线程内容；
- `SubagentStatusBar`：状态和运行时信息；
- `SubagentComposer`：能力受控的输入区。

现有 `SubagentContainer` 可以继续负责父消息内摘要，但不应同时承担独立线程的数据请求和抽屉生命周期。

## 加载、刷新与错误状态

### 首次加载

打开抽屉后立即显示骨架屏，并保留父会话。请求成功后一次性替换内容，避免消息逐块跳动。

### 活动线程刷新

第一版以 `thread/read(includeTurns: true)` 作为权威快照。仅在抽屉可见且子线程处于活动状态时执行有限轮询；线程进入 `idle`、`notLoaded` 或错误终态后停止轮询。第一版不同时维护实时追加和全量覆盖两套状态。

直接输入复用父会话当前存活的 Codex app-server client。活动 turn 使用 `turn/steer`，空闲但仍加载的线程使用 `turn/start`。父会话没有活动 client、子线程未加载或 `canAcceptDirectInput` 不为 `true` 时，接口返回 `409`，抽屉保持只读。

### 错误处理

- **线程不存在或不属于父会话**：抽屉显示不可访问，并提供关闭操作。
- **Codex app-server 不可用**：保留抽屉和重试按钮，不影响父会话。
- **加载中断**：保留最近成功快照，并标明内容可能过期。
- **发送冲突**：保留输入草稿，刷新能力状态。
- **父会话被删除**：关闭抽屉并返回会话列表。

## 可访问性与键盘行为

- 抽屉使用 dialog 语义并提供可读标题。
- 打开时把焦点移动到抽屉标题或首个可操作元素。
- `Escape` 先退出当前嵌套层级；第一层时关闭抽屉。
- 关闭后焦点返回触发该抽屉的子 Agent 卡片。
- 拖动宽度不能是唯一调整方式；提供键盘可操作的分隔条。
- 状态不能只依赖颜色，必须同时显示文字。
- 全屏模式需要明确的“返回父会话”按钮。

## 测试与验收

### 服务端测试

- 列出直接子线程，不混入其他父线程的子 Agent；
- 读取完整线程并规范化 `collabAgentToolCall`、`subAgentActivity`；
- 拒绝跨父会话读取；
- `canAcceptDirectInput` 为 `false`、`null` 或缺失时拒绝发送；
- 能力在发送前变化时返回 `409`；
- app-server 错误映射为稳定的 API 错误结构。

### 前端测试

- 点击卡片打开抽屉，父会话不卸载；
- 关闭抽屉后恢复父滚动位置、输入草稿和焦点；
- 面包屑和浏览器返回键按层级导航；
- 输入框严格遵循能力字段；
- 桌面尺寸约束和窄屏全屏模式生效；
- 加载、空线程、错误、运行中和已结束状态可区分；
- 未知 Codex item 使用安全回退渲染，不导致整个抽屉崩溃。

### 验收场景

以一个父线程、两个直接子线程和一个二级子线程为基准数据：

1. 打开父会话，进入第一个子 Agent。
2. 验证父会话仍保持原滚动位置。
3. 从抽屉进入二级子 Agent，再通过面包屑返回。
4. 验证可输入线程可以发送，不可输入线程只读。
5. 调整抽屉宽度并刷新页面，验证本地宽度偏好恢复。
6. 缩窄视口，验证抽屉切换为全屏。
7. 关闭抽屉，验证焦点返回原卡片。

## 实施顺序

1. 在 Codex backend service/provider 层封装 `thread/list`、`thread/read` 和受控输入。
2. 添加关系校验、稳定 DTO 和 provider routes。
3. 映射 Codex 子线程 item 为前端可复用的规范化消息类型。
4. 实现抽屉状态、URL 恢复和父会话入口卡片。
5. 实现嵌套导航、能力受控输入和响应式尺寸。
6. 补齐服务端、前端和端到端验收测试。

这个顺序先建立可信数据边界，再添加视觉入口，避免 UI 在缺少父子关系校验时暴露任意 Codex 线程。
