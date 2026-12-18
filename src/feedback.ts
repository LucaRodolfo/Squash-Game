import { version } from '../package.json';

const endpoint = 'https://bageled-feedback.bageled.workers.dev/reports';

export function installFeedback(context: () => string) {
  const dialog = document.createElement('dialog');
  dialog.id = 'feedback';
  dialog.setAttribute('aria-labelledby', 'feedback-title');
  dialog.innerHTML = `
    <form>
      <header><h2 id="feedback-title">Feedback</h2><button type="button" id="feedback-back">Back</button></header>
      <p class="note">Sent privately to the Bageled team · Version ${version}</p>
      <fieldset>
        <div class="row">
          <label>Type<select name="category"><option>Bug</option><option>Suggestion</option><option>Feedback</option></select></label>
          <label>Impact<select name="severity"><option>Minor</option><option>Major</option><option>Game breaking</option></select></label>
        </div>
        <label>Title<input type="text" name="title" maxlength="100" required placeholder="A short summary"></label>
        <label>Description<textarea name="description" rows="4" maxlength="2500" required></textarea></label>
        <label>Contact (optional)<input type="text" name="contact" maxlength="150" placeholder="Email or handle if you want a reply"></label>
        <label class="setting">Include game details<input type="checkbox" name="include"></label>
        <p class="note" id="feedback-details" hidden></p>
      </fieldset>
      <footer><span role="status"></span><button class="primary" type="submit">Send</button></footer>
    </form>`;
  document.body.appendChild(dialog);
  const form = dialog.querySelector('form')!;
  const fieldset = form.querySelector('fieldset')!;
  const category = form.querySelector<HTMLSelectElement>('[name=category]')!;
  const severity = form.querySelector<HTMLSelectElement>('[name=severity]')!;
  const description = form.querySelector('textarea')!;
  const include = form.querySelector<HTMLInputElement>('[name=include]')!;
  const details = form.querySelector<HTMLElement>('#feedback-details')!;
  const status = form.querySelector<HTMLElement>('[role=status]')!;
  const send = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const back = form.querySelector<HTMLButtonElement>('#feedback-back')!;
  const errors: string[] = [];
  window.addEventListener('error', e => {
    // Never send raw error messages, URLs or stack traces.
    errors.push(e.error instanceof Error ? e.error.name.slice(0, 35) : 'Script error');
    if (errors.length > 3) errors.shift();
  });
  let frames = 0, elapsed = 0, fps = 0;
  function refresh() {
    severity.parentElement!.hidden = category.value !== 'Bug';
    description.placeholder = category.value === 'Bug'
      ? 'What happened? What did you expect? How can we reproduce it?'
      : 'What would you like to share or change?';
    details.hidden = !include.checked;
  }
  function open() {
    if (dialog.open) return;
    if (!send.disabled) {
      status.textContent = '';
      details.textContent = [context(), fps ? fps + ' FPS' : '', navigator.userAgent.slice(0, 250),
        errors.length ? 'Recent errors: ' + errors.join(', ') : ''].filter(Boolean).join(' · ');
      refresh();
    }
    dialog.showModal();
  }
  category.onchange = include.onchange = refresh;
  back.onclick = () => dialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    if (send.disabled) return;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    if (!text('title') || !text('description')) {
      status.textContent = 'Enter a title and description.';
      return;
    }
    const payload = {
      category: category.value, title: text('title'), description: text('description'),
      severity: category.value === 'Bug' ? severity.value : null, contact: text('contact') || null,
      version, diagnostics: include.checked ? details.textContent : null,
    };
    fieldset.disabled = send.disabled = true;
    status.textContent = 'Sending…';
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(12000),
      });
      if (response.status === 429) { status.textContent = 'Too many reports. Wait a minute and retry.'; return; }
      if (response.status !== 201) throw new Error();
      form.reset();
      refresh();
      status.textContent = 'Sent. Thanks for helping improve Bageled!';
    } catch {
      status.textContent = 'Could not confirm delivery. Check your connection and retry.';
    } finally {
      fieldset.disabled = send.disabled = false;
    }
  };
  return {
    open, dialog,
    sample(ms: number) {
      elapsed += ms;
      frames++;
      if (elapsed >= 1000) {
        fps = Math.round(frames * 1000 / elapsed);
        frames = elapsed = 0;
      }
    },
  };
}
