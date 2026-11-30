/**
 * 合同错误：装载期发现非法配置时抛出，失败关闭。
 * issues 与 components/ludots/validation.js 的问题对象同形：{ severity, field_path, message, fix }。
 */
export class ContractError extends Error {
  constructor(code, message, issues = []) {
    super(message);
    this.name = 'ContractError';
    this.code = code;
    this.issues = issues;
  }
}

export const issue = (severity, field_path, message, fix) => ({ severity, field_path, message, fix });
