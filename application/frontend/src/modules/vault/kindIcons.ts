/** Private Vault › DOCUMENTS: the drawing of each kind. */
import { BookUser, Car, FileBadge, Files, Globe, HeartPulse, House, IdCard, Shield, Ticket, type LucideIcon } from 'lucide-react';

const ICONS: Record<string, LucideIcon> = { 'Identity card': IdCard, Passport: BookUser, 'Driving licence': Car, 'Health card': HeartPulse, 'Residence permit': House, 'OCI card': Globe, Certificates: FileBadge, 'Travel documents': Ticket, Insurance: Shield };
export const iconOf = (kind: string): LucideIcon => ICONS[kind] ?? Files;
