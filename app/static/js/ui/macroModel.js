// Editing a macro (plain data, see docs/engine.md) for the Macro Builder.
// No DOM here, so the rules are easy to test.
//
// A "list path" points at a list of actions inside the macro:
//   []                         the macro's top-level actions
//   [0, 'branch', 1]           the actions of the 2nd branch (first Else If) of the If at position 0
//   [0, 'else']                the Else actions of the If at position 0
//   [0, 'branch', 0, 2, 'else'] an If nested inside a branch, and so on

export const NEW_ACTION_TYPES = ['If', 'MessageBox', 'GoToControl', 'SaveRecord', 'GoToRecord'];

export function copyMacro(macro) {
  return JSON.parse(JSON.stringify(macro ?? { actions: [] }));
}

/** A new action with Access's default arguments. GoToRecord defaults to Next, as in Access. */
export function newAction(type) {
  switch (type) {
    case 'If': return { type: 'If', branches: [{ condition: '', actions: [] }] };
    case 'MessageBox': return { type: 'MessageBox', message: '', messageId: null, messageType: 'None', title: '' };
    case 'GoToControl': return { type: 'GoToControl', controlName: '' };
    case 'SaveRecord': return { type: 'SaveRecord' };
    case 'GoToRecord': return { type: 'GoToRecord', record: 'Next' };
    default: throw new Error(`Unknown action ${type}`);
  }
}

/**
 * Get ready to edit: an If with no branches (Level 2's starting macro, which only
 * has the provided Else) gets an empty If condition to fill in, as Access always
 * has one.
 */
export function toEditable(macro) {
  const copy = copyMacro(macro);
  const visit = (actions) => {
    for (const action of actions ?? []) {
      if (action.type !== 'If') continue;
      if (!action.branches || action.branches.length === 0) action.branches = [{ condition: '', actions: [] }];
      action.branches.forEach((branch) => visit(branch.actions));
      visit(action.elseActions);
    }
  };
  visit(copy.actions);
  return copy;
}

/** Tidy up before saving: an If or Else If with no condition and no actions is dropped. */
export function fromEditable(macro) {
  const copy = copyMacro(macro);
  const visit = (actions) => {
    for (const action of actions ?? []) {
      if (action.type !== 'If') continue;
      action.branches = action.branches.filter((b) => String(b.condition ?? '').trim() !== '' || (b.actions ?? []).length > 0);
      action.branches.forEach((branch) => visit(branch.actions));
      visit(action.elseActions);
    }
  };
  visit(copy.actions);
  return copy;
}

/** The list of actions at a list path. */
export function getList(macro, path) {
  let list = macro.actions;
  let i = 0;
  while (i < path.length) {
    const action = list[path[i]];
    if (path[i + 1] === 'branch') {
      list = action.branches[path[i + 2]].actions;
      i += 3;
    } else if (path[i + 1] === 'else') {
      list = action.elseActions;
      i += 2;
    } else {
      throw new Error(`Bad macro path ${JSON.stringify(path)}`);
    }
  }
  return list;
}

export function addAction(macro, path, type) {
  const list = getList(macro, path);
  list.push(newAction(type));
  return list.length - 1;
}

export function removeAction(macro, path, index) {
  getList(macro, path).splice(index, 1);
}

/** Move an action up (-1) or down (+1) within its list. */
export function moveAction(macro, path, index, delta) {
  const list = getList(macro, path);
  const target = index + delta;
  if (target < 0 || target >= list.length) return index;
  [list[index], list[target]] = [list[target], list[index]];
  return target;
}

export function addElseIf(ifAction) {
  ifAction.branches.push({ condition: '', actions: [] });
}

export function removeBranch(ifAction, branchIndex) {
  if (ifAction.branches.length > 1) ifAction.branches.splice(branchIndex, 1);
}

export function addElse(ifAction) {
  if (!ifAction.elseActions) ifAction.elseActions = [];
}

export function removeElse(ifAction) {
  delete ifAction.elseActions;
}

/** True if the macro does anything (so the Property Sheet shows [Embedded Macro]). */
export function hasActions(macro) {
  return Boolean(macro && (macro.actions ?? []).length > 0);
}
