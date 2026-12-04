# 收集完整性检查

[![Release](https://img.shields.io/github/v/release/Eyzer/filecheck?color=2f6fe4)](https://github.com/Eyzer/filecheck/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Python](https://img.shields.io/badge/python-3.8%2B-2f6fe4)](https://www.python.org/)

按目录核对材料收齐了没有：配好「应该有哪些目录、每个目录里应该有哪些文件」，用文件名做模糊或正则匹配，一眼看出哪个目录缺东西。

作者：Eyzer ｜ 版本 2.0.1 ｜ 纯本地运行，文件不会上传

## 下载

到 [Releases](https://github.com/Eyzer/filecheck/releases/latest) 下成品：

| 文件 | 说明 |
| --- | --- |
| `filecheck-v2.0.1-standalone.html` | **单文件版**，下载后双击用浏览器打开即用，不需要 Python |
| `filecheck-v2.0.1.zip` | Python 版整套（app.py + web/ + demo/），解压后 `python3 app.py` |

也可以直接克隆仓库：

    git clone https://github.com/Eyzer/filecheck.git

## 两种用法

任选其一：

| 方式 | 适合场景 | 需要 Python |
| --- | --- | --- |
| **单文件版.html** | 双击即用，不用起服务、不用装环境 | 不需要 |
| app.py + web/ | 当服务跑，多人局域网访问、可开机自启 | 需要 |

## 方式一：单文件版（推荐）

双击 **单文件版.html**，用 Chrome / Edge 打开即可。整个应用就这一个文件，可以拷到任何机器（含国产 ARM64 系统）的浏览器里用。

点「选择文件夹」选一个目录，或直接把文件夹拖进页面，立刻按目录树显示每个目录收集齐了没有。

与 Python 版的差别：

- 浏览器不允许网页随便读硬盘，必须手动选一次文件夹（浏览器安全限制，绕不过）
- 在 `file://` 下「选择文件夹」会退化成普通文件夹选择框，**空文件夹读不到**，会显示成「目录不存在」；改用 `python3 -m http.server` 起个本地服务再访问就能识别空目录
- 配置与上次扫描结果存在浏览器 localStorage，换浏览器或换机器需重新选文件夹
- 支持拖入文件夹、导出 Markdown 报告、导出/导入配置 JSON

## 方式二：Python 服务

零依赖，只用 Python 3 标准库。Linux ARM64 / x86_64 / macOS / Windows 均可运行，不需要编译，不需要联网。

Linux（含 ARM64 麒麟 / Ubuntu / Debian）：

    cd filecheck
    python3 app.py --host 0.0.0.0 --port 8899

Windows：双击 run.bat

浏览器打开 http://127.0.0.1:8899 （局域网访问用 http://服务器IP:8899）

参数：

- --host 绑定地址，默认 127.0.0.1，供局域网访问用 0.0.0.0
- --port 端口，默认 8899，被占用会自动顺延
- --root 直接指定待检查根目录（会写入配置）
- --open 启动后自动打开浏览器

## 开机自启（systemd）

    sudo tee /etc/systemd/system/filecheck.service > /dev/null <<'EOF'
    [Unit]
    Description=File Collect Checker
    After=network.target

    [Service]
    WorkingDirectory=/opt/filecheck
    ExecStart=/usr/bin/python3 /opt/filecheck/app.py --host 0.0.0.0 --port 8899
    Restart=always
    User=root

    [Install]
    WantedBy=multi-user.target
    EOF

    sudo systemctl daemon-reload
    sudo systemctl enable --now filecheck

## 使用

1. 顶部填写或点「浏览」选择待检查根目录。
2. 点「+ 根节点」搭建期望的目录结构，路径段支持 `*` 通配（如 `2026-*`），一个路径段可对应多个实际目录，各自单独计算。
3. 选中节点后添加文件规则。文件名命中规则即视为该文件已收集：
   - 模糊：包含关键词，或关键词字符按顺序出现；同义词用 `|` 分隔，忽略空格标点
   - 正则：Python 正则匹配文件名
   - 扩展名：如 `pdf|jpg`，留空不限
   - 至少 N 个：同一规则要求命中多个文件时使用
   - 必需项：取消勾选表示可选，缺失只提示不计入完成率
4. 节点勾选「递归检查子目录」可跨层查找文件。
5. 「重新检查」刷新结果，「保存配置」写入 config.json，「导出报告」下载 Markdown。

## 界面

左右两栏，视线不用来回横跳：

- 左栏「统计看板」：整体完成度、六项指标、待处理目录清单（点任意一条直接跳到右侧对应节点）
- 左栏「目录设置」：在右侧树里点某个节点即自动切到这里，可改目录属性、增删子节点与规则；按 Esc 或点「统计看板」返回
- 右栏目录树：当前占满剩余宽度，逐目录显示命中的文件、缺失项、可选缺失、未归类文件

## 文件说明

- 单文件版.html：**无需 Python**，双击即用，HTML + CSS + JS 全内联
- app.py：后端服务，纯标准库，单文件
- web/：前端页面（index.html / style.css / app.js）
- config.json：配置，首次运行自动生成（仅 Python 版）
- demo/：示例目录，首次打开即可看到效果，可删除

## 说明

- 只读扫描，不修改、不删除被检查目录里的任何文件
- 只按文件名判断，不读取文件内容
- 默认忽略 .git、node_modules、__pycache__、*.tmp、*.bak 等，可在「全局设置」中修改
- 单次扫描上限 30 万个文件，超出会提示截断
- 两个版本的判定引擎做过逐字段比对，同样的目录与规则给出完全一致的结果

## 许可证

[MIT](LICENSE) © 2026 Eyzer
