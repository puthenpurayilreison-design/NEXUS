/**
 * Things one can do, each a part of some tool: found with Ctrl+K by what somebody would call them, in English and in Italian
 * ("firmare un pdf", "togli lo sfondo", "spegni il computer quando hai finito"). The intent is the one the page already knows.
 */
import type { ModuleId } from '../types/nexus';

export interface Deed { id: string; title: string; note: string; words: string; module: ModuleId; intent: string }
const d = (id: string, module: ModuleId, intent: string, title: string, note: string, words: string): Deed => ({ id, module, intent, title, note, words });

export const DEEDS: Deed[] = [
  d('pdf-join', 'images-pdf', 'merge-split', 'Join or cut a PDF', 'Several files become one, or one becomes several', 'merge split combine pages unire unisci dividi separa taglia pagine insieme documento'),
  d('pdf-sign', 'images-pdf', 'write', 'Sign or fill in a PDF', 'Your signature, words, ticks', 'signature form write firma compila modulo scrivi documento'),
  d('pdf-small', 'images-pdf', 'compress', 'Make a PDF smaller', 'Light enough to send', 'compress reduce size small rimpicciolisci comprimi riduci peso piccolo leggero documento'),
  d('pdf-from', 'images-pdf', 'images-to-pdf', 'Make a PDF from pictures', 'A page for every photo', 'photos images scan foto immagini scansione crea documento'),
  d('pdf-out', 'images-pdf', 'pdf-to-images', 'Make pictures of a PDF', 'PNG or JPG, page by page', 'export convert jpg png foto immagini converti documento'),
  d('pdf-numbers', 'images-pdf', 'numbers', 'Number the pages of a PDF', 'With words above or below', 'page numbers header footer numera numeri pagine intestazione documento'),
  d('pdf-lock', 'images-pdf', 'lock', 'Put a password on a PDF', 'Or take one off that you know', 'protect unlock encrypt proteggi togli sblocca cifra documento'),
  d('pdf-mark', 'images-pdf', 'watermark-clean', 'Put a watermark on a PDF', 'And take out who made it', 'stamp metadata filigrana timbro documento'),
  d('pdf-find', 'images-pdf', 'searchable', 'Make a scan searchable', 'Its words can be found and copied', 'ocr text recognize testo riconosci cerca scansione pdf documento'),
  d('photo-edit', 'imgworkshop', 'photo', 'Edit a photo', 'Light, colour, crop, straighten', 'picture image filter brightness rotate crop straighten foto immagine modifica ritaglia filtro luminosità ruota raddrizza'),
  d('photo-cut', 'imgworkshop', 'cut', 'Remove the background of a photo', 'Here on this computer', 'picture image transparent cutout foto immagine sfondo togli rimuovi scontorna trasparente'),
  d('photo-poster', 'imgworkshop', 'poster', 'Make a poster', 'From a template or from nothing', 'flyer card design locandina volantino manifesto crea grafica'),
  d('zip-out', 'compressor', 'unpack', 'Unpack an archive', 'ZIP, 7Z, RAR, TAR: all of it or a few files', 'extract unzip open rar 7z zip estrai decomprimi scompatta apri archivio'),
  d('zip-in', 'compressor', 'zip', 'Pack files into a ZIP', 'A folder stays a folder', 'archive compress folder comprimi crea archivio cartella impacchetta'),
  d('fit', 'compressor', 'fit', 'Make a file fit a size', 'At most 8, 20 or 64 MB, for Discord, mail, WhatsApp', 'smaller video discord whatsapp email limit megabyte piccolo rimpicciolisci riduci peso massimo'),
  d('mp3', 'converter', 'mp3', 'Take the sound out of a video', 'As an MP3', 'audio mp3 extract film movie music song estrai suono musica canzone converti'),
  d('clean-tidy', 'cleaner', 'tidy', 'Put a folder in order', 'Its files go into folders by kind, by date or as you like', 'sort organize files desktop downloads ordina riordina sistema cartella disordine'),
  d('clean-rename', 'cleaner', 'rename', 'Rename many files', 'All at once, with a look before', 'batch names rinomina nomi tanti insieme'),
  d('clean-xray', 'cleaner', 'xray', 'See what fills the disk', 'The heaviest folders and files', 'space large big storage spazio pieno pesanti grandi occupa'),
  d('clean-twins', 'cleaner', 'duplicates', 'Find the same file twice', 'And keep one of them', 'duplicates copies doppioni duplicati copie uguali trova'),
  d('pc-net', 'analyzer', 'internet', 'Measure the speed of the internet', 'Down, up, and how long an answer takes', 'speedtest test connection line wifi velocità connessione linea misura'),
  d('pc-health', 'analyzer', 'health', 'See how the computer is', 'Disks, battery, updates, protection', 'health check problems salute stato batteria disco controlla problemi'),
  d('pc-start', 'analyzer', 'startup', 'What starts with Windows', 'And what need not', 'autostart boot programs avvio programmi partono automatico'),
  d('pc-live', 'analyzer', 'live', 'What uses the computer now', 'Program by program', 'task manager cpu ram slow processes lento processi consuma memoria'),
  d('virus-file', 'virus', 'file', 'Check a file for viruses', 'Or a whole folder, before you open it', 'virus trojan malware antivirus scan miner controlla file sicuro pericoloso scansiona'),
  d('virus-pc', 'virus', 'pc', 'Look for viruses on this PC', 'Where viruses, trojans and miners hide', 'virus trojan malware antivirus scan miner bitcoin controlla computer scansione nascosti'),
  d('safe-lock', 'security', 'lock', 'Lock files with a password', 'Or open what was locked', 'encrypt protect unlock cifra proteggi blocca sblocca'),
  d('safe-data', 'security', 'data', 'See what a file says about you', 'Place, camera, names, dates', 'metadata exif location gps metadati posizione dati foto'),
  d('safe-clean', 'security', 'clean', 'Take the private details out of a file', 'Before you send it', 'metadata exif remove scrub metadati togli pulisci privacy dati'),
  d('safe-ai', 'security', 'check', 'See if an AI made it', 'A text, a picture or code', 'artificial detector chatgpt generated intelligenza artificiale scritto riconosci'),
  d('safe-hide', 'security', 'hide', 'Black out private data in a document', 'So that nobody can bring it back', 'redact censor cover nascondi oscura censura copri dati privati'),
  d('safe-take', 'security', 'take', 'Take text, tables and pictures out of a file or a page', 'Everything in it, sorted', 'extract scrape website estrai testo tabelle immagini sito'),
  d('send-near', 'transfers', 'nearby', 'Send files to a phone nearby', 'On the same Wi-Fi, without the internet', 'share iphone android manda invia telefono vicino condividi'),
  d('qr-read', 'qr', 'scan', 'Read a QR code or a bar code', 'From a picture, the camera or the screen', 'scan leggi scansiona codice barre'),
  d('qr-many', 'qr', 'many', 'Make many codes at once', 'On sheets of labels', 'labels batch etichette tanti stampa codici fogli'),
  d('ai-study', 'ai', 'study', 'Study with questions', 'From your notes, with NEXUS as the teacher', 'learn test flashcards school studia studiare scuola verifica interrogazione ripassa domande'),
  d('count-dates', 'count', 'dates', 'Take dates from a calendar', 'Or birthdays from your contacts', 'import ics birthdays contacts importa compleanni contatti calendario date'),
  d('set-copy', 'settings', 'copies', 'Make a copy of everything in NEXUS', 'And put it back, here or on another computer', 'backup restore export save copia salva ripristina esporta sicurezza'),
  d('set-smooth', 'settings', 'smooth', 'Test how smooth NEXUS is', 'It counts the pictures your screen shows', 'fps hz lag stutter fluido fluidità scatti prova lento'),
  d('set-phone', 'settings', 'phone', 'Use NEXUS from the phone', 'On the same Wi-Fi', 'iphone android mobile usa telefono cellulare'),
  d('set-keys', 'settings', 'app', 'Open NEXUS from any program', 'With a few keys', 'hotkey shortcut global scorciatoia tasti apri'),
  d('set-off', 'settings', 'app', 'Turn the computer off when everything is finished', 'Or let it sleep', 'shutdown sleep hibernate spegni computer finito sospendi iberna dorme'),
  d('set-look', 'settings', 'look', 'Change the theme and the colours', 'Four themes, light and dark', 'appearance theme accent tema colori aspetto scuro chiaro cambia'),
];

/** Words that say nothing about what is wanted. */
const EMPTY = new Set('se ha has whether a an the my of to in on for with from at how do i can you want and or is it this that un uno una il lo la i gli le l di da del dello della dei delle dal dalla al allo alla ai alle in nel nella con per su sul e o ed mi mio mia miei mie come si vorrei voglio devo posso fare fai quando hai ho questo questa che all dell nell sull dall cosa quale quali quanto quanti quante tutto tutti tutte tutta due tre piu meno file files under some every'.split(' '));
const plain = (t: string): string => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** "firmare" finds "firma", "unisco" finds "unisci": the end of a verb says who, not what. */
const like = (w: string, x: string): boolean => x.startsWith(w) || (w.length >= 5 && x.startsWith(w.slice(0, Math.max(4, w.length - 3)))) || (x.length >= 3 && w.length - x.length <= 3 && w.startsWith(x));

const known = DEEDS.map((deed) => ({ deed, words: plain(`${deed.title} ${deed.words}`).split(/[^a-z0-9]+/).filter((w) => w && !EMPTY.has(w)) }));

/** What fits the words that mean something, the closest first. Of three or more, one may be left over: people say more than they need. */
export function deedsFor(query: string, most = 5): Deed[] {
  const asked = plain(query).split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !EMPTY.has(w));
  if (!asked.length || (asked.join('').length < 3 && !known.some((k) => k.words.includes(asked[0])))) return [];
  return known
    .map(({ deed, words }) => ({ deed, points: asked.map((w) => (words.includes(w) ? 2 : words.some((x) => like(w, x)) ? 1 : 0)) }))
    .filter((x) => x.points.filter((p) => p > 0).length >= Math.max(Math.min(2, asked.length), asked.length - 1))
    .map((x) => ({ deed: x.deed, sum: x.points.reduce<number>((a, b) => a + b, 0) }))
    .sort((a, b) => b.sum - a.sum)
    .slice(0, most)
    .map((x) => x.deed);
}
