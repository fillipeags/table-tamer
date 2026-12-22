import {
  CalendarBlankIcon, CloudArrowUpIcon, HashIcon, KeyIcon, LinkSimpleIcon, TextTIcon, ToggleLeftIcon, type Icon,
} from '@phosphor-icons/react';
import type { Kind } from '../lib/values';

const ICONS: Record<Kind, Icon> = {
  key: KeyIcon,
  sync: CloudArrowUpIcon,
  link: LinkSimpleIcon,
  date: CalendarBlankIcon,
  number: HashIcon,
  boolean: ToggleLeftIcon,
  text: TextTIcon,
};

export function KindIcon({ kind }: { kind: Kind }) {
  const Icon = ICONS[kind];
  return <Icon aria-hidden weight={kind === 'key' ? 'fill' : 'regular'} className={`icon-${kind}`} />;
}
