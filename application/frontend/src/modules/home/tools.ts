/** Every tool as it is called on Home, in the groups of the dock. */
import { ArrowDownToLine, Bot, Bug, Cpu, Globe, Hourglass, Layers, Lock, Mail, Minimize2, QrCode, RefreshCw, Send, Settings, ShieldCheck, Smartphone, Sparkles, Tv, WandSparkles } from 'lucide-react';
import type { ModuleId } from '../../types/nexus';

export interface Tool {
  id: ModuleId;
  label: string;
  hint: string;
  icon: React.FC<{ className?: string; size?: number }>;
}
export const GROUPS: Tool[][] = [
  [
    { id: 'media', label: 'Media', hint: 'Save video and audio from a link', icon: Globe },
    { id: 'downloads', label: 'Downloads', hint: 'Files with pause and resume', icon: ArrowDownToLine },
    { id: 'live', label: 'IPTV', hint: 'Your own TV playlists', icon: Tv },
    { id: 'transfers', label: 'Send', hint: 'A file as a link that expires', icon: Send },
  ],
  [
    { id: 'converter', label: 'Convert', hint: 'Video, audio, pictures, documents', icon: RefreshCw },
    { id: 'compressor', label: 'Compress', hint: 'Smaller files and ZIP archives', icon: Minimize2 },
    { id: 'images-pdf', label: 'PDF', hint: 'Sign, join, shrink, lock', icon: Layers },
    { id: 'imgworkshop', label: 'Images', hint: 'Better photos, cutouts, posters', icon: WandSparkles },
    { id: 'qr', label: 'QR', hint: 'Create and scan codes', icon: QrCode },
  ],
  [
    { id: 'ai', label: 'AI', hint: 'A local assistant, offline', icon: Bot },
    { id: 'count', label: 'Count', hint: 'Countdowns to your moments', icon: Hourglass },
    { id: 'vault', label: 'Vault', hint: 'Encrypted passwords and notes', icon: Lock },
    { id: 'security', label: 'Security', hint: 'Hide what is private, lock your files', icon: ShieldCheck },
    { id: 'tempmail', label: 'Temp Mail', hint: 'Throwaway inbox', icon: Mail },
    { id: 'tempnumber', label: 'Temp SMS', hint: 'Public numbers for SMS', icon: Smartphone },
  ],
  [
    { id: 'analyzer', label: 'Analyzer', hint: 'Hardware and benchmarks', icon: Cpu },
    { id: 'virus', label: 'Viruses', hint: 'Look at files and at this PC', icon: Bug },
    { id: 'cleaner', label: 'Cleaner', hint: 'Free up space safely', icon: Sparkles },
    { id: 'settings', label: 'Settings', hint: 'Themes, limits, backup', icon: Settings },
  ],
];
export const TOOLS: Tool[] = GROUPS.flat();
export const toolOf = (id: string): Tool | undefined => TOOLS.find((t) => t.id === id);
