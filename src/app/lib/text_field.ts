/**
 * A key typed in a text field stays in the text field; the page's commands
 * run from any focus.
 *
 * The graph library and the app listen for keys on the whole document; each
 * key typed in a text field is the field's, so none of them may act on it.
 * The bare modifier keys (Shift, Control, Alt, Meta) pass: the graph reads
 * them for what the mouse does while they are held (Shift adds to the
 * selection, Ctrl selects by dragging), wherever the focus is.
 *
 * The page's commands (Ctrl+S saves the query to a file, Ctrl+O opens one)
 * are not typed into anything: they are the page's wherever the focus is, a
 * text field or not. `page_commands.ts` is the one answer to which keys they
 * are; it takes their press and release on the window in the capture phase,
 * before any field, editor or graph listener, so they never reach a field.
 *
 * Two pieces carry the first half:
 *
 * - `isTextField` is the one answer to "does this key go to a text field".
 *   Every app listener that acts on a key asks it.
 * - `keepKeysInTextFields` stops the key on its way out of the field. It is a
 *   React handler on the page's outermost element (`page.tsx`), so it runs
 *   after the field's own handlers (Enter and Escape in the graph search) and
 *   before every listener outside: React dispatches from the one listener it
 *   adds to the document when the page starts, before any component adds its
 *   own, and `stopImmediatePropagation` there also stops the listeners the
 *   graph library adds to the document later and the app's on the window.
 *   Monaco's editors keep their keys at their own container
 *   (`editor_keys.ts`), since Monaco dispatches its shortcuts from there.
 *
 * Both the press and the release are stopped, so no listener outside sees
 * half of a key. The graph library acts on a key in an input while a modifier
 * is held and decides the press and the release separately: of a chord typed
 * there (Ctrl+A) it saw both presses and one release, kept Control as held,
 * and Shift+click no longer added to the selection.
 */
export const MODIFIER_KEYS: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'Meta']);

/** Whether a key event with this target goes to a text field. */
export function isTextField(target: EventTarget | null): boolean {
    if (!target || typeof (target as Element).closest !== 'function') {
        return false;
    }
    const el = target as HTMLElement;
    return (
        el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' ||
        el.isContentEditable === true ||
        el.closest('.monaco-editor') !== null
    );
}

/** The part of a React keyboard event this needs. */
interface KeyEventWithNative {
    key: string;
    target: EventTarget | null;
    nativeEvent: Event;
}

/** Stops a key typed in a text field from reaching the listeners outside the page. */
export function keepKeysInTextFields(event: KeyEventWithNative) {
    if (isTextField(event.target) && !MODIFIER_KEYS.has(event.key)) {
        event.nativeEvent.stopImmediatePropagation();
    }
}
