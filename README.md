# LectureLens · 把课件变成可以推演的讲义

**[打开学习平台](https://icebearhound.github.io/LectureLens/)** · **[本机课程](https://icebearhound.github.io/LectureLens/?backend)** · **[课程书架](https://icebearhound.github.io/LectureLens/?lens)** · **[新建课程](https://icebearhound.github.io/LectureLens/?new)** · [Windows 安装](docs/Windows部署.md) · [手动安装](docs/本机使用.md)

从一个看不懂的词，走到一段能自己算完的推导。[编译原理](https://icebearhound.github.io/LectureLens/?lens=public-compiler)以 **92 讲**为主线，配有 **112 篇深入讲、251 则补讲、315 个中英词条和 204 道自测**。可直接打开，不用注册或填写密钥。

[公开课程书架](https://icebearhound.github.io/LectureLens/?lens)还提供编译原理、数据库系统、机器学习与计算机图形学。点击课程先读讲义、术语和知识地图，原稿、分步演示和译文按需加载。点「离线下载」可保存完整的 .lens 课程包。学习记录默认留在本地，也可以按课程开启[云同步](#换设备接着学)。数据库系统的商业教材原件未收录。

![公开阅读版：点击术语查看解释、例子和易混点](docs/reader.png)

## 在浏览器里试一遍

- 点右上角齿轮，在「外观」选择「跟随系统」（默认）、「浅色」或「深色」。切换立即生效，浏览器会分别记住网页版和本机版的选择。原始课件和图片保留原色。

- 在「设置」里可直接开关术语标注。需要答疑时，点「AI 与模型连接」，或从「AI 助教」直接进入连接界面。选择「模型 API」后，展开「推理与生成参数」可调整推理等级、输出上限和温度。点「保存设置」后才会切换问答方式。

- 从「考点精讲」旁的[往年原题](https://icebearhound.github.io/LectureLens/#/exam/1/papers)打开两份编译原理期末回忆和一份[汇编语言拓展](https://icebearhound.github.io/LectureLens/#/exam/1/papers-8086)。先做题，再逐题展开参考答案。条件不全的题会标明补充例题或解法。点「题型.pptx」下载 4 页题型说明，也可从编译题跳到对应原页。

- 机器学习的 **69 节精讲**覆盖第 1–10 章、三份随堂笔记和 SVM 附录。从[学习任务的三要素与评价](https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/study/da4b601de99c4224bb90/lesson/30e849d6d1124a419a14)开始，或直接在[混淆矩阵](https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/study/da4b601de99c4224bb90/lesson/be6cb770299c45e897de)里算宏微平均、在[二次核五点题](https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/study/954913e42cd143e5b959/lesson/349bf6ca1a0548be8ff7)里逐点验算 KKT 条件。展开「本讲考点自查」先作答，再看解析或跳回对应推导。

- 在机器学习精讲或 PPT 中点 **复习清单**，按「核心、重点、了解、可跳过」筛选全课 566 页。先做「核心」里的题，点页码看原稿，点「精讲」看解题步骤。目录标整讲和每节的建议，PPT 左侧可单独筛选本讲。分级以两份实验班回忆卷为主，辅以[山大计科回忆](https://leheavengame.com/article/64984fec3f3d9e364c1ed4f8/sdu-cs-期末考回忆版合集)和[重庆科技大学教学大纲](https://znxy.cqust.edu.cn/info/1155/5718.htm)；「可跳过」仅指首轮可略读，不代表不考。

- 打开机器学习「往年原题」，按题型练习人工智能实验班的 [2020 年 7 月卷](https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/study/da4b601de99c4224bb90/papers-ml-jul-guide/1)、[2020 年 1 月卷](https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/study/da4b601de99c4224bb90/papers-ml-jan-guide/1)和[通宵复习概率题](https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/study/da4b601de99c4224bb90/papers-ml-bayes-guide/1)。题目来自往届回忆，参考答案可逐题展开，补充条件和改编题均单独标注。

- 初次打开会用一个能改输入的例子演示查词、推演和自测。想再试一次，点「设置 → 使用导览」，或[重新打开导览](https://icebearhound.github.io/LectureLens/?tour)。
- 考前可以从[第一章三道课后题](https://icebearhound.github.io/LectureLens/#/01/1/exam)开始：[遮住流程图默画](https://icebearhound.github.io/LectureLens/#/01/8/exam)，[逐步核对中缀转后缀](https://icebearhound.github.io/LectureLens/#/01/6/exam)，或[跟踪汇编指令](https://icebearhound.github.io/LectureLens/#/01/4/exam)。[综合复习](https://icebearhound.github.io/LectureLens/#/exam/1/exam)按题型说明整理了 17 项训练，每项都能回查原页。
- 从[第一讲](https://icebearhound.github.io/LectureLens/#/01/1)单击「源程序」，在浮窗里读释义和例子，点其中的术语继续查词。用 `Ctrl+K` 搜中文名、别名、英文或讲解内容。
- 单击讲义里的公式，查看每个字母、希腊字母和上下标的含义。浮窗会标出哪些来自上下文、哪些是推断。连接本机模型后，可以点「AI 逐项讲解」。
- 点「深入讲」优先看与当前页码相关的推导，也可按章选择。点「精讲」回到主线。比如在 [DFA 最小化](https://icebearhound.github.io/LectureLens/?lens=public-compiler#/compiler/study/compiler-03/guide/7/note/71)中，可以先看四状态例题，再展开标有「原题」的八状态例题，对照第 71 页课件。「课程资料」里还有实验、作业、复习室和题库。
- 点「PPT 模式」按原页顺序阅读。已有 AI 精讲会从当前步骤引用的原页打开；点「精讲」或「深入讲」可切回去。从文字上拖动可按阅读顺序跨行选字，按 Ctrl+C 即可复制。点「框选」或从空白处拖动可框选文字、图片或公式（触屏先点「框选」），松手就能高亮、加框、评论、生成释义或让 AI 讲解。单击已保存的释义区域或编号即可查看。点缩略图上方的「已标记」筛选，或到「收藏与笔记 → PPT 批注」按文字找回原页。
- 编译原理第 7、8 章先练老师提示的两道同型题：[作业 6](https://icebearhound.github.io/LectureLens/?lens=public-compiler#/compiler/study/7459e52e3d73412db9f4/page/1)填符号表、写四元式、回填跳转；[作业 11-1](https://icebearhound.github.io/LectureLens/?lens=public-compiler#/compiler/study/compiler-11/page/52)画基本块 DAG，分别写优化、调度后的代码，再用两个寄存器生成目标代码。两章的复习建议都能直接打开对应原题。
- 编译原理的目录和原页按《题型说明》和老师的复习提示分级。在 [PPT 模式](https://icebearhound.github.io/LectureLens/?lens=public-compiler#/compiler/study/compiler-07/ppt/146)用缩略图上方的下拉框筛选「核心」「重点」「了解」「可跳过」。同一讲有不同建议时，展开标题下的复习建议查看具体页码。「可跳过」表示第一轮可以略读，不等于老师划掉了考点，也不影响个人标记。
- 标为「不讲」的原页和缩略图默认模糊显示。[试一下第 4 章第 59 页](https://icebearhound.github.io/LectureLens/?lens=public-compiler#/compiler/study/compiler-04/ppt/59)：点「确认查看」只打开这一页，点「全部确认查看」打开本课程的全部不讲内容。可随时恢复遮罩。
- PDF 课件在 PPT 模式默认适应宽度。点「整页」查看全貌，点放大或缩小按钮以 25% 为一档调整，翻页保留倍率。放大后按住 Alt 拖动平移，触屏可直接滑动。点「适应宽度」恢复默认视图。
- [机器学习](https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/study/da4b601de99c4224bb90/ppt/2)的 10 讲课件、3 份讲义和支持向量机附录在 PPT 模式默认显示中文。点「原文」核对英文，点「中文」切回原地译文。可选中译文复制或批注。译文由本机模型翻译并校订部分术语，复杂公式附近的断句和图片小字请对照原文。复制整页图片、复制选区图片和下载原件仍取原稿。
- 机器学习的 [373 条课件术语](https://icebearhound.github.io/LectureLens/?lens=public-machine-learning#/a177df17f08945969f43/terms/SVM)都配有中文释义。点击课件标注，或在术语库搜「支持向量机」或「SVM」，可查看中文解释、展开英文摘录并跳回原页。用新版阅读器打开已有课程包即可，无需重新导入。
- 右键左侧缩略图即可复制那一页，不用先翻页。也可在 PPT 模式点「复制 → 复制整页图片」，或框选后点「复制选区图片」。Windows 本机版装有桌面版 PowerPoint 时，可选「复制为 PPT 页」，在目标演示文稿左侧缩略图栏按 Ctrl+V，保留原稿对象和备注。
- 点每讲上方的「原稿对照」，在新标签页跳到这讲对应的课件页；点「原始 PPTX」可下载整份课件。第 11 章的原件是 PDF。
- 点讲义上方的「课程资料」，可打开[山东大学编译原理与技术课程仓库](https://github.com/visee-sdu/CompilerCourse)里的中英文 501 题题库、优选习题答案和教材目录。PDF 由源仓库提供。
- 点「作业清单」按来源查看**课件中的作业**和**单独上传的作业**。点「看原题」跳到原页，勾选完成状态后可只看待完成的题。旧 .lens 也会从已有的课件文字里补找作业。
- 想知道这章要解决什么，点「本章总结」。点目标或讲解回到对应位置，点术语直接看解释。「本节总结」把每一步用到的条件、结论和出处放在一起。
- 试搜「一轮分组」，会直接展开[这条 DFA 化简补讲](https://icebearhound.github.io/LectureLens/#/03/7/note/71)，先自己想，再看答案。点补讲标题右侧的链接图标，可以单独分享一道题。
- 用方向键翻讲，或在[构造子集](https://icebearhound.github.io/LectureLens/#/03/6)中改一段输入、按步验算。每讲下面都有自测；做错的题可以在「学习记录」里重答。
- 在课程目录右键点章节或小节（也可点条目右侧的「⋯」），标为「重点」「待复习」或「跳过」，选「无标记」即可清除。彩色图标会保留在目录里；「跳过」只是个人标记，不会隐藏内容或改变翻页顺序。本机版和课程包阅读也支持。
- 在右侧释义、术语浮窗、公式解释或个人释义里直接拖框，松手即可高亮、写评论、生成释义、让 AI 讲解或复制。也可直接右键一个词、公式或段落。触屏先点「框选释义」。
- 右键「AI 讲解」后，关掉弹窗也能在当前页的「AI 助教」中查看选文、问题和回答，或继续追问。框选图片和公式的讲解也会记入对话。对话仅保留在当前阅读会话，刷新前可点「存到笔记」留存。单独生成的文字释义草稿不计入对话。
- 选中文字后右键：「高亮」标黄原文，「写评论」加紫色下划线，「生成释义」保存后加绿色双下划线。单击绿色双下划线即可查看释义浮窗。右键标记处可编辑或取消，也可以点阅读栏的批注图标统一管理。
- 本机打开 .lens 后，在「AI 助教」里连接模型，保存设置后直接提问，或选中文字右键「询问 AI」。刷新页面后需要重新连接模型。
- 进入「推演练习」，亲手改正规式、LL(1) 文法、LR 项目集的输入或基本块。推演在浏览器里算，不调用 AI。
- 点「学习记录」可把笔记、错题、收藏和批注导出为 Markdown。

## 换设备接着学

1. 在课程或书架右上角点 **「登录 → 注册账号」**。窄屏点头像。请保存好用户名和密码（至少 10 个字符），忘记密码无法找回云端记录。
2. 在[本机课程](https://icebearhound.github.io/LectureLens/?backend)打开已导入的课，点 **「课程包 → 同步到云书架 → 确认加密同步」**。换台设备打开[课程书架](https://icebearhound.github.io/LectureLens/?lens)，登录同一个账号，在「我的云书架」点课程即可阅读。原电脑可以关机。公开课无需这一步。
3. 如果两台设备读到不同位置，点「接着读」跳转。学习时自动同步，也可以点「立即同步」。断网后照常学习，回到这门课并联网后会补传。换设备前请确认云朵显示「已同步」。

**课程文件需手动同步。** 确认后，浏览器将课程包分片加密再上传，包括原稿、讲解、校正内容和译文。请先确认有权上传。单课上限 256 MiB，每个账号最多 32 门、共 384 MiB。更新资料后重新打包并同步，替换前会询问；上传中断不影响已有版本。删除云端课程文件不删除本机课程或学习记录。

**学习记录自动同步。** 同一账号打开同一门课或其书架副本就会合并记录，临时阅读除外。课程名相同不代表是同一门课。记录包括阅读位置、学完标记、目录标记、自测与复习进度、收藏、笔记、高亮、评论、释义（含选中的原文）和 PPT 画笔标记。首次连接时保留两边独有的记录，同一条进度以云端为准；同一处笔记或评论的不同文字会合并。之后按改动项同步，清除标记或删除批注也会同步。评论是个人批注，不会显示给其他读者。

浏览器先加密，再把记录存入 Cloudflare。每门课的加密记录上限 1 MiB，自动同步不上传课件文件、聊天历史或模型配置。「暂停本课同步」只影响当前副本；「退出登录」停止当前站点的同步；「删除云端记录」删除账号中本课的记录。三者都保留本地学习记录，请只在自己的设备上登录。

以前用过同步码？先在**仍连接旧版同步的浏览器**登录账号，逐门打开课程，等到「已同步」再换设备。新版会把原先关联的记录合并到账号。

## 一门课，一个 .lens 文件

**只想读课？** 在[课程书架](https://icebearhound.github.io/LectureLens/?lens)拖入 .lens，选择「加入书架并阅读」或「临时阅读」。原稿、精讲、双语对照、可点击的术语、知识地图、自测和已还原的分步画面都在浏览器里读取，不用启动服务器或重新调用模型。课程包不会上传到 GitHub。

**想离线迁移？** 在「课程包目录 → 另存课程包」勾选「附带个人笔记和学习记录」，下载副本后带到新设备。分享给别人时请检查原文件和校正内容，个人记录默认不附带。云书架是阅读副本，完整资料库请另行备份。

## 从自己的 PPT、教材和作业生成课程

**只想读原稿？** 点[导入 PPT 原稿](https://icebearhound.github.io/LectureLens/?new=ppt)，或在本机「导入资料」选「PPT 原稿模式」。支持 PPT、PPTX、PDF 和图片，也可按 Ctrl+V 粘贴图片或 PowerPoint 页面（以图片导入）。按原版式逐页显示，导入时不调用模型。点「讲解本页」可以手写释义，也可以连接本机模型后请它解释前提、推导和易错点，核对后再保存。标记不写回原件；动画请下载原文件放映。

点「新建课程」、[本机课程](https://icebearhound.github.io/LectureLens/?backend)或「AI 助教」后，直接在 GitHub Pages 当前标签页连接后端。浏览器询问时，请允许本站访问本地网络。点「连接本机服务」，核对网页与 Windows 确认框里的 6 位数字，一致才选「是」。macOS / Linux 请填写启动终端显示的一次性连接码。无需上传资料，就能查看已导入的课程、继续导入或使用模型。

**Windows 10 / 11 x64**：点「新建课程」，下载并打开一次[启动器](https://icebearhound.github.io/LectureLens/LectureLens-Launcher.exe)。选好磁盘或文件夹就开始安装，无需另装 Python 和 Node.js。安装时可以选 AI，翻译可以跳过。以后从[启动器面板](http://127.0.0.1:7314/)控制启停、更新和卸载，默认保留学习数据。[安装与恢复说明](docs/Windows部署.md)

**已在用手动版，或使用其他系统**：继续用原来的资料库即可。启动器不会接管手动版。新装手动版请先准备 Python 3.11+，完整解压[后端 ZIP](https://icebearhound.github.io/LectureLens/LectureLens-Backend.zip)。Windows 双击「启动学习平台.cmd」，macOS / Linux 在解压后的目录运行 `python3 start.py`。保持启动窗口运行；结束时按 `Ctrl+C`。手动版使用 MCP 时还需 Node.js 24。

**日常启动**：启动器和手动版默认打开 GitHub Pages。授权仅在当前标签页有效，刷新后需重新连接。后端仍只监听本机，打开网站或登录账号不会自动授权。已安装下载版且断网时，可用离线入口（[Windows 启动器版](http://127.0.0.1:7316/?offline) / [手动版](http://127.0.0.1:7315/?offline)）。

**检查更新**：点右上角齿轮。网页版可检查并刷新到新版；「检查后端更新」在新标签页打开本机面板。Windows 也可右键托盘图标点「检查更新」，或在[启动器面板](http://127.0.0.1:7314/)的「版本与更新」里操作。手动 ZIP 版可直接打开[本机面板](http://127.0.0.1:7315/?backend=updates)。先保存更改、下载已导出的课程包，再确认升级。服务会重启，保留课程、学习记录和模型；新版启动失败会恢复原版程序。旧 ZIP 没有更新按钮时，按[首次迁移说明](docs/后端启动.txt)手动换一次包。源码版通过 Git 更新。

两种方式使用 Codex 都需要本机已登录的 Codex CLI。连接好后：

1. 在「导入资料」拖入整个文件夹，也可以点「选择文件夹」。一个学期有多门课？选「按目录分课」，核对分组和课程，再确认导入。支持 PPT/PPTX、PDF、教材 EPUB、作业、实验和只读源码。Office 文档需要对应的桌面 Office 或 LibreOffice，也可以先转成 PDF。
2. 导入时勾选「导入后制作 AI 精讲」，或在「精讲工坊」挑选已有资料。选择 **Codex、模型 API 或 MCP**，先看分组、出处、附图和调用预估，再确认生成。只想阅读或检索时，无需模型。
3. 全英文 PDF 可选本机 CPU 翻译或已连接的模型，也能只复核有警告的译文。对照阅读和双语 PDF 保留识别出的原稿公式；在网页点一下可放大。离线默认 QuickMT，另有两种 Hy-MT3，模型须另行下载。
4. 打开「课程包 → 导出 .lens 课程包」。打包时可继续阅读，完成后点「下载课程包」保存。导出不会触发生成。[查看包含的文件与压缩方式](docs/课程包.md)。

**暂停后怎么接着做？** 在「精讲工坊」重新预览，点「选全部新节」。例如，前 12 页只剩第 6–8 页没讲，即使换了讲解深度或模型，默认也只选这 3 页。预览会列出可补讲的页码；想重做时再手动勾选已讲过的小节。预览期间如果另一个任务已完成同一页，提交时会提醒重新预览。

**一次导入很多文件时**，上传完成后点「后台处理」。顶部百分比和本机面板显示本批总进度：每份资料权重相同，按转换、渲染、识别和合并索引的进度估算；重复和失败项单列。多份资料可并行处理，Office 转换依次执行。Windows 在大批量导入时可用 OpenCL 加速适合的缩略图，原稿、OCR 和离线翻译不依赖显卡。没有合适的设备就用 CPU。需要降低负载时，启动前设置环境变量 `LECTURELENS_IMPORT_WORKERS=1`（可选 1–4），或设置 `LECTURELENS_GPU=off` 关闭缩略图加速。

**想自己控制每一屏？** 在「本机服务 → Agent 编排」复制这门课的 MCP 配置。让 Agent 只读所需原页，分屏编写推演、热点、公式实验和讲解。可只改一屏，核对引用和遗漏后预览，满意再加入课程。[Agent 编排与权限](docs/Agent编排.md) · [整学期导入、教材校页、精讲与翻译、备份](docs/本机使用.md)

## 阅读版开发与部署

从 Git 仓库构建需要 Python 3.11+、Node.js 24 和 npm。用 `npm start` 启动本机源码版；下面的命令用于公开阅读版：

```sh
npm ci
npm run dev:pages
# 生成 GitHub Pages 的静态文件
npm run build:pages
# 将指定 Release 中的 .lens 下载到 dist-pages/courses/<发布标签>/，再按 Pages 工作流生成在线资源
python -m pip install PyMuPDF==1.26.5
python scripts/public_courses.py dist-pages/courses/public-courses-20261230-ml --stage
npm run preview:pages -- --port 7415
```

统一入口是 [src/entry.tsx](src/entry.tsx)。`?public` 打开公开课，`?lens` 打开课程书架，`?backend` 打开服务面板。构建时通过 [server/web_course.py](server/web_course.py) 读取项目公开讲解、术语和补充例题，只用 Python 标准库，不读取个人资料库。前端资源使用相对路径，Pages 预览路径为 `/LectureLens/`。自托管网页不会自动获得本机访问权限。

[Pages 工作流](.github/workflows/pages.yml) 在 `main` 更新后先编译并测试 Windows 启动器，再由[发布脚本](scripts/package-backend.mjs)打包 Python 服务、同一次构建的前端文件和 MCP 桥。[安装清单](scripts/windows_release.py)将启动器和后端 ZIP 绑定到同一次发布，**仅发布 `dist-pages/`**。普通 `npm run build` 输出给本机 Python 服务使用的 `dist/`，不生成下载包。

公开示例的[课件目录](public/compiler-originals/)含获准公开的 8 份编译原理原稿和用于浏览器逐页对照的 PDF。完整公开课程包由 [课程目录](site/published-courses.json) 指定，从对应 GitHub Release 下载，经校验后加入 Pages，不放入源代码仓库或 Windows 安装包。课件版权归原权利人，不适用本仓库的软件许可证。构建不读取本机资料库，也不分发未获准公开的材料、模型权重、密钥或个人资料库。

更新公开课时，从本机导出不含个人记录的 .lens，核对可公开资料后，仅将批准的课程包放入独立目录；执行 `python scripts/public_courses.py 目录 --create public-courses-版本` 生成目录，使用相同的 Release 标签上传课程包，再提交并推送目录更新。Pages 工作流会下载至 `dist-pages/courses/Release标签/`，检查文件与目录是否一致；本机完整预览时也可以按同样步骤下载。

### 云同步服务

同步服务独立于 Pages 和本机后端。使用 [Cloudflare Workers 与 SQLite Durable Objects](https://developers.cloudflare.com/durable-objects/get-started/)，配置在 [cloudflare/wrangler.jsonc](cloudflare/wrangler.jsonc)。浏览器用密码和账号随机盐经 PBKDF2、HKDF 分别派生登录凭证和每门课的 AES-GCM 密钥。服务端按账号管理登录会话和加密记录，通过版本号做条件写入；并发冲突时客户端重新读取后合并。不要记录请求凭证或用户内容。

在仓库根目录运行 `npx wrangler@4 dev --config cloudflare/wrangler.jsonc`。另开终端执行 `node tests/sync_worker.mjs`；启动含公开课程资源的 Pages 预览后，运行 `python tests/sync_browser.py`。运行 `python tests/cloud_books_browser.py` 可用隔离资料库测试导入、加密同步、跨设备阅读和笔记合并。浏览器测试默认将同步请求转向本机 8787 端口。云书架测试用 `--live` 加载已部署的 Pages，用 `--worker` 指定同步服务，测试使用临时账号并在结束时删除。

自托管时先在 [worker.js](cloudflare/worker.js) 维护允许的网页来源，用 `npx wrangler@4 deploy --config cloudflare/wrangler.jsonc` 发布到自己的账户，再将 [account.ts](src/sync/account.ts) 的 `endpoint` 和[本机服务](server/api.py)的 `SYNC_ENDPOINT` 指向 Worker 根地址（不含末尾斜杠），重新构建前端并重启服务。账号接口使用 `/v2/`；保留 `/v1/course`、原有对象类和迁移历史，以便从原设备合并旧记录。不同服务的云端记录彼此独立。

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
python tests/ppt_browser.py --dist dist-pages  # 有 PowerPoint 或 LibreOffice 时可加 --office
python tests/author_browser.py http://127.0.0.1:7415/LectureLens/ --pair
```

本机导入与生成链路可用 `python tests/studio_browser.py` 在构建后检查，使用测试材料和本机模拟服务，不需要模型密钥。原始课件版本专用的复核与回放需要在有对应资料的本机执行。

`tests/lens_browser.py` 使用隔离资料库和本机模拟 API，生成精讲、翻译并导出两种课程包。随后关闭后端，验证书架导入、查看原件、笔记、双语搜索、另存、再导入和移除。可增加 `--library 路径` 在浏览器中检查该目录下的真实 .lens 文件；测试仅允许读取指定站点的静态资源。
