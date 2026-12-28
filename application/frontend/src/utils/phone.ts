/** NEXUS opened from a phone, through the address of the computer on the Wi-Fi,
 *  and not inside its own window on the computer. */
export const onPhone = typeof location !== 'undefined' && !['127.0.0.1', 'localhost', '[::1]', ''].includes(location.hostname);

