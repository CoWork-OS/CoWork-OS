# 快速上手（简体中文）

本页是 [Getting Started](../getting-started.md) 中 **Quick Start** 一节（第 1 到第 4 步）的简体中文翻译。该页的其余部分（例如可选的模型路由详细设置）目前仍为英文，请参阅原文。命令、链接以及应用中的英文按钮和菜单名称保持原样，以便与界面一一对应。

## 快速上手

桌面应用需要 **macOS 13 Ventura 或更高版本**、Windows 10/11，或 64 位 Linux（Ubuntu 22.04、Debian 12 或当前版本的 Fedora）。CoWork OS `0.5.51` 是最后一个兼容 macOS 12 Monterey 的版本。

### 第 1 步：安装并打开桌面应用

**macOS**（Apple Silicon），在 Terminal 中运行。不会出现 Gatekeeper 弹窗：

```bash
curl -fsSL https://coworkosapp.com/install.sh | bash
```

**Windows**（64 位），在 PowerShell 中运行。不会出现 SmartScreen 提示：

```powershell
irm https://coworkosapp.com/install.ps1 | iex
```

**Linux**（64 位）：从 [GitHub Releases](https://github.com/CoWork-OS/CoWork-OS/releases/latest) 下载 `.deb` 或 `.rpm`（0.5.66 之后的第一个版本开始提供），然后运行 `sudo apt install ./cowork-os_*_amd64.deb` 或 `sudo dnf install ./cowork-os-*.x86_64.rpm`。与其他系统的差异见 [Linux Installation](../linux-installation.md)。

**使用 Node.js 24** 可在任何受支持的系统上安装，包括 Intel Mac：`npm install -g cowork-os`，然后运行 `cowork-os`。

macOS 和 Windows 的安装脚本会从 GitHub 获取最新版本、校验其校验和，然后打开应用。不需要 Git 检出，也不需要编译器。如果你更愿意在浏览器里下载 DMG 或 EXE，请按照 [macOS Installation](../macos-installation.md) 或 [Windows Installation](../windows-installation.md) 处理那一次性的安全提示。终端界面见 [CLI guide](../cli.md)；从源码构建见 [development guide](../development.md)。

首次启动会打开一个页面 **Welcome to CoWork**。在这里连接 AI：页面会列出本机已登录的账户，**Add more agents** 提供其他方式。如果你使用 Claude Code 或 Codex，**Find my projects** 可以导入你正在使用的项目文件夹。也可以写下第一个任务，然后点击 **Start**。页面上的每一项都是可选的；**Personalize first** 会打开更详细的引导设置。参见 [First-result onboarding](../first-result-onboarding.md)。

### 第 2 步：接入并测试一个模型

打开 **Settings > AI & Models > Model Access**，选择账号、API key 或本地模型路由，然后选择一个模型并运行 **Test Connection**。第一个任务请使用私有的起始工作区，不需要选择项目文件夹。如需帮助选择路由，参见 [Model Providers](../providers.md)。

### 第 3 步：选择任务权限

先从 **Ask for approval** 开始，这样当某个操作需要批准时，CoWork 会暂停等待你审核。这与工作方式的选择是两回事（0.5.60 之前的版本把 **Ask** 标为 **Chat**，把 **Do** 标为 **Smart**）。权限决定允许哪些操作；工作方式决定是只提供对话式帮助还是执行任务。

### 第 4 步：创建并检查一个结果

选择 **Do**（0.5.60 之前的版本显示为 **Smart**），然后把下面的提示和其后的数据行放在同一条消息里发送：

```text
Create a spreadsheet for a project tracker from these rows. Keep the six columns and four rows exactly as given. Save it in this workspace.
```

```csv
Task,Owner,Status,Priority,Start date,Due date
Write the launch checklist,Maya,In progress,High,2026-03-02,2026-03-06
Book the venue,Leo,Done,Medium,2026-02-23,2026-02-27
Order event banners,Ravi,Not started,Low,2026-03-09,2026-03-13
Send the invitations,Ana,Blocked,High,2026-03-04,2026-03-11
```

任务完成后，打开它创建的表格并检查内容：表格应有一行表头和四行任务，“Order event banners” 的 **Owner** 应为 **Ravi**。然后要求修改一次。任务耗时取决于模型和所要求的工作，CoWork 会在任务时间线中显示进度。之后你可以再选择一个包含自己文件的文件夹。

消息预测默认关闭。可在 **Settings → General → Composer predictions** 中开启。开启后，完成或重新打开支持此功能的对话时，若输入框为空，CoWork 可能会将初始提示和最近的消息发送给该会话的模型提供商。若未指定，则使用默认提供商。即使你忽略建议，也可能消耗 token。按 **Tab** 将建议填入草稿，按需编辑后再发送。首次出现可用的预测时，侧边栏还会显示一次提示。参见 [Composer Predictions](../composer-predictions.md)。
