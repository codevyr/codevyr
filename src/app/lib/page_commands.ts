/**
 * The commands of the page: the keys that act on the whole page wherever the
 * focus is (the query editor, the graph's search field, the code viewer, the
 * report, the graph). This table is the one answer to "is this key a command
 * of the page", and the menu's shortcut labels are read from it.
 *
 * The law of the keys (`text_field.ts`): a key typed in a text field stays in
 * the field; the page's commands run from any focus.
 *
 * A command's press is the page's alone: `pageCommandKeys` takes it on the
 * window in the capture phase, the first listener any key event reaches, so
 * no editor, field or graph listener sees it and the browser's own action
 * for the key (Save page as, Open file) does not run. Its release is taken
 * the same way, so no listener outside sees half of the key: the graph
 * library decides the press and the release of a key separately.
 */

export type PageCommand = 'save' | 'open';

/** Each command's key, typed together with Ctrl (Cmd on a Mac) and nothing else. */
export const PAGE_COMMAND_KEYS: Readonly<Record<PageCommand, string>> = {
    save: 's',
    open: 'o',
};

/** The part of a key event this reads. */
export interface CommandKeyEvent {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
}

/** The command of the page this key press is, or null. */
export function pageCommand(event: CommandKeyEvent): PageCommand | null {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
        return null;
    }
    const key = event.key.toLowerCase();
    for (const command of Object.keys(PAGE_COMMAND_KEYS) as PageCommand[]) {
        if (PAGE_COMMAND_KEYS[command] === key) {
            return command;
        }
    }
    return null;
}

/** The label of a command's shortcut, as the menu shows it. */
export function pageCommandLabel(command: PageCommand, mac: boolean): string {
    return `${mac ? '⌘' : 'Ctrl+'}${PAGE_COMMAND_KEYS[command].toUpperCase()}`;
}

/** The part of a DOM key event the listener needs. */
interface DomKeyEvent extends CommandKeyEvent {
    code: string;
    repeat: boolean;
    preventDefault(): void;
    stopImmediatePropagation(): void;
}

/**
 * The window's capture-phase listeners for the page's commands.
 *
 * `keydown` runs `run(command)` once for a command's press (not again for
 * the presses a held key repeats); `keyup` takes the
 * release of a key whose last press was a command. A press that was not a
 * command clears its key, so a release lost to a dialog the command opened
 * (the file picker) does not take the next release of that key.
 */
export function pageCommandKeys(run: (command: PageCommand) => void) {
    const taken = new Set<string>();
    return {
        keydown(event: DomKeyEvent) {
            const command = pageCommand(event);
            if (command === null) {
                taken.delete(event.code);
                return;
            }
            event.preventDefault();
            event.stopImmediatePropagation();
            taken.add(event.code);
            if (!event.repeat) {
                run(command);
            }
        },
        keyup(event: DomKeyEvent) {
            if (taken.delete(event.code)) {
                event.stopImmediatePropagation();
            }
        },
    };
}
