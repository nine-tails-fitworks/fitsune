// What a visitor types or chooses before the scripts run. Svelte writes the value of the page over it, with `value={…}`,
// `checked={…}` and a bound select alike.
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const isTicked = (field: Field): field is HTMLInputElement => field.type === 'checkbox' || field.type === 'radio';
const chosen = (field: HTMLSelectElement) => [...field.options].map(({ selected }) => selected);
/** The value now, and the one it came with. As text, so that both can be compared. */
function valuesOf(field: Field): [now: string, given: string] {
  if (field instanceof HTMLSelectElement) {
    const given = [...field.options].map(({ defaultSelected }) => defaultSelected);
    // Without a choice in the page the browser takes the first one.
    if (!field.multiple && !given.includes(true)) given[[...field.options].findIndex(({ disabled }) => !disabled)] = true;
    return [String(chosen(field)), String(given)];
  }
  return isTicked(field) ? [String(field.checked), String(field.defaultChecked)] : [field.value, field.defaultValue];
}

/** Called before the page comes to life. What it gives back puts everything in again that was written over, and tells the page. */
export function keepTyped(): () => void {
  // After a reload or on the way back the browser itself fills in what stood there, and that can be older than what is stored.
  // shortcut: what is typed early after a reload is lost, take the events of the visitor from a script in the head if that matters.
  const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  if (entry?.type !== 'navigate') return () => {};
  return keep((field) => {
    const [now, given] = valuesOf(field);
    return now !== given;
  });
}

const touched = new WeakSet<EventTarget>();
/** For every `input` event of the page. */
export const touch = ({ target }: Event): void => void (target && touched.add(target));
/** Like keepTyped, when the data of a page comes anew by itself: the first time after the start Svelte writes every value again. */
export const keepTouched = (): (() => void) => keep((field) => touched.has(field));

function keep(which: (field: Field) => boolean): () => void {
  const kept = [...document.querySelectorAll<Field>('input:not([type=hidden], [type=file]), textarea, select')].filter(which).map((field) => {
    const [now] = valuesOf(field);
    const { value } = field;
    const options = field instanceof HTMLSelectElement ? chosen(field) : [];
    return () => {
      if (!field.isConnected || valuesOf(field)[0] === now) return;
      if (field instanceof HTMLSelectElement) options.forEach((selected, i) => field.options[i] && (field.options[i].selected = selected));
      else if (isTicked(field)) field.checked = now === 'true';
      else field.value = value;
      for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }));
    };
  });
  return () => kept.forEach((putBack) => putBack());
}
