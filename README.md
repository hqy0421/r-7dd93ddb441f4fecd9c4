# MapAtlas

MapAtlas 是一个运行在本机回环地址的自有源码映射交接台。它将演练脚本的登记源段拼入可直接阅读的浏览器脚本，同步写出标准 Source Map v3。浏览器在执行脚本时采集演练现场。交接服务将栈坐标映射回源码，再逐段核实手选范围的来源及所需现场证据。

## Windows 本机运行

需要 Node.js 22.14 或更新版本。仓库没有 npm 第三方依赖。用 PowerShell 在本目录运行。

```powershell
npm.cmd ci --offline --no-audit --no-fund
npm.cmd run build
npm.cmd test
npm.cmd start
```

打开 http://127.0.0.1:4177 。默认读取 `dist/current.json` 选中的构建。用 `npm.cmd start -- --port 4188` 更改端口。按 Ctrl+C 停止。

1. 保持默认「东西连测」，先点「检查选区」。窗口从东区源段一直跨到西区源段，中间经过配方登记的排版连接「东西段缩进连接」（拼装器插入的 `\n  ` 换行加两格缩进，共 3 个 UTF-16 单元）。检查结果会列出「随窗交接的排版连接」及其在生成稿中的范围 `6:3 → 7:3`；这 3 个单元没有真实原稿，不计入源码摘录与责任长度。此时东西两个责任区都还缺少现场，尚不能签发。
2. 点「采集现场」。真实浏览器运行演练并记录三个 Error 栈。东西两个责任区拿到现场后可以签发。点「签发交接包」并下载 JSON：票据里除两份源码摘录外还带 `connections` 记录；领取页的「排版连接复核」表可单独查看连接在生成稿中的范围，点范围按钮会把选区精确设为该连接并重新检查。
3. 选择「跨站边界」后再次签发。夹在西区和收尾源码之间的普通拼装注释 `/* station separation */` 没有配方连接登记，仍按 26 个 `unmapped` 缺口拦住交接。
4. 选「东区读数」查看两份副本，点击其中一个生成范围。也可在脚本文字框选中内容后采用该选区。把选区拖到只切住连接的一部分（或只选连接本身）时，连接不会随窗签发，而是以 `connection-edge` 待核项列出（内部截断 / 起点切连接 / 终点切连接 / 两侧源段均未入选），签发被搁置。

## 命令行入口

```powershell
npm.cmd run atlas -- preflight
npm.cmd run atlas -- locate --at 2:1
npm.cmd run atlas -- trace --window transect
npm.cmd run atlas -- trace --connection east-west-indent
npm.cmd run atlas -- trace --from 2:1 --to 2:11 --json
npm.cmd run atlas -- occurrences --region east
npm.cmd run atlas -- check-receipt --receipt PATH_TO_DOWNLOADED_JSON
npm.cmd run atlas -- help build
```

不同的本地交付用 `build --workspace <目录> --out <目录>`，然后用 `serve --out <目录>` 读取。演练目录由 `workspace.json` 和 `originals/` 组成，结构见 `sample/`。本地配方里的自有演练脚本会在浏览器里执行。仅使用自己编写或确认可执行的本仓合成脚本，正文和拼装段使用 LF。浏览器入口为 `globalThis.mapAtlasRun`，现场以 `globalThis.atlasObserve(label, error.stack)` 记录。

行和列在界面与命令行从 1 起算，在 JSON 和 v3 映射里从 0 起算。范围为左闭右开，列按 UTF-16 计算。源码映射锚点提供起点，选区还须逐段满足正文一致、责任区登记及现场证据。交接票号用于一致性检查，会话记录保存在服务进程内。通过页面下载的 JSON 可以脱离当前浏览器会话复核内容与本地构建的对应关系。

## 排版连接：跨两段已登记正文的缩进

拼装器会在两段已登记源码（`copy` 步骤）之间插入仅含空白的排版胶水，例如换行加缩进。这类胶水在 v3 映射里和普通字面量一样没有源位置，但它可以是**配方登记的排版连接（connection）**，从而随跨过它的窗口一起交接。

登记有两种等价写法。推荐直接作为步骤流中的 `connection` 步骤（样例采用）：

```json
{
  "id": "east-west-indent",
  "kind": "connection",
  "title": "东西段缩进连接",
  "text": "\n  ",
  "between": ["east-copy", "west-copy"]
}
```

也可以在 `workspace.json` 顶层用可选的 `connections` 数组登记，端点用 `first`/`last` 给出；该连接会在 `first` 片段排放之后织入：

```json
"connections": [
  { "id": "indent-a-b", "title": "AB 段缩进", "text": "  ", "first": "left-copy", "last": "right-copy" }
]
```

配方与发布校验强制以下条件，不满足则构建失败：

- `text` 非空、LF 归一化且只能包含空格、制表符与换行（`/^[ \t\n]+$/`）；
- 两个端点都必须是 `kind: "copy"` 的已登记源段；
- 连接必须恰好在这两个源段之间（步骤写法要求连接步骤紧邻两端；顶层登记要求两个 copy 步骤相邻），且同一端点邻接只能有一个连接；
- 发布时校验连接片段的生成区间、文本、与两端片段的首尾相接关系，以及它在 Source Map 中没有任何带原稿的锚点。

交接分类（`review/connections.mjs`）对选区里的每个无来源跨度判定：

1. **随窗交接（carried）**：无来源跨度与某个登记连接的完整生成范围严格相等，并且该跨度两侧紧邻的映射段都是属于声明端点片段、带 `region` 与真实原稿区间的已核实源段。连接以 `connections` 记录进入交接包，包含 id、标题、文本、完整生成范围（点与偏移）、单元数以及两侧责任区/维护组。
2. **只能待核（`connection-edge`）**：连接被选区起点或终点切到（内部截断、只切一端），或选区只覆盖连接本身、缺少一侧/两侧源段。该问题与缺现场一样使 `decision.allowed` 为假，`HandoffDesk.issue` 不发票；页面在待处理表中给出所选缺口、登记连接的完整范围和边缘类型，`preflight` 的窗口报告列出 `Pending conn. <id>(<边缘>)`。
3. **仍须拦住**：与任何登记连接都不重叠的无来源跨度（普通拼装注释、横幅、启动代码等）保持原有 `coverage` 问题码（如 `unmapped`），行为与以前完全一致。

计数与票据完整性：连接单元永远不进入源码摘录，也不进入 `assignments` 的责任长度——责任长度只按有真实原稿的映射段统计（样例东西两段各 163 单元，连接 3 单元单列）。`check-receipt` 会重算摘录与连接段，要求二者按偏移排序后无缝铺满整个选区，并要求票据的连接 id 集合与对该选区重新分类得到的可携带集合完全一致；篡改连接范围、文本或增删连接都会使复核失败。

领票后的单独复核入口：

- 页面领取区的「排版连接复核」表展示连接在生成稿中的范围、单元、两侧可核源段与可见化空白文本；点范围按钮把选区精确设为该连接并重新检查（此时会显示待核分类）。
- 命令行 `npm run atlas -- trace --connection <id>` 直接检查登记连接自身的生成范围与映射段；`preflight --json` 的每个窗口含 `connections`、`pendingConnections` 与 `blockingIssues`。
- 本地会话 API 提供 `connection` 操作（`POST /api/connection`，参数 `{ "id": "<connection-id>" }`），返回连接记录、该范围的 trace 与两端片段。

## Chromium 验证

```powershell
npm.cmd run build
npm.cmd run test:browser
```

探针自动寻找本机 Chrome 或 Edge，可用 `$env:MAP_ATLAS_CHROMIUM` 指定绝对路径。它用临时配置运行 headless Chromium，打开回环页面，读取页面报告、脚本与映射的 Resource Timing，实际点击签发和下载并复核票据。可把 JSON 证据写到指定文件，例如先设置 `$env:MAP_ATLAS_EVIDENCE = '..\author\browser-evidence.json'`。
