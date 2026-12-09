# 🎁 fanwork-atlas-eggs

**同人图鉴 · 绿灯动态联动（v4.3.5+）** 配套的独立彩蛋与摸鱼台词库云端分片仓库。  
采用 `egg-sharded-v2` 轻量化分片格式（`egg_manifest.json` + `shards/egg_xx.json.gz`），与主图鉴角色/服装库彻底隔离，支持按目录持续扩展多个词库包，并支持**彩蛋区**与**摸鱼台**双端通用、云端版本检测与一键热更新。

## ✨ 仓库特点

- **独立隔离 & 双端通用**：使用独立的 `ST_Fanwork_Eggs_DB_v3` 本地库与云端索引；一次同步，既可在「彩蛋区」按目录树自由混抽，也可在「摸鱼台」作为积木素材直接使用。
- **纯内容通用换角清洗**：韩网图包经过「官方 1.8 万+ 画师词库 + 23 万同人角色词库」双黑名单与 AST 嵌套权重解析器清洗，剥离画师串、画风质量词与原角色外貌特征，仅保留场景、服装、动作、构图、光影与双人互动标签。
- **共享中英词典（仅展示、不发送）**：内置 `dict/tag_zh_dict.json.gz`（覆盖 95.9% 入库标签），供前端界面显示中文释义让不熟悉英文的玩家也能轻松挑词；发送给生图后端与绿灯时仅发送原始英文标签。
- **自动识别与维护**：内置 `index.json` 总索引与 GitHub Actions 自动同步工作流（`sync_packs.py`），新增分片包或向 `inbox/` 投放新包均可自动校验更新。
- **双线路容灾**：配套脚本内置 GitHub Raw → jsDelivr CDN 自动切换，手机端与桌面端均可稳定拉取。
- **画风防误发保护**：画师组、画风搜集、质量词等参考类默认屏蔽不参与随机抽取与 AI 注入。

## 📂 目录结构与收录词库

- `index.json`：自动维护的总包索引（供一键全量同步/按包勾选）
- `suozhang/`：**一般所长（戒红所）合集**（19,070 条，13 个分片，原合并全集）
- `suozhang_n5/`：**一般所长（戒红所） · N5 常规 + 色色法典**（1,847 条，2 个分片，2026.11.30）
- `mengshen_r18/`：**梦神 · 涩涩法典**（351 条，1 个分片，纯动作标签精选）
- `korean_packs_pure/`：**所长 & 梦神 · 韩网精选图包（纯内容去画师换角版）**（4,023 条，3 个分片；已剔除社群共创、个人画风、杂图、R18G 与韩语对话漫画）
- `composition_style/`：**凉夏之夜 · 构图风格（镜头与场景氛围串）**（64 条，1 个分片）
- `dict/`：共享中文释义词典（`tag_zh_dict.json.gz` + `tag_zh_meta.json`，仅前端展示用）
- `scripts/`：仓库校验合并脚本（`sync_packs.py`）与法典官方协议清洗同步脚本（`import_codex_packs.mjs`）
- `inbox/`：后续增量更新/新包投放目录
- `.github/workflows/sync_index.yml`：自动索引与增量合并工作流

## 🚀 在酒馆中接入使用

1. 打开 **同人图鉴** → 切换到 **「🎁 彩蛋」** 或 **「🐟 摸鱼台」** 标签页。
2. 点击 **「☁️ 一键同步云端词库」**（支持从 `index.json` 自动识别全部词库包，并自动回退 jsDelivr CDN）：
   - **总索引 GitHub Raw**：`https://raw.githubusercontent.com/oju706/egg-sharded-v2-/main/index.json`
   - **总索引 jsDelivr 镜像**：`https://cdn.jsdelivr.net/gh/oju706/egg-sharded-v2-@main/index.json`
3. 拉取完成后，即可在「彩蛋区」按需开关每个包与目录树，或在「摸鱼台」像拼积木一样搭配角色与场景直出生图。

## 🙏 特别致谢与来源/版权说明

本仓库收录与整理的新增词库均源自公开整理站点 **[法典图鉴 · NovelAI 提示词（QuickTagCloud）](https://novelai.quicktagcloud.com/)**（站长 **Enter**），遵循站长“使用与分发请注明来源与各位作者名字”的约定，特此向以下各位原作者、整理者与配图贡献者致以诚挚感谢：

| 词库包 | 原作者 / 整理者 | 配图 / 协作者 | 公开来源 |
| :--- | :--- | :--- | :--- |
| `suozhang/` & `suozhang_n5/` | **一般所长（戒红所）** | 拉风de茶、御堂/神宫寺、KKO、泡面、七号、某别姓人士、梦神、Enter、@Antimomi642 | [法典图鉴 · 所长法典](https://novelai.quicktagcloud.com/?c=suozhang) |
| `mengshen_r18/` | **梦神** | 无间的种（配图数据提供）、Enter | [法典图鉴 · 梦神涩涩法典](https://novelai.quicktagcloud.com/?c=mengshen_r18) / [prompt-vault-gallery](https://prompt-vault-gallery.pages.dev) |
| `korean_packs_pure/` | **所长（戒红所）**、**梦神** | Enter（整理索引）、韩网原图作者社区 | [法典图鉴 · V5/V4.5 社区图包](https://novelai.quicktagcloud.com/?c=nai5_community_pack) |
| `composition_style/` | **凉夏之夜** | Enter（整理索引） | [法典图鉴 · 构图风格](https://novelai.quicktagcloud.com/?c=composition_style) |
| `dict/tag_zh_dict.json.gz` & `dict/danbooru_tags_curated.json.gz` | **ffdkj（MIT）**、**Auto-NovelAI-Refactor（GPL-3.0）**、**Danbooru**、**Enter（法典图鉴）** | 8,420 条分类去重高频常规标签 + 中文释义（仅前端展示，不发送） | [ffdkj 对照表](https://github.com/ffdkj/ffdkj-Danbooru_Tag-Chinese-English-Translation-Table) / [法典图鉴](https://novelai.quicktagcloud.com/) |

- **所有原始提示词、整理结构与例图版权均归各自原作者及贡献者所有**；本仓库与配套脚本仅作面向 SillyTavern 的轻量化分片适配与纯内容清洗，前端浏览界面均完整保留来源站点与原作者署名。
- 本仓库仅用于学习交流与个人生图辅助，**严禁用于任何商业盈利或倒卖**；如原作者或相关贡献者有任何修改署名、调整收录或下架需求，请随时联系处理。
