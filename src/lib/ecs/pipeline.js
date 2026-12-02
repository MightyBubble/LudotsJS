/**
 * 系统管线（对齐 Arch.System 的 BaseSystem<World, float> / Group<float>）。
 *
 * 每个系统实现可选钩子：initialize()、beforeUpdate(dt)、update(dt)、afterUpdate(dt)、dispose()。
 * Group 按注册顺序执行，保证确定性。
 */
export function createSystemGroup(name, systems = []) {
  const list = [...systems];
  let initialized = false;

  return {
    name,
    get systems() {
      return list;
    },
    add(...more) {
      for (let i = 0; i < more.length; i++) list.push(more[i]);
      return this;
    },
    initialize() {
      if (initialized) return;
      initialized = true;
      for (let i = 0; i < list.length; i++) {
        if (typeof list[i].initialize === 'function') list[i].initialize();
      }
    },
    beforeUpdate(dt) {
      for (let i = 0; i < list.length; i++) {
        if (typeof list[i].beforeUpdate === 'function') list[i].beforeUpdate(dt);
      }
    },
    update(dt) {
      for (let i = 0; i < list.length; i++) {
        if (typeof list[i].update === 'function') list[i].update(dt);
      }
    },
    afterUpdate(dt) {
      for (let i = 0; i < list.length; i++) {
        if (typeof list[i].afterUpdate === 'function') list[i].afterUpdate(dt);
      }
    },
    /** 执行完整一拍：BeforeUpdate -> Update -> AfterUpdate。 */
    step(dt = 0) {
      if (!initialized) this.initialize();
      this.beforeUpdate(dt);
      this.update(dt);
      this.afterUpdate(dt);
    },
    dispose() {
      for (let i = list.length - 1; i >= 0; i--) {
        if (typeof list[i].dispose === 'function') list[i].dispose();
      }
      initialized = false;
    },
  };
}
