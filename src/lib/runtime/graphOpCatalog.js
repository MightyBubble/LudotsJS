/**
 * 全量图算子目录（从 Ludots C# GraphOpDescriptorTable.Data.cs 与 GraphOps.cs 精确解析，叠加最终方案 Formula 算子）。
 * 供 LudotsJS 图编辑器按 GraphKind 自动过滤节点面板，并在编译/导出前拦截越界算子。
 */
import { VALUE_GRAPH_OPS, CONTROL_GRAPH_OPS } from '../gas/formulaCompiler.js';

export const GRAPH_KINDS = Object.freeze([
  'Formula',
  'Validation',
  'Score',
  'Query',
  'Effect',
  'Script',
  'TriggerGraph',
]);

export const CSHARP_OP_STATS = Object.freeze({ enumTotal: 217, descriptorRegistered: 171, unregistered: 46 });

const CSHARP_CATALOG = {
  "ConstBool": {
    "op": "ConstBool",
    "code": 1,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Bool",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ConstInt": {
    "op": "ConstInt",
    "code": 2,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ConstFloat": {
    "op": "ConstFloat",
    "code": 3,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Float",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadCaster": {
    "op": "LoadCaster",
    "code": 4,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Entity",
    "queryOutputType": "Entity",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadExplicitTarget": {
    "op": "LoadExplicitTarget",
    "code": 5,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Entity",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadAttribute": {
    "op": "LoadAttribute",
    "code": 10,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "AddFloat": {
    "op": "AddFloat",
    "code": 20,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "MulFloat": {
    "op": "MulFloat",
    "code": 21,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SubFloat": {
    "op": "SubFloat",
    "code": 22,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "DivFloat": {
    "op": "DivFloat",
    "code": 23,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "MinFloat": {
    "op": "MinFloat",
    "code": 24,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "MaxFloat": {
    "op": "MaxFloat",
    "code": 25,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ClampFloat": {
    "op": "ClampFloat",
    "code": 26,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "AbsFloat": {
    "op": "AbsFloat",
    "code": 27,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "NegFloat": {
    "op": "NegFloat",
    "code": 28,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "RandomFloat01": {
    "op": "RandomFloat01",
    "code": 34,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "WeightedPick": {
    "op": "WeightedPick",
    "code": 449,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "AddInt": {
    "op": "AddInt",
    "code": 29,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SubInt": {
    "op": "SubInt",
    "code": 528,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "CompareGtFloat": {
    "op": "CompareGtFloat",
    "code": 30,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Bool",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "CompareLtInt": {
    "op": "CompareLtInt",
    "code": 31,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Bool",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "CompareEqInt": {
    "op": "CompareEqInt",
    "code": 32,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Bool",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "HasTag": {
    "op": "HasTag",
    "code": 33,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Bool",
    "queryOutputType": "Bool",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "CompareEqEntity": {
    "op": "CompareEqEntity",
    "code": 35,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query"
    ],
    "outputType": "Bool",
    "queryOutputType": "Bool",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SelectEntity": {
    "op": "SelectEntity",
    "code": 40,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Entity",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "QueryRadius": {
    "op": "QueryRadius",
    "code": 100,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "TargetList",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "QuerySortStable": {
    "op": "QuerySortStable",
    "code": 102,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "TargetList",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "QueryLimit": {
    "op": "QueryLimit",
    "code": 103,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "TargetList",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "QueryCone": {
    "op": "QueryCone",
    "code": 104,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "QueryRectangle": {
    "op": "QueryRectangle",
    "code": 105,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "QueryLine": {
    "op": "QueryLine",
    "code": 106,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "QueryFilterNotEntity": {
    "op": "QueryFilterNotEntity",
    "code": 111,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "QueryFilterLayer": {
    "op": "QueryFilterLayer",
    "code": 112,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "QueryFilterRelationship": {
    "op": "QueryFilterRelationship",
    "code": 113,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "AggCount": {
    "op": "AggCount",
    "code": 120,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "AggMinByDistance": {
    "op": "AggMinByDistance",
    "code": 121,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Entity",
    "queryOutputType": "Entity",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "TargetListGet": {
    "op": "TargetListGet",
    "code": 123,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Entity",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "QueryHexRange": {
    "op": "QueryHexRange",
    "code": 130,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "QueryHexRing": {
    "op": "QueryHexRing",
    "code": 131,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "QueryHexNeighbors": {
    "op": "QueryHexNeighbors",
    "code": 132,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ApplyEffectTemplate": {
    "op": "ApplyEffectTemplate",
    "code": 200,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "FanOutApplyEffect": {
    "op": "FanOutApplyEffect",
    "code": 201,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ApplyEffectDynamic": {
    "op": "ApplyEffectDynamic",
    "code": 202,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "FanOutApplyEffectDynamic": {
    "op": "FanOutApplyEffectDynamic",
    "code": 203,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "RemoveEffectTemplate": {
    "op": "RemoveEffectTemplate",
    "code": 204,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "FanOutDispatchEffect": {
    "op": "FanOutDispatchEffect",
    "code": 205,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "FanOutDispatchEffectDynamic": {
    "op": "FanOutDispatchEffectDynamic",
    "code": 206,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ModifyAttributeAdd": {
    "op": "ModifyAttributeAdd",
    "code": 210,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SendEvent": {
    "op": "SendEvent",
    "code": 220,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadBlackboardFloat": {
    "op": "ReadBlackboardFloat",
    "code": 300,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Float",
    "queryOutputType": "Float",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadBlackboardInt": {
    "op": "ReadBlackboardInt",
    "code": 301,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadBlackboardEntity": {
    "op": "ReadBlackboardEntity",
    "code": 302,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Entity",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "WriteBlackboardFloat": {
    "op": "WriteBlackboardFloat",
    "code": 303,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "WriteBlackboardInt": {
    "op": "WriteBlackboardInt",
    "code": 304,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "WriteBlackboardEntity": {
    "op": "WriteBlackboardEntity",
    "code": 305,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadConfigFloat": {
    "op": "LoadConfigFloat",
    "code": 310,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadConfigInt": {
    "op": "LoadConfigInt",
    "code": 311,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadConfigEffectId": {
    "op": "LoadConfigEffectId",
    "code": 312,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ResolveTableRow": {
    "op": "ResolveTableRow",
    "code": 436,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "TableReadInt": {
    "op": "TableReadInt",
    "code": 437,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ShowPanel": {
    "op": "ShowPanel",
    "code": 439,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "HidePanel": {
    "op": "HidePanel",
    "code": 440,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "CreatePanel": {
    "op": "CreatePanel",
    "code": 441,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SpawnTemplate": {
    "op": "SpawnTemplate",
    "code": 447,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SetWorldPosition": {
    "op": "SetWorldPosition",
    "code": 448,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SetInteractionMode": {
    "op": "SetInteractionMode",
    "code": 463,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ActivateContext": {
    "op": "ActivateContext",
    "code": 474,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "DeactivateContext": {
    "op": "DeactivateContext",
    "code": 475,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "WriteCollection": {
    "op": "WriteCollection",
    "code": 477,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SubmitCommandIntent": {
    "op": "SubmitCommandIntent",
    "code": 483,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SubmitCast": {
    "op": "SubmitCast",
    "code": 484,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SubmitEngageBatch": {
    "op": "SubmitEngageBatch",
    "code": 486,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SubmitResponseChainOrder": {
    "op": "SubmitResponseChainOrder",
    "code": 529,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ActivateVirtualCamera": {
    "op": "ActivateVirtualCamera",
    "code": 530,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "BindQueryCollection": {
    "op": "BindQueryCollection",
    "code": 481,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SetPanelAudience": {
    "op": "SetPanelAudience",
    "code": 464,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ModifyAttributeSet": {
    "op": "ModifyAttributeSet",
    "code": 465,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "OfferActivity": {
    "op": "OfferActivity",
    "code": 466,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "OfferTask": {
    "op": "OfferTask",
    "code": 467,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "DestroyPanel": {
    "op": "DestroyPanel",
    "code": 442,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadMapVarInt": {
    "op": "ReadMapVarInt",
    "code": 443,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadMapVarFloat": {
    "op": "ReadMapVarFloat",
    "code": 444,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Float",
    "queryOutputType": "Float",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "WriteMapVarInt": {
    "op": "WriteMapVarInt",
    "code": 445,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "WriteMapVarFloat": {
    "op": "WriteMapVarFloat",
    "code": 446,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "TableReadFloat": {
    "op": "TableReadFloat",
    "code": 438,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Float",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadContextSource": {
    "op": "LoadContextSource",
    "code": 320,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Entity",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadContextTarget": {
    "op": "LoadContextTarget",
    "code": 321,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Entity",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadContextTargetContext": {
    "op": "LoadContextTargetContext",
    "code": 322,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Entity",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadSelfAttribute": {
    "op": "LoadSelfAttribute",
    "code": 330,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Float",
    "queryOutputType": "Float",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "WriteSelfAttribute": {
    "op": "WriteSelfAttribute",
    "code": 331,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Derived"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "RelationshipEnsureLink": {
    "op": "RelationshipEnsureLink",
    "code": 360,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "RelationshipRemoveLink": {
    "op": "RelationshipRemoveLink",
    "code": 361,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "RelationshipSetMetric": {
    "op": "RelationshipSetMetric",
    "code": 362,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "RelationshipAddMetric": {
    "op": "RelationshipAddMetric",
    "code": 363,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "RelationshipGetMetric": {
    "op": "RelationshipGetMetric",
    "code": 364,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "RelationshipHasFlag": {
    "op": "RelationshipHasFlag",
    "code": 365,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Bool",
    "queryOutputType": "Bool",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "RelationshipSetFlag": {
    "op": "RelationshipSetFlag",
    "code": 366,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ScreenPointToGround": {
    "op": "ScreenPointToGround",
    "code": 469,
    "csharp": "confirmed",
    "authorableKinds": [
      "Query",
      "TriggerGraph"
    ],
    "outputType": "Bool",
    "queryOutputType": "Bool",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ScreenPointToEntity": {
    "op": "ScreenPointToEntity",
    "code": 470,
    "csharp": "confirmed",
    "authorableKinds": [
      "Query",
      "TriggerGraph"
    ],
    "outputType": "Entity",
    "queryOutputType": "Entity",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadPointerScreenX": {
    "op": "LoadPointerScreenX",
    "code": 479,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Float",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadPointerScreenY": {
    "op": "LoadPointerScreenY",
    "code": 480,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Float",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ScreenRegionToEntities": {
    "op": "ScreenRegionToEntities",
    "code": 471,
    "csharp": "confirmed",
    "authorableKinds": [
      "Query",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "TargetList",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "QueryScreenRegionCollection": {
    "op": "QueryScreenRegionCollection",
    "code": 482,
    "csharp": "confirmed",
    "authorableKinds": [
      "Query",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "TargetList",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "PointToDirection": {
    "op": "PointToDirection",
    "code": 472,
    "csharp": "confirmed",
    "authorableKinds": [
      "Query",
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Float",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "StickToDirection": {
    "op": "StickToDirection",
    "code": 473,
    "csharp": "confirmed",
    "authorableKinds": [
      "Query",
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Float",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadEffectTiming": {
    "op": "LoadEffectTiming",
    "code": 399,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Float",
    "queryOutputType": "Float",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadEffectStack": {
    "op": "LoadEffectStack",
    "code": 429,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Float",
    "queryOutputType": "Float",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "RelationshipHasLink": {
    "op": "RelationshipHasLink",
    "code": 397,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Bool",
    "queryOutputType": "Bool",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "BeginLifecycleTransaction": {
    "op": "BeginLifecycleTransaction",
    "code": 400,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "InvokeBuiltin": {
    "op": "InvokeBuiltin",
    "code": 401,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadTargetPosX": {
    "op": "LoadTargetPosX",
    "code": 402,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadTargetPosY": {
    "op": "LoadTargetPosY",
    "code": 403,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ClampTargetToRange": {
    "op": "ClampTargetToRange",
    "code": 404,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Bool",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "IsPointInCircle": {
    "op": "IsPointInCircle",
    "code": 405,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Bool",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SnapToNearestInCollection": {
    "op": "SnapToNearestInCollection",
    "code": 406,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Entity",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SnapToNearestGraphEdge": {
    "op": "SnapToNearestGraphEdge",
    "code": 407,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Bool",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadViewer": {
    "op": "LoadViewer",
    "code": 410,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Entity",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadEventPayloadInt": {
    "op": "LoadEventPayloadInt",
    "code": 411,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadEventPayloadFloat": {
    "op": "LoadEventPayloadFloat",
    "code": 412,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadEntryPayloadEntity": {
    "op": "LoadEntryPayloadEntity",
    "code": 413,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Entity",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadEntryPayloadInt": {
    "op": "LoadEntryPayloadInt",
    "code": 414,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadEntryPayloadFloat": {
    "op": "LoadEntryPayloadFloat",
    "code": 415,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadPlacedEntity": {
    "op": "LoadPlacedEntity",
    "code": 416,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Entity",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadPlacedRegion": {
    "op": "LoadPlacedRegion",
    "code": 417,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadPlacedAnchor": {
    "op": "LoadPlacedAnchor",
    "code": 418,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Entity",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "InvokeGraph": {
    "op": "InvokeGraph",
    "code": 450,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "StoreArgInt": {
    "op": "StoreArgInt",
    "code": 451,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "StoreArgFloat": {
    "op": "StoreArgFloat",
    "code": 452,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "StoreArgEntity": {
    "op": "StoreArgEntity",
    "code": 453,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "DispatchMapEvent": {
    "op": "DispatchMapEvent",
    "code": 454,
    "csharp": "confirmed",
    "authorableKinds": [
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ControlDomainResolve": {
    "op": "ControlDomainResolve",
    "code": 420,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Entity",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ControlDomainControls": {
    "op": "ControlDomainControls",
    "code": 421,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Bool",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "KnowledgeHasProjection": {
    "op": "KnowledgeHasProjection",
    "code": 422,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived"
    ],
    "outputType": "Bool",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "AwaitCallback": {
    "op": "AwaitCallback",
    "code": 455,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Bool",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": true,
    "derivedAttributeWrite": false
  },
  "InvokeScript": {
    "op": "InvokeScript",
    "code": 434,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "MoveInt": {
    "op": "MoveInt",
    "code": 435,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ConstText": {
    "op": "ConstText",
    "code": 456,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Text",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ConcatText": {
    "op": "ConcatText",
    "code": 457,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Text",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "IntToText": {
    "op": "IntToText",
    "code": 458,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Text",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "FloatToText": {
    "op": "FloatToText",
    "code": 459,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Text",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SinkPresentationText": {
    "op": "SinkPresentationText",
    "code": 460,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadTextKey": {
    "op": "LoadTextKey",
    "code": 461,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Text",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "StartDialogue": {
    "op": "StartDialogue",
    "code": 462,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadEntityPosX": {
    "op": "LoadEntityPosX",
    "code": 500,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadEntityPosY": {
    "op": "LoadEntityPosY",
    "code": 501,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "IntToFloat": {
    "op": "IntToFloat",
    "code": 502,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "FloatToInt": {
    "op": "FloatToInt",
    "code": 503,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SqrtFloat": {
    "op": "SqrtFloat",
    "code": 504,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Float",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadEntityPosValid": {
    "op": "LoadEntityPosValid",
    "code": 508,
    "csharp": "confirmed",
    "authorableKinds": [
      "Effect",
      "Score",
      "Validation",
      "Derived",
      "Query",
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Bool",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadOrderTypeId": {
    "op": "LoadOrderTypeId",
    "code": 507,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SubmitAssignedOrder": {
    "op": "SubmitAssignedOrder",
    "code": 505,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": true,
    "derivedAttributeWrite": false
  },
  "CompleteActiveOrder": {
    "op": "CompleteActiveOrder",
    "code": 506,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": true,
    "derivedAttributeWrite": false
  },
  "ReadCalendarEnabled": {
    "op": "ReadCalendarEnabled",
    "code": 509,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Bool",
    "queryOutputType": "Bool",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadCalendarDayIndex": {
    "op": "ReadCalendarDayIndex",
    "code": 510,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadCalendarTicksIntoDay": {
    "op": "ReadCalendarTicksIntoDay",
    "code": 511,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadCalendarDayPermille": {
    "op": "ReadCalendarDayPermille",
    "code": 512,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadCalendarDayPhase": {
    "op": "ReadCalendarDayPhase",
    "code": 513,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadCalendarYear": {
    "op": "ReadCalendarYear",
    "code": 514,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadCalendarCyclePhase": {
    "op": "ReadCalendarCyclePhase",
    "code": 515,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadCalendarCycleDay": {
    "op": "ReadCalendarCycleDay",
    "code": 516,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "LoadConfigKey": {
    "op": "LoadConfigKey",
    "code": 525,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadCalendarCyclePhaseIndex": {
    "op": "ReadCalendarCyclePhaseIndex",
    "code": 526,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadCalendarDaysUntilPhase": {
    "op": "ReadCalendarDaysUntilPhase",
    "code": 527,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ApplyCalendarStart": {
    "op": "ApplyCalendarStart",
    "code": 517,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SetCalendarDayIndex": {
    "op": "SetCalendarDayIndex",
    "code": 518,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "SetCalendarTicksIntoDay": {
    "op": "SetCalendarTicksIntoDay",
    "code": 519,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadTimeFlowPaused": {
    "op": "ReadTimeFlowPaused",
    "code": 520,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Bool",
    "queryOutputType": "Bool",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReadTimeFlowScalePermille": {
    "op": "ReadTimeFlowScalePermille",
    "code": 521,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph",
      "Query"
    ],
    "outputType": "Int",
    "queryOutputType": "Int",
    "worldSideEffect": false,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "AcquireTimeFlowPause": {
    "op": "AcquireTimeFlowPause",
    "code": 522,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "AcquireTimeFlowScale": {
    "op": "AcquireTimeFlowScale",
    "code": 523,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Int",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  },
  "ReleaseTimeFlowToken": {
    "op": "ReleaseTimeFlowToken",
    "code": 524,
    "csharp": "confirmed",
    "authorableKinds": [
      "Script",
      "TriggerGraph"
    ],
    "outputType": "Void",
    "queryOutputType": "Void",
    "worldSideEffect": true,
    "scriptSliceOnly": false,
    "derivedAttributeWrite": false
  }
};

const catalog = { ...CSHARP_CATALOG };

for (const [op, spec] of Object.entries(VALUE_GRAPH_OPS)) {
  const existing = catalog[op];
  const kinds = new Set(existing ? existing.authorableKinds : []);
  kinds.add('Formula');
  if (spec.purposes.includes('rule')) kinds.add('Validation');
  catalog[op] = {
    op,
    code: existing?.code ?? null,
    csharp: existing ? 'confirmed' : spec.csharp,
    authorableKinds: [...kinds],
    outputType: spec.out === 'float' ? 'Float' : 'Bool',
    queryOutputType: existing?.queryOutputType ?? 'Void',
    worldSideEffect: false,
    scriptSliceOnly: false,
    derivedAttributeWrite: false,
  };
}

for (const [op, spec] of Object.entries(CONTROL_GRAPH_OPS)) {
  const existing = catalog[op];
  const kinds = new Set(existing ? existing.authorableKinds : []);
  kinds.add('Formula');
  if (op !== 'HaltReturnFloat' && op !== 'HaltSkip') kinds.add('Validation');
  catalog[op] = {
    op,
    code: existing?.code ?? null,
    csharp: existing ? 'confirmed' : (spec.csharp ?? 'planned'),
    authorableKinds: [...kinds],
    outputType: 'Void',
    queryOutputType: 'Void',
    worldSideEffect: false,
    scriptSliceOnly: false,
    derivedAttributeWrite: false,
  };
}

export const GRAPH_OP_CATALOG = Object.freeze(catalog);

/** 按 GraphKind 返回允许拖入画布的算子列表。 */
export function listOpsForGraphKind(kind) {
  return Object.values(GRAPH_OP_CATALOG).filter((entry) => entry.authorableKinds.includes(kind));
}

/** 校验某个算子是否允许出现在指定 GraphKind 中。 */
export function validateGraphOpForKind(op, kind) {
  const entry = GRAPH_OP_CATALOG[op];
  if (!entry) {
    return { ok: false, reason: `未知算子「${op}」，不在 Ludots C# 或 Formula 词表中。` };
  }
  if (!entry.authorableKinds.includes(kind)) {
    return {
      ok: false,
      reason: `算子「${op}」不允许用于 ${kind} 图（仅允许：${entry.authorableKinds.join(', ') || '无'}）。`,
    };
  }
  if (entry.worldSideEffect && (kind === 'Formula' || kind === 'Validation' || kind === 'Score')) {
    return { ok: false, reason: `算子「${op}」带世界副作用，禁止用于纯计算图 ${kind}。` };
  }
  return { ok: true, entry };
}
