/** The pages of NEXUS as they ship: the sidebar, search and the phone bar read this list.
 *  Your own order and names (Settings › Sidebar) are applied on top: types/sidebar.ts. */
import { ArrowDownToLine, Bot, Cpu, Globe, Home, Hourglass, Layers, Lock, Mail, Minimize2, QrCode, RefreshCw, Send, Settings, WandSparkles, ShieldCheck, Bug, Smartphone, Sparkles, Tv } from 'lucide-react';
import type { NavGroupKey, SidebarNavItemSpec } from './components/SidebarNav';

// Definitive sidebar hierarchy (user-mandated): 10 primary modules always
// visible, 4 secondary modules inside the expandable OTHER section.
// HOME keeps its route/id but is presented by the brand button (group
// r37: HOME is rendered as the very first navigation item (top of the
// sidebar, below the brand header) via SidebarNav's homeItem prop).
export const NAV_ITEMS: readonly SidebarNavItemSpec[] = [
  { id: 'home', label: 'Home', subtitle: 'Overview', group: 'Home', icon: Home },
  { id: 'ai', label: 'AI', subtitle: 'Runs on this computer', group: 'Core & Intelligence', icon: Bot },
  { id: 'analyzer', label: 'PC Analyzer', subtitle: 'Hardware and performance', group: 'Core & Intelligence', icon: Cpu },
  { id: 'count', label: 'NX COUNT', subtitle: 'Countdowns to your moments', group: 'Core & Intelligence', icon: Hourglass },
  { id: 'media', label: 'Media Downloader', subtitle: 'Video and audio', group: 'Media & Transfers', icon: Globe },
  { id: 'transfers', label: 'Transfers', subtitle: 'Send a file with a link that expires', group: 'Media & Transfers', icon: Send },
  { id: 'imgworkshop', label: 'Image Editor', subtitle: 'Better photos, cutouts, posters', group: 'Media & Transfers', icon: WandSparkles },
  { id: 'converter', label: 'File Converter', subtitle: 'Change the format', group: 'File & Document Studio', icon: RefreshCw },
  { id: 'compressor', label: 'Compressor', subtitle: 'Smaller files', group: 'File & Document Studio', icon: Minimize2 },
  { id: 'images-pdf', label: 'PDF Studio', subtitle: 'Everything for PDFs', group: 'File & Document Studio', icon: Layers },
  { id: 'security', label: 'Security', subtitle: 'Hide what is private, lock your files', group: 'File & Document Studio', icon: ShieldCheck },
  { id: 'vault', label: 'Private Vault', subtitle: 'Passwords, documents and files', group: 'System & Security', icon: Lock },
  { id: 'virus', label: 'Virus Total', subtitle: 'Viruses, trojans and miners', group: 'System & Security', icon: Bug },
  { id: 'cleaner', label: 'System Cleaner', subtitle: 'Free up space', group: 'System & Security', icon: Sparkles },
  { id: 'settings', label: 'Settings', subtitle: 'Preferences', group: 'System & Security', icon: Settings },
  // r37: NEXUS LIVE moved from the main sidebar into the collapsible OTHER
  // section (user requirement) — same module id/route, first OTHER entry.
  { id: 'live', label: 'IPTV', subtitle: 'Your TV playlists', group: 'Altro', icon: Tv },
  { id: 'tempmail', label: 'Temp Mail', subtitle: 'Throwaway inbox', group: 'Altro', icon: Mail },
  { id: 'tempnumber', label: 'Temp Number', subtitle: 'Public SMS numbers', group: 'Altro', icon: Smartphone },
  { id: 'qr', label: 'QR Studio', subtitle: 'Create and read codes', group: 'Altro', icon: QrCode },
  { id: 'downloads', label: 'Download Manager', subtitle: 'Files from any link', group: 'Altro', icon: ArrowDownToLine },
];

export const NAV_GROUPS: NavGroupKey[] = [
  'Core & Intelligence',
  'Media & Transfers',
  'File & Document Studio',
  'System & Security',
  'Altro',
];

