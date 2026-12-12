// The app's own confirm / prompt dialogs (24 Nov 2026, components/Dialogs.tsx) replaced the browser's. For tests that used
// page.on('dialog', (d) => d.accept(text)): answers every in-app dialog the same way (types `answer` into a prompt, then OK).
export async function autoAccept(page, answer = '') {
  await page.evaluateOnNewDocument((text) => {
    const go = () => {
      const box = document.querySelector('[data-dialog]')
      if (!box || box.dataset.auto) return
      box.dataset.auto = '1'
      setTimeout(() => {
        const input = box.querySelector('[data-dialog-input]')
        if (input && text && !input.value) {
          const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
          Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, text)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        }
        setTimeout(() => box.querySelector('[data-dialog-ok]')?.click(), 50)
      }, 50)
    }
    new MutationObserver(go).observe(document, { childList: true, subtree: true })
  }, answer)
}
