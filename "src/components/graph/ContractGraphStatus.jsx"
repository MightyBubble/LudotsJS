import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp } from 'lucide-react';
import { PURPOSE_LABELS, USAGE_LABELS } from '@/lib/runtime/gasGraphAuthoring';

/**
 * 合同图的实时校验结果。画布每变一次，这张图就按用途重新编译一遍：
 * 通过就说明它此刻能当什么用（属性公式 / 钳制 / 事件规则 / 幅度），不通过就把问题列出来，点一条选中对应的节点。
 */
export default function ContractGraphStatus({ status, onSelectNode }) {
  const [open, setOpen] = useState(false);
  if (!status) return null;
  const errors = status.issues.filter((item) => item.severity === 'error');
  const notes = status.issues.filter((item) => item.severity !== 'error');

  return (
    <div
      className="absolute bottom-4 left-4 z-20 w-80 max-h-[60%] flex flex-col rounded border bg-black/70 backdrop-blur-sm text-xs font-mono shadow-lg"
      style={{ borderColor: status.ok ? '#2A2E37' : '#B45309' }}
    >
      <button type="button" onClick={() => setOpen((prev) => !prev)} className="flex items-center gap-2 px-3 py-2 text-left">
        {status.ok
          ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[#7eb36b]" />
          : <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#D97706]" />}
        <span className="flex-1 text-white/80">
          {status.ok
            ? `合同图有效 · ${USAGE_LABELS[status.usage]} · 用作${PURPOSE_LABELS[status.purpose]}`
            : `${errors.length} 个问题，修完才能保存`}
        </span>
        {status.ok && notes.length > 0 && <span className="text-white/40">{notes.length} 个节点没接上</span>}
        {open ? <ChevronDown className="w-3.5 h-3.5 text-gray-500" /> : <ChevronUp className="w-3.5 h-3.5 text-gray-500" />}
      </button>
      {open && (
        <div className="border-t border-[#2A2E37] px-2 py-2 space-y-1 overflow-y-auto overscroll-contain">
          {status.issues.length === 0 && <div className="px-2 text-white/40">没有问题。</div>}
          {status.issues.map((item, index) => (
            <button
              key={index}
              type="button"
              disabled={!item.node_id}
              onClick={() => onSelectNode(item.node_id)}
              className={`block w-full text-left px-2 py-1 rounded ${item.node_id ? 'hover:bg-white/5' : 'cursor-default'}`}
            >
              <div className={item.severity === 'error' ? 'text-[#F59E0B]' : 'text-white/50'}>
                {/* 编译器的消息多半自己带节点名，带了就不再重复前缀。 */}
                {item.node_id && !item.message.includes(item.node_id) ? `节点「${item.node_id}」：` : ''}{item.message}
              </div>
              <div className="text-white/40">{item.fix}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
