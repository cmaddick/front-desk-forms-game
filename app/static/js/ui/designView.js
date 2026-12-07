// Design View: the ribbon, Add Existing Fields, the form canvas (Form Header,
// Detail, Form Footer) and the Property Sheet. The student builds the form here.
//
// Keyboard: Tab to a control on the canvas, arrow keys move it, Shift + arrow
// keys resize it, Delete removes it, F4 goes to the Property Sheet.
//
// Selecting several controls (as in Access): Shift+click or Ctrl+click adds or
// removes a control, dragging a box on an empty part of a section selects every
// control it touches, and Ctrl+A selects them all. Dragging, the resize handle,
// the arrow keys and Delete then act on the whole selection.
//
// app.selected is the control with the keyboard focus (the one last clicked).
// app.multiSelection is null, or the names of every selected control when
// there are two or more.

import { h, replaceChildren } from './dom.js';
import {
  GRID, SECTIONS, snap, findControl, addControl, checkName, renameControl,
  moveControl, resizeControl, sectionHeight, nextFreeSpot, setRowSource, attachedLabel,
  moveControls, resizeControls, deleteControls, controlsInBox,
} from './designModel.js';
import { renderPropertySheet } from './propertySheet.js';
import { comboBoxWizard, optionGroupWizard, subformWizard } from './wizards.js';
import { openExpressionBuilder } from './expressionBuilder.js';
import { openMacroBuilder as openMacroView } from './macroView.js';
import { openMacroBuilder, chooseBuilder } from './macroBuilder.js';
import { hasActions } from './macroModel.js';
import { messageBox, confirmBox, panelDialog } from './dialogs.js';
import { mountFormView } from './formView.js';
import {
  BoundForm, cloneDatabase, checkExpression, findTable, findField, findControlForField, CONTROL_TYPE_LABELS,
} from '../engine/index.js';

const TOOL_ORDER = ['TextBox', 'ComboBox', 'OptionGroup', 'CheckBox', 'CommandButton', 'Label', 'Subform'];
const TOOL_ICONS = {
  TextBox: 'ab|', ComboBox: '▤▾', OptionGroup: '◉', CheckBox: '☑', CommandButton: '▭', Label: 'Aa', Subform: '▦',
};

/**
 * Show Design View.
 * app: { pack, db, level, design, today, selected, multiSelection, tool, useWizards, view, showFieldList, showPropertySheet, formLocked }
 * hooks: { changed(), startShift(), reset(), showBrief() }
 *
 * When app.formLocked is true (the student has scored full marks on this level),
 * the form is read-only: the student can look at it, select controls, read the
 * Property Sheet and macros, use Form View and run more shifts, but not change it.
 */
export function mountDesignView(root, app, hooks) {
  const locked = Boolean(app.formLocked);
  const recordSource = findTable(app.db, app.design.recordSource);
  const fieldNames = recordSource.fields.map((f) => f.name);
  const storableFields = recordSource.fields.filter((f) => f.dataType !== 'AutoNumber').map((f) => f.name);
  const allowedTools = new Set(app.level.tools ?? TOOL_ORDER);

  const ribbon = h('div', { class: 'ribbon', attrs: { role: 'toolbar', 'aria-label': 'Form Design ribbon' } });
  const goal = h('div', { class: 'goal-bar' });
  const canvas = h('div', { class: 'canvas', attrs: { 'aria-label': 'Form design canvas', tabindex: '-1' } });
  const checklist = h('div', { class: 'checklist' });
  const fieldList = h('div', { class: 'field-list' });
  const sheet = h('div', { class: 'property-sheet' });
  const side = h('div', { class: 'side-pane' }, checklist, fieldList, sheet);
  const work = h('div', { class: 'workspace' }, h('div', { class: 'canvas-scroll' }, canvas), side);
  const status = h('div', { class: 'status-bar', attrs: { 'aria-live': 'polite' } });

  replaceChildren(root, h('div', { class: 'design-screen' }, ribbon, goal, work, status));

  // ------------------------------------------------------------ drawing

  function render() {
    renderRibbon();
    renderGoal();
    if (app.view === 'form') {
      renderFormPreview();
      return;
    }
    work.classList.remove('previewing');
    side.hidden = false;
    renderCanvas();
    renderChecklist();
    renderFieldList();
    renderSheet();
    renderStatus();
  }

  function renderStatus() {
    status.textContent = app.tool
      ? `Click on the form where you want the ${CONTROL_TYPE_LABELS[app.tool]}. Press Esc to cancel.`
      : locked
        ? 'Design View (read only). This form scored full marks, so it can\'t be changed. Select a control to see its properties.'
        : isMultiple()
          ? `${selectedNames().length} controls selected. Drag them, use the arrow keys, or press Delete to remove them all. Shift+click a control to add or remove it.`
          : 'Design View. Drag fields from Add Existing Fields onto the form. Select a control and press Delete to remove it. Shift+click or drag a box to select several.';
  }

  function ribbonButton(label, props, ...content) {
    return h('button', { type: 'button', class: 'ribbon-button', ...props, attrs: { title: label, 'aria-label': label, ...(props.attrs ?? {}) } }, ...content);
  }

  function renderRibbon() {
    const views = h('div', { class: 'ribbon-group' },
      h('div', { class: 'ribbon-buttons' },
        ribbonButton('Design View', { attrs: { 'aria-pressed': String(app.view === 'design') }, onclick: () => setView('design') }, h('span', { class: 'rb-icon' }, '✎'), 'Design View'),
        ribbonButton('Form View', { attrs: { 'aria-pressed': String(app.view === 'form') }, onclick: () => setView('form') }, h('span', { class: 'rb-icon' }, '▣'), 'Form View')),
      h('div', { class: 'ribbon-group-name' }, 'Views'));

    const tools = h('div', { class: 'ribbon-group' },
      h('div', { class: 'ribbon-buttons' },
        TOOL_ORDER.map((tool) => ribbonButton(CONTROL_TYPE_LABELS[tool], {
          class: ['ribbon-button', 'tool', app.tool === tool && 'active'],
          disabled: locked || app.view !== 'design' || !allowedTools.has(tool),
          attrs: { 'aria-pressed': String(app.tool === tool), title: allowedTools.has(tool) ? CONTROL_TYPE_LABELS[tool] : `${CONTROL_TYPE_LABELS[tool]} (used in a later level)` },
          onclick: (event) => chooseTool(tool, event.detail === 0),
        }, h('span', { class: 'rb-icon' }, TOOL_ICONS[tool]), CONTROL_TYPE_LABELS[tool])),
        h('label', { class: 'ribbon-check' },
          h('input', { type: 'checkbox', checked: app.useWizards, disabled: locked || app.view !== 'design', onchange: (event) => { app.useWizards = event.target.checked; } }),
          'Use Control Wizards')),
      h('div', { class: 'ribbon-group-name' }, 'Controls'));

    const toolsGroup = h('div', { class: 'ribbon-group' },
      h('div', { class: 'ribbon-buttons' },
        ribbonButton('Add Existing Fields', { disabled: app.view !== 'design', attrs: { 'aria-pressed': String(app.showFieldList) }, onclick: () => { app.showFieldList = !app.showFieldList; render(); } }, h('span', { class: 'rb-icon' }, '☰'), 'Add Existing Fields'),
        ribbonButton('Property Sheet', { disabled: app.view !== 'design', attrs: { 'aria-pressed': String(app.showPropertySheet) }, onclick: () => { app.showPropertySheet = !app.showPropertySheet; render(); } }, h('span', { class: 'rb-icon' }, '⚙'), 'Property Sheet'),
        ribbonButton(isMultiple() ? 'Delete the selected controls' : 'Delete the selected control', { disabled: locked || app.view !== 'design' || !app.selected, onclick: () => removeSelected() }, h('span', { class: 'rb-icon' }, '✕'), 'Delete'),
        ribbonButton('Tab Order', {
          disabled: locked || app.view !== 'design' || !(app.level.editableProperties ?? []).includes('tabIndex'),
          onclick: () => openTabOrder(),
        }, h('span', { class: 'rb-icon' }, '⇥'), 'Tab Order'),
        ribbonButton('Start again with the original form', { disabled: locked, onclick: () => resetForm() }, h('span', { class: 'rb-icon' }, '↺'), 'Reset form')),
      h('div', { class: 'ribbon-group-name' }, 'Tools'));

    const shift = h('div', { class: 'ribbon-group ribbon-shift' },
      h('div', { class: 'ribbon-buttons' },
        h('button', { type: 'button', class: 'button primary start-shift', onclick: () => hooks.startShift() }, 'Start the shift ▶')),
      h('div', { class: 'ribbon-group-name' }, 'The temp'));

    replaceChildren(ribbon, views, tools, toolsGroup, shift);
  }

  function renderGoal() {
    replaceChildren(goal,
      h('div', { class: 'goal-text' },
        h('strong', {}, `Level ${app.level.number}: ${app.level.title}. `),
        app.level.goal,
        locked ? h('p', { class: 'notice locked-note', attrs: { role: 'status' } },
          '✓ You scored 100 on this level, so your form is locked. You can still look at it, try it in Form View and run more shifts, but you can\'t change it.') : null),
      h('button', { type: 'button', class: 'button small', onclick: () => hooks.showBrief() }, 'Read the brief'));
  }

  function renderCanvas() {
    const parts = [];
    for (const section of SECTIONS) {
      const body = h('div', {
        class: 'section-body',
        dataset: { section },
        style: { height: `${sectionHeight(app.design, section)}px` },
        attrs: { 'aria-label': `${section} section` },
        onpointerdown: (event) => {
          if (event.target !== body) return;
          if (app.tool && !locked) placeTool(app.tool, section, event.offsetX, event.offsetY);
          else startSelectionBox(event, body, section);
        },
        ondragover: (event) => { if (event.dataTransfer.types.includes('text/plain')) event.preventDefault(); },
        ondrop: (event) => {
          event.preventDefault();
          if (locked) return;
          const field = event.dataTransfer.getData('text/plain');
          const box = body.getBoundingClientRect();
          if (fieldNames.includes(field)) addField(field, section, event.clientX - box.left, event.clientY - box.top);
        },
      });
      for (const control of app.design.controls.filter((c) => c.section === section)) body.append(designControl(control));
      parts.push(h('div', { class: 'section-bar' }, `▼ ${section}`), body);
    }
    replaceChildren(canvas, h('div', { class: 'canvas-form', attrs: { role: 'group', 'aria-label': `${app.design.name} in Design View` } }, parts));
    canvas.classList.toggle('placing', Boolean(app.tool));
  }

  function describe(control) {
    const type = CONTROL_TYPE_LABELS[control.controlType];
    if (control.controlType === 'Label') return `${type} ${control.name}: ${control.caption ?? ''}`;
    if (control.controlType === 'CommandButton') return `${type} ${control.name}: ${control.caption ?? ''}`;
    return `${type} ${control.name}, ${control.controlSource ? `bound to ${control.controlSource}` : 'unbound'}`;
  }

  function designControl(control) {
    const selected = isSelected(control.name);
    let content;
    switch (control.controlType) {
      case 'Label': content = control.caption ?? ''; break;
      case 'CommandButton': content = control.caption ?? control.name; break;
      case 'CheckBox': content = h('span', { class: 'dc-check' }); break;
      case 'OptionGroup': content = (control.options ?? []).length
        ? (control.options).map((o) => h('div', { class: 'dc-option' }, h('span', { class: 'dc-radio' }), o.label))
        : h('span', { class: 'dc-hint' }, '(no options)');
        break;
      case 'ComboBox': content = [h('span', { class: 'dc-source' }, control.controlSource || 'Unbound'), h('span', { class: 'dc-arrow' }, '▾')]; break;
      case 'Subform': content = [
        h('div', { class: 'dc-sub-title' }, `Subform: ${control.sourceObject || '(no Source Object)'}`),
        h('div', { class: 'dc-hint' }, control.linkMasterFields || control.linkChildFields
          ? `Linked: ${control.linkMasterFields || '?'} → ${control.linkChildFields || '?'}`
          : 'Not linked'),
      ];
        break;
      default: content = h('span', { class: 'dc-source' }, control.controlSource || 'Unbound');
    }
    const el = h('div', {
      class: ['dc', `dc-${control.controlType.toLowerCase()}`, selected && 'selected'],
      dataset: { name: control.name },
      style: { left: `${control.left ?? 0}px`, top: `${control.top ?? 0}px`, width: `${control.width ?? 100}px`, height: `${control.height ?? 24}px` },
      attrs: { tabindex: '0', role: 'button', 'aria-label': describe(control), 'aria-pressed': String(selected) },
      onpointerdown: (event) => startDrag(event, control),
      onkeydown: (event) => controlKey(event, control),
      onfocus: () => {
        if (isSelected(control.name)) app.selected = control.name; // Tab within a multiple selection keeps it
        else select(control.name);
      },
    }, content);
    if (selected && app.selected === control.name) {
      el.append(h('span', { class: 'dc-move', attrs: { 'aria-hidden': 'true' } }), h('span', { class: 'dc-resize', attrs: { 'aria-hidden': 'true' } }));
    }
    return el;
  }

  // Which of the level's fields have a control on the form, and what kind. It
  // only reports what's there; whether it's the right choice is for the shift.
  function renderChecklist() {
    checklist.hidden = app.level.formStyle !== 'input'; // only input forms are built field by field
    if (checklist.hidden) return;
    const fields = app.level.fields ?? [];
    const placed = fields.filter((name) => findControlForField(app.design, name));
    replaceChildren(checklist,
      h('div', { class: 'pane-title' }, `Fields to place (${placed.length} of ${fields.length})`),
      h('ul', { class: 'cl-fields', attrs: { 'aria-label': 'Fields the form needs' } },
        fields.map((name) => {
          const control = findControlForField(app.design, name);
          return h('li', { class: ['cl-field', control && 'placed'] },
            h('span', { class: 'cl-mark', attrs: { 'aria-hidden': 'true' } }, control ? '✓' : '○'),
            h('span', { class: 'cl-name' }, name),
            h('span', { class: 'cl-state' }, control ? CONTROL_TYPE_LABELS[control.controlType] : 'Not placed yet'));
        })));
  }

  function renderFieldList() {
    fieldList.hidden = !app.showFieldList;
    if (!app.showFieldList) return;
    replaceChildren(fieldList,
      h('div', { class: 'pane-title' }, 'Field List'),
      h('div', { class: 'fl-table' }, `Fields available for this view: ${recordSource.name}`),
      h('ul', { class: 'fl-fields' },
        recordSource.fields.map((field) => h('li', {},
          h('button', {
            type: 'button',
            class: 'fl-field',
            draggable: !locked,
            disabled: locked,
            attrs: locked
              ? { title: `${field.dataType}. The form is locked.`, 'aria-label': `${field.name} (${field.dataType})` }
              : { title: `${field.dataType}. Drag onto the form, or press Enter to add it.`, 'aria-label': `${field.name} (${field.dataType}). Press Enter to add it to the form.` },
            ondragstart: (event) => { event.dataTransfer.setData('text/plain', field.name); event.dataTransfer.effectAllowed = 'copy'; },
            // Enter (detail 0) or a double-click adds the field; a single click does nothing, as in Access.
            onclick: (event) => { if (event.detail === 0 || event.detail === 2) addFieldAtFreeSpot(field.name); },
          }, field.name, h('span', { class: 'fl-type' }, field.dataType))))));
  }

  function renderSheet() {
    sheet.hidden = !app.showPropertySheet;
    if (!app.showPropertySheet) return;
    renderPropertySheet(sheet, {
      design: app.design,
      selectedName: isMultiple() ? null : app.selected,
      multipleNames: isMultiple() ? selectedNames() : null,
      level: app.level,
      readOnly: locked,
      tables: app.db.tables,
      recordSourceFields: fieldNames,
      select: (name) => select(name),
      change: (key, value) => changeProperty(key, value),
      openBuilder: (control) => openBuilder(control),
      openExpressionBuilder: app.level.expressionBuilder && !locked ? (control) => buildExpression(control) : null,
    });
  }

  function renderFormPreview() {
    work.classList.add('previewing');
    side.hidden = true;
    const form = new BoundForm(app.design, cloneDatabase(app.db), { today: app.today });
    form.open();
    const holder = h('div', { class: 'form-preview' });
    replaceChildren(canvas, h('p', { class: 'preview-note' }, 'Form View: try out your form. Anything you save here is practice and is thrown away. The temp will use it for real when you start the shift.'), holder);
    mountFormView(holder, app.design, form, { interactive: true });
    status.textContent = 'Form View.';
  }

  // ------------------------------------------------------------ actions

  function setView(view) {
    app.view = view;
    app.tool = null;
    render();
  }

  /** The names of every selected control (empty if the form itself is selected). */
  function selectedNames() {
    if (app.multiSelection?.length > 1) return app.multiSelection;
    return app.selected ? [app.selected] : [];
  }

  function isMultiple() {
    return selectedNames().length > 1;
  }

  function isSelected(name) {
    return selectedNames().includes(name);
  }

  function select(name) {
    app.multiSelection = null;
    showSelection(name);
  }

  /** Select several controls. `focusName` is the one that gets the keyboard focus. */
  function selectMany(names, focusName = names[names.length - 1] ?? null) {
    const unique = [...new Set(names)];
    app.multiSelection = unique.length > 1 ? unique : null;
    showSelection(unique.includes(focusName) ? focusName : unique[unique.length - 1] ?? null);
  }

  /** Shift+click or Ctrl+click: add a control to the selection, or take it out. */
  function toggleSelected(name) {
    const names = selectedNames();
    if (names.includes(name)) {
      const rest = names.filter((n) => n !== name);
      selectMany(rest, app.selected === name ? rest[rest.length - 1] : app.selected);
    } else {
      selectMany([...names, name], name);
    }
  }

  function showSelection(name) {
    app.selected = name;
    renderCanvas();
    renderSheet();
    renderRibbon();
    renderStatus();
    // Redrawing replaces the elements, so put the keyboard focus back on the control.
    if (name) focusControl(name);
  }

  function focusControl(name) {
    canvas.querySelector(`[data-name="${CSS.escape(name)}"]`)?.focus({ preventScroll: false });
  }

  function commit() {
    // Drop any names that no longer exist (after a delete or a rename).
    if (app.multiSelection) {
      const left = app.multiSelection.filter((name) => findControl(app.design, name));
      app.multiSelection = left.length > 1 ? left : null;
      if (app.selected && !findControl(app.design, app.selected)) app.selected = left[left.length - 1] ?? null;
    }
    hooks.changed();
    render();
    if (app.selected) focusControl(app.selected);
  }

  function chooseTool(tool, fromKeyboard) {
    if (locked) return;
    if (fromKeyboard) {
      // Keyboard users can't click on the canvas, so place it in the next free spot.
      const spot = nextFreeSpot(app.design, tool);
      placeTool(tool, spot.section, spot.left, spot.top);
      return;
    }
    app.tool = app.tool === tool ? null : tool;
    render();
  }

  async function placeTool(tool, section, x, y) {
    app.tool = null;
    if (locked) return;
    let control;
    if (tool === 'ComboBox' && app.useWizards) {
      const settings = await comboBoxWizard({ tables: app.db.tables, recordSource: recordSource.name, recordSourceFields: storableFields });
      if (!settings) { render(); return; }
      control = addControl(app.design, 'ComboBox', {
        section, left: x, top: y, controlSource: settings.controlSource, caption: settings.caption || undefined,
        extra: { rowSource: settings.rowSource, boundField: settings.boundField, displayField: settings.displayField, limitToList: settings.limitToList },
      });
    } else if (tool === 'OptionGroup' && app.useWizards) {
      const settings = await optionGroupWizard({ recordSourceFields: storableFields });
      if (!settings) { render(); return; }
      control = addControl(app.design, 'OptionGroup', {
        section, left: x, top: y, controlSource: settings.controlSource, caption: settings.caption || undefined,
        extra: { options: settings.options, height: snap(16 + settings.options.length * 28) },
      });
    } else if (tool === 'Subform' && app.useWizards) {
      const settings = await subformWizard({ tables: app.db.tables, recordSource: recordSource.name, recordSourceFields: fieldNames });
      if (!settings) { render(); return; }
      control = addControl(app.design, 'Subform', {
        section, left: x, top: y, name: checkName(app.design, '', settings.name) ? undefined : settings.name,
        extra: {
          sourceObject: settings.sourceObject, linkMasterFields: settings.linkMasterFields, linkChildFields: settings.linkChildFields,
          width: 640, height: 200,
        },
      });
    } else {
      const extra = { OptionGroup: { options: [] }, Subform: { sourceObject: '', linkMasterFields: '', linkChildFields: '' } }[tool] ?? {};
      control = addControl(app.design, tool, { section, left: x, top: y, extra });
    }
    app.multiSelection = null;
    app.selected = control.name;
    commit();
  }

  function addField(fieldName, section, x, y) {
    if (locked) return;
    const field = findField(recordSource, fieldName);
    const type = field.dataType === 'Yes/No' ? 'CheckBox' : 'TextBox';
    const control = addControl(app.design, type, { section, left: x, top: y, controlSource: field.name, name: field.name, caption: field.name });
    app.multiSelection = null;
    app.selected = control.name;
    commit();
  }

  function addFieldAtFreeSpot(fieldName) {
    const spot = nextFreeSpot(app.design);
    addField(fieldName, spot.section, spot.left, spot.top);
  }

  function removeSelected() {
    if (locked || !app.selected) return;
    deleteControls(app.design, selectedNames());
    app.selected = null;
    app.multiSelection = null;
    commit();
  }

  async function resetForm() {
    if (locked) return;
    if (await confirmBox('Put the form back the way it was at the start of this level? Your changes will be lost.')) hooks.reset();
  }

  function startDrag(event, control) {
    if (event.button !== 0 || app.view !== 'design') return;
    event.preventDefault();
    if (event.shiftKey || event.ctrlKey || event.metaKey) {
      toggleSelected(control.name);
      return;
    }
    // Pressing on a control that's already part of a multiple selection drags
    // the whole selection; pressing on any other control selects just that one.
    const wasInGroup = isMultiple() && isSelected(control.name);
    if (wasInGroup) {
      if (app.selected !== control.name) {
        app.selected = control.name;
        renderCanvas();
      }
    } else if (app.selected !== control.name || isMultiple()) {
      select(control.name);
    }
    if (locked) {
      // A locked form can be selected but not moved or resized, so there's no
      // drag to wait for: a click on one control of a group selects just that one.
      if (wasInGroup) select(control.name);
      return;
    }
    const el = canvas.querySelector(`[data-name="${CSS.escape(control.name)}"]`);
    const resizing = event.target.classList.contains('dc-resize');
    const names = selectedNames();
    const sizes = new Map(names.map((name) => {
      const c = findControl(app.design, name);
      return [name, { width: c.width, height: c.height }];
    }));
    const start = { x: event.clientX, y: event.clientY, left: control.left, top: control.top, width: control.width, height: control.height };
    let moved = false;
    el.setPointerCapture(event.pointerId);
    const onMove = (moveEvent) => {
      const dx = moveEvent.clientX - start.x;
      const dy = moveEvent.clientY - start.y;
      if (!moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
      moved = true;
      if (resizing) {
        // Every selected control grows by the same amount as the one being dragged.
        const dWidth = snap(start.width + dx) - start.width;
        const dHeight = snap(start.height + dy) - start.height;
        for (const name of names) {
          const size = sizes.get(name);
          resizeControl(app.design, name, size.width + dWidth, size.height + dHeight);
        }
      } else if (names.length > 1) {
        // The control under the pointer snaps to the grid; the others keep their places relative to it.
        const wantX = snap(start.left + dx) - start.left;
        const wantY = snap(start.top + dy) - start.top;
        moveControls(app.design, names, wantX - (control.left - start.left), wantY - (control.top - start.top));
      } else {
        moveControl(app.design, control.name, Math.max(0, start.left + dx), Math.max(0, start.top + dy));
      }
      positionElements(names);
    };
    const onUp = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      if (moved) commit();
      else if (wasInGroup) select(control.name); // a plain click on one of the group selects just that one
      else focusControl(control.name);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  }

  /**
   * Drag on an empty part of a section to draw a selection box. Every control
   * the box touches is selected (added to the selection with Shift or Ctrl).
   * A click without dragging selects the form, as before.
   */
  function startSelectionBox(event, body, section) {
    if (event.button !== 0) return;
    event.preventDefault();
    const adding = event.shiftKey || event.ctrlKey || event.metaKey;
    const origin = body.getBoundingClientRect();
    const startX = event.clientX - origin.left;
    const startY = event.clientY - origin.top;
    const before = selectedNames();
    let box = null;
    let marquee = null;
    body.setPointerCapture(event.pointerId);
    const onMove = (moveEvent) => {
      const x = moveEvent.clientX - origin.left;
      const y = moveEvent.clientY - origin.top;
      if (!marquee && Math.abs(x - startX) < 3 && Math.abs(y - startY) < 3) return;
      box = { left: Math.min(startX, x), top: Math.min(startY, y), right: Math.max(startX, x), bottom: Math.max(startY, y) };
      if (!marquee) {
        marquee = h('div', { class: 'selection-box', attrs: { 'aria-hidden': 'true' } });
        body.append(marquee);
      }
      Object.assign(marquee.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.right - box.left}px`, height: `${box.bottom - box.top}px` });
    };
    const onUp = () => {
      body.removeEventListener('pointermove', onMove);
      body.removeEventListener('pointerup', onUp);
      body.removeEventListener('pointercancel', onUp);
      marquee?.remove();
      if (!box) {
        if (!adding) select(null);
        canvas.focus({ preventScroll: true }); // so Ctrl+A works straight after
        return;
      }
      const touched = controlsInBox(app.design, section, box);
      selectMany(adding ? [...before, ...touched] : touched);
      if (!app.selected) canvas.focus({ preventScroll: true });
    };
    body.addEventListener('pointermove', onMove);
    body.addEventListener('pointerup', onUp);
    body.addEventListener('pointercancel', onUp);
  }

  /** Redraw the selected controls (and their attached labels) where they are now, without a full redraw. */
  function positionElements(names) {
    for (const name of names) {
      const control = findControl(app.design, name);
      for (const c of [control, control && attachedLabel(app.design, control.name)].filter(Boolean)) {
        const el = canvas.querySelector(`[data-name="${CSS.escape(c.name)}"]`);
        if (!el) continue;
        Object.assign(el.style, { left: `${c.left}px`, top: `${c.top}px`, width: `${c.width}px`, height: `${c.height}px` });
      }
    }
  }

  function controlKey(event, control) {
    const moves = { ArrowLeft: [-GRID, 0], ArrowRight: [GRID, 0], ArrowUp: [0, -GRID], ArrowDown: [0, GRID] };
    if (moves[event.key]) {
      event.preventDefault();
      if (locked) return;
      const [dx, dy] = moves[event.key];
      if (isMultiple()) {
        if (event.shiftKey) resizeControls(app.design, selectedNames(), dx, dy);
        else moveControls(app.design, selectedNames(), dx, dy);
      } else if (event.shiftKey) {
        resizeControl(app.design, control.name, control.width + dx, control.height + dy);
      } else {
        moveControl(app.design, control.name, Math.max(0, control.left + dx), Math.max(0, control.top + dy));
      }
      commit();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      removeSelected();
    } else if (event.key === 'F4') {
      event.preventDefault();
      app.showPropertySheet = true;
      renderSheet();
      sheet.querySelector('input:not([disabled]), select')?.focus();
    } else if (event.key === 'Enter' && control.controlType === 'CommandButton') {
      openBuilder(control);
    }
  }

  async function openBuilder(control) {
    if (locked) {
      if (!hasActions(control.onClick)) {
        await messageBox('This button has no On Click macro.', { type: 'Information' });
        return;
      }
      await openMacroView(app.design.name, control, {
        note: 'Your form is locked because it scored full marks, so this macro can be read but not changed.',
      });
      return;
    }
    const editable = (app.level.editableProperties ?? []).includes('onClick');
    if (!editable) {
      if (!hasActions(control.onClick)) {
        await messageBox('This button has no On Click macro. You will build macros from Level 2.', { type: 'Information' });
        return;
      }
      await openMacroView(app.design.name, control, {
        note: 'In this level the submit macro is provided: it saves the record, shows a message and moves to a new record. You build your own macros from Level 2.',
      });
      return;
    }
    // An empty event asks which builder to use first, as in Access.
    if (!hasActions(control.onClick) && !(await chooseBuilder())) return;
    const saved = await openMacroBuilder({ formName: app.design.name, control, messageOptions: app.level.messageOptions ?? [] });
    if (saved) {
      control.onClick = saved;
      app.multiSelection = null;
      app.selected = control.name;
      commit();
    }
  }

  async function buildExpression(control) {
    if (locked) return;
    const text = await openExpressionBuilder({ design: app.design, control, database: app.db, today: app.today });
    if (text === null) return;
    control.controlSource = text;
    app.multiSelection = null;
    app.selected = control.name;
    commit();
  }

  /** Access's Tab Order dialog: put the controls in the order Tab moves through them. */
  async function openTabOrder() {
    if (locked) return;
    const sectionRank = (c) => SECTIONS.indexOf(c.section);
    let order = app.design.controls
      .filter((c) => c.tabIndex !== undefined && c.controlType !== 'Label')
      .sort((a, b) => a.tabIndex - b.tabIndex);
    const result = await panelDialog('Tab Order', (close) => {
      const list = h('ol', { class: 'tab-order-list' });
      const draw = (focusName = null, focusDirection = null) => {
        replaceChildren(list, order.map((c, i) => h('li', {},
          h('span', { class: 'tab-order-name' }, c.name),
          h('button', {
            type: 'button', class: 'mb-tool', disabled: i === 0, dataset: { name: c.name, dir: 'up' },
            attrs: { 'aria-label': `Move ${c.name} up` },
            onclick: () => { [order[i - 1], order[i]] = [order[i], order[i - 1]]; draw(c.name, 'up'); },
          }, '▲'),
          h('button', {
            type: 'button', class: 'mb-tool', disabled: i === order.length - 1, dataset: { name: c.name, dir: 'down' },
            attrs: { 'aria-label': `Move ${c.name} down` },
            onclick: () => { [order[i + 1], order[i]] = [order[i], order[i + 1]]; draw(c.name, 'down'); },
          }, '▼'))));
        if (focusName) {
          const button = list.querySelector(`[data-name="${CSS.escape(focusName)}"][data-dir="${focusDirection}"]:not([disabled])`)
            ?? list.querySelector(`[data-name="${CSS.escape(focusName)}"]:not([disabled])`);
          button?.focus();
        }
      };
      draw();
      return h('div', {},
        h('p', {}, 'Custom Order: the order the cursor moves through the controls when you press Tab.'),
        list,
        h('div', { class: 'dialog-buttons' },
          h('button', {
            type: 'button', class: 'button',
            onclick: () => {
              order = [...order].sort((a, b) => sectionRank(a) - sectionRank(b) || a.top - b.top || a.left - b.left);
              draw();
            },
          }, 'Auto Order'),
          h('button', { type: 'button', class: 'button', onclick: () => close(null) }, 'Cancel'),
          h('button', { type: 'button', class: 'button primary', onclick: () => close(order) }, 'OK')));
    });
    if (!result) return;
    result.forEach((control, i) => { control.tabIndex = i; });
    commit();
  }

  // ------------------------------------------------------------ the Property Sheet

  async function fail(message) {
    await messageBox(message, { type: 'Warning!' });
    return message;
  }

  async function changeProperty(key, value) {
    if (locked || isMultiple()) return null; // a multiple selection has no editable properties here
    const control = app.selected ? findControl(app.design, app.selected) : null;
    const target = control ?? app.design;

    switch (key) {
      case 'name': {
        const problem = checkName(app.design, control.name, value);
        if (problem) return fail(problem);
        renameControl(app.design, control.name, value);
        app.selected = control.name;
        break;
      }
      case 'left':
      case 'top':
        if (value === null) return fail('Enter a measurement, such as 2.5cm.');
        moveControl(app.design, control.name, key === 'left' ? value : control.left, key === 'top' ? value : control.top);
        break;
      case 'width':
      case 'height':
        if (value === null) return fail('Enter a measurement, such as 2.5cm.');
        resizeControl(app.design, control.name, key === 'width' ? value : control.width, key === 'height' ? value : control.height);
        break;
      case 'controlSource': {
        const text = String(value).trim();
        if (text.startsWith('=')) {
          const check = checkExpression(text, { leadingEquals: 'required' });
          if (!check.ok) return fail(check.message);
          control.controlSource = text;
        } else if (text === '') {
          control.controlSource = '';
        } else {
          const field = findField(recordSource, text);
          if (!field) return fail(`There's no field called ${text} in ${recordSource.name}. Choose a field from the list, or start an expression with =.`);
          control.controlSource = field.name;
        }
        break;
      }
      case 'rowSource': {
        const text = String(value).trim();
        const table = text === '' ? null : findTable(app.db, text);
        if (text !== '' && !table) return fail(`There's no table called ${text}. Choose a table from the list.`);
        setRowSource(control, table);
        break;
      }
      case 'defaultValue': {
        const text = String(value).trim();
        if (text !== '') {
          const check = checkExpression(text, { leadingEquals: 'optional' });
          if (!check.ok) return fail(check.message);
        }
        control.defaultValue = text;
        break;
      }
      case 'sourceObject': {
        const text = String(value).trim().replace(/^Table\./i, '');
        const table = text === '' ? null : findTable(app.db, text);
        if (text !== '' && !table) return fail(`There's no table called ${text}. Choose a table from the list.`);
        control.sourceObject = table ? table.name : '';
        break;
      }
      case 'linkMasterFields':
      case 'linkChildFields':
        // Access accepts any text here; a wrong name shows up in Form View.
        control[key] = String(value).split(';').map((part) => part.trim()).filter(Boolean).join(';');
        break;
      case 'tabIndex': {
        const number = Number.parseInt(value, 10);
        const ordered = app.design.controls.filter((c) => c.tabIndex !== undefined).sort((a, b) => a.tabIndex - b.tabIndex);
        if (!Number.isInteger(number) || number < 0 || number >= ordered.length) return fail(`Tab Index must be a whole number from 0 to ${ordered.length - 1}.`);
        const others = ordered.filter((c) => c !== control);
        others.splice(number, 0, control);
        others.forEach((c, i) => { c.tabIndex = i; });
        break;
      }
      default:
        target[key] = value;
    }
    commit();
    return null;
  }

  // Esc cancels a chosen tool. Ctrl+A on the canvas selects every control.
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && app.tool) {
      app.tool = null;
      render();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && app.view === 'design' && canvas.contains(event.target)) {
      event.preventDefault();
      selectMany(app.design.controls.map((c) => c.name), app.selected ?? undefined);
    }
  });

  render();
  return { render };
}
