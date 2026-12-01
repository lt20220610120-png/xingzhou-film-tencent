# 2.8.219 验收

2026-12-01。基线为 2.8.218。功能提交为 `f7aba4f`、`b6970cf`。使用合成剧本、模拟模型和授权接口、样本媒体及隔离项目。真实付费 AI 调用 **0 次**。

## 桌面功能

- 隔离 Electron 使用 48 个管理员、制片和普通用户的混合账号数据，打开软件授权卡密、用户与邀请、WorkBuddy 号池、运行故障看板。制片身份切换与普通用户的后台访问限制均通过。
- 全剧背景验证含时代人物设定和直入正文两类剧本。常驻入口可在分析前查看、编辑并保存背景。手工保存仅持久化已编辑信息。分析方式下方的冗余说明已移除。
- 接口异常会在配置区显示具体原因。模拟鉴权、限流、参数拒绝、网关不可用与无效回包验证止损。25 集用例停在首个失败集，历史空记录不计入有效候选清单或未发布内容。部分成功清单可保留、继续关联核实并发布。
- 模拟 WorkBuddy 验证分析请求与连接测试一致的 Chat 形状，直连 DeepSeek 保留原有调用方式。现场未检测到默认本机 WorkBuddy 回环端口监听，模型验收使用模拟接口。
- 1280、1600、1920 三档隔离 Electron 验证分镜常驻结果与 2.8.215 卡片规格。卡片高 244 像素，预览 16:9，浅底虚线纯「+」与结果卡等大。图视生成、分镜和视频池详情在勾选 0、1、100 条时单行，无按钮文字折行或菜单越界。两种协作模式验证导入、预览、删除确认、共享和项目隔离。
- Node 全量 3,294 项、Python 25 项、Vite 构建、隔离 Electron、正式 NSIS 运行检查均通过。Node 全量使用并发 4，以稳定 Windows 上的 WorkBuddy 测试进程清理。

## 发布范围

仅桌面端变更。云端协作业务服务及数据库本次沿用 2.8.218。

安装包 **95,203,385 字节**，SHA-256 `627757a8d8bc406e4ccaac1fe63a1884312efeb0b5530c02ba5d009effbdaa1d`。

## 更新验证

- GitHub Release **464196568**。官网、GitHub 更新仓库、GitHub 源码仓库三份签名清单逐字节一致，Git blob `7327f1bcac67acea921316cc0a21180b1c2727c5`。
- 从 2.8.218 正式包提取更新器，在隔离 Electron 中注入一次下载中断，使用官网实际 HTTP 206 续传，校验安装包签名清单与 SHA-256，并确认「安装并重启」交接。
- [官网下载](https://xingzhoufilm.cn/api/updates/Xingzhou-Film-Tencent-Setup-2.8.219.exe) · [GitHub 下载](https://github.com/lt20220610120-png/xingzhou-film-updates/releases/download/v2.8.219/Xingzhou-Film-Tencent-Setup-2.8.219.exe) · [本机安装包](D:/AI/Qwen3-TTS/xingzhou-release/release/2.8.219/Xingzhou-Film-Tencent-Setup-2.8.219.exe)
