# 2.8.233 发布验收

- 基于公开版 2.8.232，提交 `ded0113`。本次使用既有云端素材与分镜接口，发布桌面端。
- 隔离验证了采用角色音色、保存和发布分镜、整项目共享。原始 `试音03.mp3` 采用后按 `韩小芹音色.mp3` 入库。旧媒体 ID 对应同一选择行，协作者侧使用模拟云端音频完成实际播放。独立参考音频保留原名，历史 UUID 前缀只在存在缓存来源证据时清理。不同角色和不同样音版本保持独立。
- 【基础设定】测试覆盖七组人物、并列保镖、同一人物两图、场景日内前缀、量词道具、三条音色以及 `手搭在桌沿上。；`。视觉引用沿用原资产身份和编号，标签外原文逐字一致。
- 1280／1600／1920 隔离 Electron 通过草稿只去重、手调素材保留、只读和旧版零写入、历史双音频槽位原样显示、旧 ID 取消后只选一条、保存重开及主动恢复。LibTV 预检与视频结果的补充界面回归通过。
- Node 3,423 项、Python 25 项、Vite 构建和正式安装包运行时验证通过。验收使用合成媒体及模拟接口，真实付费生成调用为零。
- 安装包 95,313,569 字节，SHA-256 为 `21fcba91d807ae134be06c05a1939276c25cad4fb04529440c98914f35bd0eeb`。
- 2026-12-06 正式发布，GitHub Release 470896980。官网、GitHub 更新仓库、GitHub 源码仓库的签名清单逐字节一致。2.8.232 正式包内的更新器在模拟中断后使用 HTTP 206 续传，通过签名和安装包校验，完成隔离安装交接。
- [官网下载](https://xingzhoufilm.cn/api/updates/Xingzhou-Film-Tencent-Setup-2.8.233.exe) · [GitHub 下载](https://github.com/lt20220610120-png/xingzhou-film-updates/releases/download/v2.8.233/Xingzhou-Film-Tencent-Setup-2.8.233.exe) · [本机安装包](D:/AI/Qwen3-TTS/xingzhou-release/release/2.8.233/Xingzhou-Film-Tencent-Setup-2.8.233.exe)
