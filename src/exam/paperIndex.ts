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

export type PaperKey = (typeof papers)[number]['key']
export function isPaper(key?: string): key is PaperKey {
  return papers.some((paper) => paper.key === key)
}
export function isSummary(key?: string): key is 'chapter' | 'section' | 'exam' | PaperKey {
  return key === 'chapter' || key === 'section' || key === 'exam' || isPaper(key)
}
