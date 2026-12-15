# GCC Milestone Agent 使用指南

用同一套规则检查项目交付，保存证据，并在评审时离线重放。命令行和桌面应用共用验收逻辑。最终审批和资金分配由评审人决定。

[快速上手](README.zh-CN.quick.md) · [English](README.md) · [示例报告](docs/examples/gcc-report.md) · [本次修改和测试](docs/reviews/2026-12-15-verification.md)

## 离线查看验收过程

在仓库根目录安装依赖，建议使用与 CI 一致的 Node.js 22。示例数据来自模拟仓库 `qa/repo`，安装完成后无需联网或配置凭证。

```sh
npm ci
node src/cli.js --replay docs/examples/gcc-report.json \
  --out review.md --json-out review.json --html-out review.html
```

示例中，合并 PR 和 CI 成功两项必要条件均通过，技术结论为 `met`。全部十条规则中，另八条留给人工审查。因此报告同时显示必要项 2/2、全部规则 2/10、参考分 21/100、人工审查状态 `not_reviewed`。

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
| `partially_met` | 0 | 部分必要条件通过 |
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

桌面版在设置中指定报告目录。打开 v3 报告，选择「離線重播並另存」。历史页会标记重放副本，仪表板只统计正式运行，并按完整期别 ID 匹配。参见[桌面构建说明](README.md#desktop-app)。
