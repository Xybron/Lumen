interface Hints { model?: string; platformVersion?: string }
interface Agent { getHighEntropyValues(names: string[]): Promise<Hints> }
/** `android` is Android's own version, 0 elsewhere. Chrome's version says nothing about it. */
export interface Device { name: string; android: number }

/** What the person at the computer sees beside a name, so that two phones can be told apart. */
export async function lookAtDevice(): Promise<Device> {
  const { userAgent, platform, maxTouchPoints } = navigator, is = (name: RegExp) => name.test(userAgent);
  if (is(/iPhone|iPod/)) return { name: 'iPhone', android: 0 };
  // An iPad says it is a Mac, but no Mac has a touch screen.
  if (is(/iPad/) || platform === 'MacIntel' && maxTouchPoints > 1) return { name: 'iPad', android: 0 };
  if (is(/Android/)) {
    const agent = (navigator as Navigator & { userAgentData?: Agent }).userAgentData;
    const hints = await agent?.getHighEntropyValues(['model', 'platformVersion']).catch(() => undefined);
    return { name: hints?.model || 'Android phone', android: Number.parseInt(hints?.platformVersion ?? '', 10) || 0 };
  }
  return { name: is(/Macintosh/) ? 'Mac' : is(/Windows/) ? 'Windows' : is(/Linux|CrOS/) ? 'Linux' : 'Phone', android: 0 };
}
