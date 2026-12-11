# AGENTS.md

本文件供 AI 编码助手在本项目中工作时使用。每次修改代码、配置、测试或功能行为后，都必须同步检查并更新本文件，确保项目架构、功能说明和验证方式仍然准确。

## 项目概览

- 项目类型：VS Code 扩展，使用 TypeScript 编写。
- 扩展名称：`JSON Format (SaltcoreYan)`。
- 包名：`json-format-sortcore`。
- 入口文件：`src/extension.ts`，编译后入口为 `out/extension.js`。
- 主要目标：在编辑器中格式化 JSON / 类 JSON 内容，并支持 PHP `array(...)` 打印结果转换为 JSON 格式输出。

## 用户功能

- 命令：`json-format.jsonFormat`，标题为 `json-format: 格式化 JSON`。
- 默认快捷键：`Ctrl+Alt+J`，仅在编辑器可编辑且聚焦时生效。
- 支持对选中文本格式化；未选中时格式化整个当前文档。
- 支持原始 JSON、被转义包裹的 JSON、多层转义 JSON。
- 支持原样保留超过 JavaScript 安全整数范围的整数，格式化后不改变数字文本或 JSON 类型。
- 支持 JSONC 容错解析，包括注释和尾逗号。
- 支持从文本中截取第一个 `{...}` JSON 片段。
- 支持日志/文本中一个或多个原始 JSON/JSONC 对象或数组片段换到独立行后原地格式化，并保留前后的非 JSON 文本。
- 支持解析 PHP 风格 `array (...)` 字符串，包括嵌套数组、字符串、指数数字、布尔值、`null` 和 `(object) array`，且不会替换字符串内部的关键字。
- 支持按配置还原字符串中的 Unicode 转义、代理对、十六进制和控制字符转义，并保留字符串中的引号、斜杠和反斜杠。
- 输出时遵循当前编辑器的缩进设置、Tab 设置、换行符以及 `files.insertFinalNewline`。
- 对小输入走主线程快速路径；较大或复杂输入使用 worker 解析，避免长时间阻塞扩展宿主。
- 通过输入大小限制和 worker 超时降低卡死风险。

## 配置项

- `json-format.maxInputSizeMB`：最大可解析输入大小，默认 `2`，单位 MB，支持小数；`0` 或小于等于 `0` 表示不限制。
- `json-format.decodeUnicode`：是否在输出前还原 Unicode 转义，默认 `true`。

## 架构与文件职责

- `package.json`：声明 VS Code 扩展元数据、命令、快捷键、配置项、脚本和依赖。
- `src/extension.ts`：扩展激活入口。负责注册命令、读取编辑器内容、检测二进制文本、应用大小限制、选择 JSON 或 PHP array 解析路径、格式化输出并写回编辑器。
- `src/shared/parseJson.ts`：灵活 JSON 解析模块。负责截取 JSON 片段、扫描多个原始 JSON/JSONC 片段、多轮反转义、标准 `JSON.parse` 解析和 `jsonc-parser` 容错解析。
- `src/shared/stringifyJson.ts`：无损 JSON 格式化模块。根据解析阶段记录的路径还原超大整数原始文本，并输出指定缩进与换行符；序列化时复用 path 数组以减少分配。
- `src/shared/decode.ts`：Unicode 与常见转义解码模块。负责检测原文是否包含可还原转义，并在需要时递归处理对象、数组和字符串。
- `src/shared/phpArrayParser.ts`：PHP `array (...)` 文本解析模块。负责将 PHP 数组结构转换成 JavaScript 对象，并兼容紧凑 `array(...)` 与 `(object) array (...)` 写法。
- `src/jsonParserWorker.ts`：worker 线程入口。接收待解析字符串或多片段解析请求，调用 `tryParseFlexible` / `tryParseJsonFragments`，并把解析结果或错误发送回主线程。
- `src/test/extension.test.ts`：VS Code 扩展测试入口。目前主要是模板示例测试，功能变更时应补充针对解析与格式化行为的测试。
- `.vscode/launch.json`：扩展调试配置，启动前依赖默认构建任务。
- `.vscode/tasks.json`：默认构建任务为 `npm run watch`。
- `.vscode-test.mjs`：VS Code 测试 CLI 配置，测试文件匹配 `out/test/**/*.test.js`。
- `.github/workflows/ci.yml`：GitHub Actions 持续集成流程。对 `main` 分支 push 和 PR 执行依赖安装、编译、测试和 VSIX 打包校验，不发布扩展。
- `.github/workflows/publish.yml`：GitHub Actions 发布流程。推送 `vX.Y.Z` tag 时，将 tag 版本临时写入 `package.json` / `package-lock.json`，编译、测试、打包并发布到 VS Code Marketplace。
- `README.md` / `README.en.md`：面向用户的中英文说明；用户可见功能变化时应同步更新。
- `images/`：README 与 Marketplace 使用的图标和功能演示素材。

## 解析流程

1. `activate` 注册 `json-format.jsonFormat` 命令。
2. 命令运行时读取当前活动编辑器；若无编辑器、内容为空或样本文本含 NUL 字符，则提示并退出。
3. 根据是否有选区决定处理选中内容或整个文件，并应用 `json-format.maxInputSizeMB`。
4. 通过首个 `{`、`[` 或 `array` 判断解析路径：
   - JSON 路径见下一步。
   - PHP array 路径调用 `parseArray`，内部使用 `parsePhpArray`。
5. JSON 路径：若 `isCompleteJsonDocument`（trim 后首尾括号配对的廉价判断）为真，则以 `extractFragment: false` 走 `parseJson`，避免二次片段扫描；解析失败再回退片段路径。否则调用 `tryParseJsonFragments` 识别原始 JSON/JSONC 片段。识别到一个或多个有效片段时，保留前后的非 JSON 文本，将各片段换到独立行后原地格式化；外层字符串包裹的 JSON 仍解包为纯 JSON；未识别到有效片段时回退 `parseJson`。
6. 解析 JSON/JSONC 时仅在原文可能含超长整数时 `visit` 收集超出安全整数范围的数字路径和原始文本；小输入走主线程、失败或大输入使用 `jsonParserWorker.js`。
7. 解析失败时根据错误位置生成更明确的行列和片段提示。
8. 解析成功后，若配置开启且原文包含可还原转义，则执行 `deepDecodeUnicode`，再由无损格式化器按编辑器缩进输出并还原超大整数原文。
9. 若格式化结果与原文等价，则不写回；否则替换选区或全文。

## 开发与验证命令

- 安装依赖：`npm install`。
- 编译：`npm run compile`。
- 代码检查：`npm run lint`。
- 监听编译：`npm run watch`。
- 运行测试：`npm test`。
- 打包扩展：`npm run package`。
- 发布补丁/小版本/大版本：`npm run publish:patch`、`npm run publish:minor`、`npm run publish:major`。
- CI 验证：push 或 PR 到 `main` 时自动运行 lint、编译、测试和 VSIX 打包。
- Marketplace 自动发布：配置 GitHub Secret `VSCE_PAT` 后，推送 `vX.Y.Z` 格式 tag 触发 `.github/workflows/publish.yml`。版本号以 tag 为准，CI 仅临时改写版本文件，不提交该变更。

完成代码修改后，至少运行 `npm run lint` 和 `npm run compile`。如果修改了解析、格式化、命令行为、配置项或测试相关代码，还应运行或补充相应测试；新增测试后需先编译，再运行 `npm test`。
修改 GitHub Actions 发布流程后，至少运行 `npm run compile`、`npm test` 和 `npm run package`。

## AI 修改约束

- 开始任务前必须先读取本文件。
- 最小改动：只修改任务明确涉及的文件，不做无关重构、格式化或文案调整。
- 修改功能行为时，同步检查 `package.json`、`README.md`、`README.en.md`、测试和本文件是否需要更新。
- 修改命令、快捷键、配置项、入口文件或扩展元数据时，必须同步更新 `package.json` 相关声明和本文件。
- 修改解析逻辑时，优先在 `src/shared` 中保持纯函数边界；VS Code API 相关逻辑应留在 `src/extension.ts`。
- 修改 worker 解析逻辑时，注意 `src/jsonParserWorker.ts` 编译后由 `src/extension.ts` 按 `out/jsonParserWorker.js` 加载。
- 不要把 VS Code API 引入 `src/shared`，以便共享解析模块保持可测试。
- 不要手动编辑 `out/` 产物；通过 `npm run compile` 生成。
- 不要提交或依赖本地绝对路径、用户目录、临时文件或机器专属配置。
- 用户可见提示语、错误信息和文档优先使用中文，保持清楚直接。

## 测试关注点

- JSON 原文格式化。
- 从日志或其他文本中截取 `{...}` 后格式化。
- 日志或其他文本中单个及多个原始 JSON/JSONC 对象或数组片段换到独立行后的原地格式化，并保留前后文本。
- 外层字符串包裹和多层转义 JSON。
- 超大整数在原始 JSON、JSONC、多片段和 worker 路径中的原文保真。
- JSONC 注释与尾逗号。
- Unicode 转义、代理对和常见转义字符还原。
- PHP `array (...)` 的嵌套结构、字符串关键字、特殊键、指数数字、布尔值和 `null`。
- 选区替换与全文替换。
- 大输入 worker 路径、解析超时和取消。
- `json-format.maxInputSizeMB` 与 `json-format.decodeUnicode` 配置行为。
