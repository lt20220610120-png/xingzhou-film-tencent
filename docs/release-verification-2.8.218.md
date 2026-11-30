# 2.8.218 上线验收

2026-12-01。基线为 2.8.217，功能提交 `2531b56`。隔离验证使用合成项目、样本媒体、模拟 HTTP／WorkBuddy／本机 Codex 与模拟 COS，真实付费 AI 调用 **0 次**。

## 桌面与云端验证

- 图视生成在 1280、1600、1920 宽度下分别验证 0、1、100 条勾选状态与清理菜单。分镜结果栏验证上层工具栏、下层全宽卡片、浅底虚线纯「+」。两种协作模式验证导入、删除确认、视频池同步及图视隔离。
- 隔离 PostgreSQL 实际执行普通项目鉴权。历史 `artist`、`collaborator`、`artist_collaborator` 和非所有者 `producer` 均可执行业务编辑。制片负责人专属管理、锁定 423、软删除 410、移出后 403／404 与旧邀请字段兼容通过。迁移测试确认导演项目成员角色保留。
- 本机 OpenFilm **0.5.1** 验证原生内嵌、独立窗口和三档窗口中的弹窗避让。空集可打开，插入样本视频后切走再返回可在原生时间轴查看。新建高光与自定义空工程可载入。1280 宽度使用云端项目、长集名与两侧栏同时展开，验证主操作位于同一行。运行中撤销成员权限后原生窗口关闭。
- 验证 OpenFilm 画布写作按三种明确选择路由，省略选择时跟随当前全局模型。宿主对话跟随当前全局模型，字幕翻译走原生宿主回调。模型目录返回名称和不透明标识。实际 OpenFilm 样本导出 MP4、WAV、剪映、CapCut、Premiere、FCPXML、SRT 和 VTT，剪辑工程与共享成片按提示词版本隔离。
- 全量 Node 3,290 项、Python 25 项、Vite、隔离 Electron 和正式 NSIS 运行均通过。默认并发的 WorkBuddy Windows 测试清理钩子出现既有进程识别波动，同一完整套件在并发 4 下通过。

## 生产备份与更新

- 生产备份 `/opt/xingzhou-backups/editing-media-2.8.218-20261130T164707Z-1379v48p`。PostgreSQL 归档 81,941,698 字节，核对恢复清单及回滚脚本。更新 11 个业务运行文件和 8 条历史成员角色记录，数据库结构保持原样。服务重启后健康检查和匿名网关 401 通过。
- GitHub Release **463656532**。安装包 **95,200,640 字节**，SHA-256 `b4521e6b2ecfa11722cc6ad7f5c87376b23090bbd3e6815c3e588362344f446b`。
- 官网、GitHub 更新仓库与 GitHub 源码仓库三份签名清单逐字节一致，Git blob `c18d88af37bab4d35f32ca76eae1d21f6d93b30d`。从 2.8.217 正式包提取更新器，验证模拟下载中断、HTTP 206 断点续传、完整性校验与安装交接。
- [官网下载](https://xingzhoufilm.cn/api/updates/Xingzhou-Film-Tencent-Setup-2.8.218.exe) · [GitHub 下载](https://github.com/lt20220610120-png/xingzhou-film-updates/releases/download/v2.8.218/Xingzhou-Film-Tencent-Setup-2.8.218.exe) · [本机安装包](D:/AI/Qwen3-TTS/xingzhou-release/release/2.8.218/Xingzhou-Film-Tencent-Setup-2.8.218.exe)
