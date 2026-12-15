# ![GCC Milestone Agent 快速上手](assets/readme/hero.svg)

**申请书里的两项承诺，团队都交付了吗？** 对照 GitHub 上的代码、测试、CI 和发布记录，找到每一项的证据，再把缺少的材料整理成一份可编辑的清单。

**[下载 Mac 版（Apple Silicon）][mac]** · **[离线网页][demo]**<br>
[命令行](#用命令行离线体验) · [安装说明](#在桌面版开始) · [详细指南](README.zh-CN.full.md) · [English](README.md)

## 先看一份验收结果

这份[模拟申请书](docs/examples/proposal.md)承诺了两项功能。虽然 PR #7 的 CI 通过了，但只有一项符合[验收条件](docs/examples/proposal-plan.json)。

| 承诺 | 查到了什么 |
| --- | --- |
| **导出 PDF** | **符合条件。** PR #7 包含实现和测试，同一提交的 CI 通过，正式版 `v1.0.0` 也包含这次合并。 |
| **全文搜索** | **需要补件。** 合并记录中没有 `src/search.ts`。请团队提供对应的 PR 链接和文件位置。 |

[查看完整报告](docs/examples/proposal-report.md) · [查看封存证据](docs/examples/proposal-report.json)

## 不安装，先试一次验收

1. [下载离线网页][demo]，用浏览器打开 `index.html`。无需登录 GitHub。
2. 点「試用範例」，展开「查看證據與判定依據」，核对每项承诺的证据。
3. 编辑给团队的补件清单，点「複製補件清單」或「下載文字檔」。工具不会自动发送。

![离线验收与补件草稿](assets/readme/offline.png)

点「開啟自己的報告」可以读取本机的 v3 提案验收或 GCC 活动快查 JSON，最大 8 MiB。文件只在本机处理，切换文件会清除草稿修改。

## 在桌面版开始

**[下载 v0.1.0][mac]** · Apple Silicon · macOS 12 或更高版本 · [安装与校验](README.zh-CN.full.md#安装-mac-桌面版)

应用已通过 Apple 公证。打开 DMG，将应用拖到「应用程序」，再从那里启动。

| 你手上有 | 第一步 |
| --- | --- |
| 想先了解工具 | 点「試用範例」，再点「查看這兩項的證據」。全程离线，无需账号，不会写入历史。 |
| GitHub 仓库 | 粘贴仓库首页链接，点「開始檢查」，查看最近 30 天的合并和自动化流程。 |
| 申请书 | 点「匯入申請書」。核对原文、仓库和期限后，点「自動尋找證據」。 |

<details>
<summary><strong>查看桌面版首页</strong></summary>

![桌面版首页提供试用范例、导入申请书和输入 GitHub 仓库链接三个入口](assets/readme/quick-start.png)

</details>

在建议中查看具体改动，只勾选与承诺相符的项目。确认后点「開始驗收」。报告会说明哪些条件符合、缺少什么证据，以及接下来要核对什么。高级设置和多期管理仍可从侧栏打开。

## 用命令行离线体验

在项目根目录使用 Node.js 18 或更高版本。安装依赖后即可离线重放，无需 GitHub 凭证。

```sh
npm ci
node src/cli.js --replay docs/examples/proposal-report.json \
  --out review.md --json-out review.json --html-out review.html
```

打开 `review.html`，可以看到上面的两项承诺和 `partially_met` 结论。再次重放请换新文件名。

要单独取出给团队的补件文字，可运行 `node src/cli.js --follow-up docs/examples/proposal-report.json`。读取失败或证据不明确时，先由评审人查证。详见[补件说明](README.zh-CN.full.md#生成补件清单)。

## 用自己的申请书

桌面版选择「提案驗收」，粘贴内容或上传文件。也可以用命令行创建草稿。

```sh
node src/cli.js --proposal proposal.md --plan-out draft.json
```

核对原文、仓库、金额和期限后，用 `node src/cli.js --discover draft.json` 查询 GitHub。按编号把认可的 `criteria` 填进草稿，也可参考[已填好的清单](docs/examples/proposal-plan.json)。确认后运行下方命令，省略 `--plan-phase M1` 可以检查所有期别。

```sh
node src/cli.js --plan draft.json --confirm-plan --plan-phase M1
```

默认在本机解析。报告保存在 `reports/`，可能包含私有代码。通过表示找到了指定证据，仍需人工检查功能与测试质量。

## 检查自己的项目

用 `node src/cli.js --quick owner/name` 快速检查最近 30 天的活动。通过只说明仓库有相关活动，无法确认特定功能已交付。下面的命令可指定起止时间，请将 `owner/name` 换成实际仓库。

```sh
node src/cli.js --repo owner/name --milestone "十月交付" \
  --profile gcc-allocation \
  --since 2026-10-01 --until 2026-10-31T23:59:59.999Z \
  --out october.md --json-out october.json --html-out october.html
```

内置规则要求至少一个已合并的 PR 和一次已完成且成功的 CI。时间范围包含两端，单独的日期代表当天 UTC 零点。

**自动化流程要同时检查退出码和 JSON 的 `status`。** 退出码 0 包含未达标的结果。退出码 1 表示执行失败，2 表示证据不足或无法确认。只有 `met` 表示必要技术条件全部通过。

报告可能含有原文和截图，分享前请检查内容。最终审批由评审人决定。若要调整验收标准，可参考[结构化规则示例](templates/rules.verified.example.yaml)。

[mac]: https://github.com/punkcanyang/gcc-milestone-agent/releases/download/desktop-v0.1.0/GCC-Milestone-Agent-macOS-arm64.dmg
[demo]: https://github.com/punkcanyang/gcc-milestone-agent/releases/download/desktop-v0.1.0/index.html
