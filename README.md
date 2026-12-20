# LectureLens · 把课件变成可以推演的讲义

**[打开学习平台](https://icebearhound.github.io/LectureLens/)** · [子集构造演示](https://icebearhound.github.io/LectureLens/#/03/6) · [下载本机版源码](https://github.com/IcebearHound/LectureLens/archive/refs/heads/main.zip) · [本机使用说明](docs/本机使用.md)

从一个看不懂的词，走到一段能自己算完的推导。公开阅读版用编译原理作示例：**92 讲、229 则补讲、315 个中英词条、92 道自测**。可直接打开，不用注册或填写密钥。

![公开阅读版：点击术语查看解释、例子和易混点](docs/reader.png)

## 在浏览器里试一遍

- 从[第一讲](https://icebearhound.github.io/LectureLens/#/01/1)点「源程序」，再沿着释义里的链接查下一个词。用 `Ctrl+K` 搜中文名、别名、英文或讲解内容。
- 试搜「一轮分组」，会直接展开[这条 DFA 化简补讲](https://icebearhound.github.io/LectureLens/#/03/7/note/71)，先自己想，再看答案。点补讲标题右侧的链接图标，可以单独分享一道题。
- 用方向键翻讲，或在[构造子集](https://icebearhound.github.io/LectureLens/#/03/6)中改一段输入、按步验算。每讲下面都有自测；做错的题可以在「学习记录」里重答。
- 进入「推演练习」，亲手改正规式、LL(1) 文法、LR 项目集的输入或基本块。推演在浏览器里算，不调用 AI。
- 进度、错题、收藏和笔记保存在当前浏览器，清除站点数据会移除它们。换设备前可在「学习记录」中导出 Markdown。

## 导入自己的资料

**GitHub Pages 运行浏览器阅读版。** 导入原文件、模型接入和全文翻译使用本机版，服务仅监听本机。两版共用图解、术语标注、自测和交互推演组件，不同步个人数据。

1. 准备 Python 3.11+、Node.js 24 和 npm。下载上方压缩包并解压，或克隆项目。
2. Windows 双击 [启动学习平台.cmd](启动学习平台.cmd)；也可在项目目录运行 `npm start`。首次启动需要联网安装依赖。打开 [本机平台](http://127.0.0.1:7315/)，保持启动窗口运行；结束时按 `Ctrl+C`。
3. 选择「导入资料」，按学期和课程分组。支持多份 PPT/PPTX、PDF、教材 EPUB、作业、实验和只读源码。Office 文档需要对应的桌面 Office 或 LibreOffice，也可以先转成 PDF。新安装的资料库为空，公开阅读版无需导入。
4. 导入时勾选「导入后制作 AI 精讲」，或在「精讲工坊」挑选已有资料。选择 **Codex、模型 API 或 MCP**，先看分组、出处、附图和调用预估，再确认生成。只想阅读或检索时，无需模型。
5. 全英文 PDF 可选本机 CPU 翻译、在线翻译，或只让模型复核有警告的句段。支持对照阅读和导出双语 PDF。

[详细说明：整学期导入、教材校页、精讲与翻译、用 MCP 读课件、备份](docs/本机使用.md)

## 阅读版开发与部署

```sh
npm ci
npm run dev:pages
# 生成 GitHub Pages 的静态文件
npm run build:pages
npm run preview:pages -- --port 7415
```

公开阅读版的入口在 [site/](site/)，通过 [server/web_course.py](server/web_course.py) 读取项目编写的讲解、术语和补充例题。只需要 Python 标准库，不连接学习资料库。项目路径为 `/LectureLens/`；改仓库名时同步修改 [vite.pages.config.ts](vite.pages.config.ts) 的 `base`。

[Pages 工作流](.github/workflows/pages.yml) 在 `main` 更新后构建，**仅上传 `dist-pages/`**。普通 `npm run build` 输出给本机 Python 服务使用的 `dist/`，不能替代 Pages 构建。仓库不分发原始课件、教材、作业文件、实验项目、模型权重、密钥或个人资料库。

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
```

本机导入与生成链路可用 `python tests/studio_browser.py` 在构建后检查，使用测试材料和本机模拟服务，不需要模型密钥。原始课件版本专用的复核与回放需要在有对应资料的本机执行。
