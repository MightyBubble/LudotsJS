import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Field } from './ui';

const NONE = '__none__';

/**
 * 按用途选合同图。candidates 来自 useGraphCandidates()[purpose]，每项 { id, label, core, ok, issues }。
 * - 能用的正常选；
 * - 编不过的图标成不可选，悬停能看到原因——被引用的图坏了要让人看见，不能从下拉里消失；
 * - 当前值不在候选里（图被删了、或是不属于这个用途的图）也显示出来，标成「找不到 / 不适用」。
 * allowNone 时多一项「不使用」，对应空字符串。
 */
export default function GraphPicker({ label, candidates, value, onChange, allowNone = true, hint }) {
  const current = candidates.find((entry) => entry.id === value);
  const orphan = value && !current ? { id: value, label: `${value} · 找不到，或不属于这个用途`, ok: false, issues: [] } : null;
  const items = [...candidates, ...(orphan ? [orphan] : [])];
  const noneLabel = allowNone ? '不使用' : '请选择';
  return (
    <Field label={label} hint={hint}>
      <Select value={value || NONE} onValueChange={(next) => onChange(next === NONE ? '' : next)}>
        <SelectTrigger aria-label={label} className="bg-[#0D0F14] border-[#2A2E37] text-[#e5e5e5] h-8 text-xs">
          <SelectValue placeholder={noneLabel} />
        </SelectTrigger>
        <SelectContent className="bg-[#15171C] border-[#2A2E37]">
          {allowNone && <SelectItem value={NONE} className="text-[#e5e5e5] text-xs">不使用</SelectItem>}
          {items.map((entry) => (
            <SelectItem
              key={entry.id}
              value={entry.id}
              disabled={!entry.ok}
              title={entry.ok ? undefined : entry.issues.map((item) => `${item.field_path}：${item.message}`).join('\n')}
              className={`text-xs ${entry.ok ? 'text-[#e5e5e5]' : 'text-gray-600'}`}
            >
              {entry.ok ? '' : '✗ '}{entry.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
