import { Link } from 'react-router-dom';
import { ExternalLink, Trash2 } from 'lucide-react';
import { Section, SelectField } from './ui';

const describeSource = (definition) => {
  if (definition.source_kind === 'configKey') return `参数 ${definition.config_key}`;
  if (definition.source_kind === 'graph') return `幅度图 ${definition.magnitude_graph_id}`;
  return `常量 ${definition.const_value}`;
};

/**
 * 效果的 modifier_refs：按名字引用修饰器定义（往某属性的某通道持续投一个幅度）。
 * 定义本身在「修饰器定义」页维护；这里只挑名字，导出时内联成 effects.json 的 modifiers[]。
 * 停用的定义不出现在候选里；已经引用了但找不到或已停用的，照实标出来。
 */
export default function EffectModifierRefsEditor({ draft, patch, refs }) {
  const names = draft.modifier_refs || [];
  const definitions = refs.modifierDefinitions || [];
  const byName = new Map(definitions.map((definition) => [definition.modifier_name, definition]));
  const available = definitions.filter((definition) => definition.is_active !== false && !names.includes(definition.modifier_name));

  return (
    <Section
      title="持续通道贡献 modifier_refs · 效果挂着期间一直生效"
      right={<Link to="/ModifierDefinitionEditor" className="flex items-center gap-1 text-xs text-[#E2D8B3]"><ExternalLink className="w-3 h-3" />管理修饰器定义</Link>}
    >
      <p className="text-[11px] text-gray-600">只属于 After / Infinite 效果；Snapshot 在施加时算一次，Live 每次重算都算。同一条定义可以被多个效果复用。</p>
      {names.length === 0 && <p className="text-[11px] text-gray-600">未引用</p>}
      {names.map((name, index) => {
        const definition = byName.get(name);
        const problem = !definition ? '找不到修饰器定义' : definition.is_active === false ? '已停用' : null;
        return (
          <div key={`${name}-${index}`} className="flex items-center gap-2 border border-[#2A2E37] rounded px-2 py-1.5">
            <div className="flex-1 min-w-0">
              <div className={`text-[11px] font-mono truncate ${problem ? 'text-red-400' : 'text-[#dce2e8]'}`}>{name}{problem ? ` · ${problem}` : ''}</div>
              {definition && <div className="text-[10px] text-gray-500 truncate">{definition.target_attribute_id}.{definition.channel} · {definition.eval_mode} · {describeSource(definition)}</div>}
            </div>
            <button onClick={() => patch({ modifier_refs: names.filter((_, i) => i !== index) })} className="text-gray-500 hover:text-red-400"><Trash2 className="w-3.5 h-3.5" /></button>
          </div>
        );
      })}
      <SelectField
        label="添加引用"
        value=""
        options={available.map((definition) => ({ value: definition.modifier_name, label: `${definition.modifier_name} · ${definition.target_attribute_id}.${definition.channel} · ${definition.eval_mode}` }))}
        onChange={(name) => { if (name) patch({ modifier_refs: [...names, name] }); }}
        hint={available.length ? undefined : names.length && !definitions.length ? '还没有任何修饰器定义' : undefined}
      />
    </Section>
  );
}
