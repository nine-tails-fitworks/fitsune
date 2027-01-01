import { globSync, readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';

// Gives back what would be called when the form is sent.
vi.mock('$app/forms', () => ({ enhance: (submit: unknown) => submit }));
const { enhance, sendAgain, sendOnce } = await import('../src/lib/forms.ts');
afterEach(() => (vi.useRealTimers(), sendAgain()));

test('every form that stays on its page is sent through the block against double clicks', () => {
  const pages = globSync('src/**/*.svelte').map((file) => ({ file, text: readFileSync(file, 'utf8') }));
  const using = pages.filter(({ text }) => text.includes('{@attach enhance('));
  expect(using.length).toBeGreaterThanOrEqual(11);
  for (const { file, text } of using) expect(text, file).toMatch(/import \{ enhance \} from '[./]+(lib\/)?forms\.ts'/);
  for (const { file, text } of pages) expect(text, file).not.toMatch(/import[^;]*\benhance\b[^;]*'\$app\/forms'/);
});

test('the same is not sent twice, also when the page attaches the form anew before the answer is there', async () => {
  const [formElement, submitter] = [{}, {}];
  const send = async (name: string) => {
    const cancel = vi.fn();
    const formData = new FormData();
    formData.set('name', name);
    const submit = enhance() as unknown as (input: object) => Promise<((answer: object) => Promise<void>) | undefined>;
    const answered = await submit({ formElement, submitter, formData, cancel });
    return { isSent: cancel.mock.calls.length === 0, answer: () => answered!({ update: () => {} }) };
  };
  const first = await send('Rifter');
  expect(first.isSent).toBe(true);
  expect((await send('Rifter')).isSent).toBe(false);
  const other = await send('Punisher');
  expect(other.isSent).toBe(true);
  await first.answer();
  expect((await send('Punisher')).isSent).toBe(false);
  await other.answer();
  expect((await send('Punisher')).isSent).toBe(true);
});

/** Whether the browser may send it. */
const goes = (form: object, submitter: object | null = null) => {
  let sends = true;
  sendOnce({ target: form, submitter, defaultPrevented: false, preventDefault: () => (sends = false) } as unknown as SubmitEvent);
  return sends;
};

test('a form that loads the next page is sent once with each button, until the browser brings the page back', () => {
  const [form, save, publish] = [{ method: 'post' }, { formMethod: '' }, { formMethod: '' }];
  expect([goes(form, save), goes(form, save), goes(form, publish), goes(form), goes(form)]).toEqual([true, false, true, true, false]);
  sendAgain();
  expect(goes(form, save)).toBe(true);
  // A search may be sent as often as somebody likes.
  const search = { method: 'get' };
  expect([goes(search), goes(search)]).toEqual([true, true]);
});

test('if the next page never comes the block ends, and an old one ends no newer one', () => {
  vi.useFakeTimers();
  const form = { method: 'post' };
  expect(goes(form)).toBe(true);
  vi.advanceTimersByTime(20_000);
  sendAgain();
  expect(goes(form)).toBe(true);
  vi.advanceTimersByTime(15_000);
  expect(goes(form)).toBe(false);
  vi.advanceTimersByTime(15_000);
  expect(goes(form)).toBe(true);
});
