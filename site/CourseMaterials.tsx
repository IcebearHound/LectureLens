import { ExternalLink, FileText } from 'lucide-react'
import { Modal } from '../src/common'

const source = 'https://github.com/visee-sdu/CompilerCourse'
const files = [
  { title: '中文习题库（501 题）', file: '习题库501题-cn.pdf' },
  { title: '英文习题库（501 题）', file: 'QuestionBank501-en.pdf' },
  { title: '优选习题答案', file: '优选习题答案.pdf' },
  { title: '教材目录', file: '教材目录.pdf' },
]

export function CourseMaterials({ close }: { close: () => void }) {
  return (
    <Modal
      title="课程资料"
      subtitle="山东大学计算机科学与技术学院"
      className="web-materials"
      close={close}
    >
      <div className="modal-content">
        <ul>
          {files.map(({ title, file }) => (
            <li key={file}>
              <a href={`${source}/blob/main/${encodeURIComponent(file)}`} target="_blank" rel="noopener">
                <FileText size={18} aria-hidden="true" />
                <span>{title}</span>
                <small>PDF</small>
                <ExternalLink size={15} aria-hidden="true" />
              </a>
            </li>
          ))}
        </ul>
        <a className="link-quiet" href={source} target="_blank" rel="noopener">
          在 GitHub 查看原仓库
          <ExternalLink size={13} aria-hidden="true" />
        </a>
      </div>
    </Modal>
  )
}
