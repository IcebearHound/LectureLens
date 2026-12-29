import type { Book } from '../model'

// Stable reader URLs. The two compiler accounts overlap, so keep them as sources, not years.
export const papers = [
  {
    key: 'papers',
    label: '编译原理与技术',
    date: '2024–2025 · 第二学期',
    title: '山东大学《编译原理与技术》期末',
    author: 'outlook 转载',
    article: 124,
    note: '郑艳伟老师课程。简答与计算 7 题，综合题 5 题。原文保留了二义文法和状态图，其余缺少条件的题配有补充例题。',
    keywords: '二义文法 短语 句柄 后缀 左递归 公因子 正规式 NFA LL(1) LR(1) 翻译 DAG',
  },
  {
    key: 'papers-june',
    label: '编译原理',
    date: '2025 年 6 月',
    title: '2025 年 6 月编译原理期末',
    author: 'whhh 原创',
    article: 83,
    note: '原文记有简答 35 分、综合题 65 分，未给各小题分值。与另一份编译回忆有重合，以下保留本篇题序，借用的条件单独标明。',
    keywords: '35 分 65 分 隐式左递归 DFA NFA LL(1) LR(1) 翻译 DAG',
  },
  {
    key: 'papers-8086',
    label: '汇编语言 · 拓展',
    date: '2024–2025 · 第一学期',
    title: '山东大学《汇编语言》期末',
    author: 'outlook 转载',
    article: 119,
    note: '潘润宇老师的汇编语言课程。作为 8086 和目标代码的拓展练习单独收录，不计入编译原理考题。',
    keywords: '8086 选择 填空 问答 阅读 编程 冒泡排序 RBIT',
  },
] as const

// Only this published course and its copies have the corresponding lecture pages.
export const mlCourseId = 'a177df17f08945969f43'
export const mlOverview = 'da4b601de99c4224bb90'
export function mlEdition(book: Book) {
  return book.id === mlCourseId && book.decks.some((d) => d.id === mlOverview && d.kind === 'lecture')
}

const mlSource = { author: 'w1412x', article: 110 }
export const mlPapers = [
  {
    ...mlSource,
    key: 'papers-ml-jul',
    label: '2018 级 · 人工智能',
    date: '2020 年 7 月',
    title: '2018 级人工智能实验班 · 机器学习期末',
    note: '原卷选择题 12 道，每题 2 分，未留下题干和选项。下列 8 道简答题共 46 分，3 道计算题共 30 分。题目按回忆顺序整理，课件链接指向本站相关知识点。',
  },
  {
    ...mlSource,
    key: 'papers-ml-jan',
    label: '2017 级 · 人工智能',
    date: '2020 年 1 月',
    title: '2017 级人工智能实验班 · 机器学习期末',
    note: '原卷判断 26 分、简答 46 分、大题 28 分。9 道简答题中有 2 道未留下题干。13 道判断题只留下部分考点，文末据此改编了 6 道练习。',
  },
  {
    ...mlSource,
    key: 'papers-ml-bayes',
    label: '通宵复习与成绩',
    date: '原帖补充 · 年份未注明',
    title: '人工智能专业 · 概率题线索',
    note: '原帖另提到一道有关通宵复习和考试表现的概率题，未注明属于哪份试卷。以下按全概率和贝叶斯公式设计练习，数值与设问均为补充。',
  },
] as const

export type MlPaperKey = (typeof mlPapers)[number]['key']
export type PaperKey = (typeof papers)[number]['key'] | MlPaperKey
export function isMlPaper(key?: string): key is MlPaperKey {
  return mlPapers.some((p) => p.key === key)
}
export function paperSet(key: PaperKey) {
  return isMlPaper(key) ? mlPapers : papers
}
export function isPaper(key?: string): key is PaperKey {
  return isMlPaper(key) || papers.some((paper) => paper.key === key)
}
export function isSummary(key?: string): key is 'chapter' | 'section' | 'exam' | PaperKey {
  return key === 'chapter' || key === 'section' || key === 'exam' || isPaper(key)
}
