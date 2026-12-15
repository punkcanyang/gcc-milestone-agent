> 階段 A 行為更新：分數僅供參考；純關鍵字與 LLM 建議不再自動判定完成。無法驗證或資料不完整時回傳 `inconclusive`（結束碼 2），既有報告保留原樣。可自動驗證的條件請參閱 [結構化規則範例](./templates/rules.verified.example.yaml)；完整狀態與相容性說明見 [README](./README.md#verification-behavior-stage-a)。


## B.1 与 C 版验收及离线重播

内置 `gcc-allocation` 默认读取 GitHub 和 Actions。自动验收要求至少合并一个 PR 且至少一次已完成的 CI 成功。另八项保留给人工审查。必要项 2/2 和全部规则 2/10 可以同时出现。技术验收通过仍须人工审批。批量执行会在收集前拒绝重复输出路径。GitHub 分页达到十页后仍有后续数据时，结果标为无法确认。

```bash
node src/cli.js --repo owner/name --milestone "十月交付" --profile gcc-allocation --since 2026-10-01 --until 2026-10-31T23:59:59.999Z --json-out october.json
node src/cli.js --replay october.json --json-out replay.json
node src/cli.js --replay october.json --rules-file templates/rules.verified.example.yaml --json-out comparison.json
```

起止时间都包含在内。仅填写日期时按 UTC 零点计算。当前观测的星标数、网址可用性等不代表历史值。单次运行未指定 JSON 路径时，证据存入 `.gcc-milestone/runs/<runId>.json`。报告含证据正文与附件，请按原始资料的敏感程度保管。桌面版打开 v3 报告后选择「離線重播並另存」。重播会校验 SHA-256，保留原始证据，不改写快照或正式分期。旧版报告可阅读，无法离线重播。

# GCC Milestone Agent（中文简明版）

这是一个给资助项目做里程碑验收的 CLI 工具。

它会自动抓取 GitHub 证据（commits / PR / issues / releases），按规则评估完成度，并生成报告。

## 30 秒上手

```bash
npm install
npm run demo:gcc
```

输出：
- `demo-gcc-report.md`
- `demo-gcc-report.json`
- `demo-gcc-report.html`（若运行 `npm run demo:html`）

## 核心特点

- **多資料來源驗證**：支援 GitHub (代碼/社群/CI)、Etherscan (智能合約)、Discord (社群)、Twitter (Vision AI 分析)、網頁爬蟲 (Mirror/Notion) 等全方位社群指標與產出驗證。
- **單期運行與時間軸進度條**：支援在 `.gcc-milestone.yaml` 中定義多階段里程碑並單期執行。運行時會自動掃描歷史報告，聚合并渲染出直觀的多階段進度時間軸（Timeline），支持在 HTML 報告中展現呼吸燈動畫效果。
- 支持 GCC 预置规则：`--profile gcc-allocation`
- 支持自定义规则：`--rules-file ./templates/rules.example.yaml`
- 三种报告格式：Markdown / JSON / HTML
- 每条规则都有语义结论、置信度、理由和证据链接

## 一句话定位

这是一个 **human-in-the-loop 的验收助手**，不自动拨款，只提供可追溯决策支持。
