/**
 * The words of NEXUS are English, and so are the names of days and months: with the language of
 * the system one line said "Changed on 23 dicembre" and the next "Changed on 23 December".
 * The hours stay as the system counts them, 15:04 or 3:04 PM.
 */
export const LANG = /^h1[12]$/.test(new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle ?? '') ? 'en-US' : 'en-GB';
/** For what NEXUS writes into the person's own things (a folder in Downloads, the words of a new poster) the language of the computer counts. */
export const ITALIAN = /^it\b/i.test(navigator.language);
