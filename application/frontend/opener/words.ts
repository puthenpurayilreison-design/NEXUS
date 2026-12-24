/** The pages that receive a file speak the language of the browser: Italian or English. */
export const italian = navigator.language.toLowerCase().startsWith('it');
export const words = (en: string, it: string): string => (italian ? it : en);
