// Keep the logical invoker when a drawer or menu closes while opening another
// dialog. Weak keys let closed, unmounted dialog layers be collected normally.
export const dialogReturnTargets = new WeakMap<HTMLElement, HTMLElement[]>()
