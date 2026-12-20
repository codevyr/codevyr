import { describe, expect, it } from 'vitest';
import { isTextField, keepKeysInTextFields } from './text_field';

// The tests run without a DOM: an element is the part of it the predicate reads.
function element({
    tag = 'DIV',
    editable = false,
    inside = [] as string[],
} = {}): EventTarget {
    return {
        tagName: tag,
        isContentEditable: editable,
        closest: (selector: string) => (inside.includes(selector) ? {} : null),
    } as unknown as EventTarget;
}

describe('isTextField', () => {
    it('knows an input, a textarea and editable content', () => {
        expect(isTextField(element({ tag: 'INPUT' }))).toBe(true);
        expect(isTextField(element({ tag: 'TEXTAREA' }))).toBe(true);
        expect(isTextField(element({ editable: true }))).toBe(true);
    });

    it('knows any element inside a Monaco editor (EditContext takes text through a div)', () => {
        expect(isTextField(element({ inside: ['.monaco-editor'] }))).toBe(true);
    });

    it('is false for other elements, for the window and for no target', () => {
        expect(isTextField(element())).toBe(false);
        expect(isTextField(element({ tag: 'BUTTON' }))).toBe(false);
        expect(isTextField({} as EventTarget)).toBe(false);
        expect(isTextField(null)).toBe(false);
    });
});

describe('keepKeysInTextFields', () => {
    function stopped(key: string, target: EventTarget): boolean {
        let stop = false;
        keepKeysInTextFields({
            key,
            target,
            nativeEvent: { stopImmediatePropagation: () => { stop = true; } } as unknown as Event,
        });
        return stop;
    }

    it('keeps a key typed in a text field', () => {
        for (const key of ['a', ' ', 'Enter', 'Escape', 'ArrowDown', 'f']) {
            expect(stopped(key, element({ tag: 'INPUT' }))).toBe(true);
        }
    });

    it('lets the bare modifier keys pass', () => {
        for (const key of ['Shift', 'Control', 'Alt', 'Meta']) {
            expect(stopped(key, element({ tag: 'INPUT' }))).toBe(false);
        }
    });

    it('leaves a key outside a text field alone', () => {
        expect(stopped('v', element())).toBe(false);
        expect(stopped(' ', element({ tag: 'BUTTON' }))).toBe(false);
    });
});
