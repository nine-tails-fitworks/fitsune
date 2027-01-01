// The button that asks is the one that does it, so that the focus stays there. A double click comes sooner than this.
const SURE_MS = 1000;
/** Whether somebody has been asked and has had the time to read it. */
export const isSure = (form: FormData) => {
  const asked = Number(form.get('sure'));
  return asked > 0 && Date.now() - asked >= SURE_MS;
};
