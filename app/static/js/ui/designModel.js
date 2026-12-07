// Editing a form design (plain data, see docs/engine.md). No DOM here, so the
// rules are easy to test: names, attached labels, positions and properties.

export const GRID = 8;
export const SECTIONS = ['Form Header', 'Detail', 'Form Footer'];
export const MIN_SECTION_HEIGHT = { 'Form Header': 56, Detail: 200, 'Form Footer': 56 };

// The automatic names Access gives new controls: Text12, Combo14, Frame16...
const NAME_PREFIX = {
  TextBox: 'Text',
  ComboBox: 'Combo',
  OptionGroup: 'Frame',
  CheckBox: 'Check',
  CommandButton: 'Command',
  Label: 'Label',
  Subform: 'Child',
};

const DEFAULT_SIZE = {
  TextBox: [220, 24],
  ComboBox: [220, 24],
  CheckBox: [20, 20],
  OptionGroup: [220, 120],
  CommandButton: [120, 32],
  Label: [150, 24],
  Subform: [420, 160],
};

const LABELLED = new Set(['TextBox', 'ComboBox', 'CheckBox', 'OptionGroup']);
const sameName = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

export const snap = (value) => Math.max(0, Math.round(value / GRID) * GRID);

export function copyDesign(design) {
  return JSON.parse(JSON.stringify(design));
}

export function findControl(design, name) {
  return design.controls.find((control) => sameName(control.name, name)) ?? null;
}

/** The label attached to a control, if it has one. */
export function attachedLabel(design, name) {
  return design.controls.find((control) => control.controlType === 'Label' && control.attachedTo && sameName(control.attachedTo, name)) ?? null;
}

/** The next automatic name, using one counter for the whole form as Access does. */
export function nextControlName(design, controlType) {
  let highest = 0;
  for (const control of design.controls) {
    const match = control.name.match(/^(?:Text|Combo|Frame|Check|Command|Label|Child|Option)(\d+)$/);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  let number = Math.max(highest + 1, design.controls.length);
  let name = `${NAME_PREFIX[controlType]}${number}`;
  while (findControl(design, name)) {
    number += 1;
    name = `${NAME_PREFIX[controlType]}${number}`;
  }
  return name;
}

/** Height of a section: big enough for its controls, never smaller than the minimum. */
export function sectionHeight(design, section) {
  const bottoms = design.controls.filter((c) => c.section === section).map((c) => (c.top ?? 0) + (c.height ?? 24));
  const needed = bottoms.length ? Math.max(...bottoms) + 2 * GRID : 0;
  return Math.max(MIN_SECTION_HEIGHT[section], snap(needed + GRID));
}

/**
 * A free spot for a control added with the keyboard: near the bottom of the
 * Detail section. A Label goes in the Form Header while that is empty, so a
 * keyboard user can give the form a title (they can't drag between sections).
 */
export function nextFreeSpot(design, controlType = null) {
  if (controlType === 'Label' && !design.controls.some((c) => c.section === 'Form Header')) {
    return { section: 'Form Header', left: 24, top: 16 };
  }
  const detail = design.controls.filter((c) => c.section === 'Detail');
  const bottom = detail.length ? Math.max(...detail.map((c) => (c.top ?? 0) + (c.height ?? 24))) : 0;
  return { section: 'Detail', left: 24, top: snap(bottom + 2 * GRID) };
}

/**
 * Add a control (and its attached label, for data controls) at a position.
 * options: { section, left, top, controlSource, name, caption, extra }
 * Returns the new control.
 */
export function addControl(design, controlType, options = {}) {
  const section = options.section ?? 'Detail';
  const left = snap(options.left ?? 24);
  const top = snap(options.top ?? 16);
  const [width, height] = DEFAULT_SIZE[controlType];
  const name = options.name && !findControl(design, options.name) ? options.name : nextControlName(design, controlType);

  const control = {
    name,
    controlType,
    section,
    left,
    top,
    width,
    height,
    tabStop: controlType !== 'Label',
  };
  if (controlType === 'Label' || controlType === 'CommandButton') control.caption = options.caption ?? name;
  if (LABELLED.has(controlType) || controlType === 'Subform') {
    control.controlSource = options.controlSource ?? '';
    control.enabled = true;
    control.locked = false;
    control.defaultValue = '';
  }
  if (controlType === 'CommandButton') control.enabled = true;
  if (controlType !== 'Label') control.tabIndex = nextTabIndex(design);
  Object.assign(control, options.extra ?? {});

  let label = null;
  if (LABELLED.has(controlType)) {
    const caption = options.caption ?? (options.controlSource ? options.controlSource : `${name}:`);
    label = {
      name: options.controlSource && !findControl(design, `lbl${options.controlSource}`) ? `lbl${options.controlSource}` : nextControlName({ controls: [...design.controls, control] }, 'Label'),
      controlType: 'Label',
      caption,
      attachedTo: name,
      section,
      left,
      top,
      width: 150,
      height: 24,
    };
    if (controlType === 'CheckBox') {
      label.left = left + 28;
      control.top = top + 2;
    } else if (controlType === 'OptionGroup') {
      control.top = top + 28;
    } else {
      control.left = left + 160;
    }
  }
  design.controls.push(control);
  if (label) design.controls.push(label);
  return control;
}

function nextTabIndex(design) {
  const indexes = design.controls.filter((c) => c.tabIndex !== undefined).map((c) => c.tabIndex);
  return indexes.length ? Math.max(...indexes) + 1 : 0;
}

/** Delete a control and any label attached to it. Tab Index values close up, as in Access. */
export function deleteControl(design, name) {
  const control = findControl(design, name);
  if (!control) return;
  design.controls = design.controls.filter((c) => c !== control && !(c.attachedTo && sameName(c.attachedTo, control.name)));
  if (control.tabIndex !== undefined) {
    for (const other of design.controls) {
      if (other.tabIndex !== undefined && other.tabIndex > control.tabIndex) other.tabIndex -= 1;
    }
  }
}

/** Check a new control name. Returns an error message, or null if it's fine. */
export function checkName(design, oldName, newName) {
  const name = String(newName).trim();
  if (name === '') return 'A control must have a name.';
  if (/[.![\]`]/.test(name)) return 'A name can\'t contain a full stop (.), exclamation mark (!), square brackets ([ ]) or a grave accent (`).';
  if (name.length > 64) return 'A name can be up to 64 characters long.';
  const clash = findControl(design, name);
  if (clash && !sameName(clash.name, oldName)) return `There is already a control called ${clash.name} on this form. Each control needs its own name.`;
  return null;
}

/** Rename a control. Labels attached to it follow; macros don't change (as in Access). */
export function renameControl(design, oldName, newName) {
  const control = findControl(design, oldName);
  const name = String(newName).trim();
  for (const label of design.controls) {
    if (label.attachedTo && sameName(label.attachedTo, oldName)) label.attachedTo = name;
  }
  control.name = name;
}

/** Move a control to a new position. Its attached label moves with it. */
export function moveControl(design, name, left, top) {
  const control = findControl(design, name);
  const dx = snap(left) - control.left;
  const dy = snap(top) - control.top;
  control.left += dx;
  control.top += dy;
  const label = attachedLabel(design, control.name);
  if (label) {
    label.left = Math.max(0, label.left + dx);
    label.top = Math.max(0, label.top + dy);
  }
}

export function resizeControl(design, name, width, height) {
  const control = findControl(design, name);
  control.width = Math.max(GRID * 2, snap(width));
  control.height = Math.max(GRID * 2, snap(height));
}

/**
 * Point a Combo Box at a table, as typing a table name into Row Source does:
 * the first column is both shown and stored (Bound Column 1, Column Count 1).
 */
export function setRowSource(control, table) {
  if (!table) {
    control.rowSource = '';
    delete control.boundField;
    delete control.displayField;
    return;
  }
  const first = table.fields[0].name;
  control.rowSource = table.name;
  control.boundField = first;
  control.displayField = first;
  if (control.limitToList === undefined) control.limitToList = false;
}
