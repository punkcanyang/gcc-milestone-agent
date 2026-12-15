# GCC Milestone Agent 快速上手

把项目交付要求写成规则，检查代码仓库和其他公开来源，生成带证据链接的报告。最终审批由评审人完成。

[详细指南](README.zh-CN.full.md) · [English](README.md) · [示例报告](docs/examples/gcc-report.md)

## 先看一份报告

在项目根目录使用 Node.js 18 或更高版本。安装依赖后即可离线重放，无需 GitHub 凭证。

```sh
npm ci
node src/cli.js --replay docs/examples/gcc-report.json \
  --out review.md --json-out review.json --html-out review.html
```

打开 `review.html` 查看每条规则的证据。示例使用模拟数据，两项必要条件都通过，因此结果为 `met`。其余八项待人工审查，所以全部规则的通过率是 20%。参考分数 21/100 不影响技术结论。再次重放时请换新文件名，或省略输出参数自动命名。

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
