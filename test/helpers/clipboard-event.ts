/**
 * A stand-in for the browser's clipboard event, shared by the tests of the
 * copy, cut, and paste hooks. It hands out `text` as the clipboard's plain
 * text, and records what a hook writes back (`written`) and whether the hook
 * took the event over (`defaultPrevented`).
 *
 * `target` is the page element the event was fired at; the hooks fall back to
 * the focused element when there is none.
 */
export function clipboardEvent(text = "", target?: unknown) {
    const event = {
        target,
        written: {} as Record<string, string>,
        defaultPrevented: false,
        clipboardData: {
            types: ["text/plain"],
            getData: (type: string) => (type === "text/plain" ? text : ""),
            setData: (type: string, value: string) => {
                event.written[type] = value;
            },
        },
        preventDefault() {
            event.defaultPrevented = true;
        },
        stopPropagation() {},
    };
    return event;
}
