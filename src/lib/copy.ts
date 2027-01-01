/**
 * Copies a text, and says whether that worked. Some browsers refuse navigator.clipboard, and without HTTPS, as in a private network, there
 * is none. The old command needs no permission, only a click.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    let isWritten = false;
    const write = (event: ClipboardEvent) => {
      if (!event.clipboardData) return;
      event.clipboardData.setData('text/plain', text);
      event.preventDefault();
      event.stopImmediatePropagation();
      isWritten = true;
    };
    addEventListener('copy', write, true);
    try {
      return document.execCommand('copy') && isWritten;
    } catch {
      return false;
    } finally {
      removeEventListener('copy', write, true);
    }
  }
}
