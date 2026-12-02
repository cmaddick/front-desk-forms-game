// Small helpers for building the page without a framework.

/**
 * Make an element.
 *   h('button', { class: 'primary', onclick: go, attrs: { 'aria-label': 'Start' } }, 'Start')
 * Props: class, text, attrs (set as attributes), dataset, style (an object), and
 * any other key is set as a property (on... keys become event listeners).
 * Children can be strings, elements, arrays, or null/false (skipped).
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = Array.isArray(value) ? value.filter(Boolean).join(' ') : value;
    else if (key === 'text') el.textContent = value;
    else if (key === 'attrs') for (const [name, v] of Object.entries(value)) { if (v !== null && v !== undefined && v !== false) el.setAttribute(name, v === true ? '' : String(v)); }
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'style') Object.assign(el.style, value);
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else el[key] = value;
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : String(child));
  }
}

/** Remove everything inside an element, then add new children. */
export function replaceChildren(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

/** Wait a number of milliseconds (0 still lets the page redraw). */
export function wait(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

/** True if the person has asked their computer to reduce motion. */
export function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/** Units: designs are stored in pixels; the Property Sheet shows centimetres, as Access does. */
export const PX_PER_CM = 37.8;
export const toCm = (px) => `${(px / PX_PER_CM).toFixed(2)}cm`;
export function fromCm(text) {
  const number = Number.parseFloat(String(text).replace(/cm\s*$/i, ''));
  return Number.isFinite(number) ? Math.round(number * PX_PER_CM) : null;
}

/** Split CamelCase for screen text: "MembershipTypeID" -> "Membership Type ID". */
export function spaced(name) {
  return String(name).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
}
