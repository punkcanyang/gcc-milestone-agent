# GCC Milestone Agent 使用指南

[快速上手](README.zh-CN.quick.md) · [English](README.md) · [提案示例](docs/examples/proposal-report.md) · [活动示例](docs/examples/gcc-report.md)

用同一套规则检查项目交付，保存证据，并在评审时离线重放。命令行和桌面应用共用验收逻辑。最终审批和资金分配由评审人决定。

| 任务 | 相关章节 |
| --- | --- |
| 入门 | [试用](#选择入门方式) · [安装 Mac 版](#安装-mac-桌面版) |
| 验收 | [核对申请书](#按申请书逐项验收) · [查仓库](#运行实际检查) |
| 报告 | [判读](#判读结果) · [补件](#生成补件清单) · [离线重放](#离线查看验收过程) |
| 配置 | [规则](#自定义规则和重放) · [分期与批量](#分期与批量检查) · [来源](#数据来源和桌面应用) |

## 选择入门方式

- **试用范例** — [下载离线网页](https://github.com/punkcanyang/gcc-milestone-agent/releases/download/desktop-v0.1.0/index.html)，在浏览器中打开，点「試用範例」。也可在 [Mac 版](https://github.com/punkcanyang/gcc-milestone-agent/releases/download/desktop-v0.1.0/GCC-Milestone-Agent-macOS-arm64.dmg)首页试用。示例无需联网，也不会写入历史记录。
- **已有报告** — 点「開啟自己的報告」，选择本机 v3 提案验收或 GCC 活动快查 JSON，最大 8 MiB。浏览器需支持 Web Crypto。网页会在本机核对报告、配置、规则与证据的 SHA-256，仍需人工确认作者和来源。查询 GitHub 和重新判定需使用桌面版或 CLI。
- **只有仓库** — 输入仓库首页链接，点「開始檢查」，或使用 `node src/cli.js --quick owner/name`。默认查看过去 30 天的活动。合并和自动化流程可能来自不同提交，时间范围按流程创建时间筛选。
- **有申请书** — 点「匯入申請書」，或者从首页输入 GitHub Issue 或 Discussion 链接。先核对草稿，确认实际交付仓库，再查询 GitHub。

新手流程生成的报告在桌面、Markdown、HTML 和 JSON 的 `plainReview` 字段提供繁体中文摘要。摘要会分别显示符合条件、部分符合、未符合条件和待确认的数量。整体待确认时，已查明的活动仍保留原判定。选择「查看證據與判定依據」核对详情。

## 安装 Mac 桌面版

1. [下载 Mac 版 v0.1.0](https://github.com/punkcanyang/gcc-milestone-agent/releases/download/desktop-v0.1.0/GCC-Milestone-Agent-macOS-arm64.dmg)，无需登录 GitHub。适用于运行 macOS 12 或更高版本的 Apple Silicon Mac。应用已使用 Developer ID 签名，并通过 Apple 公证。
2. 如需校验，在下载目录运行 `shasum -a 256 GCC-Milestone-Agent-macOS-arm64.dmg`，与 [SHA256SUMS](https://github.com/punkcanyang/gcc-milestone-agent/releases/download/desktop-v0.1.0/SHA256SUMS) 中对应的 DMG 校验值比对。
3. 打开 DMG，将 **GCC Milestone Agent** 拖到「应用程序」，再从那里启动。点「試用範例」即可离线体验。

## 生成补件清单

网页和桌面版都可编辑、还原、复制草稿。网页另可下载文本文件。编辑只在当前页面有效，切换报告前请保存。报告 HTML 可直接复制原始草稿。工具不会代为发送。

```sh
node src/cli.js --follow-up docs/examples/proposal-report.json
```

这条命令单独使用，先检查封存报告的完整性。标准输出只包含给团队的文字，评审提醒写入标准错误。命令成功但标准输出为空，表示目前没有可转发的补件。新提案报告的 JSON 保存 `followUp.requests`、`followUp.reviewer` 和 `followUp.text`，Markdown 和 HTML 分开显示两个对象的内容。

只向团队列出已确认提案中必需且有明确缺件的项目，例如同一次合并的测试、成功的工作流或正式版本链接。收集不完整时先检查权限和来源。尚未确定的条件由评审人核对。转发前请检查仓库、期别、承诺原文和期限，避免泄露内部信息。

## 离线查看验收过程

在仓库根目录安装依赖，建议使用与 CI 一致的 Node.js 22。示例数据来自模拟仓库 `qa/repo`，安装完成后无需联网或配置凭证。

```sh
npm ci
node src/cli.js --replay docs/examples/gcc-report.json \
  --out review.md --json-out review.json --html-out review.html
```

示例中，合并 PR 和 CI 成功两项必要条件均通过，技术结论为 `met`。全部十条规则中，另八条留给人工审查。因此报告同时显示必要项 2/2、全部规则 2/10、参考分 21/100、人工审查状态 `not_reviewed`。

## 按申请书逐项验收

[申请书](docs/examples/proposal.md)承诺导出 PDF 和全文搜索。[验收清单](docs/examples/proposal-plan.json)为两项功能分别指定代码、测试和工作流。[模拟报告](docs/examples/proposal-report.md)只找到 PDF 交付，总结果为 `partially_met`。以下两条命令均可离线执行。

```sh
node src/cli.js --replay docs/examples/proposal-report.json --html-out promises.html
node src/cli.js --proposal docs/examples/proposal.md --plan-out draft.json
```

1. **导入自己的申请书。** 桌面选择「提案驗收」。命令行用 `--proposal` 指定 Markdown、纯文本、可提取文字的 PDF、GitHub Issue 或 Discussion 链接。标准输入用 `-`。Discussion 需要 `GITHUB_TOKEN` 或 `GH_TOKEN`。单个文件最多 8 MiB，PDF 最多 100 页，正文最多 120,000 字符。扫描件需要另备文字稿。
2. **核对草稿。** 本机解析支持期别标题、条列与简单表格。检查是否漏项，确认 `project` 和实际交付仓库 `repo`。保留完整 `source`，每项的 `quote` 必须能在正文中找到。核对 `phase`、`due` 和 `amount`。金额仅供复核，同一期的预算可能重复出现。最多 50 项。
3. **寻找候选证据。** 点「自動尋找證據」，逐项检查文件、行号、测试名称和工作流程。勾选「採用」才会带入条件。需要发布正式版时可另选标签。未匹配的项目可保留待确认。更改范围、编辑草稿或重新搜索会清除本轮勾选。
4. **手动填写。** 展开「進階設定」。 `path` 和 `testPath` 是仓库内的完整相对路径。`marker` 和 `testMarker` 要在新增行出现，区分大小写，至少三个字符。代码交付还要填 `workflow`，要求同一次合并包含实现和测试，且同一 SHA 的 push 工作流成功。文本说明文件可只填 `path` 和 `marker`。可选 `pr` 限定编号，`releaseTag` 要求正式版本包含该提交。
5. **确认后采集。** 示例仓库 `qa/demo` 为虚构数据。将草稿改为真实项目后再执行下方命令。输出包括 Markdown、JSON 和 HTML。省略 `--plan-phase` 可检查所有期别。验收清单与 YAML 流水线相互独立。

```sh
node src/cli.js --plan draft.json --confirm-plan --plan-phase M1 \
  --since 2026-10-01 --reports-dir reports
```

命令行可以先运行 `node src/cli.js --discover draft.json --plan-phase M1 --since 2026-10-01`。命令只向标准输出写入 JSON，不会改写草稿、报告或快照。按编号把认可的 `criteria` 复制到相应承诺，保留 `pr` 和 `expectedSha`。按需从 `released` 选择 `releaseTag`。确认后重新采集，指定提交变化或消失时需要重新核对。

候选来自新增行中的标识符与测试名称，使用有限的中英文词汇匹配。使用建议条件时，同一提交的同名 push 工作流只看范围内创建时间最晚且已完成的记录。同一时刻出现冲突结果时需人工核对。每项最多推荐一次合并，已有条件不会被自动替换。每个候选最多查看三个符合时间范围的版本，每次探索最多额外比对十二次。脚本命名、语言或工作流名称不匹配时可能没有建议。请根据实际证据自行补充。探索不调用模型，采集警告的退出码为 2。

`due` 包含 UTC 当天，`--until` 为精确上限，两者取较早者。已完成 CI 的最后更新时间用作保守判断。正式版本记录采集时的标签目标 SHA，无法还原标签曾经指向的所有提交。

最多读取 20 次合并、每次 100 个文件、2 MiB 整理后的变更及 40 次版本比较。超限时缩小时间范围或指定 PR。多次提交的 rebase 可能只看到最后一次提交的差异。工具不会运行交付代码，也无法确认 CI 实际执行了指定测试，请复核报告中的行号、断言和工作流。

**隐私与模型。** 草稿含完整原文，JSON 报告可能包含私有代码。默认本机解析。导入和验收分别选择 `--semantic-mode llm`，前者将正文发送给 OpenAI，后者发送承诺和最多 160 行抽样内容。需要 `OPENAI_API_KEY`，可能产生费用。建议不会改变判定，重放不会调用模型。

## 运行实际检查

将 `owner/name` 和时间范围换成项目实际值。

```sh
node src/cli.js --repo owner/name --milestone "十月交付" \
  --profile gcc-allocation \
  --since 2026-10-01 --until 2026-10-31T23:59:59.999Z \
  --out october.md --json-out october.json --html-out october.html
```

- [内置规则](profiles/gcc-allocation.yaml)默认启用 `github-api,github-actions`。GCC-A3 要求至少一个已合并的 PR，GCC-A6 要求至少一次已完成且成功的 CI。显式指定 `--providers` 会替换默认列表。
- 时间范围包含两端。单独的日期表示当天 UTC 零点，时间戳必须包含时区，最多精确到毫秒。YAML 加引号和不加引号的日期使用相同校验。
- PR 使用合并时间，正式版本使用发布时间，已完成的 CI 使用工作流创建时间。星标数、群组人数和链接可用性反映采集时的情况。
- 普通单次运行默认写入 `report.md`。省略 JSON 路径时自动存档到 `.gcc-milestone/runs/`。报告可能包含原文和截图，分享前请检查内容。

## 判读结果

| JSON 状态 | 退出码 | 含义 |
| --- | --- | --- |
| `met` | 0 | 所有必要条件通过 |
| `partially_met` | 0 | 部分必要条件通过，或已找到某项交付的部分证据 |
| `not_met` | 0 | 没有必要条件通过 |
| `inconclusive` | 2 | 必要条件无法确认、未设置必要条件或采集不完整 |
| 执行失败 | 1 | 配置、依赖或输出出错 |

自动化流程应同时检查命令是否成功以及 JSON 的 `status` 是否为 `met`。参考分根据活动量 60%、规则通过率 40% 和额外来源加分计算，额外加分最多 20 分，总分上限 100。

如遇 `inconclusive`，先检查 `collection.providers`、`providerErrors` 和 `providerMeta`。每个 GitHub 接口最多读取十页。分页重复、总数不一致、仍有未读取的页面或时间无法确认时，采集可能不完整。采集不完整不会覆盖历史趋势快照。

## 自定义规则和重放

将以下内容保存为 `release.yaml`。默认每条规则都是必要条件，人工审查项可设置 `required: false`。

```yaml
rules:
  - id: RELEASE
    text: 已发布正式版本
    condition: { type: release.exists }
  - id: DOCS
    text: 新用户能否按说明完成安装？
    keywords: [installation, setup]
    required: false
```

```sh
node src/cli.js --replay docs/examples/gcc-report.json \
  --rules-file release.yaml --json-out comparison.json
```

`--rules-file` 优先于 `--profile`，两者不会合并。支持 `release.exists`、`pull.merged`、`ci.success`、`url.reachable` 和 `metric.gte`。用自定义规则实时采集时，应显式启用所需来源。参见[结构化规则示例](templates/rules.verified.example.yaml)。

离线重放要求 v3 JSON，先校验 SHA-256，再用已存证据重新计算。哈希可发现文件变化，无法验证作者身份。替换规则不能补采缺失证据。重放不会调用模型、更新快照或改变正式分期。输出必须使用新路径，也可省略输出选项自动命名。

## 分期与批量检查

默认配置为 `.gcc-milestone.yaml`，可通过 `--config` 指定其他文件。命令行参数优先于分期设置，分期设置优先于顶层设置。配置键使用 `rulesFile`、`reportsDir` 等驼峰命名。

```yaml
repo: owner/name
profile: gcc-allocation
reportsDir: reports
milestones:
  - id: M1
    milestone: 合并代码并通过 CI
  - id: M2
    milestone: 发布正式版本
    rulesFile: release.yaml
    dependsOn: [M1]
```

```sh
node src/cli.js --phase M1
node src/cli.js --pipeline --dependency-policy require-met
```

`--phase` 只运行指定期别，`--pipeline` 按依赖顺序运行全部期别。默认策略 `warn` 会提示依赖问题。`require-met` 会在前期最新正式报告未达标、证据不完整或无法验证时阻止后续采集。规则变化后请重新运行相关前期。

正式分期 JSON 在其他必要输出成功后写入。请保留生成的文件名。自定义导出文件和重放副本不能代替正式记录。流水线使用 `--reports-dir` 指定目录，每期自动生成独立文件。

多个项目可使用 `node src/cli.js --batch batch.yaml`，默认汇总页为 `reports/index.html`。批次执行前会检查报告、快照、汇总页及自动生成目录的路径冲突。

```yaml
# batch.yaml
profile: gcc-allocation
projects:
  - repo: owner/first
    milestone: 第一次交付
  - repo: owner/second
    milestone: 第二次交付
```

## 数据来源和桌面应用

完整的[数据来源与凭证列表](README.md#providers-and-credentials)包含 GitHub、npm、合约、网页及社区来源。运行 `node src/cli.js --help` 查看参数。浏览器来源需安装 Chromium。启用模型分析可能将证据发送给外部服务并产生费用。关键词匹配及模型建议仅供人工审查。

桌面版在设置中指定报告目录。打开 v3 报告，选择「離線重播並另存」。历史页会标记重放副本，仪表板只统计正式运行，并按完整期别 ID 匹配。参见[桌面构建说明](README.md#build-from-source)。

## 测试记录

[离线网页、安装包和补件测试](docs/reviews/2026-12-15-kj.md) · [新手流程与测试](docs/reviews/2026-12-15-fghi.md) · [提案验收记录](docs/reviews/2026-12-15-de.md)
