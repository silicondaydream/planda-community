/**
 * Sharing, iPhone first: the system share sheet (Messages, AirDrop, Mail…) where there
 * is one, and the clipboard where there isn't.
 */

export type ShareResult = 'shared' | 'copied' | 'canceled' | 'failed';

export async function shareLink({ title, text, url }: { title?: string; text?: string; url: string }): Promise<ShareResult> {
  const data = { title, text, url };
  if (typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare(data))) {
    try {
      await navigator.share(data);
      return 'shared';
    } catch (error) {
      if ((error as Error).name === 'AbortError') return 'canceled';
      // Not allowed here (no tap, an iframe): fall through to copying.
    }
  }
  return (await copyText(url)) ? 'copied' : 'failed';
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older Safari: a hidden field and execCommand.
    const field = Object.assign(document.createElement('textarea'), { value: text });
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
    document.body.append(field);
    field.select();
    const ok = document.execCommand('copy');
    field.remove();
    return ok;
  }
}

/** What to tell someone after a share. Nothing for a canceled sheet. */
export const shareMessage = (result: ShareResult, what = 'Link') =>
  result === 'copied' ? `${what} copied.` : result === 'failed' ? 'Couldn’t share that here.' : '';
