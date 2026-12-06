# 2.8.234 分镜提交热修验收

基线 `b49bed7`，修复提交 `64b6afb`。从哈希与官网签名清单一致的 2.8.233 NSIS 安装包中提取 app.asar，与该版本受版本管理的桌面和核心运行模块逐项比对，缺少 `core/foundationImageTags.js`。旧包内 automaticReferences.js、promptArtBinding.js、storyboardBatch.js 均导入该文件。旧打包器只收集已追踪源码，安装前的既有冒烟测试没有执行这条链路。

打包前检查运行源码及构建输入的 Git 状态，重新构建渲染层。打包后从 NSIS 提取实际应用，扫描包内相对导入并启动其中的 Electron，以隔离项目的已采用 PNG 执行分镜画面引用校验。发布脚本对当前选定的安装包再次执行相同检查。模拟用例验证未追踪、被忽略、未提交或缺失的运行模块会阻断打包或验收。

场景基础设定、编辑器自动匹配和已确认引用落位共用前缀解析。1280、1600、1920 三档隔离 Electron 覆盖新关联、带“白日”错位标签的只读旧分镜、手改草稿、主动保存和跨设备音频选择与试听。已验证“白日镇”等完整地名保留，普通浏览时云端写入为零。LibTV 预检和视频结果视图另行通过三档回归。

- 全量 Node 3,441 项（零失败、零跳过），Python 25 项（发布与工具 13 项、Qwen 12 项），Vite 生产构建通过。
- 从待发布的 NSIS 中提取应用，391 个模块、974 处相对引用均可解析。实际启动包内 Electron，LibTV、UStori、自定义视频接口各自的单条和原生批量预检共 6 次成功，3 次过期图片引用在提交前正确拒绝。调度器在调用供应商前结束，真实付费调用为 0。
- 从 2.8.233 正式安装包提取的更新器，在公开前读取本次签名清单，用模拟中断和 206 响应续传候选包，通过整包大小、哈希检查和隔离安装交接。
- Windows 安装包大小 95,259,191 字节，SHA-256 为 `dbbc781dcb3741fb403753fa7f02f20ec27fdb4df06f06af655e4600b49036ab`。
- 2026-12-06 已发布，GitHub Release 470922610。官网、GitHub 更新仓库及源码仓库三份签名清单逐字节一致，GitHub 资产摘要匹配本机。公开后再用 2.8.233 正式包内更新器核验，官网返回 HTTP 206，实际续传后完成签名与哈希校验并到达安装交接回调。该隔离测试不覆盖用户正在使用的安装。
- [官网下载](https://xingzhoufilm.cn/api/updates/Xingzhou-Film-Tencent-Setup-2.8.234.exe) · [GitHub 下载](https://github.com/lt20220610120-png/xingzhou-film-updates/releases/download/v2.8.234/Xingzhou-Film-Tencent-Setup-2.8.234.exe) · [本机安装包](D:/AI/Qwen3-TTS/xingzhou-release/release/2.8.234/Xingzhou-Film-Tencent-Setup-2.8.234.exe)
