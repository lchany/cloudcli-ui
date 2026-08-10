# CloudCLI 本地源码同步设计

## 目标

将已经在 CloudCLI 1.37.0 上实现并完成公网验收的绝对路径下载功能，同步到本地权威源码库。同时保留并提交该源码库中现有的 Claude transcript 持久化和模型描述展示改动。

目标仓库为本地权威 CloudCLI checkout。同步来源为本地验证仓库中的提交 `778bf65`。

## 范围

下载功能包含八个文件：

- 修改 `server/index.ts`，在认证中间件之前挂载公开下载路由。
- 新增 `server/modules/local-files/` 模块及路由测试。
- 修改 `src/components/chat/view/subcomponents/Markdown.tsx`，把绝对文件路径转换为下载链接。
- 新增 `src/components/chat/utils/localFileLinks.ts` 及测试。

本地源码库已有的两处改动也纳入提交：

- `server/modules/providers/list/claude/claude-runtime.provider.js`：持久化 Claude SDK 会话，并记录 transcript 路径。
- `src/components/chat/view/subcomponents/ComposerModelMenu.tsx`：向模型菜单项传递模型描述。

规格文档使用独立提交。功能提交包含上述十个源码和测试文件，不混入其他文件。

## 同步方式

以 `v1.37.0` 为共同基线，逐文件同步 `778bf65` 的补丁。同步前后比较目标文件，避免复制构建产物或临时部署文件。

目标仓库的两个现有修改不与下载补丁重叠。同步过程保留它们，测试完成后与下载功能一起提交。

## 行为

后端提供无认证的 `GET` 和 `HEAD /api/local-files/download?path=<absolute-path>`。接口只返回服务账号可读的普通文件，不返回目录。该无认证、无目录白名单的权限边界只适用于当前部署，是用户明确批准的项目规则。

前端识别 POSIX、Windows 和 `file://` 绝对路径。绝对路径链接指向同源下载接口；相对项目文件继续使用现有编辑器逻辑。

下载响应设置目标 MIME、文件长度、`Content-Disposition: attachment`、`X-Content-Type-Options: nosniff` 和 `Cache-Control: private, no-store`。已知错误返回稳定的 `400`、`403` 或 `404`，不回显请求路径。

## 错误处理与安全边界

后端先打开文件句柄，再对句柄执行 `stat`，避免路径检查与读取之间的替换竞态。GET 流式返回并自动关闭句柄；HEAD 显式关闭句柄。

符号链接可访问其目标，因为批准范围是服务账号可读的任意绝对路径普通文件。其他项目或多租户环境不得沿用该公开权限边界。

## 验证

同步后执行：

1. 下载模块路由测试。
2. 前端路径 helper 测试。
3. 全量服务端测试，并显式加载 `server/tsconfig.json`。
4. TypeScript 类型检查。
5. 定向 lint 和全量 lint。
6. 客户端与服务端生产构建。
7. `git diff --check` 和提交范围审查。

验收标准：下载测试、类型检查和构建通过；lint 无 error；目标仓库仅新增下载功能文件、两处已批准的现有修改和本规格文档提交。

## 提交策略

先单独提交本规格文档。用户确认规格后，再同步源码并创建一个功能提交。功能提交不推送远端，也不部署服务器，除非用户另行要求。
