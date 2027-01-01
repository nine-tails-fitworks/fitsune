/** Whether a click on a link stays on this page. With a key held it opens another tab, and nothing changes here. */
export const isPlain = ({ ctrlKey, metaKey, shiftKey, altKey }: MouseEvent): boolean => !(ctrlKey || metaKey || shiftKey || altKey);
