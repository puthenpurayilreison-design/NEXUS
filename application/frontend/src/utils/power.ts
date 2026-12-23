/** Plugged in or on battery: on battery what only decorates rests sooner, and the small graphics card is asked for. */
interface Battery extends EventTarget { charging: boolean }

let battery = false;
/** Where nobody knows, it is plugged in. */
export const onBattery = (): boolean => battery;

if (typeof navigator !== 'undefined') {
  (navigator as { getBattery?: () => Promise<Battery> }).getBattery?.().then((b) => {
    const read = (): void => void (battery = !b.charging);
    read();
    b.addEventListener('chargingchange', read);
  }, () => undefined);
}

/** Which card a 3D picture asks for. In the window of NEXUS the whole page is already on the fast one when plugged in. */
export const cardWish = (): WebGLPowerPreference => (battery ? 'low-power' : 'high-performance');
