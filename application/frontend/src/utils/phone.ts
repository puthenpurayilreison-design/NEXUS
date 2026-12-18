/** NEXUS opened from a phone, through the address of the computer on the Wi-Fi,
 *  and not inside its own window on the computer. */
export const onPhone = typeof location !== 'undefined' && !['127.0.0.1', 'localhost', '[::1]', 'tauri.localhost', ''].includes(location.hostname);

/** iPhone or iPad Safari, also the iPad that says it is a Mac. */
export const onIos = typeof navigator !== 'undefined' && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
