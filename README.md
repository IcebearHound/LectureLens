# LectureLens · 把课件变成可以推演的讲义

**[打开学习平台][home] · [课程书架][shelf] · [新建课程][new] · [本机课程][backend]**　｜　[考前复习](#考前复习) · [换设备接着学](#换设备接着学) · [开发与部署](#阅读版开发与部署)

LectureLens 把讲解、例题和课件原页放在一起。读到陌生的词，点开就能看例子；跟不上推导时，可以改输入、逐步验算，再回到原页核对。

**读公开课或已有的 `.lens` 课程包，打开浏览器就行。** 不用注册、安装软件或填写密钥。导入自己的 PPT、PDF 和教材或使用 AI 助教时，需要[启动并连接本机服务](#从自己的-ppt教材和作业生成课程)。

## 在浏览器里试一遍

打开 [DFA 中的奇偶状态][parity]，用 `1010` 连点四次「下一步」，再换成 `1011` 走一遍。为什么前者被接受，后者被拒绝？对比最后一步的状态，再做随堂自测。推演在浏览器里计算，不调用 AI。

| 公开课 | 从一道题开始 | 课程内容 |
| --- | --- | --- |
| [编译原理][compiler] | [化简 DFA，为什么一轮分组不够？][dfa] | 92 讲、112 篇深入讲、251 则补讲、204 道自测 |
| [机器学习][ml] | [怎样从混淆矩阵算宏平均和微平均？][matrix] | 69 节精讲、566 页中英对照、373 个术语 |
| [数据库系统][db] | [姓名都不重复，就能当主键吗？][key] | 25 份资料、5 节精讲，涵盖关系代数与事务管理 |
| [计算机图形学][graphics] | [Bresenham 画线，误差为零选哪格？][line] | 12 份资料、12 节直线扫描转换精讲 |

[课程书架][shelf]按需加载原稿、分步演示和译文。要带走完整课程，点「离线下载」。数据库系统不含商业教材原件。

[![编译原理第一讲：左侧选讲，中间看图解与自测，右侧查看术语解释和易混点](docs/reader.png)][first]

### 查词、看推导、回到原稿

- **查词和公式**：编译原理有 315 个中英词条。在[第一讲][first]点「源程序」，再点释义中的术语继续查。按 `Ctrl+K` 搜中文名、英文、别名或讲解内容。点公式可逐项查看符号含义，区分上下文依据和推断。
- **跟着例题算**：在[子集构造][subset]里改输入，或进入「推演练习」试正规式、LL(1) 文法、LR 项目集和基本块。读 [DFA 化简补讲][note]时，先推演四状态例题，再展开「原题」对照第 71 页的八状态例题。点补讲标题旁的链接图标即可分享这道题。
- **核对出处**：在编译原理讲义上方点「课件 → 原稿对照」直达引用页。要跟着幻灯片看，选「课件 → PPT 模式」。桌面上按 `F` 专注阅读，按 `Esc` 恢复原来的侧栏。
- **切换复习内容**：在「正文」旁切换本节总结、本章总结、考点精讲和往年原题。知识地图、作业清单和课程资料在左侧课程名下，手机上点左上角的章节名打开。
- **留到下次复习**：右键目录项，标为「重点」「待复习」或「跳过」。在「学习记录」里重答错题，或将笔记、错题、收藏和批注导出为 Markdown。

<details>
<summary>如何在原页批注、复制幻灯片或请 AI 讲解？</summary>

- 从文字上拖动可跨行选择；框选图片或公式时，从空白处拖动，触屏先点「框选」。PDF 默认适应宽度，放大后按住 `Alt` 拖动平移，翻页保留倍率。
- 选中文字后右键，可高亮、写评论或生成释义。点绿色双下划线查看保存的释义。在缩略图上方选「已标记」，或到「收藏与笔记 → PPT 批注」查找标记过的原页。
- 右键缩略图可复制整页图片，也可框选后复制选区图片。连接 Windows 本机服务且安装桌面版 PowerPoint 后，PPT/PPTX 原稿还可「复制为 PPT 页」，在目标演示文稿的缩略图栏粘贴，保留对象和备注。
- 在「设置 → AI 与模型连接」连接模型，点「保存设置」。使用模型 API 时，可展开「推理与生成参数」调整推理等级、输出上限和温度。刷新后需重新连接。
- 右键「AI 讲解」后，选文或选区、问题和回答会留在原页的「AI 助教」中，可继续追问。**刷新前点「存到笔记」保留回答**，对话不会自动保存。单独生成的文字释义草稿不计入对话。
- 右上角「设置」可切换外观和术语标注。想再看一次查词、推演和自测示范，打开[使用导览][tour]。

更多操作见[课程包阅读指南](docs/课程包.md)。

</details>

### 考前复习

**编译原理**：从[第一章三道课后题][ch1]开始，练[默画流程图][flow]、[中缀转后缀][postfix]和[跟踪汇编指令][asm]。[综合复习][review]按题型整理了 17 项训练。[往年原题][papers]收录两份期末回忆，可逐题展开参考答案，也可下载 4 页的《题型说明》。

打开[作业清单][homework]，可以按「课件中的作业」「单独上传的作业」查原题，勾选完成状态后只看「待完成」。第 7、8 章建议先做两道题：

1. [作业 6][hw6]：按归约顺序填符号表，写四元式并回填跳转。卡在循环边界时，对照[第 7 章第 146 页][loop]。
2. [作业 11-1][hw11]：先画基本块 DAG，分别写出优化和调度后的代码，再用两个寄存器生成目标代码。原题在第 11 章第 52 页。

**机器学习**：从[学习任务的三要素与评价][overview]开始，或直接做[二次核五点题][kernel]，逐点验算 KKT 条件。点「复习清单」筛选全课 566 页，点页码看原稿，点「精讲」回看推导。展开「本讲考点自查」先答再核对。

- **练原题**：[2020 年 1 月卷][jan]、[2020 年 7 月卷][jul]、[通宵复习概率题][bayes]。题目来自往届回忆，补充条件和改编题单独标注。
- **核对译文**：[PPT 模式][ml-ppt]默认显示中文，点「原文」核对公式和图中小字。搜 [SVM][svm] 可看中文释义、英文摘录和出处。复制图片和下载原件仍取原稿。

<details>
<summary>「可跳过」「不讲」和自己的「跳过」标记有什么区别？</summary>

- **复习建议**分「核心、重点、了解、可跳过」四档，可在 PPT 模式筛选。「可跳过」只表示首轮可略读，不代表不考。
- **「不讲」**：原页和缩略图默认模糊显示。试打开[编译原理第 4 章第 59 页][masked]，点「确认查看」只显示当前页，点「全部确认查看」显示本课全部不讲内容。随时可以恢复遮罩。
- **「跳过」**：个人目录标记，不隐藏内容，也不改变翻页顺序。

编译原理依据《题型说明》和老师的复习提示分级。「课程资料」中还有[汇编语言拓展][asm-paper]及[山东大学课程仓库](https://github.com/visee-sdu/CompilerCourse)提供的中英文 501 题题库、优选习题答案和教材目录。机器学习主要依据两份实验班回忆卷，另参考[山大计科回忆](https://leheavengame.com/article/64984fec3f3d9e364c1ed4f8/sdu-cs-期末考回忆版合集)和[重庆科技大学教学大纲](https://znxy.cqust.edu.cn/info/1155/5718.htm)。

</details>

## 从自己的 PPT、教材和作业生成课程

### 1. 启动本机服务

- **Windows 10 / 11 x64**：下载并打开[启动器][launcher]，选好安装位置即可。自带 Python 和 Node.js，AI 和翻译都可跳过。以后从托盘或[启动器面板](http://127.0.0.1:7314/)管理服务。[安装与恢复说明](docs/Windows部署.md)
- **macOS、Linux 或 Windows 手动安装**：准备 Python 3.11+，完整解压[后端 ZIP][zip]。Windows 双击 `启动学习平台.cmd`，macOS / Linux 在解压后的 `LectureLens` 目录运行 `python3 start.py`。首次启动会联网安装依赖。保持窗口运行，按 `Ctrl+C` 退出。手动版使用 MCP 还需 Node.js 24。[手动安装说明](docs/本机使用.md)

已有手动版资料库，请继续启动原来的服务。启动器不会接管或迁移它。

### 2. 在网页连接这台电脑

打开[新建课程][new]或[本机课程][backend]。浏览器询问时，允许本站访问本地网络，点「连接本机服务」。Windows 核对网页和系统确认框的 **6 位数字**，一致才点「是」；macOS / Linux 填写启动终端显示的 **8 位一次性连接码**。

服务只监听 `127.0.0.1`。登录账号不会授权网页访问本机资料库。授权只对当前标签页有效，刷新后需重新连接。

### 3. 导入资料，按需补讲

- **只读原稿**：选[导入 PPT 原稿][ppt]，拖入 PPT、PPTX、PDF 或图片，也可按 `Ctrl+V` 粘贴图片。导入不调用模型。点「讲解本页」可手写释义。处理 Office 文件需要对应的桌面 Office 或 LibreOffice，也可先转成 PDF。
- **整理整学期**：在「导入资料」点「选择文件夹」，选「按目录分课」，核对分组和课程再导入。可一起整理课件、PDF / EPUB 教材、作业、实验和只读源码。上传完成后点「后台处理」即可继续阅读。
- **制作 AI 精讲**：导入时勾选「导入后制作 AI 精讲」，或在「精讲工坊」选择已有课件。连接模型后点「预览处理范围」，核对页码、附图和预计调用量。想先试几节，可点「只选重点新节」再确认生成。
- **读英文 PDF**：可在本机用 CPU 翻译，也可用已连接的模型翻译，完成后可导出双语 PDF。离线引擎默认 QuickMT，也可选 Hy-MT3，权重需单独下载。

**暂停后怎么续做？** 暂停会停止派发新任务，已发出的请求仍会返回。等结果保存后重新预览，点「选全部新节」。例如前 12 页只有第 6–8 页没讲，换模型后仍只需补这 3 页。想重做已讲过的小节，再手动勾选。

**模型会收到什么？** 导入、检索和预览都在本机完成。确认生成后，所选服务会收到相关材料并可能消耗额度。可用本机已登录的 **Codex CLI**、兼容 Chat Completions 的**模型 API**，或通过 **MCP** 连接文本生成工具。若想让外部助手逐屏编写推演，见 [Agent 编排与权限](docs/Agent编排.md)。

<details>
<summary>断网使用、检查更新与批量导入设置</summary>

- **断网**：下载版启动后，可打开[启动器版离线入口](http://127.0.0.1:7316/?offline)或[手动版离线入口](http://127.0.0.1:7315/?offline)。
- **更新**：打开「设置 → 版本与更新」。网页可刷新到新版；后端更新需在[启动器面板](http://127.0.0.1:7314/)或[手动版面板](http://127.0.0.1:7315/?backend=updates)确认。先保存更改、下载已导出的课程包，等任务结束再升级。旧 ZIP 没有更新按钮时按[首次迁移说明](docs/后端启动.txt)操作。源码版通过 Git 更新。
- **批量导入**：Office 转换依次执行，其他处理可并行。启动前设置 `LECTURELENS_IMPORT_WORKERS=1` 可降低负载（可选 1–4）。Windows 可用 OpenCL 加速部分缩略图；设 `LECTURELENS_GPU=off` 可关闭。详见[本机使用](docs/本机使用.md)。

</details>

## 一门课，一个 .lens 文件

把 `.lens` 拖进[课程书架][shelf]。选「加入书架并阅读」会在当前浏览器保存课程和进度；选「临时阅读」则不保存、不同步。打开文件不会把课程上传到 GitHub，也不会重新调用模型。

- **从本机导出**：点「课程包 → 导出 .lens 课程包」。打包时可以继续阅读，保持服务运行，完成后点「下载课程包」。
- **带走最新进度**：在书架阅读时点「课程包目录 → 另存课程包」，勾选「附带个人笔记和学习记录」。分享给他人时，默认不附带个人记录。
- **迁移整个资料库**：先停止服务，备份启动器安装目录的 `data` 或[手动版数据目录](docs/本机使用.md#本机数据与启动)（默认 `.local`）。课程包是阅读副本，不能替代可继续编辑和生成的资料库。

**导出的文件未加密，包含原件和校正内容。** 转发前请检查教材、作业、源码等资料的分享权限。[查看课程包内容与格式](docs/课程包.md)

## 换设备接着学

**学习记录自动同步，课程文件手动上传。** 只读公开课时，直接在两台设备登录同一账号，打开同一门课即可。

1. 在课程或书架右上角点「登录 → 注册账号」。密码至少 10 个字符，请妥善保存，忘记密码无法找回云端记录。
2. 要在手机上读自己的课，先确认有权上传课程原件，再到[本机课程][backend]打开这门课，点「课程包 → 同步到云书架 → 确认加密同步」。更新原稿、讲解或译文后，需重新导出并同步。
3. 换设备前确认云朵显示「已同步」。在另一台设备打开[课程书架][shelf]，登录后从「我的云书架」选课，点「接着读」跳转到上次位置。原电脑可以关机。

<details>
<summary>同步范围、容量、记录合并和旧同步码迁移</summary>

浏览器先加密，再将数据存到 Cloudflare。只有确认同步课程包时才会上传原稿、讲解、校正内容和译文。单课上限 256 MiB，每个账号最多 32 门、共 384 MiB。删除云端课程文件不会删除本机课程或学习记录。

每门课的加密记录上限 1 MiB，包含阅读位置、进度、自测、复习、收藏、笔记、目录标记和批注（含选中的原文及 PPT 画笔标记），不含聊天历史和模型配置。断网时先保存在本地，联网后回到这门课会补传，也可以点「立即同步」。

同一门课和书架副本可合并记录，仅同名的课程不会合并。首次连接保留两边独有的记录，同一条进度以云端为准，同一处笔记或评论的不同文字会合并。之后按改动项同步，删除批注也会同步。

「暂停本课同步」只影响当前副本；「退出登录」停止当前站点的同步；「删除云端记录」删除账号中本课的记录。三者都保留本地记录。用过旧同步码时，先在仍连接旧版同步的浏览器登录账号，逐门打开课程，等到「已同步」再换设备。

</details>

## 阅读版开发与部署

从 Git 仓库构建需要 Python 3.11+、Node.js 24 和 npm。在仓库根目录执行：

```sh
npm ci
npm run dev:pages
```

打开终端显示的 `/LectureLens/` 地址即可调试内置的编译原理讲义。入口是 [src/entry.tsx](src/entry.tsx)，构建时由 [server/web_course.py](server/web_course.py) 读取公开讲义、术语和补讲，不读取个人资料库。

- `npm start` 启动本机 Python 服务，默认打开已发布的网页版。要调试本地前端，运行 `npm start -- --no-open`，另开终端运行 `npm run dev`，由 Vite 代理 `/api`。
- `npm run build` 生成本机服务使用的 `dist/`。访问本机根地址时可加 `?public` 打开公开讲义，或加 `?lens` 打开书架。
- `npm run build:pages` 生成 `dist-pages/` 和[后端 ZIP](scripts/package-backend.mjs)。四门完整课程来自独立的 GitHub Release，需在构建后另行下载。

<details>
<summary>预览四门公开课与发布课程包</summary>

以下命令适用于 macOS / Linux 的 Bash，需要已登录的 GitHub CLI。为避免更改本机后端的依赖，使用独立虚拟环境安装与 Pages 工作流相同版本的预览渲染器。

```bash
npm run build:pages
release=$(node -p "require('./site/published-courses.json').release")
dir="dist-pages/courses/$release"
mkdir -p "$dir"
gh release download "$release" --repo IcebearHound/LectureLens --pattern '*.lens' --dir "$dir"

python3 -m venv .generated/pages-env
.generated/pages-env/bin/python -m pip install PyMuPDF==1.26.5
.generated/pages-env/bin/python scripts/public_courses.py "$dir" --stage
npm run preview:pages -- --port 7415
```

打开 [http://127.0.0.1:7415/LectureLens/](http://127.0.0.1:7415/LectureLens/)。每次重新构建 `dist-pages/` 后都要重新准备课程资源。

[Pages 工作流](.github/workflows/pages.yml) 在 `main` 更新后编译并测试 Windows 启动器，生成[配套安装清单](scripts/windows_release.py)，校验课程包并发布 `dist-pages/`。自托管的网站不会自动获得访问本机服务的权限。

更新公开课时，将确认获准公开且**不含个人记录**的 `.lens` 放在独立目录。执行 `python scripts/public_courses.py 目录 --create public-courses-版本` 更新[课程清单](site/published-courses.json)，用相同标签创建 Release 并上传课程包，再提交清单。不要上传本机资料库、凭据、模型权重或未获准公开的资料。

</details>

<details>
<summary>运行单元测试和浏览器测试</summary>

在已激活的项目虚拟环境中运行：

```sh
npm test
npm run check
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
python -m playwright install chromium
```

保持上面的完整 Pages 预览运行，在另一终端按需检查：

```sh
python tests/pages_browser.py --sweep
python tests/published_browser.py
python tests/lens_browser.py
python tests/ppt_browser.py --dist dist-pages
python tests/studio_browser.py --dist dist-pages
python tests/author_browser.py http://127.0.0.1:7415/LectureLens/ --pair
```

工坊与课程包测试使用隔离资料库和模拟模型服务，不需要模型密钥。`lens_browser.py` 会关闭后端，验证书架导入、双语检索、笔记、另存和重新导入；可加 `--library 路径` 检查指定目录下的真实课程包。已安装 PowerPoint 或 LibreOffice 时，`ppt_browser.py` 可加 `--office`。

</details>

<details>
<summary>云同步服务</summary>

同步服务独立于 Pages 和本机后端，使用 [Cloudflare Workers 与 SQLite Durable Objects](https://developers.cloudflare.com/durable-objects/get-started/)。浏览器用密码和账号随机盐经 PBKDF2、HKDF 分别派生登录凭证和每门课的 AES-GCM 密钥。服务端保存加密记录，按版本号做条件写入；并发冲突时客户端重新读取并合并。不要记录请求凭证或用户内容。

在仓库根目录运行 `npx wrangler@4 dev --config cloudflare/wrangler.jsonc`，另开终端执行 `node tests/sync_worker.mjs`。完整 Pages 预览就绪后，运行 `python tests/sync_browser.py` 和 `python tests/cloud_books_browser.py`。浏览器测试默认使用本机 8787 端口。云书架测试可用 `--live` 加载已部署的 Pages，用 `--worker` 指定同步服务，测试结束会删除临时账号。

自托管时在 [worker.js](cloudflare/worker.js) 维护允许的网页来源，检查 [Wrangler 配置](cloudflare/wrangler.jsonc)，用 `npx wrangler@4 deploy --config cloudflare/wrangler.jsonc` 发布到自己的账户。将 [account.ts](src/sync/account.ts) 的 `endpoint` 和[本机服务](server/api.py)的 `SYNC_ENDPOINT` 指向 Worker 根地址（不含末尾斜杠），重新构建前端并重启服务。账号接口使用 `/v2/`，保留 `/v1/course`、原有对象类和迁移历史，以便从原设备合并旧记录。不同服务的云端记录彼此独立。

</details>

## 许可与课件版权

软件许可见 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE)。[编译原理原稿](public/compiler-originals/)和公开课程包中的课件版权归原权利人，不适用本仓库的软件许可证。

[home]: https://icebearhound.github.io/LectureLens/
[shelf]: https://icebearhound.github.io/LectureLens/?lens
[new]: https://icebearhound.github.io/LectureLens/?new
[backend]: https://icebearhound.github.io/LectureLens/?backend
[ppt]: https://icebearhound.github.io/LectureLens/?new=ppt
[tour]: https://icebearhound.github.io/LectureLens/?tour
[launcher]: https://icebearhound.github.io/LectureLens/LectureLens-Launcher.exe
[zip]: https://icebearhound.github.io/LectureLens/LectureLens-Backend.zip

[compiler]: https://icebearhound.github.io/LectureLens/?lens=public-compiler
[first]: https://icebearhound.github.io/LectureLens/#/01/1
[parity]: https://icebearhound.github.io/LectureLens/#/03/3
[dfa]: https://icebearhound.github.io/LectureLens/?lens=public-compiler#/compiler/study/compiler-03/guide/7/note/71
[subset]: https://icebearhound.github.io/LectureLens/#/03/6
[note]: https://icebearhound.github.io/LectureLens/#/03/7/note/71
[ch1]: https://icebearhound.github.io/LectureLens/#/01/1/exam
[flow]: https://icebearhound.github.io/LectureLens/#/01/8/exam
[postfix]: https://icebearhound.github.io/LectureLens/#/01/6/exam
[asm]: https://icebearhound.github.io/LectureLens/#/01/4/exam
[review]: https://icebearhound.github.io/LectureLens/#/exam/1/exam
[papers]: https://icebearhound.github.io/LectureLens/#/exam/1/papers
[asm-paper]: https://icebearhound.github.io/LectureLens/#/exam/1/papers-8086
[homework]: https://icebearhound.github.io/LectureLens/?lens=public-compiler#/compiler/materials/homework
[hw6]: https://icebearhound.github.io/LectureLens/?lens=public-compiler#/compiler/study/7459e52e3d73412db9f4/page/1
[hw11]: https://icebearhound.github.io/LectureLens/?lens=public-compiler#/compiler/study/compiler-11/page/52
[loop]: https://icebearhound.github.io/LectureLens/?lens=public-compiler#/compiler/study/compiler-07/ppt/146
[masked]: https://icebearhound.github.io/LectureLens/?lens=public-compiler#/compiler/study/compiler-04/ppt/59

[ml]: https://icebearhound.github.io/LectureLens/?lens=public-machine-learning
[overview]: https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/study/da4b601de99c4224bb90/lesson/30e849d6d1124a419a14
[matrix]: https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/study/da4b601de99c4224bb90/lesson/be6cb770299c45e897de
[kernel]: https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/study/954913e42cd143e5b959/lesson/349bf6ca1a0548be8ff7
[jan]: https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/study/da4b601de99c4224bb90/papers-ml-jan-guide/1
[jul]: https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/study/da4b601de99c4224bb90/papers-ml-jul-guide/1
[bayes]: https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/study/da4b601de99c4224bb90/papers-ml-bayes-guide/1
[ml-ppt]: https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/study/da4b601de99c4224bb90/ppt/2
[svm]: https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/terms/SVM

[db]: https://icebearhound.github.io/LectureLens/?lens=public-database
[key]: https://icebearhound.github.io/LectureLens/?lens=public-database#/6b71b2b9aae04bd585d0/study/1b92d5270054473bab9c/lesson/675821e471f84376bd80
[graphics]: https://icebearhound.github.io/LectureLens/?lens=public-computer-graphics
[line]: https://icebearhound.github.io/LectureLens/?lens=public-computer-graphics#/7b6c3a3ea88a445896fb/study/22e968dda59e42b58d93/lesson/4611220c695543b59782
