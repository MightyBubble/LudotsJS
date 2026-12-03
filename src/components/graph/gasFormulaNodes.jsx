import { Calculator, ChevronsUpDown, Database, Flag, GitBranch, Hash, ToggleLeft } from 'lucide-react';
import { CONTRACT_NODE_SPECS } from '@/lib/runtime/gasGraphAuthoring';

const GROUP_ICONS = { 输入: Database, 常量: Hash, 算术: Calculator, 比较: ChevronsUpDown, 逻辑: ToggleLeft, 选择: GitBranch };

// 没连线的输入端口在节点上直接填。这几个 op 的端口填 0 没有意义（除以 0、钳到 0），给个有意义的起点。
const INLINE_DEFAULTS = { DivFloat: { b: 1 }, ClampFloat: { min: 0, max: 100 } };

/** 标准通道的人话名字。通道是开放字典，这里只给标准三通道加注释，其余显示通道名。 */
export const STANDARD_CHANNEL_LABELS = Object.freeze({ flat: '固定值', pct_add: '百分比加算', mul: '乘数' });

/**
 * 合同图节点。节点类型就是公式编译器的 op 名——图适配器按 op 名识别节点，存下来的图不用转换就是引擎格式的画布形式。
 * 只在合同图（usage 为 attribute_calculation / validation / curve 的数据图）里提供，见 getAvailableNodes。
 */
export const GAS_FORMULA_NODE_TYPES = Object.fromEntries(Object.values(CONTRACT_NODE_SPECS).map((spec) => [spec.op, {
  label: spec.label,
  icon: GROUP_ICONS[spec.group] || Calculator,
  category: spec.group,
  description: spec.description,
  graphTypes: ['data'],
  gasContract: true,
  gasUsages: spec.usages,
  // 参数行用中文短标签（通道 / 属性 / 标签 / 参数名），不走去英文词表的通用翻译。下拉选项由页面按 optionsSource 注入。
  configFields: spec.params.map((param) => ({
    key: param.key,
    type: param.type,
    label: param.placeholder,
    ...(param.source ? { optionsSource: param.source } : {}),
    ...(param.defaultValue !== undefined ? { defaultValue: param.defaultValue } : {}),
  })),
  defaultData: {
    ...Object.fromEntries(spec.params.filter((param) => param.defaultValue !== undefined).map((param) => [param.key, param.defaultValue])),
    ...INLINE_DEFAULTS[spec.op],
  },
  inputs: spec.inputs.map(({ id, label, type }) => ({ id, label, type })),
  outputs: spec.outputs.map(({ id, label, type }) => ({ id, label, type })),
}]));

const outputNode = (label, type) => ({
  label: `输出（${label}）`,
  icon: Flag,
  category: '输出',
  graphTypes: ['data'],
  gasOutput: type,
  inputs: [{ id: 'value', label: '返回值', type }],
  outputs: [],
});

/** 数据图的输出节点。放在画布上时 id 以 output- 开头（编辑器约定：锁定、不可删）。 */
export const GAS_OUTPUT_NODE_TYPES = Object.freeze({
  output_number: outputNode('数值', 'number'),
  output_boolean: outputNode('布尔', 'boolean'),
});
