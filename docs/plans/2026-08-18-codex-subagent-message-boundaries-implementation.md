# Codex 子 Agent 消息边界修复实施计划

## 目标

修复子 Agent 回传父线程被误显示为嵌套 Agent，以及已关联子线程卡片与父 Agent 最终回答重复展示结果的问题。

## 步骤

1. 扩展 Codex 线程项目规范化上下文，显式传入父线程和已确认的直接后代线程集合。
2. 仅把指向已确认后代线程的协作活动转换为可导航 `Task`；忽略指向父线程的回传活动。
3. 增加后端单元测试，覆盖父向回传、真实子级和未知方向。
4. 调整 `SubagentContainer`：有 `subagentThreadId` 时隐藏内嵌最终结果；无 ID 时保持旧会话回退。
5. 增加前端渲染测试，覆盖关联与未关联卡片。
6. 运行针对性测试、TypeScript 检查、lint 和构建；检查变更范围后提交。
7. 本地验证通过后，按现有 CloudCLI 部署链路发布并检查公开站点。

## 2026-08-19 实时消息边界补充计划

1. 在 Codex app-server runtime 测试中构造同一 turn 的三组 `agentMessage` delta/completed，先证明当前输出缺少 item 级 `stream_end`。
2. 在 `codex-runtime.provider.ts` 的 `agentMessage` completed 分支只发送携带 item ID 的 `stream_end`，不重复规范化完整正文；保留 turn 级结束作为幂等兜底。
3. 抽取前端纯状态转换，跟踪当前 streaming item ID、累积正文以及切换时需要完成的旧 item；避免把 hook 的计时器和 React 生命周期直接塞进单元测试。
4. 将 `useChatRealtimeHandlers` 接入 item 状态：ID 改变时先刷新并完成旧消息；匹配的 item end 才结束当前消息；turn end 兜底完成任意剩余消息。
5. 增加三 item、缺失 end、重复 end 和 optimistic 用户消息对账回归。若现有用户对账测试已经覆盖且通过，不写未经证实的额外去重逻辑。
6. 运行相关单元测试、完整后端/前端测试、typecheck、lint、build 和 `git diff --check`。
7. 显式暂存本次设计、实现和测试文件，提交并 push 当前分支，更新现有 draft PR。
8. 从提交后的源码重建本地前后端并重启 `cloudcli.service`；验证 service namespace 内健康接口和资源指纹。
9. 使用 `VITE_REALTIME_TRANSPORT=http-stream` 构建隔离公网产物，校验传输标记后上传 relay，原子切换 `/var/www/cloudcli` 并保留回滚目录；验证公网资源、API 和兼容传输。

## 验收

- 子 Agent 详情不再出现指向父 Agent 的假入口。
- 主消息流只保留父 Agent 的最终回答，不重复显示已关联子 Agent 的完整结果。
- 旧会话缺少子线程 ID 时仍能看到内嵌结果。
- 真正的孙级 Agent 仍可打开。
