import { useMemo } from 'react';
import { listGraphCandidates } from '@/lib/runtime/gasGraphAuthoring';

/**
 * 选图候选，按用途分好类：{ calc, clamp, rule, magnitude }。
 * 每类是 Core 标准图 + 此刻能编译通过的合同数据图；编不过的数据图也在列表里，但 ok 为 false（界面标成不可选）。
 */
export default function useGraphCandidates(refs) {
  const dataGraphs = refs?.dataGraphs || [];
  const attributes = refs?.attributes || [];
  const tags = refs?.tags || [];
  return useMemo(
    () => listGraphCandidates(dataGraphs, { attributes, tags: tags.map((tag) => tag.full_path).filter(Boolean) }),
    [dataGraphs, attributes, tags],
  );
}
