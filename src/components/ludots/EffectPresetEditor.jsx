import { Section } from './ui';
import OptionalEffectSection from './OptionalEffectSection';
import { EFFECT_OBJECTS } from './effectConfigFields';
import { getEffectPresetDefinition, requiredPresetFields } from './effectPresetDefinitions';
import EffectReservedParamsEditor from './EffectReservedParamsEditor';
import EffectWritesEditor from './EffectWritesEditor';
import EffectModifierRefsEditor from './EffectModifierRefsEditor';
import useGraphCandidates from './useGraphCandidates';

// 属性相关的两个字段有专门的编辑器：writes[] 是逐条的属性写入，modifier_refs 是按名字引用修饰器定义。
const LIST_EDITORS = { writes: EffectWritesEditor, modifier_refs: EffectModifierRefsEditor };

export default function EffectPresetEditor({ draft, patch, refs }) {
  const def = getEffectPresetDefinition(draft.presetType, refs.constants);
  const graphCandidates = useGraphCandidates(refs);
  const editorProps = { draft, patch, refs, graphCandidates };
  const renderField = (key, required) => {
    const ListEditor = LIST_EDITORS[key];
    return ListEditor
      ? <ListEditor key={key} {...editorProps} />
      : <OptionalEffectSection key={key} required={required} config={EFFECT_OBJECTS[key]} value={draft[key]} onChange={(value) => patch({ [key]: value })} refs={refs} />;
  };
  // 必需的块以当前生命周期为准（Buff 的 duration 只在 After 时必需，Infinite 时是可选块）。
  const required = requiredPresetFields(draft.presetType, draft.lifetime, refs.constants);
  const optional = (def.optionalFields || []).filter(key => !required.includes(key));
  return (
    <>
      <Section title={`Preset · ${draft.presetType || 'None'}`}>
        <div className="grid gap-2 text-[11px] md:grid-cols-3"><div><span className="text-gray-500">Components</span><p>{def.components.join(', ') || 'None'}</p></div><div><span className="text-gray-500">Allowed Lifetimes</span><p>{def.allowedLifetimes.join(', ')}</p></div><div><span className="text-gray-500">Default Main</span><p>{Object.entries(def.handlers).map(([phase, h]) => `${phase}: ${h.id}`).join(' · ') || 'None'}</p></div></div>
      </Section>
      <EffectReservedParamsEditor draft={draft} patch={patch} refs={refs} />
      {required.map(key => renderField(key, true))}
      {optional.map(key => renderField(key, false))}
    </>
  );
}
