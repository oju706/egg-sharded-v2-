# 🎁 fanwork-atlas-eggs

**同人图鉴 · 绿灯动态联动（v3.4.8+）** 配套的独立彩蛋词库云端分片仓库。  
采用 `egg-sharded-v2` 轻量化分片格式（`egg_manifest.json` + `shards/egg_xx.json.gz`），与主图鉴角色/服装库彻底隔离，支持按目录持续扩展多个彩蛋词库包，并支持云端版本检测与一键热更新。

## ✨ 仓库特点

- **独立隔离**：使用独立的 `ST_Fanwork_Eggs_DB_v3` 本地库与独立云端地址，不影响主图鉴数据与更新。
- **可扩展多包架构**：按子目录存放不同作者或主题的词库包，每个包拥有独立 `packId`，可在酒馆内自由开关、并存混抽，且云端同步绝不覆盖本地额外导入的个人包。
- **自动识别与维护**：内置 `index.json` 总索引与 GitHub Actions 自动同步工作流，新增分片包目录或向 `inbox/` 投放新包均可自动识别更新。
- **移动端秒开**：预计算三级分类索引与分片映射，万条级词库也能流畅翻页与抽签。
- **双线路容灾**：配套脚本内置 GitHub Raw → jsDelivr CDN 自动切换，手机端与桌面端均可稳定拉取。
- **画风防误发保护**：画师组、画风搜集、质量词等参考类仅保留前端浏览与复制，脚本底层硬锁定不参与随机抽取与 AI 注入。

## 📂 目录结构（可持续扩展）

- `.nojekyll`
- `README.md`
- `index.json`（自动维护的总包索引）
- `suozhang/`（一般所长合集，共 19,070 条、13 个分片：`egg_manifest.json` + `shards/*.json.gz`）
- `inbox/`（后续增量更新/新包投放目录）
- `.github/workflows/sync_index.yml`（自动索引与增量合并工作流）

## 🚀 在酒馆中接入使用

1. 打开 **同人图鉴** → 切换到 **「🎁 彩蛋」** 标签页。
2. 展开底部的 **「🔌 彩蛋独立导入与管理」**，填入对应彩蛋包的清单地址并点击 **「☁️ 拉取/更新独立云端彩蛋包」**：
   - **GitHub Raw**：`https://raw.githubusercontent.com/oju706/egg-sharded-v2-/main/suozhang/egg_manifest.json`
   - **jsDelivr 镜像**：`https://cdn.jsdelivr.net/gh/oju706/egg-sharded-v2-@main/suozhang/egg_manifest.json`
3. 拉取完成后开启 **「开启彩蛋注入」** 与 **「每次生图换新」**，即可配合预设自动为每轮生图注入彩蛋灵感。

## 🔄 如何维护与更新

- **纵向更新**：将新日期的 `v2分片包.zip` 放入 `inbox/suozhang/` 提交（或直接覆盖 `suozhang/` 分片文件），Actions 将自动合并去重并刷新总索引与版本号。
- **横向扩展**：在根目录新增子目录并放入对应的 `egg_manifest.json` 与 `shards/`，Actions 会自动将其登记到 `index.json`。

## 🙏 特别致谢与版权说明

- **衷心感谢 一般所长（戒红所）** 长期以来对 NovelAI 个人法典的精心编纂、持续更新与无私分享，也感谢参与整理与贡献的各位协作者（御堂/神宫寺、KKO、泡面、七号、某别姓人士、梦神、Enter、@Antimomi642 等）以及社区同好的分享。
- 本仓库仅做面向 SillyTavern 移动端的轻量化分片格式适配，**所有原始提示词与整理版权均归原作者及各位协作者所有**；脚本前端浏览界面均完整保留原作者署名，仅在写入绿灯发给生图 AI 时自动省略作者名以避免干扰出图。
- 公开参考源：[QuickTagCloud（所长法典 N5）](https://novelai.quicktagcloud.com/?codex=suozhang_nai5)
- 本仓库仅用于学习交流与个人生图辅助，**严禁用于任何商业盈利或倒卖**；如原作者或相关贡献者有任何修改署名、调整收录或下架需求，请随时联系处理。
