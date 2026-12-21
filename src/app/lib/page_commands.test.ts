import { describe, expect, it } from 'vitest';
import { pageCommand, pageCommandKeys, pageCommandLabel, type PageCommand } from './page_commands';

function press(key: string, mods: { ctrl?: boolean; meta?: boolean; alt?: boolean; shift?: boolean } = {}) {
    return {
        key,
        ctrlKey: mods.ctrl ?? false,
        metaKey: mods.meta ?? false,
        altKey: mods.alt ?? false,
        shiftKey: mods.shift ?? false,
    };
}

describe('pageCommand', () => {
    it('knows Ctrl+S and Ctrl+O, and Cmd+S and Cmd+O', () => {
        expect(pageCommand(press('s', { ctrl: true }))).toBe('save');
        expect(pageCommand(press('o', { ctrl: true }))).toBe('open');
        expect(pageCommand(press('s', { meta: true }))).toBe('save');
        expect(pageCommand(press('o', { meta: true }))).toBe('open');
    });

    it('knows the key with Caps Lock on', () => {
        expect(pageCommand(press('S', { ctrl: true }))).toBe('save');
    });

    it('is null for the letters alone: typed in a field they are text', () => {
        expect(pageCommand(press('s'))).toBeNull();
        expect(pageCommand(press('o'))).toBeNull();
    });

    it('is null with Shift or Alt held too', () => {
        expect(pageCommand(press('S', { ctrl: true, shift: true }))).toBeNull();
        expect(pageCommand(press('s', { ctrl: true, alt: true }))).toBeNull();
    });

    it('is null for the keys the fields keep: Ctrl+F, A, Enter, C, V, Z and the bare modifiers', () => {
        for (const key of ['f', 'a', 'Enter', 'c', 'v', 'z', 'Control', 'Meta']) {
            expect(pageCommand(press(key, { ctrl: true }))).toBeNull();
        }
    });
});

describe('pageCommandLabel', () => {
    it('is read from the same table', () => {
        expect(pageCommandLabel('save', false)).toBe('Ctrl+S');
        expect(pageCommandLabel('open', false)).toBe('Ctrl+O');
        expect(pageCommandLabel('save', true)).toBe('⌘S');
        expect(pageCommandLabel('open', true)).toBe('⌘O');
    });
});

describe('pageCommandKeys', () => {
    function domEvent(key: string, code: string, mods: Parameters<typeof press>[1] = {}, repeat = false) {
        const seen = { prevented: false, stopped: false };
        const event = {
            ...press(key, mods),
            code,
            repeat,
            preventDefault: () => { seen.prevented = true; },
            stopImmediatePropagation: () => { seen.stopped = true; },
        };
        return { event, seen };
    }

    function listeners() {
        const ran: PageCommand[] = [];
        return { ran, keys: pageCommandKeys((c) => ran.push(c)) };
    }

    it('runs a command once per press and takes its press and its release', () => {
        const { ran, keys } = listeners();
        const down = domEvent('s', 'KeyS', { ctrl: true });
        keys.keydown(down.event);
        expect(ran).toEqual(['save']);
        expect(down.seen).toEqual({ prevented: true, stopped: true });

        const up = domEvent('s', 'KeyS', { ctrl: true });
        keys.keyup(up.event);
        expect(up.seen.stopped).toBe(true);
    });

    it('takes the release also when Ctrl was let go first', () => {
        const { keys } = listeners();
        keys.keydown(domEvent('o', 'KeyO', { ctrl: true }).event);
        const up = domEvent('o', 'KeyO');
        keys.keyup(up.event);
        expect(up.seen.stopped).toBe(true);
    });

    it('does not run again for the presses a held key repeats', () => {
        const { ran, keys } = listeners();
        keys.keydown(domEvent('s', 'KeyS', { ctrl: true }).event);
        const repeated = domEvent('s', 'KeyS', { ctrl: true }, true);
        keys.keydown(repeated.event);
        expect(ran).toEqual(['save']);
        expect(repeated.seen).toEqual({ prevented: true, stopped: true });
    });

    it('leaves every other key alone, press and release', () => {
        const { ran, keys } = listeners();
        for (const [key, code, mods] of [
            ['s', 'KeyS', {}],
            ['f', 'KeyF', { ctrl: true }],
            ['Control', 'ControlLeft', { ctrl: true }],
        ] as const) {
            const down = domEvent(key, code, mods);
            keys.keydown(down.event);
            expect(down.seen).toEqual({ prevented: false, stopped: false });
            const up = domEvent(key, code, mods);
            keys.keyup(up.event);
            expect(up.seen.stopped).toBe(false);
        }
        expect(ran).toEqual([]);
    });

    it('a release lost to the file picker does not take the next release of the key', () => {
        const { keys } = listeners();
        keys.keydown(domEvent('s', 'KeyS', { ctrl: true }).event);
        // The picker had the focus: the release went to it. Then `s` is typed.
        keys.keydown(domEvent('s', 'KeyS').event);
        const up = domEvent('s', 'KeyS');
        keys.keyup(up.event);
        expect(up.seen.stopped).toBe(false);
    });
});
