/** Virus Total: the twenty kinds of bad things, each with its picture and one sentence that a person understands. */
import { Biohazard, Bot, CloudDownload, DoorOpen, Eraser, Eye, FileSpreadsheet, Ghost, Gift, HardDrive, Keyboard, LockKeyhole, Megaphone, PackageOpen, PackageX, Pickaxe, ScreenShare, Sprout, VenetianMask, Worm, type LucideIcon } from 'lucide-react';

export type Threat = 'ransomware' | 'miner' | 'keylogger' | 'stealer' | 'rat' | 'bootkit' | 'rootkit' | 'wiper' | 'worm' | 'bot' | 'scareware' | 'macro' | 'dropper' | 'downloader' | 'spyware' | 'backdoor' | 'adware' | 'unwanted' | 'virus' | 'trojan';
export const THREATS: Record<Threat, { name: string; text: string; icon: LucideIcon }> = {
  virus: { name: 'Virus', text: 'It writes itself into other programs, and goes on from there.', icon: Biohazard },
  worm: { name: 'Worm', text: 'It copies itself to other computers and USB sticks, without anybody opening it.', icon: Worm },
  trojan: { name: 'Trojan', text: 'It looks like something useful, and does something else behind your back.', icon: Gift },
  ransomware: { name: 'Ransomware', text: 'It locks your files and asks for money to give them back.', icon: LockKeyhole },
  spyware: { name: 'Spyware', text: 'It watches what you do and tells somebody.', icon: Eye },
  keylogger: { name: 'Keylogger', text: 'It writes down every key you press, passwords too.', icon: Keyboard },
  stealer: { name: 'Infostealer', text: 'It takes the passwords, cookies and wallets that are saved here.', icon: VenetianMask },
  adware: { name: 'Adware', text: 'It fills the computer with advertising. A nuisance more than a danger.', icon: Megaphone },
  rootkit: { name: 'Rootkit', text: 'It hides deep in Windows, so that nobody sees it.', icon: Sprout },
  backdoor: { name: 'Backdoor', text: 'It leaves a door open for somebody to come in later.', icon: DoorOpen },
  rat: { name: 'Remote access trojan', text: 'Somebody far away can see your screen and steer this computer.', icon: ScreenShare },
  dropper: { name: 'Dropper', text: 'It carries another bad program inside and puts it in its place.', icon: PackageOpen },
  downloader: { name: 'Downloader', text: 'It takes other bad programs from the internet and starts them.', icon: CloudDownload },
  miner: { name: 'Coin miner', text: 'It uses your processor and graphics card to earn money for somebody.', icon: Pickaxe },
  wiper: { name: 'Wiper', text: 'It destroys your files. There is no way back.', icon: Eraser },
  bot: { name: 'Bot', text: 'It makes this computer one of thousands that somebody commands.', icon: Bot },
  macro: { name: 'Macro malware', text: 'It hides in a document and starts when you allow its macros.', icon: FileSpreadsheet },
  bootkit: { name: 'Bootkit', text: 'It starts before Windows does, where no antivirus is awake yet.', icon: HardDrive },
  scareware: { name: 'Scareware', text: 'It pretends to find viruses, so that you pay for a cure.', icon: Ghost },
  unwanted: { name: 'Unwanted program', text: 'Not a virus. It comes along with others, or can be misused.', icon: PackageX },
};
