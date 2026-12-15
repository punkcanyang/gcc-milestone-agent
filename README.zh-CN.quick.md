# GCC Milestone Agent 快速上手

导入申请书，逐项核对代码、测试、CI 和正式版本，生成带证据链接的报告。最终审批由评审人完成。

[详细指南](README.zh-CN.full.md) · [English](README.md) · [提案报告](docs/examples/proposal-report.md)

## 先看一份报告

在项目根目录使用 Node.js 18 或更高版本。安装依赖后即可离线重放，无需 GitHub 凭证。

```sh
npm ci
node src/cli.js --replay docs/examples/proposal-report.json \
  --out review.md --json-out review.json --html-out review.html
```

打开 `review.html`。[模拟申请书](docs/examples/proposal.md)承诺导出 PDF 和全文搜索。PR #7 有 PDF 实现、测试、同一提交的 CI 和正式版本。找不到搜索功能的交付文件，因此只通过一项，总结果为 `partially_met`。再次重放请换新文件名。

## 用自己的申请书

桌面版选择「提案驗收」，粘贴内容或上传文件。也可以用命令行创建草稿。

```sh
node src/cli.js --proposal proposal.md --plan-out draft.json
```

参照[已填好的清单](docs/examples/proposal-plan.json)，核对原文、仓库和每期的金额与期限，填写代码与测试路径、新增内容和 CI 名称。确认后运行下方命令，省略 `--plan-phase M1` 可以检查所有期别。

```sh
node src/cli.js --plan draft.json --confirm-plan --plan-phase M1
```

默认在本机解析。报告保存在 `reports/`，可能包含私有代码。通过表示找到了指定证据，仍需人工检查功能与测试质量。

## 检查自己的项目

将 `owner/name` 换成实际仓库，按项目调整起止时间。

```sh
node src/cli.js --repo owner/name --milestone "十月交付" \
  --profile gcc-allocation \
  --since 2026-10-01 --until 2026-10-31T23:59:59.999Z \
  --out october.md --json-out october.json --html-out october.html
```

内置规则要求至少一个已合并的 PR 和一次已完成且成功的 CI。时间范围包含两端，单独的日期代表当天 UTC 零点。

**自动化流程要同时检查退出码和 JSON 的 `status`。** 退出码 0 包含未达标的结果。退出码 1 表示执行失败，2 表示证据不足或无法确认。只有 `met` 表示必要技术条件全部通过。

报告可能含有原文和截图，分享前请检查内容。若要调整验收标准，可参考[结构化规则示例](templates/rules.verified.example.yaml)。
