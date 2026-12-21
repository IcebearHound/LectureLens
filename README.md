# LectureLens · 把课件变成可以推演的讲义

**[打开学习平台](https://icebearhound.github.io/LectureLens/)** · **[打开 .lens 课程包](https://icebearhound.github.io/LectureLens/?lens)** · **[下载本机后端 ZIP](https://icebearhound.github.io/LectureLens/LectureLens-Backend.zip)** · [本机使用说明](docs/本机使用.md)

从一个看不懂的词，走到一段能自己算完的推导。公开阅读版用编译原理作示例：**92 讲、229 则补讲、315 个中英词条、92 道自测**。可直接打开，不用注册或填写密钥。

![公开阅读版：点击术语查看解释、例子和易混点](docs/reader.png)

## 在浏览器里试一遍

- 从[第一讲](https://icebearhound.github.io/LectureLens/#/01/1)点「源程序」，再沿着释义里的链接查下一个词。用 `Ctrl+K` 搜中文名、别名、英文或讲解内容。
- 试搜「一轮分组」，会直接展开[这条 DFA 化简补讲](https://icebearhound.github.io/LectureLens/#/03/7/note/71)，先自己想，再看答案。点补讲标题右侧的链接图标，可以单独分享一道题。
- 用方向键翻讲，或在[构造子集](https://icebearhound.github.io/LectureLens/#/03/6)中改一段输入、按步验算。每讲下面都有自测；做错的题可以在「学习记录」里重答。
- 进入「推演练习」，亲手改正规式、LL(1) 文法、LR 项目集的输入或基本块。推演在浏览器里算，不调用 AI。
- 进度、错题、收藏和笔记保存在当前浏览器，清除站点数据会移除它们。换设备前可在「学习记录」中导出 Markdown。

## 一门课，一个 .lens 文件

**只想读课？** 在[课程书架](https://icebearhound.github.io/LectureLens/?lens)拖入 .lens，选择「加入书架并阅读」或「临时阅读」。原稿、精讲、双语对照、可点击的术语、知识地图、自测和已还原的分步画面都在浏览器里读取，不用启动服务器或重新调用模型。课程包不会上传到 GitHub。

**想换设备？** 在「课程包目录 → 另存课程包」勾选「附带个人笔记和学习记录」，下载副本后带到新设备。分享给别人时请检查原文件和校正内容，个人记录默认不附带。书架没有云端备份；清理浏览器数据前请先另存。

## 从自己的 PPT、教材和作业生成课程

GitHub Pages 承载公开课和课程包阅读器。导入原始资料、AI 生成、问答、离线翻译与课程管理由电脑上的后端完成，服务只监听本机。

1. 准备 Python 3.11+，下载[本机后端](https://icebearhound.github.io/LectureLens/LectureLens-Backend.zip)并完整解压。网页已经编译好，普通启动和模型 API 不需要 Node.js。使用 MCP 需另装 Node.js 24，使用 Codex 需本机已登录的 Codex CLI。
2. Windows 双击 [启动学习平台.cmd](启动学习平台.cmd)；macOS / Linux 在解压后的目录运行 `python3 start.py`。首次启动会联网安装依赖。打开[本机平台](http://127.0.0.1:7315/)，保持启动窗口运行；结束时按 `Ctrl+C`。
3. 选择「导入资料」，按学期和课程分组。支持多份 PPT/PPTX、PDF、教材 EPUB、作业、实验和只读源码。Office 文档需要对应的桌面 Office 或 LibreOffice，也可以先转成 PDF。新安装的资料库为空，公开阅读版无需导入。
4. 导入时勾选「导入后制作 AI 精讲」，或在「精讲工坊」挑选已有资料。选择 **Codex、模型 API 或 MCP**，先看分组、出处、附图和调用预估，再确认生成。只想阅读或检索时，无需模型。
5. 全英文 PDF 可选本机 CPU 翻译、在线翻译，或只让模型复核有警告的句段。支持对照阅读和导出双语 PDF。
6. 打开「课程包 → 导出 .lens 课程包」。打包时可继续阅读，完成后点「下载课程包」保存。导出不会触发生成。[查看包含的文件与压缩方式](docs/课程包.md)。

[详细说明：整学期导入、教材校页、精讲与翻译、用 MCP 读课件、备份](docs/本机使用.md)

## 阅读版开发与部署

从 Git 仓库构建需要 Python 3.11+、Node.js 24 和 npm。用 `npm start` 启动本机源码版；下面的命令用于公开阅读版：

```sh
npm ci
npm run dev:pages
# 生成 GitHub Pages 的静态文件
npm run build:pages
npm run preview:pages -- --port 7415
```

公开阅读版的入口在 [site/](site/)，通过 [server/web_course.py](server/web_course.py) 读取项目编写的讲解、术语和补充例题。只需要 Python 标准库，不连接学习资料库。项目路径为 `/LectureLens/`；改仓库名时同步修改 [vite.pages.config.ts](vite.pages.config.ts) 的 `base`。

[Pages 工作流](.github/workflows/pages.yml) 在 `main` 更新后构建，**仅上传 `dist-pages/`**。其中的后端 ZIP 由[发布脚本](scripts/package-backend.mjs)按清单打包，包含 Python 服务、独立预编译界面和 MCP 桥。普通 `npm run build` 输出给本机 Python 服务使用的 `dist/`，不能替代 Pages 构建。仓库不分发原始课件、教材、作业文件、实验项目、模型权重、密钥或个人资料库。

### 检查

```sh
npm test
npm run check
# 以下在项目虚拟环境下执行
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
python -m playwright install chromium
# 在另一个窗口保持 preview:pages 运行
python tests/pages_browser.py --sweep
python tests/lens_browser.py
```

本机导入与生成链路可用 `python tests/studio_browser.py` 在构建后检查，使用测试材料和本机模拟服务，不需要模型密钥。原始课件版本专用的复核与回放需要在有对应资料的本机执行。

`tests/lens_browser.py` 使用隔离资料库和本机模拟 API，生成精讲、翻译并导出两种课程包。随后关闭后端，验证书架导入、查看原件、笔记、双语搜索、另存、再导入和移除。可增加 `--library 路径` 在浏览器中检查该目录下的真实 .lens 文件；测试仅允许读取指定站点的静态资源。
