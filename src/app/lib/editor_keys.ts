import { MODIFIER_KEYS } from './text_field';

/**
 * A key typed in an editor stays in the editor.
 *
 * The graph library and the app listen for keys on the whole document: Space
 * pans the graph, `v` and `h` choose its mode. Each of them leaves a key
 * alone when it goes to a text field, and each decides that by the element's
 * tag (`input`, `textarea`) or `contenteditable`. Monaco in Chromium takes
 * its text through the EditContext API, where the focused element is a plain
 * `div`: none of them knew it as a text field, so a typed Space was taken by
 * the graph and never reached the text.
 *
 * So the editor says it itself: a key event that starts inside it does not
 * travel further up. The modifier keys alone do, because the graph reads them
 * for what the mouse does while they are held (Shift adds to the selection,
 * Ctrl selects by dragging) wherever the focus is.
 *
 * Both the press and the release are kept, so no listener outside sees half
 * of a key. (The graph library's own opt-out, the `nokey` class, lets the
 * press of a chord through and drops one release: after Ctrl+Enter in the
 * editor it counts a key as still held and Shift+click stops adding.)
 *
 * The same law holds for every other text field of the app, and the page's
 * commands (Ctrl+S, Ctrl+O) run from the editor as from any focus: they are
 * taken on the window before the editor sees them. See `text_field.ts`.
 */

function keepInside(event: KeyboardEvent) {
    if (!MODIFIER_KEYS.has(event.key)) {
        event.stopPropagation();
    }
}

/** The part of a Monaco editor this needs. */
interface EditorWithContainer {
    getContainerDomNode(): HTMLElement;
}

/**
 * Keeps the keys typed in `editor` from the listeners outside it.
 *
 * The listeners sit on the editor's container, the element Monaco itself
 * dispatches its keyboard shortcuts from: one level further in and Ctrl+Enter
 * would no longer run the query.
 */
export function keepKeysInEditor(editor: EditorWithContainer) {
    const container = editor.getContainerDomNode();
    container.addEventListener('keydown', keepInside);
    container.addEventListener('keyup', keepInside);
}
